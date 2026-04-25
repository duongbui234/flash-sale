import { randomUUID } from 'crypto';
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
        const cached = await this.findExistingByIdempotencyKey(idempotencyKey);
        if (cached) {
            this.logger.log(`Idempotency hit for key=${idempotencyKey} → returning cached result`);
            return cached;
        }

        // ── Step 2: Validate cart ──
        const validation = await this.cartValidation.validateCart(userId);
        if (!validation.ok) {
            // 422 — request hợp lệ về syntax nhưng business rule fail
            throw new UnprocessableEntityException({
                code: CHECKOUT_ERROR_CODE.CART_VALIDATION_FAILED,
                message: 'Cart validation failed — see issues',
                validation,
            });
        }

        // ── Step 3: Load selected items ──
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

        // ── Step 4: Group by shop ──
        const shopGroups = groupItemsByShop(selectedItems);
        const groupId = randomUUID();

        // ── Step 5: Transaction ──
        const orders = await this.prisma.$transaction(async (tx) => {
            const created: OrderWithItems[] = [];

            for (const group of shopGroups) {
                // 5a: Reserve inventory atomically PER ITEM (raw SQL — Prisma updateMany không support compare 2 columns)
                for (const item of group.items) {
                    const affected = await tx.$executeRaw`
                        UPDATE catalog.inventories
                        SET reserved_stock = reserved_stock + ${item.quantity}
                        WHERE sku_id = ${item.skuId}
                        AND total_stock >= reserved_stock + ${item.quantity}
                    `;
                    if (affected === 0) {
                        throw new ConflictException({
                            code: CHECKOUT_ERROR_CODE.OUT_OF_STOCK_AT_RESERVE,
                            message: 'Có sản phẩm hết hàng tại bước reserve',
                            skuId: item.skuId,
                        });
                    }
                }

                // 5b: Calculate totals (Decimal arithmetic — KHÔNG Number)
                const subTotal = group.items.reduce(
                    (acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)),
                    new Prisma.Decimal(0),
                );
                const shippingFee = SHIPPING_FEE_FLAT;
                const discount = new Prisma.Decimal(0); // Skip coupon proportional this phase
                const totalPrice = subTotal.plus(shippingFee).minus(discount);

                // 5c: Create Order + nested OrderItems
                const order = await tx.order.create({
                    data: {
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
                        // Suffix _shopId vì Order.idempotencyKey là @unique → mỗi shop cần key riêng
                        idempotencyKey: `${idempotencyKey}_${group.shopId}`,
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
            }

            // 5d: Remove selected items khỏi cart (giữ unselected items lại)
            await tx.cartItem.deleteMany({
                where: { cartId: cart.id, isSelected: true },
            });

            return created;
        });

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
     * Tìm orders đã tạo từ idempotency key cũ (replay sau retry).
     * Multi-shop: orders có key `${idempotencyKey}_{shopId}` → query qua startsWith.
     */
    private async findExistingByIdempotencyKey(idempotencyKey: string): Promise<CheckoutResult | null> {
        const orders = await this.prisma.order.findMany({
            where: { idempotencyKey: { startsWith: `${idempotencyKey}_` } },
            include: { items: true },
        });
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
