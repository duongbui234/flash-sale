/**
 * Flash Sale stock pools — đơn flash sale phải đi đúng kệ kho flash sale.
 *
 * Inventory có 2 kệ tách biệt:
 *   - Kệ thường:     totalStock, reservedStock (đơn thường giữ chỗ ở đây)
 *   - Kệ flash sale: flashSaleStock (ngân sách), flashSaleReserved (đã phân bổ cho campaign),
 *                    flashSaleSold (đã bán)
 *
 * Đơn flash sale được tạo trên kệ flash sale (reserved -= q, sold += q), nên khi:
 *   - HỦY: suất phải quay về kệ flash sale (campaign còn chạy → reserved + Redis stock;
 *          campaign đã kết thúc → flashSaleStock). Kệ thường không được đổi.
 *   - HOÀN TẤT: không có gì để trừ ở kệ thường (suất đã tính vào flashSaleSold lúc mua).
 *
 * Mỗi test tự tạo SKU + campaign riêng để không đụng fixture của test oversell.
 */
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { ConsumeMessage } from 'amqplib';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { FeatureFlagsService } from 'src/core/feature-flags/feature-flags.service';
import { FlashSaleOrderService } from 'src/modules/flash-sale/order/flash-sale-order.service';
import { FlashSaleReconcileService } from 'src/modules/flash-sale/workers/flash-sale-reconcile.service';
import { FlashSaleRedisKeys } from 'src/modules/flash-sale/helpers/flash-sale-redis-keys';
import { OrderService } from 'src/modules/order/order.service';
import { StockReservationConsumer } from 'src/modules/messaging/consumers/stock-reservation.consumer';
import { FlashSaleCampaignStatus, OrderStatus } from 'src/generated/prisma/client';

// Fixed IDs từ seed-test.ts
const ADMIN_ID = 'aaaaaaaa-0000-0000-0000-000000000003';
const PRODUCT_ID = 'cccccccc-0000-0000-0000-000000000001';

function makeBuyerId(index: number): string {
    return `cccccccc-1111-0000-0000-${index.toString(16).padStart(12, '0')}`;
}

interface Fixture {
    skuId: string;
    campaignId: string;
}

