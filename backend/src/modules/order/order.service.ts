import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { PrismaService } from 'src/core/database/prisma.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { StockService } from '@modules/stock/stock.service';
import { flashSaleCampaignIdOf } from '@modules/flash-sale/helpers/flash-sale-order-source';
import { OrderStatus, RefundReasonCode, RefundRequestStatus, type Prisma } from 'src/generated/prisma/client';
import { AuditService } from 'src/core/audit/audit.service';
import { assertTransition } from './order-state-machine';
import { OrderRepository } from './order.repository';
import { OrderStatsService } from './order-stats.service';
import { OrderTransitionedEvent } from './events/order-transitioned.event';

// ============================================================================
// OrderService — atomic state machine transition + side effects coordination.
//
// transition() là entry point duy nhất thay đổi Order.status. Đảm bảo:
//   1. Optimistic locking qua version (no raw SQL FOR UPDATE)
//   2. Validate qua state machine (assertTransition)
//   3. UPDATE order + INSERT history + INSERT outbox event ATOMIC trong 1 tx
//   4. Side effects:
//      - CANCELLED → outbox event "order.cancelled" → consumer Step 7 release stock async
//      - COMPLETED → confirmSold inline trong tx (rare event, low volume)
//   5. EventBus emit OrderTransitionedEvent → Saga (Step 14) listen RxJS
// ============================================================================

interface TransitionParams {
    orderId: string;
    toStatus: OrderStatus;
    changedBy: string; // userId UUID hoặc literal "SYSTEM"
    reason?: string;
    metadata?: Record<string, unknown>;
    /** Optional outer tx (cho cron Step 15 + Saga compensation). */
    tx?: Prisma.TransactionClient;
}

@Injectable()
export class OrderService {
    private readonly logger = new Logger(OrderService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly repo: OrderRepository,
        private readonly outboxWriter: OutboxWriterService,
        private readonly stockService: StockService,
        private readonly eventBus: EventBus,
        private readonly orderStatsService: OrderStatsService,
        private readonly auditService: AuditService,
    ) {}

    /**
     * Atomic state transition cho Order.
     *
     * Throw NotFound nếu order không tồn tại.
     * Throw BadRequest nếu transition invalid (state machine).
     * Throw Conflict nếu concurrent transition (optimistic version mismatch).
     */
    async transition(params: TransitionParams) {
        const { orderId, toStatus, changedBy, reason, metadata, tx: outerTx } = params;

        const exec = async (tx: Prisma.TransactionClient) => {
            // 1. Read current state (no lock — optimistic).
            const order = await this.repo.findOneInTx(tx, orderId);
            if (!order) {
                throw new NotFoundException({
                    code: 'ORDER_NOT_FOUND',
                    orderId,
                    message: `Order ${orderId} không tồn tại`,
                });
            }

            // 2. Validate transition qua state machine — throw BadRequest nếu invalid.
            assertTransition(order.status, toStatus);

            // 3. UPDATE với optimistic version check — concurrent transition fail ở đây.
            const updateResult = await tx.order.updateMany({
                where: { id: orderId, version: order.version },
                data: {
                    status: toStatus,
                    version: { increment: 1 },
                },
            });
            if (updateResult.count === 0) {
                throw new ConflictException({
                    code: 'ORDER_VERSION_MISMATCH',
                    orderId,
                    message: 'Order đã bị thay đổi đồng thời — vui lòng retry',
                });
            }

            // 4. INSERT status history.
            await tx.orderStatusHistory.create({
                data: {
                    orderId,
                    fromStatus: order.status,
                    toStatus,
                    reason: reason ?? null,
                    changedBy,
                    metadata: (metadata ?? null) as Prisma.InputJsonValue,
                },
            });

            // 4b. Side effect: huỷ đơn đã trả tiền (PAID, PROCESSING) → tự tạo yêu cầu hoàn PENDING trong cùng tx
            // để admin duyệt (spec SP4b §5.5, QĐ4b-3). Chủ yêu cầu là người mua, kể cả khi admin/seller huỷ.
            const refundRequestId =
                toStatus === OrderStatus.CANCELLED &&
                (order.status === OrderStatus.PAID || order.status === OrderStatus.PROCESSING)
                    ? await this.createRefundRequestForCancelledPaidOrder(tx, orderId, order.userId, reason)
                    : null;

            // 5. Side effect: DELIVERED → set deliveredAt atomically trong cùng tx.
            // Nếu tách ra 2 writes ngoài tx, crash giữa 2 bước khiến order DELIVERED
            // mãi có deliveredAt=null → cron auto-complete không bao giờ pick up được.
            if (toStatus === OrderStatus.DELIVERED) {
                await tx.order.update({
                    where: { id: orderId },
                    data: { deliveredAt: new Date() },
                });
            }

            // 6. Side effect: COMPLETED → confirmSold inline.
            // Lý do sync inline: COMPLETED rare (~1 lần/order, sau 7 ngày), tx ngắn OK.
            // Phase 14 có thể tách async qua consumer "order.completed" nếu volume tăng.
            if (toStatus === OrderStatus.COMPLETED) {
                // Item flash sale đã được tính vào kệ flash sale (flashSaleSold) ngay lúc mua,
                // không giữ chỗ ở kệ thường → bỏ qua, không trừ total/reserved của kệ thường.
                const sortedItems = order.items
                    .filter((item) => flashSaleCampaignIdOf(item.skuInfo) === null)
                    .sort((a, b) => a.skuId.localeCompare(b.skuId));
                for (const item of sortedItems) {
                    await this.stockService.confirmSold(tx, {
                        skuId: item.skuId,
                        qty: item.quantity,
                        orderId,
                        actorId: changedBy,
                        reason: 'order.completed',
                    });
                }
            }

            // 6. INSERT outbox event — publisher (Step 5) sẽ publish AMQP.
            // Routing key dùng dotted: order.cancelled, order.paid, ...
            // Consumer Step 7 (StockReservationConsumer) subscribe order.cancelled.
            const eventType = `order.${toStatus.toLowerCase()}`;
            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.ORDER,
                aggregateId: orderId,
                eventType,
                payload: {
                    orderId,
                    orderNumber: order.orderNumber,
                    fromStatus: order.status,
                    toStatus,
                    actorId: changedBy,
                    reason: reason ?? null,
                    items: order.items.map((i) => ({ skuId: i.skuId, qty: i.quantity })),
                    metadata: metadata ?? null,
                },
            });

