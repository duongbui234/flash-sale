import { randomUUID } from 'crypto';
import { EventBus } from '@nestjs/cqrs';
import { v7 as uuidv7 } from 'uuid';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
import { OrderStatus, Prisma } from 'src/generated/prisma/client';

import { CartService } from '@modules/cart/cart.service';
import { CartValidationService } from '@modules/cart/cart-validation.service';
import { StockService } from '@modules/stock/stock.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { ORDER_ROUTING_KEYS } from '@modules/order/constants/order-events';
import { OrderPlacedEvent } from '@modules/order/events/order-placed.event';
import { RESERVATION_EXPIRY_QUEUE } from '@modules/jobs/jobs.constants';
import { VoucherService } from '@modules/voucher/voucher.service';

import { CheckoutDto } from './dto/checkout.dto';
import { CHECKOUT_ERROR_CODE, SHIPPING_FEE_FLAT } from './checkout.constants';
import { CheckoutResult, OrderWithItems } from './checkout.types';
import { generateOrderNumber, groupItemsByShop } from './checkout.utils';

@Injectable()
export class CheckoutService {
    private readonly logger = new Logger(CheckoutService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly audit: AuditService,
        private readonly cart: CartService,
        private readonly cartValidation: CartValidationService,
        private readonly stockService: StockService,
        private readonly outboxWriter: OutboxWriterService,
        private readonly eventBus: EventBus,
        private readonly voucher: VoucherService,
        @InjectQueue(RESERVATION_EXPIRY_QUEUE) private readonly expiryQueue: Queue,
    ) {}

    /**
     * Main entry point cho POST /checkout.
     *
     * Flow:
     *   1. Idempotency: nếu key đã có orders → return cached result
     *   2. Validate cart (re-check SKU/Stock/Shop/Product)
     *   3. Load selected items
     *   4. Group by shop
     *   5. Transaction: reserve inventory atomic + create N orders + delete cart items
     *   6. Return { groupId, orders, totalAmount }
     *
     * Phase này SKIP: coupon proportional, Payment record, OutboxEvent.
     */
    async checkout(userId: string, dto: CheckoutDto, idempotencyKey: string): Promise<CheckoutResult> {
        // ── Step 1: Idempotency check ──
        const cached = await this.findExistingByIdempotencyKey(userId, idempotencyKey);
        if (cached) {
            this.logger.log(`Idempotency hit for key=${idempotencyKey} → returning cached result`);
            return cached;
        }

        // ── Step 2: Load cart + selected items 1 LẦN — reuse cho cả validate lẫn create order ──
        // Tránh round-trip DB trùng: trước đây gọi getOrCreateCart 2 lần (1 lần trong
        // validateCart, 1 lần ở step 3 cũ). Giờ load 1 lần, pass preloaded vào validate.
        const cart = await this.cart.getOrCreateCart(userId);
        const selectedItems = await this.prisma.cartItem.findMany({
            where: { cartId: cart.id, isSelected: true },
        });
        if (selectedItems.length === 0) {
            throw new BadRequestException({
                code: CHECKOUT_ERROR_CODE.NO_SELECTED_ITEMS,
                message: 'Không có sản phẩm nào được chọn',
            });
        }

        // ── Step 3: Validate cart (re-check SKU/Stock/Shop/Product) — dùng preloaded ──
        const validation = await this.cartValidation.validateCart(userId, { cart, selectedItems });
        if (!validation.ok) {
            // 422 — request hợp lệ về syntax nhưng business rule fail
            throw new UnprocessableEntityException({
                code: CHECKOUT_ERROR_CODE.CART_VALIDATION_FAILED,
                message: 'Cart validation failed — see issues',
                validation,
            });
        }

        // ── Step 4: Group by shop ──
        const shopGroups = groupItemsByShop(selectedItems);
        const groupId = randomUUID();

        // ── Step 4.5: Voucher pre-validate (fast-fail BEFORE reserving stock) ──
        // Atomic consume xảy ra inside tx (Step 5d') — re-validate ở đó để fresh-read.
        // Pre-validate ngoài tx tránh tốn reserveStock/unreserve nếu voucher fail.
        const codes = [...(dto.couponCodes ?? []), ...(dto.couponCode ? [dto.couponCode] : [])];
        const orderInputs = shopGroups.map((g) => ({
            shopId: g.shopId,
            subTotal: g.items.reduce(
                (acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)),
                new Prisma.Decimal(0),
            ),
            shippingFee: SHIPPING_FEE_FLAT,
        }));