describe('Flash Sale stock pools (integration)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let redisService: RedisService;
    let flashSaleOrderService: FlashSaleOrderService;
    let reconcileService: FlashSaleReconcileService;
    let orderService: OrderService;
    let stockConsumer: StockReservationConsumer;
    let featureFlags: FeatureFlagsService;

    beforeAll(async () => {
        const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        await app.init();

        prisma = moduleRef.get(PrismaService);
        redisService = moduleRef.get(RedisService);
        flashSaleOrderService = moduleRef.get(FlashSaleOrderService);
        reconcileService = moduleRef.get(FlashSaleReconcileService);
        orderService = moduleRef.get(OrderService);
        stockConsumer = moduleRef.get(StockReservationConsumer);
        featureFlags = moduleRef.get(FeatureFlagsService);

        const flag = await featureFlags.get('flash_sale_kill_switch');
        if (flag && !flag.enabled) {
            await featureFlags.update('flash_sale_kill_switch', flag.version, { enabled: true }, ADMIN_ID);
        }
    }, 90000);

    afterAll(async () => {
        await app.close();
    });

    /**
     * Tạo SKU + inventory + campaign ACTIVE + flash item, pre-warm Redis như job pre-warm thật.
     * `reservedStock` mô phỏng khách thường đang giữ hàng ở kệ thường.
     */
    async function createFixture(opts: {
        allocated: number;
        totalStock: number;
        reservedStock: number;
    }): Promise<Fixture> {
        const skuId = randomUUID();
        const campaignId = randomUUID();
        const now = Date.now();

        await prisma.productSku.create({
            data: {
                id: skuId,
                productId: PRODUCT_ID,
                sku: `TEST-POOL-${skuId.slice(0, 8)}`,
                price: 200000,
                originalPrice: 250000,
                attributes: {},
                status: 1,
            },
        });
        // Sau addItems: ngân sách còn 0, toàn bộ `allocated` đã chuyển sang flashSaleReserved.
        await prisma.inventory.create({
            data: {
                skuId,
                totalStock: opts.totalStock,
                reservedStock: opts.reservedStock,
                isFlashSale: true,
                flashSaleStock: 0,
                flashSaleReserved: opts.allocated,
                flashSaleSold: 0,
            },
        });
        const campaign = await prisma.flashSaleCampaign.create({
            data: {
                id: campaignId,
                name: `Stock pool test ${campaignId.slice(0, 8)}`,
                slug: `stock-pool-test-${campaignId}`,
                startTime: new Date(now - 60 * 60 * 1000),
                endTime: new Date(now + 60 * 60 * 1000),
                status: FlashSaleCampaignStatus.ACTIVE,
                maxUserPerSku: 2,
                queueBatchSize: 50,
                queueIntervalMs: 5000,
                createdBy: ADMIN_ID,
            },
        });
        await prisma.flashSaleItem.create({
            data: { campaignId, skuId, flashSalePrice: 100000, allocatedStock: opts.allocated, soldCount: 0 },
        });

        const redis = redisService.getClient();
        const meta = {
            id: campaignId,
            name: campaign.name,
            startTime: campaign.startTime.toISOString(),
            endTime: campaign.endTime.toISOString(),
            status: FlashSaleCampaignStatus.ACTIVE,
            maxUserPerSku: campaign.maxUserPerSku,
            queueBatchSize: campaign.queueBatchSize,
            queueIntervalMs: campaign.queueIntervalMs,
            items: [{ skuId, flashSalePrice: '100000', allocatedStock: opts.allocated }],
        };
        await redis.set(FlashSaleRedisKeys.campaign(campaignId), JSON.stringify(meta), 'EX', 3600);
        await redis.set(FlashSaleRedisKeys.stock(campaignId, skuId), String(opts.allocated), 'EX', 3600);
        return { skuId, campaignId };
    }

    /** Mua 1 suất qua đúng đường thật: cấp checkout token rồi gọi placeOrder. */
    async function buyOne(fx: Fixture, buyerIndex: number): Promise<{ orderId: string; userId: string }> {
        const userId = makeBuyerId(buyerIndex);
        await redisService.getClient().set(FlashSaleRedisKeys.checkout(fx.campaignId, userId), '1', 'EX', 300);
        const order = await flashSaleOrderService.placeOrder(userId, fx.campaignId, { skuId: fx.skuId, quantity: 1 });
        return { orderId: order.id, userId };
    }

    /** Hủy đơn rồi giao event order.cancelled (lấy từ outbox) cho consumer trả hàng. */
    async function cancelAndDeliver(orderId: string): Promise<void> {
        await orderService.transition({
            orderId,
            toStatus: OrderStatus.CANCELLED,
            changedBy: 'SYSTEM',
            reason: 'auto-cancel-timeout',
        });
        const event = await prisma.outboxEvent.findFirstOrThrow({
            where: { aggregateId: orderId, eventType: 'order.cancelled' },
            orderBy: { id: 'desc' },
        });
        const eventId = event.id.toString();
        const raw = {
            fields: {},
            properties: { messageId: eventId, headers: { 'x-event-id': eventId } },
            content: Buffer.from(JSON.stringify(event.payload)),
        } as unknown as ConsumeMessage;
        await stockConsumer.handleOrderCancelled(event.payload as never, raw);
    }

    async function completeOrder(orderId: string): Promise<void> {
        for (const toStatus of [
            OrderStatus.PAID,
            OrderStatus.PROCESSING,
            OrderStatus.SHIPPED,
            OrderStatus.DELIVERED,
            OrderStatus.COMPLETED,
        ]) {
            await orderService.transition({ orderId, toStatus, changedBy: 'SYSTEM' });
        }
    }

    const inventoryOf = (skuId: string) => prisma.inventory.findUniqueOrThrow({ where: { skuId } });
    const flashItemOf = (fx: Fixture) =>
        prisma.flashSaleItem.findUniqueOrThrow({
            where: { campaignId_skuId: { campaignId: fx.campaignId, skuId: fx.skuId } },
        });

    describe('hủy đơn flash sale', () => {
        it('campaign đang chạy: suất quay về kệ flash sale và Redis, kệ thường không đổi', async () => {
            const fx = await createFixture({ allocated: 5, totalStock: 10, reservedStock: 9 });
            const { orderId, userId } = await buyOne(fx, 0);

            await cancelAndDeliver(orderId);

            const inv = await inventoryOf(fx.skuId);
            expect(inv.reservedStock).toBe(9); // không nhả chỗ giữ của khách thường
            expect(inv.totalStock).toBe(10);
            expect(inv.flashSaleReserved).toBe(5);
            expect(inv.flashSaleSold).toBe(0);
            expect((await flashItemOf(fx)).soldCount).toBe(0);

            const redis = redisService.getClient();
            expect(await redis.get(FlashSaleRedisKeys.stock(fx.campaignId, fx.skuId))).toBe('5');
            const limit = await redis.get(FlashSaleRedisKeys.userLimit(fx.campaignId, userId, fx.skuId));
            expect(Number(limit ?? '0')).toBe(0);
        });

        it('campaign đã kết thúc: suất về ngân sách flashSaleStock, kệ thường không đổi', async () => {
            const fx = await createFixture({ allocated: 5, totalStock: 10, reservedStock: 9 });
            const { orderId } = await buyOne(fx, 1);
            // Đối soát đã chạy: unsold (4) về ngân sách, reserved về 0, campaign ENDED, Redis đã dọn.
            await reconcileService.reconcile(fx.campaignId);

            await cancelAndDeliver(orderId);

            const inv = await inventoryOf(fx.skuId);
            expect(inv.reservedStock).toBe(9);
            expect(inv.totalStock).toBe(10);
            expect(inv.flashSaleReserved).toBe(0);
            expect(inv.flashSaleSold).toBe(0);
            expect(inv.flashSaleStock).toBe(5);
            expect((await flashItemOf(fx)).soldCount).toBe(0);
        });
    });

    describe('hoàn tất đơn flash sale', () => {
        it('không có khách thường giữ hàng: đơn vẫn hoàn tất được', async () => {
            const fx = await createFixture({ allocated: 5, totalStock: 10, reservedStock: 0 });
            const { orderId } = await buyOne(fx, 2);

            await completeOrder(orderId);

            const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
            expect(order.status).toBe(OrderStatus.COMPLETED);
        });

        it('có khách thường giữ hàng: kệ thường không bị trừ', async () => {
            const fx = await createFixture({ allocated: 5, totalStock: 10, reservedStock: 9 });
            const { orderId } = await buyOne(fx, 3);

            await completeOrder(orderId);

            const inv = await inventoryOf(fx.skuId);
            expect(inv.totalStock).toBe(10);
            expect(inv.reservedStock).toBe(9);
            expect(inv.flashSaleSold).toBe(1);
        });
    });

    describe('đối soát cuối đợt', () => {
        it('Redis đã trừ mà không có đơn: lấy số đơn thật trong DB làm chuẩn', async () => {
            const fx = await createFixture({ allocated: 10, totalStock: 0, reservedStock: 0 });
            for (let i = 10; i < 13; i++) await buyOne(fx, i);
            // Pod chết sau Lua, trước transaction DB: Redis trừ thêm 2 suất mà không có đơn.
            await redisService.getClient().decrby(FlashSaleRedisKeys.stock(fx.campaignId, fx.skuId), 2);

            const report = await reconcileService.reconcile(fx.campaignId);

            expect((await flashItemOf(fx)).soldCount).toBe(3);
            const inv = await inventoryOf(fx.skuId);
            expect(inv.flashSaleSold).toBe(3);
            expect(inv.flashSaleReserved).toBe(0);
            expect(inv.flashSaleStock).toBe(7); // 10 phân bổ - 3 đơn thật quay về ngân sách
            expect(report.items[0]?.discrepancy).not.toBe(0); // vẫn báo lệch để cảnh báo
        });

        it('đơn đã hủy không được tính là đã bán', async () => {
            const fx = await createFixture({ allocated: 10, totalStock: 0, reservedStock: 0 });
            const buys = [];
            for (let i = 20; i < 23; i++) buys.push(await buyOne(fx, i));
            // Đơn bị hủy nhưng event chưa tới consumer (DB counter vẫn tính đã bán).
            await orderService.transition({
                orderId: buys[0].orderId,
                toStatus: OrderStatus.CANCELLED,
                changedBy: 'SYSTEM',
            });

            await reconcileService.reconcile(fx.campaignId);

            expect((await flashItemOf(fx)).soldCount).toBe(2);
            const inv = await inventoryOf(fx.skuId);
            expect(inv.flashSaleSold).toBe(2);
            expect(inv.flashSaleStock).toBe(8);
            expect(inv.flashSaleReserved).toBe(0);
        });
    });
});