            // 7. Emit in-process EventBus (Saga subscribe Step 14).
            // Lưu ý: EventBus.publish KHÔNG persist — nếu app crash giữa tx và emit,
            // EventBus event mất. Đó là OK vì Outbox (step 6) đã đảm bảo persistence.
            // EventBus chỉ là tiện ích in-process cho RxJS reactive logic.
            this.eventBus.publish(
                new OrderTransitionedEvent({
                    orderId,
                    orderNumber: order.orderNumber,
                    fromStatus: order.status,
                    toStatus,
                    changedBy,
                    reason: reason ?? null,
                    metadata: metadata ?? null,
                    occurredAt: new Date(),
                }),
            );

            this.logger.log(
                `Order transition: ${order.orderNumber} ${order.status} → ${toStatus} by ${changedBy}` +
                    (reason ? ` (${reason})` : ''),
            );

            return {
                orderId,
                fromStatus: order.status,
                toStatus,
                version: order.version + 1,
                shopId: order.shopId,
                refundRequestId,
            };
        };

        // Compose vào outer tx nếu caller cung cấp, không thì wrap own tx.
        const result = outerTx ? await exec(outerTx) : await this.prisma.$transaction(exec);

        // Audit sau khi commit: yêu cầu hoàn tự tạo, ghi người huỷ (spec SP4b §5.5).
        if (result.refundRequestId) {
            this.auditService.log({
                userId: changedBy,
                action: 'refund.requested',
                entityType: 'RefundRequest',
                entityId: result.refundRequestId,
                newValue: {
                    orderId,
                    reasonCode: RefundReasonCode.OTHER,
                    source: 'order.cancelled',
                    cancelledBy: changedBy,
                },
            });
        }

        // Side effect post-commit: invalidate stats cache cho seller — best-effort.
        // Đặt sau tx (cả outer lẫn own) để cache không bị xoá oan nếu tx rollback.
        // Nếu invalidate fail (Redis down) thì log warning rồi nuốt — cache sẽ tự
        // expire sau TTL 60s, không impact correctness của transition.
        try {
            const shop = await this.getShopOwner(result.shopId);
            if (shop) {
                await this.orderStatsService.invalidateSellerStats(shop.ownerId);
            }
        } catch (err) {
            this.logger.warn(`Stats cache invalidation failed for order ${orderId}: ${String(err)}`);
        }

        // Trả shape public như cũ (bỏ shopId — chỉ dùng nội bộ cho cache invalidate).
        return {
            orderId: result.orderId,
            fromStatus: result.fromStatus,
            toStatus: result.toStatus,
            version: result.version,
        };
    }

    /**
     * Tạo `refund_requests` PENDING cho đơn đã trả vừa bị huỷ. Bỏ qua nếu đơn đã có yêu cầu PENDING
     * (unique `(order_id, status)`), hay đơn không còn người mua. Trả id yêu cầu vừa tạo, hay null.
     */
    private async createRefundRequestForCancelledPaidOrder(
        tx: Prisma.TransactionClient,
        orderId: string,
        buyerId: string | null,
        reason: string | undefined,
    ): Promise<string | null> {
        if (!buyerId) {
            this.logger.warn(`Cancelled paid order ${orderId} has no buyer — refund request not created`);
            return null;
        }
        const existing = await tx.refundRequest.findFirst({
            where: { orderId, status: RefundRequestStatus.PENDING },
            select: { id: true },
        });
        if (existing) return null;

        const meta = await tx.order.findUnique({ where: { id: orderId }, select: { groupId: true } });
        const payment = meta?.groupId
            ? await tx.payment.findFirst({
                  where: { groupId: meta.groupId, userId: buyerId },
                  orderBy: { createdAt: 'desc' },
                  select: { id: true },
              })
            : null;

        const created = await tx.refundRequest.create({
            data: {
                orderId,
                userId: buyerId,
                reasonCode: RefundReasonCode.OTHER,
                reasonText: reason ?? 'order-cancelled',
                paymentId: payment?.id ?? null,
            },
        });
        return created.id;
    }

    // ─── Read methods (delegate sang repo) ──────────────────────────

    async getOrder(orderId: string, includeTimeline = false) {
        const order = await this.repo.findOneWithItems(orderId, includeTimeline);
        if (!order) {
            throw new NotFoundException({
                code: 'ORDER_NOT_FOUND',
                orderId,
                message: `Order ${orderId} không tồn tại`,
            });
        }
        // Phase 5.5 — enrich items với productId + productName + variant attributes
        // (cross-schema soft FK + raw SQL join, no Prisma relation).
        const skuIds = order.items.map((i) => i.skuId);
        const metaMap = await this.repo.resolveSkuMeta(skuIds);
        const itemsWithProduct = order.items.map((i) => {
            const meta = metaMap.get(i.skuId);
            return {
                ...i,
                productId: meta?.productId ?? null,
                productName: meta?.productName ?? null,
                skuAttributes: meta?.attributes ?? null,
            };
        });
        return { ...order, items: itemsWithProduct };
    }

    async getUserOrders(
        userId: string,
        params: {
            cursor?: { id: string; createdAt: Date } | null;
            limit: number;
            status?: OrderStatus;
            statuses?: OrderStatus[];
            groupId?: string;
        },
    ) {
        return this.repo.findByUserCursor(userId, params);
    }

    async getShopOrders(
        shopId: string,
        params: { cursor?: { id: string; createdAt: Date } | null; limit: number; status?: OrderStatus },
    ) {
        return this.repo.findByShopCursor(shopId, params);
    }

    /** Seller scope — list orders thuộc shop của user. Empty nếu user không có shop. */
    async getOrdersByShopOwner(
        ownerId: string,
        params: { cursor: { id: string; createdAt: Date } | null; limit: number; status?: OrderStatus },
    ) {
        return this.repo.findManyByShopOwner(ownerId, params);
    }

    async getTimeline(orderId: string) {
        // Verify order tồn tại trước (optional — tránh return empty array gây nhầm)
        const order = await this.repo.findOneWithItems(orderId);
        if (!order) {
            throw new NotFoundException({
                code: 'ORDER_NOT_FOUND',
                orderId,
                message: `Order ${orderId} không tồn tại`,
            });
        }
        return this.repo.findTimelineByOrderId(orderId);
    }

    /**
     * Load shop.ownerId — dùng cho ownership check trong controller.
     * Cache đơn giản qua method, không Redis vì shop ít thay đổi.
     */
    async getShopOwner(shopId: string): Promise<{ ownerId: string } | null> {
        return this.prisma.shop.findUnique({
            where: { id: shopId },
            select: { ownerId: true },
        });
    }

    /**
     * Buyer xác nhận đã nhận hàng — SHIPPED → DELIVERED.
     * deliveredAt được set atomically bên trong transition() khi toStatus === DELIVERED
     * để tránh gap giữa 2 writes riêng biệt.
     */
    async confirmDelivered(orderId: string, changedBy: string): Promise<{ orderId: string; deliveredAt: Date }> {
        await this.transition({
            orderId,
            toStatus: OrderStatus.DELIVERED,
            changedBy,
            reason: 'buyer-confirm-delivered',
        });

        // Đọc lại deliveredAt sau transition để trả về cho FE.
        const order = await this.prisma.order.findUniqueOrThrow({
            where: { id: orderId },
            select: { id: true, deliveredAt: true },
        });

        return { orderId: order.id, deliveredAt: order.deliveredAt! };
    }
}
