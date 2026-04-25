import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
import { Cart, CartStatus, Prisma } from 'src/generated/prisma/client';
import { CART_ERROR_CODE, CART_MESSAGE_CODE } from 'src/shared/constants/cart.constant';
import { buildCartSummary } from './cart.mapper';
import { assertCartMutable, assertCartOwnership, assertQuantityValid, assertUnderItemLimit } from './cart.policy';
import { CartSummary } from './types/cart-summary.types';

/** A Prisma transaction client — passed into helpers that need to run inside an outer tx. */
type Tx = Prisma.TransactionClient;

@Injectable()
export class CartService {
    private readonly logger = new Logger(CartService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly audit: AuditService,
    ) {}

    /**
     * Find the user's ACTIVE cart or create one if none exists.
     * Accepts an optional transaction client so it can be composed inside a larger tx
     * (e.g., addItem wraps a read + upsert + write in one atomic tx).
     */
    async getOrCreateCart(userId: string, tx?: Tx): Promise<Cart> {
        const client = tx ?? this.prisma;

        const existing = await client.cart.findFirst({
            where: { userId, status: CartStatus.ACTIVE },
        });
        if (existing) return existing;

        // No active cart — create a fresh one. expiresAt is null (user cart, no TTL).
        return client.cart.create({
            data: {
                userId,
                status: CartStatus.ACTIVE,
            },
        });
    }

    /**
     * Return the cart with items grouped by shop and pre-computed subtotals.
     * Read-only path — no transaction needed.
     */
    async getCartSummary(userId: string): Promise<CartSummary> {
        // Find-or-create pattern: first call from a user returns an empty cart instead of 404.
        // This matches Shopee/Tiki UX: "Giỏ hàng trống" is a valid state, not an error.
        const cart = await this.getOrCreateCart(userId);

        const items = await this.prisma.cartItem.findMany({
            where: { cartId: cart.id },
            // Stable UI order: oldest-added first. FE can re-sort client-side if needed.
            orderBy: [{ createdAt: 'asc' }],
        });

        return buildCartSummary(cart, items);
    }

    /**
     * Find a CartItem owned by the given user.
     * Throws 404 if not found, 403 if owned by a different user.
     * Returns both cart and item so callers can run policy checks on cart status.
     */
    private async loadOwnedItem(userId: string, itemId: string, tx?: Tx) {
        const client = tx ?? this.prisma;
        const item = await client.cartItem.findUnique({
            where: { id: itemId },
            include: { cart: true },
        });
        if (!item) {
            throw new NotFoundException({
                code: 'CART_ITEM_NOT_FOUND',
                message: `CartItem ${itemId} not found`,
            });
        }
        assertCartOwnership(item.cart, userId);
        return { item, cart: item.cart };
    }

    // --- Mutation methods go here in Bước 1.3b + 1.3c ---
    /**
     * Load SKU với validation đầy đủ: SKU active, Product không bị xóa/ẩn, Shop active.
     * Throw BadRequest với error code riêng cho từng case — FE switch-case hiển thị UI.
     */
    private async loadSkuSnapshot(skuId: string, tx: Tx) {
        const sku = await tx.productSku.findUnique({
            where: { id: skuId },
            include: {
                product: { include: { shop: true } },
                inventory: true,
            },
        });
        if (!sku) {
            throw new NotFoundException({
                code: 'SKU_NOT_FOUND',
                message: `SKU ${skuId} not found`,
            });
        }
        if (sku.status !== 1) {
            throw new BadRequestException({
                code: CART_ERROR_CODE.SKU_INACTIVE,
                message: CART_MESSAGE_CODE.SKU_INACTIVE,
            });
        }
        if (sku.product.deleted === 1 || sku.product.status !== 1) {
            throw new BadRequestException({
                code: CART_ERROR_CODE.PRODUCT_DELETED,
                message: CART_MESSAGE_CODE.PRODUCT_DELETED,
            });
        }
        if (sku.product.shop.status !== 1 || sku.product.shop.deleted === 1) {
            throw new BadRequestException({
                code: CART_ERROR_CODE.SHOP_INACTIVE,
                message: CART_MESSAGE_CODE.SHOP_INACTIVE,
            });
        }
        return sku;
    }

