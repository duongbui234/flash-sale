import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { Prisma } from 'src/generated/prisma/client';
import { CART_MESSAGE_CODE } from 'src/shared/constants/cart.constant';
import { CartService } from './cart.service';
import {
    CartValidationIssueKind,
    IssueSeverity,
    ValidationIssue,
    ValidationResult,
} from './types/cart-validation.types';

/**
 * Validation service for selected cart items.
 * Read-only: no mutation, no transaction.
 * Use case: POST /checkout handler calls `validateCart()` BEFORE proceeding,
 * and FE có thể preview qua endpoint /cart/validate để show warnings.
 */
@Injectable()
export class CartValidationService {
    private readonly logger = new Logger(CartValidationService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly cartService: CartService,
    ) {}

    async validateCart(
        userId: string,
        preloaded?: {
            cart: { id: string };
            selectedItems: Array<{ id: string; skuId: string; quantity: number; price: Prisma.Decimal }>;
        },
    ): Promise<ValidationResult> {
        // Cho phép caller (vd CheckoutService) preload cart + items để tránh round-trip trùng.
        // Nếu không preload, fallback load từ DB như cũ — backward compat với cart preview endpoint.
        const cart = preloaded?.cart ?? (await this.cartService.getOrCreateCart(userId));

        // Chỉ validate items đã tick — user đã "bỏ tick" những cái không muốn mua
        const selectedItems =
            preloaded?.selectedItems ??
            (await this.prisma.cartItem.findMany({
                where: { cartId: cart.id, isSelected: true },
            }));

        if (selectedItems.length === 0) {
            // Không có gì để checkout — trả ok=false nhưng không issue cụ thể
            return {
                ok: false,
                blocking: [
                    {
                        itemId: '',
                        skuId: '',
                        kind: 'SKU_INACTIVE',
                        severity: 'BLOCKING',
                        message: 'Không có sản phẩm nào được chọn để thanh toán',
                    },
                ],
                warnings: [],
                latestPrices: {},
            };
        }

        // ── BATCH QUERY: 1 call lấy tất cả SKU + Product + Shop + Inventory ──
        const skuIds = [...new Set(selectedItems.map((i) => i.skuId))];
        const skus = await this.prisma.productSku.findMany({
            where: { id: { in: skuIds } },
            include: {
                product: { include: { shop: true } },
                inventory: true,
            },
        });
        const skuMap = new Map(skus.map((s) => [s.id, s]));

        const blocking: ValidationIssue[] = [];
        const warnings: ValidationIssue[] = [];
        const latestPrices: Record<string, string> = {};

        for (const item of selectedItems) {
            const sku = skuMap.get(item.skuId);

            // Case 1: SKU biến mất khỏi DB (bị admin force-delete)
            if (!sku) {
                blocking.push(this.buildIssue(item.id, item.skuId, 'SKU_INACTIVE', 'BLOCKING'));
                continue;
            }

            // Snapshot giá mới nhất để FE refresh UI
            latestPrices[item.id] = sku.price.toFixed(4);

            // Case 2: SKU inactive
            if (sku.status !== 1) {
                blocking.push(this.buildIssue(item.id, item.skuId, 'SKU_INACTIVE', 'BLOCKING'));
                continue;
            }

            // Case 3: Product deleted hoặc inactive
            if (sku.product.deleted === 1 || sku.product.status !== 1) {
                blocking.push(this.buildIssue(item.id, item.skuId, 'PRODUCT_DELETED', 'BLOCKING'));
                continue;
            }

            // Case 4: Shop inactive hoặc bị ban
            if (sku.product.shop.status !== 1 || sku.product.shop.deleted === 1) {
                blocking.push(this.buildIssue(item.id, item.skuId, 'SHOP_INACTIVE', 'BLOCKING'));
                continue;
            }

            // Case 5: Stock
            const available = this.calcAvailable(sku.inventory);
            if (available === 0) {
                blocking.push(this.buildIssue(item.id, item.skuId, 'OUT_OF_STOCK', 'BLOCKING'));
                continue;
            }
            if (item.quantity > available) {
                blocking.push(
                    this.buildIssue(item.id, item.skuId, 'QUANTITY_EXCEEDS_STOCK', 'BLOCKING', {
                        requested: item.quantity,
                        available,
                    }),
                );
                continue;
            }

            // Case 6: Price change (snapshot vs current) — chỉ WARNING, không BLOCKING
            const snapshotPrice = new Prisma.Decimal(item.price);
            const currentPrice = sku.price;
            if (!snapshotPrice.eq(currentPrice)) {
                const kind: CartValidationIssueKind = currentPrice.gt(snapshotPrice)
                    ? 'PRICE_INCREASED'
                    : 'PRICE_DECREASED';
                warnings.push(
                    this.buildIssue(item.id, item.skuId, kind, 'WARNING', {
                        oldPrice: snapshotPrice.toFixed(4),
                        newPrice: currentPrice.toFixed(4),
                    }),
                );
                // KHÔNG `continue` — price change không chặn checkout
            }
        }

        return {
            ok: blocking.length === 0,
            blocking,
            warnings,
            latestPrices,
        };
    }

    /** Factory cho ValidationIssue — centralize message lookup */
    private buildIssue(
        itemId: string,
        skuId: string,
        kind: CartValidationIssueKind,
        severity: IssueSeverity,
        details?: Record<string, string | number | boolean>,
    ): ValidationIssue {
        return {
            itemId,
            skuId,
            kind,
            severity,
            message: this.messageFor(kind),
            details,
        };
    }

    private messageFor(kind: CartValidationIssueKind): string {
        switch (kind) {
            case 'SKU_INACTIVE':
                return CART_MESSAGE_CODE.SKU_INACTIVE;
            case 'PRODUCT_DELETED':
                return CART_MESSAGE_CODE.PRODUCT_DELETED;
            case 'SHOP_INACTIVE':
                return CART_MESSAGE_CODE.SHOP_INACTIVE;
            case 'OUT_OF_STOCK':
                return CART_MESSAGE_CODE.OUT_OF_STOCK;
            case 'QUANTITY_EXCEEDS_STOCK':
                return 'Số lượng yêu cầu vượt quá tồn kho';
            case 'PRICE_INCREASED':
                return 'Giá đã tăng so với lúc thêm vào giỏ';
            case 'PRICE_DECREASED':
                return 'Giá đã giảm so với lúc thêm vào giỏ';
        }
    }

    private calcAvailable(inv: { totalStock: number; reservedStock: number } | null | undefined): number {
        if (!inv) return 0;
        return Math.max(0, inv.totalStock - inv.reservedStock);
    }
}
