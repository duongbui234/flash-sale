import { Injectable, InternalServerErrorException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import { OrderStatus, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { FeatureFlagsService } from 'src/core/feature-flags/feature-flags.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { INVENTORY_ROUTING_KEYS } from '@modules/stock/constants/inventory-events';

import { PlaceFlashSaleOrderDto } from '../dto/place-flash-sale-order.dto';
import {
    CampaignNotActiveException,
    CampaignNotFoundException,
    CampaignTimeBoundException,
    CheckoutTokenMissingException,
    FlashSaleOutOfStockException,
    FlashSaleUserLimitException,
} from '../exceptions/flash-sale.exceptions';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';
import { FlashPurchaseResult, FlashSaleLuaLoader } from '../helpers/flash-sale-lua-loader';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { FlashSaleInventorySyncService } from './flash-sale-inventory-sync.service';

// ============================================================================
// FlashSaleOrderService — placeOrder = atomic stock decrement (Lua) + DB tx
// (Order PENDING + OrderItem + Inventory + FlashSaleItem.soldCount + Outbox).
//
// Compensation: nếu DB tx fail SAU khi Lua thành công → INCRBY stock + DECRBY
// user_limit để Redis state khớp với reality. Best-effort outbox event để
// alert.
//
// Idempotency: KHÔNG self-check ở đây — IdempotencyInterceptor đã short-circuit
// ở HTTP layer trước khi service chạy.
// ============================================================================

interface CampaignMeta {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    status: FlashSaleCampaignStatus;
    maxUserPerSku: number;
    queueBatchSize: number;
    queueIntervalMs: number;
    items: Array<{ skuId: string; flashSalePrice: string; allocatedStock: number }>;
}

@Injectable()
export class FlashSaleOrderService {
    private readonly logger = new Logger(FlashSaleOrderService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redisService: RedisService,
        private readonly luaLoader: FlashSaleLuaLoader,
        private readonly outboxWriter: OutboxWriterService,
        private readonly gateway: FlashSaleGateway,
        private readonly featureFlags: FeatureFlagsService,
        private readonly inventorySync: FlashSaleInventorySyncService,
    ) {}

    /**
     * Đặt hàng Flash Sale — public API duy nhất của service này.
     *
     * Đây là **trái tim** của Phase 9. 6 bước tuần tự, mỗi bước fail là throw + dừng:
     *
     *   1. Đọc + verify campaign meta từ Redis (trạng thái ACTIVE, trong khung giờ).
     *   2. Verify checkout token tồn tại (đã được queue worker cấp tới user này).
     *   3. Lua atomic: DECRBY stock + INCRBY user_limit (race-free — Redis single-thread).
     *   4. DB transaction: tạo Order PENDING + OrderItem + bump soldCount + Outbox event.
     *      Nếu fail → catch block compensate Redis (INCRBY/DECRBY rollback).
     *   5. DEL checkout token (single-use — không cho mua lần 2 trong session này).
     *   6. Push WS `order_result` về user (notify FE redirect /orders/{id}).
     *
     * Idempotency: KHÔNG self-check ở service. {@link UseIdempotency} interceptor
     * đã short-circuit duplicate request ở HTTP layer trước khi service chạy → Lua
     * không bao giờ bị gọi 2 lần với cùng `Idempotency-Key`.
     *
     * @param userId - User đang request mua (extract từ JWT, không phải từ body)
     * @param campaignId - UUID campaign Flash Sale
     * @param dto - { skuId: string (UUID), quantity: number (1..100) }
     * @returns Order vừa tạo, status PENDING, kèm `items` array
     * @throws {CampaignNotFoundException} campaign không có trong Redis (chưa pre-warm hoặc đã cleanup)
     * @throws {CampaignNotActiveException} campaign tồn tại nhưng status ≠ ACTIVE (kể cả vừa đóng lúc đang ghi đơn)
     * @throws {CampaignTimeBoundException} đã ngoài [startTime, endTime)
     * @throws {CheckoutTokenMissingException} user chưa được queue gọi (hoặc token đã hết 5min)
     * @throws {FlashSaleOutOfStockException} Lua return -1 — kho cạn
     * @throws {FlashSaleUserLimitException} Lua return -2 — user vượt maxUserPerSku
     * @throws {InternalServerErrorException} DB tx fail (Redis đã được compensate)
     */
    async placeOrder(userId: string, campaignId: string, dto: PlaceFlashSaleOrderDto) {
        const { skuId, quantity } = dto;

        // ── STEP 0 (Phase 14): Kill switch — armed by default; admin can disarm via API ──
        const armed = await this.featureFlags.isEnabled('flash_sale_kill_switch', { userId });
        if (!armed) {
            throw new ServiceUnavailableException('Flash sale tạm thời không khả dụng — vui lòng thử lại sau ít phút.');
        }

        const redis = this.redisService.getClient();

        // ── STEP 1: Đọc + verify metadata từ Redis ─────────────────────
        const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
        if (!metaRaw) throw new CampaignNotFoundException(campaignId);
        const meta = JSON.parse(metaRaw) as CampaignMeta;

        if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
            throw new CampaignNotActiveException(meta.status);
        }
        const now = Date.now();
        if (now < new Date(meta.startTime).getTime()) {
            throw new CampaignTimeBoundException('BEFORE_START');
        }
        if (now >= new Date(meta.endTime).getTime()) {
            throw new CampaignTimeBoundException('AFTER_END');
        }

        // ── STEP 2: Verify checkout token ──────────────────────────────
        const tokenKey = FlashSaleRedisKeys.checkout(campaignId, userId);
        const hasToken = await redis.get(tokenKey);
        if (!hasToken) throw new CheckoutTokenMissingException();

        // ── STEP 3: Lua atomic status + stock + user limit ─────────────
        // Lua check meta status==='ACTIVE' inline → bịt window TOCTOU giữa STEP 1
        // và DECRBY (admin có thể flip ENDED, hoặc reconcile chạy giữa lúc).
        const stockKey = FlashSaleRedisKeys.stock(campaignId, skuId);
        const userLimitKey = FlashSaleRedisKeys.userLimit(campaignId, userId, skuId);
        const metaKey = FlashSaleRedisKeys.campaign(campaignId);
        const luaResult = await this.luaLoader.executeFlashPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity,
            maxUserPerSku: meta.maxUserPerSku,
        });

        if (luaResult === FlashPurchaseResult.CAMPAIGN_NOT_ACTIVE) {
            // Status flip giữa STEP 1 và Lua → reject sạch, không có stock decrement để rollback.
            throw new CampaignNotActiveException(meta.status);
        }
        if (luaResult === FlashPurchaseResult.OUT_OF_STOCK) {
            throw new FlashSaleOutOfStockException();
        }
        if (luaResult === FlashPurchaseResult.USER_LIMIT_EXCEEDED) {
            throw new FlashSaleUserLimitException(meta.maxUserPerSku);
        }

        // Tại đây Redis stock đã giảm. Nếu DB fail — phải compensate atomic.
        let order;
        try {
            order = await this.createOrderInTx(userId, campaignId, dto, meta);
        } catch (err) {
            // Đối soát đóng campaign xen giữa Lua và tx: không phải sự cố, và đối soát tính kho
            // theo đơn thật rồi dọn Redis nên không có gì để cộng lại.
            if (err instanceof CampaignNotActiveException) {
                this.gateway.notifyOrderResult(userId, {
                    campaignId,
                    status: 'failed',
                    message: 'Chiến dịch đã kết thúc',
                });
                throw err;
            }

            this.logger.error(
                `DB tx fail cho flash sale order — compensating Redis. campaign=${campaignId} sku=${skuId} qty=${quantity}`,
                (err as Error).stack,
            );

            // Atomic compensation qua Lua — đảm bảo INCRBY stock + DECRBY user_limit
            // all-or-nothing. Nếu Lua throw (Redis unreachable), log + rethrow để
            // operator fix tay, KHÔNG swallow như trước (sẽ làm user_limit bị lock).
            // Meta đã mất = đối soát đã dọn: INCRBY lúc này tạo ra stock key mồ côi không TTL.
            try {
                if (await redis.exists(metaKey)) {
                    await this.luaLoader.executeFlashCompensate({
                        stockKey,
                        userLimitKey,
                        quantity,
                    });
                }
            } catch (compErr) {
                this.logger.error(
                    `COMPENSATION FAILED — Redis state inconsistent. ` +
                        `campaign=${campaignId} sku=${skuId} userId=${userId} qty=${quantity}. ` +
                        `Reconcile sẽ fix sau, nhưng user có thể bị USER_LIMIT_EXCEEDED tạm thời.`,
                    (compErr as Error).stack,
                );
            }

            // Notify FE order failed.
            this.gateway.notifyOrderResult(userId, {
                campaignId,
                status: 'failed',
                message: 'Đặt hàng thất bại — vui lòng thử lại',
            });

            throw new InternalServerErrorException({
                code: 'FLASH_SALE_ORDER_DB_FAIL',
                message: 'Đã xảy ra lỗi khi tạo đơn hàng. Số lượng tồn kho đã được hoàn lại.',
            });
        }

        // ── STEP 5: Cleanup checkout token (single-use) ────────────────
        await redis.del(tokenKey).catch(() => undefined);

        // ── STEP 6: Notify success ─────────────────────────────────────
        this.gateway.notifyOrderResult(userId, {
            campaignId,
            status: 'success',
            orderId: order.id,
            message: 'Đặt hàng thành công',
        });

        return order;
    }

    /**
     * Tạo Order + OrderItem + cập nhật Inventory + ghi Outbox event — tất cả trong 1 DB transaction.
     *
     * Câu đầu tx khoá dòng campaign `FOR SHARE` rồi kiểm lại ACTIVE: đơn tới sau khi đối soát đã
     * nhả phần chưa bán thì phải bị từ chối, nếu không ngân sách dư ra suất không có thật.
     * Nhiều lượt mua giữ khoá này cùng lúc được, chỉ đối soát (`FOR UPDATE`) mới phải chờ.
     *
     * 5 thao tác tiếp theo inside `prisma.$transaction`:
     *   1. SELECT FlashSaleItem (kèm sku, product, shop) — lấy giá flash + tên product/shop snapshot.
     *   2. INSERT Order PENDING với orderNumber dạng `FS-YYYYMMDD-XXXXXX` + nested OrderItem.
     *      `skuInfo` JSONB lưu snapshot (nếu sau này SKU bị xoá, order vẫn hiển thị đúng).
     *   3. UPDATE FlashSaleItem.soldCount += quantity (cho admin tracking realtime).
     *   4. UPDATE Inventory: flashSaleReserved -= q, flashSaleSold += q (giữ invariant kho).
     *   5. INSERT OutboxEvent `flash-sale.order.placed` qua {@link OutboxWriterService}
     *      — sẽ được publish lên RabbitMQ bởi outbox publisher cron, downstream lắng nghe.
     *
     * Throw nếu bất kỳ bước nào fail. Caller (`placeOrder`) bắt exception ở catch block
     * và chạy compensation (INCRBY Redis stock).
     *
     * @param userId - User mua
     * @param campaignId - UUID campaign
     * @param dto - { skuId, quantity }
     * @param meta - Campaign metadata (đã verify ACTIVE) — chỉ dùng để pass-through, không read field nào hiện tại
     * @returns Order PENDING với items inline
     * @throws {CampaignNotActiveException} campaign đã đóng trong lúc chờ khoá
     * @throws {FlashSaleOutOfStockException} nếu FlashSaleItem không tồn tại trong DB (rất hiếm — implies data drift)
     */
    private async createOrderInTx(userId: string, campaignId: string, dto: PlaceFlashSaleOrderDto, meta: CampaignMeta) {
        const { skuId, quantity } = dto;

        return this.prisma.$transaction(async (tx) => {
            // 0. Khoá campaign + kiểm lại trạng thái trong DB.
            const lockedStatus = await this.inventorySync.lockCampaignStatus(tx, campaignId, 'share');
            if (lockedStatus === null) throw new CampaignNotFoundException(campaignId);
            if (lockedStatus !== FlashSaleCampaignStatus.ACTIVE) throw new CampaignNotActiveException(lockedStatus);

            // 1. Lookup FlashSaleItem để lấy giá Flash + sku snapshot.
            const flashItem = await tx.flashSaleItem.findUnique({
                where: { campaignId_skuId: { campaignId, skuId } },
                include: {
                    sku: {
                        include: {
                            product: { select: { name: true, shopId: true } },
                        },
                    },
                },
            });
            if (!flashItem) {
                throw new FlashSaleOutOfStockException();
            }

            const flashPrice = flashItem.flashSalePrice;
            const subTotal = new Prisma.Decimal(flashPrice).mul(quantity);
            const totalPrice = subTotal; // shippingFee + discount = 0 cho flash sale (Phase 9 v1)

            // Lookup shop name (snapshot tại thời điểm đặt hàng).
            const shop = await tx.shop.findUnique({
                where: { id: flashItem.sku.product.shopId },
                select: { name: true },
            });

            // 2. Create Order PENDING.
            const order = await tx.order.create({
                data: {
                    orderNumber: this.generateOrderNumber(),
                    // POST /payments tìm đơn theo nhóm: không có groupId thì đơn không trả tiền được.
                    groupId: randomUUID(),
                    userId,
                    shopId: flashItem.sku.product.shopId,
                    shopName: shop?.name ?? '',
                    subTotal,
                    shippingFee: new Prisma.Decimal(0),
                    discount: new Prisma.Decimal(0),
                    totalPrice,
                    currencyCode: 'VND',
                    shippingAddress: {}, // FE sẽ update sau qua /payment flow nếu cần
                    status: OrderStatus.PENDING,
                    idempotencyKey: randomUUID(), // local UUID — đảm bảo unique
                    items: {
                        create: {
                            skuId,
                            skuInfo: {
                                source: 'flash-sale',
                                campaignId,
                                productName: flashItem.sku.product.name,
                                attributes: flashItem.sku.attributes as Prisma.InputJsonValue,
                                originalPrice: flashItem.sku.price.toString(),
                                flashSalePrice: flashPrice.toString(),
                            },
                            price: flashPrice,
                            quantity,
                        },
                    },
                },
                include: { items: true },
            });

            // 3. Increment FlashSaleItem.soldCount.
            await tx.flashSaleItem.update({
                where: { id: flashItem.id },
                data: { soldCount: { increment: quantity } },
            });

            // 4. Update Inventory — decrement reserved, increment sold.
            await tx.inventory.update({
                where: { skuId },
                data: {
                    flashSaleReserved: { decrement: quantity },
                    flashSaleSold: { increment: quantity },
                },
            });

            // 4b. Phase 5.6 — emit inventory.changed → product-view consumer rebuild
            // stock snapshot (totalAvailable / inFlashSale).
            const productId = flashItem.sku.productId;
            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                aggregateId: skuId,
                eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                payload: { skuId, productId },
            });

            // 5. Outbox event — published bởi OutboxPublisher tới RabbitMQ.
            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ORDER,
                aggregateId: order.id,
                eventType: 'flash-sale.order.placed',
                payload: {
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    userId,
                    campaignId,
                    skuId,
                    quantity,
                    flashSalePrice: flashPrice.toString(),
                    totalPrice: totalPrice.toString(),
                    currencyCode: 'VND',
                },
            });

            // ✅ Bonus: lock cứng meta.items không cần update — campaign metadata
            // chỉ là snapshot, không reflect realtime stock.
            void meta;

            return order;
        });
    }

    /**
     * Sinh order number human-readable cho đơn Flash Sale.
     *
     * Format: `FS-YYYYMMDD-XXXXXX`
     *   - Prefix `FS-` phân biệt với order thường (`ORD-`) khi grep DB hoặc nhìn email.
     *   - 8 ký tự ngày để dễ filter "đơn của ngày 12/12".
     *   - 6 ký tự hex random — collision risk ~1/16M trong 1 ngày, đủ thấp.
     *
     * Không throw, không async. Trả ngay string.
     *
     * @returns Order number, ví dụ: `FS-20260504-A3B7K2`
     */
    private generateOrderNumber(): string {
        const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const random = randomBytes(3).toString('hex').toUpperCase();
        return `FS-${date}-${random}`;
    }
}