    /** Số lượng khả dụng = tổng kho - số đã reserved (chưa trừ kho thật). */
    private availableStock(inv: { totalStock: number; reservedStock: number } | null | undefined): number {
        if (!inv) return 0;
        return Math.max(0, inv.totalStock - inv.reservedStock);
    }

    /**
     * Add item to cart.
     * - Nếu SKU đã có trong giỏ → increment quantity với optimistic lock trên `version`.
     * - Nếu chưa có → insert mới, SNAPSHOT shopName/price/skuInfo tại thời điểm này.
     * - Toàn bộ bọc trong $transaction để atomic.
     */
    async addItem(userId: string, skuId: string, quantity: number): Promise<CartSummary> {
        assertQuantityValid(quantity);

        await this.prisma.$transaction(async (tx) => {
            const cart = await this.getOrCreateCart(userId, tx);
            assertCartMutable(cart); // Không cho mutate nếu cart ở CHECKOUT/CONVERTED/ABANDONED

            const sku = await this.loadSkuSnapshot(skuId, tx);
            const available = this.availableStock(sku.inventory);

            // Nhanh: có phải SKU này đã tồn tại trong giỏ chưa?
            // Index composite @@index([cartId, skuId]) giúp query này < 1ms
            const existingItem = await tx.cartItem.findFirst({
                where: { cartId: cart.id, skuId },
            });

            if (existingItem) {
                // ── Nhánh A: đã có, tăng quantity ──
                const newQty = existingItem.quantity + quantity;
                assertQuantityValid(newQty); // Enforce MAX_QUANTITY_PER_ITEM

                if (newQty > available) {
                    throw new ConflictException({
                        code: CART_ERROR_CODE.OUT_OF_STOCK,
                        message: CART_MESSAGE_CODE.OUT_OF_STOCK,
                        available,
                    });
                }

                // Optimistic lock: chỉ update nếu version khớp với giá trị đã đọc
                const updated = await tx.cartItem.updateMany({
                    where: { id: existingItem.id, version: existingItem.version },
                    data: { quantity: newQty, version: { increment: 1 } },
                });
                if (updated.count === 0) {
                    // Ai đó đã update item này giữa lúc mình read & write → FE retry
                    throw new ConflictException({
                        code: CART_ERROR_CODE.VERSION_CONFLICT,
                        message: CART_MESSAGE_CODE.VERSION_CONFLICT,
                    });
                }
            } else {
                // ── Nhánh B: insert mới với snapshot ──
                const count = await tx.cartItem.count({ where: { cartId: cart.id } });
                assertUnderItemLimit(count); // MAX_ITEMS_PER_CART = 100

                if (quantity > available) {
                    throw new ConflictException({
                        code: CART_ERROR_CODE.OUT_OF_STOCK,
                        message: CART_MESSAGE_CODE.OUT_OF_STOCK,
                        available,
                    });
                }

                await tx.cartItem.create({
                    data: {
                        cartId: cart.id,
                        shopId: sku.product.shopId, // Soft-link
                        shopName: sku.product.shop.name, // SNAPSHOT
                        skuId: sku.id,
                        skuInfo: sku.attributes as Prisma.InputJsonValue, // SNAPSHOT attrs
                        productImg: null, // TODO: Phase có File model link
                        price: sku.price, // SNAPSHOT giá
                        quantity,
                        isSelected: true, // Mặc định tick sẵn
                    },
                });
            }
        });

        this.audit.log({
            action: 'cart.item.added',
            entityType: 'Cart',
            entityId: (await this.getOrCreateCart(userId)).id,
            userId,
            newValue: { skuId, quantity },
        });

        return this.getCartSummary(userId);
    }

