/**
 * Flash Sale — các luồng chạy cùng lúc không được làm lệch kho, và đơn trả tiền được (spec SP5 §5).
 *
 * Mỗi SKU có một bất biến: flashSaleStock + flashSaleReserved + flashSaleSold = ngân sách ban đầu,
 * và không số nào âm. Mua, quản trị (thêm/xoá item, lên lịch, huỷ) và đối soát đều phải khoá dòng
 * campaign trước khi đọc trạng thái, nên chạy cùng lúc cũng cho kết quả như chạy lần lượt.
 *
 * Ca đua thật lặp nhiều vòng; ca có thứ tự cố định dùng khoá giữ sẵn để tái hiện chắc chắn.
 */
import { getQueueToken } from '@nestjs/bullmq';
import { HttpException, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { FeatureFlagsService } from 'src/core/feature-flags/feature-flags.service';
import { FlashSaleCampaignService } from 'src/modules/flash-sale/campaign/flash-sale-campaign.service';
import { FLASH_SALE_JOB, FLASH_SALE_QUEUE } from 'src/modules/flash-sale/flash-sale.constants';
import { FlashSaleRedisKeys } from 'src/modules/flash-sale/helpers/flash-sale-redis-keys';
import { FlashSaleInventorySyncService } from 'src/modules/flash-sale/order/flash-sale-inventory-sync.service';
import { FlashSaleOrderService } from 'src/modules/flash-sale/order/flash-sale-order.service';
import { FlashSaleReconcileService } from 'src/modules/flash-sale/workers/flash-sale-reconcile.service';
import { FlashSaleProcessor } from 'src/modules/flash-sale/workers/flash-sale.processor';
import { PaymentService } from 'src/modules/payment/payment.service';
import { FlashSaleCampaignStatus, OrderStatus } from 'src/generated/prisma/client';

// Fixed IDs từ seed-test.ts
const ADMIN_ID = 'aaaaaaaa-0000-0000-0000-000000000003';
const PRODUCT_ID = 'cccccccc-0000-0000-0000-000000000001';

const ROUNDS = 10;
const MINUTE = 60_000;

function makeBuyerId(index: number): string {
    return `cccccccc-1111-0000-0000-${index.toString(16).padStart(12, '0')}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mã lỗi nghiệp vụ của các lượt bị từ chối; lỗi không có mã (500 thô) hiện nguyên thông điệp. */
function rejectedCodes(results: PromiseSettledResult<unknown>[]): string[] {
    return results
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map((r) => {
            const reason = r.reason as Error;
            const body = reason instanceof HttpException ? reason.getResponse() : undefined;
            return (body as { code?: string } | undefined)?.code ?? reason.message;
        });
}

describe('Flash Sale races (integration)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let redisService: RedisService;
    let campaignService: FlashSaleCampaignService;
    let orderService: FlashSaleOrderService;
    let reconcileService: FlashSaleReconcileService;
    let inventorySync: FlashSaleInventorySyncService;
    let processor: FlashSaleProcessor;
    let queue: Queue;
    let paymentService: PaymentService;

    beforeAll(async () => {
        const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        await app.init();

        prisma = moduleRef.get(PrismaService);
        redisService = moduleRef.get(RedisService);
        campaignService = moduleRef.get(FlashSaleCampaignService);
        orderService = moduleRef.get(FlashSaleOrderService);
        reconcileService = moduleRef.get(FlashSaleReconcileService);
        inventorySync = moduleRef.get(FlashSaleInventorySyncService);
        processor = moduleRef.get(FlashSaleProcessor);
        queue = moduleRef.get<Queue>(getQueueToken(FLASH_SALE_QUEUE));
        paymentService = moduleRef.get(PaymentService);

        const featureFlags = moduleRef.get(FeatureFlagsService);
        const flag = await featureFlags.get('flash_sale_kill_switch');
        if (flag && !flag.enabled) {
            await featureFlags.update('flash_sale_kill_switch', flag.version, { enabled: true }, ADMIN_ID);
        }
    }, 90000);

    afterAll(async () => {
        await app.close();
    });

    // ── Fixture ──────────────────────────────────────────────────────

    async function createSku(budget: number): Promise<string> {
        const skuId = randomUUID();
        await prisma.productSku.create({
            data: {
                id: skuId,
                productId: PRODUCT_ID,
                sku: `TEST-RACE-${skuId.slice(0, 13)}`,
                price: 200000,
                originalPrice: 250000,
                attributes: {},
                status: 1,
            },
        });
        await prisma.inventory.create({
            data: { skuId, totalStock: 0, isFlashSale: true, flashSaleStock: budget },
        });
        return skuId;
    }

    async function createDraft(): Promise<string> {
        const now = Date.now();
        const campaign = await campaignService.create(ADMIN_ID, {
            name: 'Race test',
            slug: `race-test-${randomUUID()}`,
            startTime: new Date(now + 30 * MINUTE),
            endTime: new Date(now + 90 * MINUTE),
        });
        return campaign.id;
    }

    const allocate = (campaignId: string, skuId: string, allocatedStock: number) =>
        campaignService.addItems(campaignId, { items: [{ skuId, flashSalePrice: '100000', allocatedStock }] });

    async function createScheduled(budget: number): Promise<{ campaignId: string; skuId: string }> {
        const skuId = await createSku(budget);
        const campaignId = await createDraft();
        await allocate(campaignId, skuId, budget);
        await campaignService.schedule(campaignId);
        return { campaignId, skuId };
    }

    const runJob = (name: string, campaignId: string) => processor.process({ name, data: { campaignId } } as Job);

    /** Campaign đang bán: đi đúng đường nạp sẵn → mở bán, rồi kéo khung giờ về hiện tại. */
    async function createActive(budget: number): Promise<{ campaignId: string; skuId: string }> {
        const fx = await createScheduled(budget);
        await prisma.flashSaleCampaign.update({
            where: { id: fx.campaignId },
            data: { startTime: new Date(Date.now() - MINUTE) },
        });
        await runJob(FLASH_SALE_JOB.PRE_WARM, fx.campaignId);
        await runJob(FLASH_SALE_JOB.ACTIVATE, fx.campaignId);
        return fx;
    }

    async function buy(campaignId: string, skuId: string, buyerIndex: number) {
        const userId = makeBuyerId(buyerIndex);
        await redisService.getClient().set(FlashSaleRedisKeys.checkout(campaignId, userId), '1', 'EX', 300);
        return orderService.placeOrder(userId, campaignId, { skuId, quantity: 1 });
    }

    async function pools(skuId: string) {
        const inv = await prisma.inventory.findUniqueOrThrow({ where: { skuId } });
        return { stock: inv.flashSaleStock, reserved: inv.flashSaleReserved, sold: inv.flashSaleSold };
    }

    async function statusOf(campaignId: string): Promise<FlashSaleCampaignStatus> {
        return (await prisma.flashSaleCampaign.findUniqueOrThrow({ where: { id: campaignId } })).status;
    }

    async function waitUntil(what: string, check: () => Promise<boolean>): Promise<void> {
        for (let i = 0; i < 400; i++) {
            if (await check()) return;
            await sleep(25);
        }
        throw new Error(`Chờ quá 10 giây: ${what}`);
    }

    /** Có phiên DB nào đang chờ khoá dòng campaign không. */
    async function someoneWaitsForCampaignLock(): Promise<boolean> {
        const rows = await prisma.$queryRaw<Array<{ n: number }>>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND query ILIKE '%flash_sale_campaigns%'
        `;
        return rows[0].n > 0;
    }

    const redisKeysOf = (campaignId: string) => redisService.getClient().keys(`flash:*${campaignId}*`);

    // ── Mua ↔ đối soát ───────────────────────────────────────────────

    describe('mua đúng lúc đối soát', () => {
        it('đối soát khoá trước: đơn bị từ chối 400, kho không đổi, không để lại khoá Redis', async () => {
            const { campaignId, skuId } = await createActive(10);

            let purchase!: Promise<unknown>;
            const stockKey = FlashSaleRedisKeys.stock(campaignId, skuId);
            // Đóng vai đối soát: giữ khoá campaign, trong lúc đó khách bấm mua, rồi mới đổi ENDED.
            await prisma.$transaction(
                async (tx) => {
                    await inventorySync.lockCampaignStatus(tx, campaignId, 'update');
                    purchase = buy(campaignId, skuId, 0);
                    purchase.catch(() => undefined);
                    await waitUntil(
                        'lượt mua qua Lua',
                        async () => (await redisService.getClient().get(stockKey)) === '9',
                    );
                    await tx.flashSaleCampaign.update({
                        where: { id: campaignId },
                        data: { status: FlashSaleCampaignStatus.ENDED },
                    });
                    await tx.inventory.update({
                        where: { skuId },
                        data: { flashSaleStock: { increment: 10 }, flashSaleReserved: { decrement: 10 } },
                    });
                    // Đối soát dọn Redis ngay sau COMMIT; dọn ở đây để lượt mua chắc chắn thấy khoá đã mất.
                    const keys = await redisKeysOf(campaignId);
                    await redisService.getClient().del(...keys);
                },
                { timeout: 20_000 },
            );

            expect(rejectedCodes(await Promise.allSettled([purchase]))).toEqual(['FLASH_SALE_CAMPAIGN_NOT_ACTIVE']);
            expect(await pools(skuId)).toEqual({ stock: 10, reserved: 0, sold: 0 });
            expect(await prisma.orderItem.count({ where: { skuId } })).toBe(0);
            expect(await redisKeysOf(campaignId)).toEqual([]);
        });

        it('mua dồn dập trong lúc đối soát: số đã bán bằng số đơn thật, không khoá Redis mồ côi', async () => {
            const allocated = 40;
            const buyers = 30;
            let sold = 0;
            for (let round = 0; round < ROUNDS; round++) {
                const { campaignId, skuId } = await createActive(allocated);

                const purchases = Array.from({ length: buyers }, async (_, i) => {
                    await sleep(i);
                    return buy(campaignId, skuId, i);
                });
                const reconcile = sleep(5 + round * 2).then(() => reconcileService.reconcile(campaignId));
                const results = await Promise.allSettled(purchases);
                await reconcile;

                const orders = await prisma.order.count({
                    where: { items: { some: { skuId } }, status: { not: OrderStatus.CANCELLED } },
                });
                expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(orders);
                expect(await pools(skuId)).toEqual({ stock: allocated - orders, reserved: 0, sold: orders });
                const item = await prisma.flashSaleItem.findFirstOrThrow({ where: { campaignId, skuId } });
                expect(item.soldCount).toBe(orders);
                expect(rejectedCodes(results)).not.toContain('FLASH_SALE_ORDER_DB_FAIL');
                // Vé checkout do test cấp sau khi đối soát dọn thì vẫn còn, có hạn 5 phút như thật.
                const leftover = (await redisKeysOf(campaignId)).filter((k) => !k.startsWith('flash:checkout:'));
                expect(leftover).toEqual([]);
                sold += orders;
            }
            expect(sold).toBeGreaterThan(0); // nếu 0 thì test không đua gì cả
        });
    });

    // ── Thanh toán ───────────────────────────────────────────────────

    it('đơn flash sale trả tiền được: tạo thanh toán theo nhóm, cổng xác nhận thì đơn PAID', async () => {
        const { campaignId, skuId } = await createActive(5);
        const order = await buy(campaignId, skuId, 0);
        expect(order.groupId).not.toBeNull();

        const payment = await paymentService.createPayment({
            userId: order.userId,
            dto: { groupId: order.groupId!, provider: 'MOCK', returnUrl: 'http://localhost:3000/payment/result' },
            clientIp: '127.0.0.1',
            userAgent: 'jest',
            idempotencyKey: randomUUID(),
        });
        expect(payment.amount.toString()).toBe('100000');

        // Cổng MOCK tự xác nhận qua job nền sau MOCK_PAYMENT_DELAY_MS.
        let status = order.status;
        for (let i = 0; i < 100 && status === OrderStatus.PENDING; i++) {
            await sleep(100);
            status = (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status;
        }
        expect(status).toBe(OrderStatus.PAID);
        expect(await pools(skuId)).toEqual({ stock: 0, reserved: 4, sold: 1 });
    });

    // ── Quản trị ↔ quản trị ──────────────────────────────────────────

    describe('hai admin thao tác cùng lúc', () => {
        it('hai lượt huỷ: một lượt thành công, kho trả đúng một lần', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const { campaignId, skuId } = await createScheduled(20);

                const results = await Promise.allSettled([
                    campaignService.cancel(campaignId),
                    campaignService.cancel(campaignId),
                ]);

                expect(await pools(skuId)).toEqual({ stock: 20, reserved: 0, sold: 0 });
                expect(rejectedCodes(results)).toEqual(['INVALID_FLASH_SALE_CAMPAIGN_TRANSITION']);
            }
        });

        it('huỷ cùng lúc với thêm item: không suất nào kẹt ở reserved', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const [skuA, skuB] = [await createSku(20), await createSku(20)];
                const campaignId = await createDraft();
                await allocate(campaignId, skuA, 20);

                await Promise.allSettled([campaignService.cancel(campaignId), allocate(campaignId, skuB, 20)]);

                expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.CANCELLED);
                expect(await pools(skuA)).toEqual({ stock: 20, reserved: 0, sold: 0 });
                expect(await pools(skuB)).toEqual({ stock: 20, reserved: 0, sold: 0 });
            }
        });

        it('huỷ cùng lúc với xoá item: suất không bị trả hai lần', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const skuId = await createSku(20);
                const campaignId = await createDraft();
                const [item] = await allocate(campaignId, skuId, 20);

                await Promise.allSettled([
                    campaignService.cancel(campaignId),
                    campaignService.removeItem(campaignId, item.id),
                ]);

                expect(await pools(skuId)).toEqual({ stock: 20, reserved: 0, sold: 0 });
            }
        });

        it('hai chiến dịch lấy cùng một ngân sách: một bên được, một bên báo thiếu', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const skuId = await createSku(10);
                const [first, second] = [await createDraft(), await createDraft()];

                const results = await Promise.allSettled([allocate(first, skuId, 10), allocate(second, skuId, 10)]);

                expect(await pools(skuId)).toEqual({ stock: 0, reserved: 10, sold: 0 });
                expect(rejectedCodes(results)).toEqual(['FLASH_SALE_STOCK_INSUFFICIENT']);
            }
        });

        it('hai lượt lên lịch: một lượt thành công, lượt kia bị từ chối', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const skuId = await createSku(5);
                const campaignId = await createDraft();
                await allocate(campaignId, skuId, 5);

                const results = await Promise.allSettled([
                    campaignService.schedule(campaignId),
                    campaignService.schedule(campaignId),
                ]);

                expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.SCHEDULED);
                expect(rejectedCodes(results)).toEqual(['INVALID_FLASH_SALE_CAMPAIGN_TRANSITION']);
            }
        });

        it('lên lịch cùng lúc với xoá item cuối: không có chiến dịch rỗng được lên lịch', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const skuId = await createSku(5);
                const campaignId = await createDraft();
                const [item] = await allocate(campaignId, skuId, 5);

                await Promise.allSettled([
                    campaignService.schedule(campaignId),
                    campaignService.removeItem(campaignId, item.id),
                ]);

                const items = await prisma.flashSaleItem.count({ where: { campaignId } });
                const scheduled = (await statusOf(campaignId)) === FlashSaleCampaignStatus.SCHEDULED;
                expect({ scheduled, items }).toEqual(scheduled ? { scheduled, items: 1 } : { scheduled, items: 0 });
            }
        });
    });

    // ── Quản trị ↔ bộ xử lý chạy ngầm ────────────────────────────────

    describe('chiến dịch đã huỷ', () => {
        it('huỷ sau khi nạp sẵn đã đọc trạng thái: không đè lên CANCELLED, không để lại khoá Redis', async () => {
            const { campaignId } = await createScheduled(20);

            let prewarm!: Promise<unknown>;
            await prisma.$transaction(
                async (tx) => {
                    await inventorySync.lockCampaignStatus(tx, campaignId, 'update');
                    prewarm = runJob(FLASH_SALE_JOB.PRE_WARM, campaignId);
                    prewarm.catch(() => undefined);
                    await waitUntil('nạp sẵn chờ khoá', someoneWaitsForCampaignLock);
                    await tx.flashSaleCampaign.update({
                        where: { id: campaignId },
                        data: { status: FlashSaleCampaignStatus.CANCELLED },
                    });
                },
                { timeout: 20_000 },
            );

            await expect(prewarm).resolves.toEqual({ skipped: true });
            expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.CANCELLED);
            expect(await redisKeysOf(campaignId)).toEqual([]);
        });

        it('huỷ cùng lúc với nạp sẵn: huỷ thành công thì không bao giờ mở bán', async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const { campaignId, skuId } = await createScheduled(20);

                const [cancel] = await Promise.allSettled([
                    sleep(round % 3).then(() => campaignService.cancel(campaignId)),
                    runJob(FLASH_SALE_JOB.PRE_WARM, campaignId),
                ]);
                await runJob(FLASH_SALE_JOB.ACTIVATE, campaignId);

                if (cancel.status === 'fulfilled') {
                    expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.CANCELLED);
                    expect(await pools(skuId)).toEqual({ stock: 20, reserved: 0, sold: 0 });
                    expect(await redisKeysOf(campaignId)).toEqual([]);
                } else {
                    expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.ACTIVE);
                    expect(await pools(skuId)).toEqual({ stock: 0, reserved: 20, sold: 0 });
                    await reconcileService.reconcile(campaignId); // dừng nhịp phát vé của campaign này
                }
            }
        });

        it.each([
            ['job kết thúc còn sót', (id: string) => runJob(FLASH_SALE_JOB.END, id)],
            ['admin bấm đối soát', (id: string) => reconcileService.reconcile(id)],
        ])('%s: không trả kho lần hai, trạng thái giữ CANCELLED', async (_name, run) => {
            const { campaignId, skuId } = await createScheduled(20);
            await campaignService.cancel(campaignId);

            await run(campaignId);

            expect(await pools(skuId)).toEqual({ stock: 20, reserved: 0, sold: 0 });
            expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.CANCELLED);
            expect(
                await prisma.outboxEvent.count({
                    where: { aggregateId: campaignId, eventType: 'flash_sale.campaign.ended' },
                }),
            ).toBe(0);
        });
    });

    // ── Job còn sót ──────────────────────────────────────────────────

    describe('job còn sót của lượt lên lịch hỏng', () => {
        it('job kết thúc chạy trên chiến dịch DRAFT: không đóng, không trả kho', async () => {
            const skuId = await createSku(20);
            const campaignId = await createDraft();
            await allocate(campaignId, skuId, 20);

            await runJob(FLASH_SALE_JOB.END, campaignId);

            expect(await statusOf(campaignId)).toBe(FlashSaleCampaignStatus.DRAFT);
            expect(await pools(skuId)).toEqual({ stock: 0, reserved: 20, sold: 0 });
        });

        it('lên lịch lại: job mới thay job cũ, không giữ giờ cũ', async () => {
            const skuId = await createSku(5);
            const campaignId = await createDraft();
            await allocate(campaignId, skuId, 5);
            await queue.add(FLASH_SALE_JOB.END, { campaignId }, { jobId: `end-${campaignId}`, delay: MINUTE });

            await campaignService.schedule(campaignId);

            const job = await queue.getJob(`end-${campaignId}`);
            expect(job?.opts.delay).toBeGreaterThan(80 * MINUTE); // createDraft: kết thúc sau 90 phút
        });
    });
});