        const preview =
            codes.length > 0
                ? await this.voucher.validateAndCompute({
                      userId,
                      orders: orderInputs,
                      couponCodes: codes,
                      autoClaim: true,
                  })
                : null;
        if (preview && preview.blocking.length > 0) {
            throw new UnprocessableEntityException({
                code: CHECKOUT_ERROR_CODE.CART_VALIDATION_FAILED,
                message: 'Voucher không áp dụng được',
                voucherErrors: preview.blocking,
            });
        }
        const perOrderDiscount = new Map(
            (preview?.perOrder ?? []).map((p) => [p.shopId, { discount: p.discount, shippingFee: p.shippingFee }]),
        );

        // ── Step 5: Transaction ──
        const orders = await this.prisma.$transaction(async (tx) => {
            const created: OrderWithItems[] = [];

            for (const group of shopGroups) {
                // Pre-generate Order ID — cần truyền vào reserveStock TRƯỚC khi Order.create.
                // UUID v7 time-ordered → match DB DEFAULT (consistency).
                const orderId = uuidv7();

                // 5a: Reserve inventory ATOMIC qua StockService — sort skuId ASC chống deadlock.
                // Mỗi item: conditional UPDATE inventories + INSERT inventory_ledger RESERVE row.
                const sortedItems = [...group.items].sort((a, b) => a.skuId.localeCompare(b.skuId));
                for (const item of sortedItems) {
                    try {
                        await this.stockService.reserveStock(tx, {
                            skuId: item.skuId,
                            qty: item.quantity,
                            orderId,
                            actorId: userId,
                            reason: 'checkout',
                        });
                    } catch (err) {
                        // Map StockService ConflictException → CHECKOUT_ERROR_CODE để giữ
                        // backward compat API contract (Phase 6 client code không break).
                        if (err instanceof ConflictException) {
                            throw new ConflictException({
                                code: CHECKOUT_ERROR_CODE.OUT_OF_STOCK_AT_RESERVE,
                                message: 'Có sản phẩm hết hàng tại bước reserve',
                                skuId: item.skuId,
                            });
                        }
                        throw err;
                    }
                }

                // 5b: Calculate totals (Decimal arithmetic — KHÔNG Number)
                const subTotal = group.items.reduce(
                    (acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)),
                    new Prisma.Decimal(0),
                );
                // Phase 12 — per-order voucher: shippingFee có thể bị FREESHIP cấn, discount = platform pro-rata + shop voucher.
                const perO = perOrderDiscount.get(group.shopId);
                const shippingFee = perO?.shippingFee ?? SHIPPING_FEE_FLAT;
                const discount = perO?.discount ?? new Prisma.Decimal(0);
                const totalPrice = subTotal.plus(shippingFee).minus(discount);

                // 5c: Create Order + nested OrderItems với id pre-generated.
                const order = await tx.order.create({
                    data: {
                        id: orderId,
                        orderNumber: generateOrderNumber(),
                        groupId,
                        userId,
                        shopId: group.shopId,
                        shopName: group.shopName,
                        subTotal,
                        shippingFee,
                        discount,
                        totalPrice,
                        shippingAddress: dto.shippingAddress as unknown as Prisma.InputJsonValue,
                        status: OrderStatus.PENDING,
                        appliedCoupon: dto.couponCode ?? null,
                        idempotencyKey: `${userId}:${idempotencyKey}_${group.shopId}`,
                        items: {
                            createMany: {
                                data: group.items.map((i) => ({
                                    skuId: i.skuId,
                                    skuInfo: i.skuInfo as Prisma.InputJsonValue,
                                    productImg: i.productImg,
                                    price: i.price,
                                    quantity: i.quantity,
                                })),
                            },
                        },
                    },
                    include: { items: true },
                });
                created.push(order);

                // 5d: Outbox event "order.placed" — atomic với Order create.
                // Publisher (Step 5) sẽ poll + publish lên RabbitMQ → consumer downstream
                // (stock reservation, seller notification, payment trigger Phase 8) react async.
                await this.outboxWriter.writeEvent(tx, {
                    aggregateType: OUTBOX_AGGREGATE_TYPES.ORDER,
                    aggregateId: orderId,
                    eventType: ORDER_ROUTING_KEYS.PLACED,
                    payload: {
                        orderId,
                        userId,
                        shopId: group.shopId,
                        shopName: group.shopName,
                        totalPrice: totalPrice.toFixed(4),
                        currencyCode: 'VND',
                        items: group.items.map((i) => ({
                            skuId: i.skuId,
                            qty: i.quantity,
                            price: new Prisma.Decimal(i.price).toFixed(4),
                        })),
                    },
                });
            }

            // 5d': Atomic voucher consume — updates Coupon.usageCount (conditional UPDATE),
            // marks VoucherWallet usedAt, INSERTs PaymentDiscount snapshots.
            // Throws STACKING_VIOLATION / EXHAUSTED / ALREADY_USED → tx rollback nguyên đơn.
            if (codes.length > 0) {
                await this.voucher.consume(tx, {
                    userId,
                    groupId,
                    orders: orderInputs,
                    couponCodes: codes,
                });
            }

            // 5e: Remove selected items khỏi cart (giữ unselected items lại)
            await tx.cartItem.deleteMany({
                where: { cartId: cart.id, isSelected: true },
            });

            return created;
        });

        // ── Step 5.5: Emit EventBus AFTER tx commit ──
        // Quan trọng: emit SAU khi tx commit để tránh subscribe react với event mà DB
        // không persist (rollback case). Outbox đã ghi event "order.placed" inside tx
        // → đảm bảo persistent flow qua AMQP. EventBus là in-process best-effort cho Saga.
        for (const order of orders) {
            this.eventBus.publish(
                new OrderPlacedEvent({
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    groupId: order.groupId,
                    userId,
                    shopId: order.shopId,
                    shopName: order.shopName,
                    totalPrice: order.totalPrice.toFixed(4),
                    currencyCode: order.currencyCode,
                    items: order.items.map((i) => ({ skuId: i.skuId, qty: i.quantity })),
                    occurredAt: order.createdAt,
                }),
            );
        }

        // ── Step 5.6: Enqueue BullMQ delayed expiry job per order ──
        // Time-precise expiry: fire chính xác 15min sau khi Order tạo.
        // Belt-and-suspenders với Cron Step 15 (periodic scan) — 2 mechanisms chồng,
        // race winner-takes-all qua optimistic version trong transition().
        //
        // jobId = "expire:<orderId>" → natural dedup nếu re-enqueue.
        // Job processor (Step 16 ReservationExpiryProcessor) check Order.status trước
        // transition, skip nếu đã PAID/CANCELLED.
        const RESERVATION_TTL_MS = 15 * 60 * 1000 + 30 * 1000; // 30s grace period để gateway có thời gian xử lý thanh toán
        for (const order of orders) {
            await this.expiryQueue.add(
                'expire',
                { orderId: order.id },
                {
                    delay: RESERVATION_TTL_MS,
                    jobId: `expire-${order.id}`,
                },
            );
        }

        // ── Step 6: Audit (fire-and-forget, ngoài transaction) ──
        for (const order of orders) {
            this.audit.log({
                action: 'order.placed',
                entityType: 'Order',
                entityId: order.id,
                userId,
                newValue: { orderNumber: order.orderNumber, totalPrice: order.totalPrice.toFixed(4) },
            });
        }

        // ── Step 7: Aggregate result ──
        const totalAmount = orders.reduce((acc, o) => acc.plus(o.totalPrice), new Prisma.Decimal(0)).toFixed(4);

        return { groupId, orders, totalAmount };
    }

    /**
     * Tìm orders đã tạo từ idempotency key cũ (replay sau retry) của CHÍNH user này.
     * Multi-shop: orders có key `${userId}:${idempotencyKey}_{shopId}` → query qua startsWith.
     * Đơn tạo trước khi key gắn userId (dạng cũ `${idempotencyKey}_{shopId}`) không còn được
     * trả lại theo key: chấp nhận (spec SP4b §5.1).
     */
    private async findExistingByIdempotencyKey(userId: string, idempotencyKey: string): Promise<CheckoutResult | null> {
        const prefix = `${userId}:${idempotencyKey}_`;
        const candidates = await this.prisma.order.findMany({
            where: { idempotencyKey: { startsWith: prefix } },
            include: { items: true },
        });
        // Prisma dịch startsWith thành LIKE mà không thoát `%`/`_` trong key, và so tiền tố thôi cũng
        // để key `a` khớp đơn của key `a_x` (`u:a_x_<shop>` bắt đầu bằng `u:a_`) ⇒ so khớp đúng cả chuỗi.
        const orders = candidates.filter((o) => o.idempotencyKey === `${prefix}${o.shopId}`);
        if (orders.length === 0) return null;

        const groupId = orders[0].groupId;
        if (!groupId) {
            // Sanity: idempotent orders must have groupId
            this.logger.warn(`Idempotent orders missing groupId for key=${idempotencyKey}`);
            return null;
        }

        const totalAmount = orders.reduce((acc, o) => acc.plus(o.totalPrice), new Prisma.Decimal(0)).toFixed(4);

        return { groupId, orders, totalAmount };
    }
}