    /**
     * Update quantity of an existing CartItem.
     * - Optimistic lock: caller MUST pass `expectedVersion` from last GET /cart.
     * - Re-check stock vì stock có thể đã giảm (reservedStock tăng) kể từ lúc addItem.
     */
    async updateItemQuantity(
        userId: string,
        itemId: string,
        quantity: number,
        expectedVersion: number,
    ): Promise<CartSummary> {
        assertQuantityValid(quantity);

        await this.prisma.$transaction(async (tx) => {
            const { item, cart } = await this.loadOwnedItem(userId, itemId, tx);
            assertCartMutable(cart);

            // Re-validate stock — chỉ cần inventory, không cần full SKU snapshot
            const sku = await tx.productSku.findUnique({
                where: { id: item.skuId },
                include: { inventory: true },
            });
            if (!sku) {
                throw new NotFoundException({
                    code: 'SKU_NOT_FOUND',
                    message: `SKU ${item.skuId} not found`,
                });
            }
            const available = this.availableStock(sku.inventory);
            if (quantity > available) {
                throw new ConflictException({
                    code: CART_ERROR_CODE.OUT_OF_STOCK,
                    message: CART_MESSAGE_CODE.OUT_OF_STOCK,
                    available,
                });
            }

            // Optimistic lock check: chỉ commit nếu version chưa ai đụng
            const updated = await tx.cartItem.updateMany({
                where: { id: itemId, version: expectedVersion },
                data: { quantity, version: { increment: 1 } },
            });
            if (updated.count === 0) {
                throw new ConflictException({
                    code: CART_ERROR_CODE.VERSION_CONFLICT,
                    message: CART_MESSAGE_CODE.VERSION_CONFLICT,
                });
            }
        });

        this.audit.log({
            action: 'cart.item.quantity_updated',
            entityType: 'CartItem',
            entityId: itemId,
            userId,
            newValue: { quantity, expectedVersion },
        });

        return this.getCartSummary(userId);
    }

    /**
     * Remove 1 item khỏi cart.
     * KHÔNG cần optimistic lock — delete là idempotent operation.
     * Nếu 2 tab cùng remove: tab 1 thành công, tab 2 ăn 404 từ loadOwnedItem.
     */
    async removeItem(userId: string, itemId: string): Promise<CartSummary> {
        await this.prisma.$transaction(async (tx) => {
            const { cart } = await this.loadOwnedItem(userId, itemId, tx);
            assertCartMutable(cart);
            await tx.cartItem.delete({ where: { id: itemId } });
        });

        this.audit.log({
            action: 'cart.item.removed',
            entityType: 'CartItem',
            entityId: itemId,
            userId,
        });

        return this.getCartSummary(userId);
    }

    /**
     * Toggle checkbox isSelected của CartItem.
     * Optimistic lock để tránh 2 tab override state của nhau.
     * Không check stock — chỉ đổi UI state.
     */
    async toggleItemSelection(
        userId: string,
        itemId: string,
        isSelected: boolean,
        expectedVersion: number,
    ): Promise<CartSummary> {
        await this.prisma.$transaction(async (tx) => {
            const { cart } = await this.loadOwnedItem(userId, itemId, tx);
            assertCartMutable(cart);

            const updated = await tx.cartItem.updateMany({
                where: { id: itemId, version: expectedVersion },
                data: { isSelected, version: { increment: 1 } },
            });
            if (updated.count === 0) {
                throw new ConflictException({
                    code: CART_ERROR_CODE.VERSION_CONFLICT,
                    message: CART_MESSAGE_CODE.VERSION_CONFLICT,
                });
            }
        });

        return this.getCartSummary(userId);
    }
    /**
     * Clear toàn bộ items trong cart ACTIVE của user.
     * Dùng khi user bấm "Xóa hết" hoặc sau khi checkout thành công (Phase 6.4).
     * deleteMany rẻ hơn N lần delete — 1 round-trip duy nhất.
     */
    async clearCart(userId: string): Promise<CartSummary> {
        const cart = await this.getOrCreateCart(userId);

        await this.prisma.$transaction(async (tx) => {
            // Re-fetch cart inside tx để đảm bảo status consistent tại thời điểm mutate
            const fresh = await tx.cart.findUnique({ where: { id: cart.id } });
            if (!fresh) return; // edge case: cart bị xóa giữa chừng
            assertCartMutable(fresh);
            await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        });

        this.audit.log({
            action: 'cart.cleared',
            entityType: 'Cart',
            entityId: cart.id,
            userId,
        });

        return this.getCartSummary(userId);
    }
}
