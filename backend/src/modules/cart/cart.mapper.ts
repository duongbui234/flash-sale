import { Cart, CartItem, Prisma } from 'src/generated/prisma/client';
import { CartItemView, CartShopGroup, CartSummary } from './types/cart-summary.types';

type CartItemWithShop = Pick<
    CartItem,
    | 'id'
    | 'cartId'
    | 'shopId'
    | 'shopName'
    | 'skuId'
    | 'skuInfo'
    | 'productImg'
    | 'price'
    | 'quantity'
    | 'isSelected'
    | 'version'
>;

/** Format Decimal to fixed 4 decimals string — consistent precision across the API surface. */
function toMoneyString(d: Prisma.Decimal): string {
    return d.toFixed(4);
}

function toItemView(item: CartItemWithShop): CartItemView {
    const price = new Prisma.Decimal(item.price);
    const lineTotal = price.mul(item.quantity);

    return {
        id: item.id,
        skuId: item.skuId,
        quantity: item.quantity,
        price: toMoneyString(price),
        lineTotal: toMoneyString(lineTotal),
        isSelected: item.isSelected,
        version: item.version,
        productImg: item.productImg,
        skuInfo: item.skuInfo,
    };
}

/**
 * Group items by shop, compute subtotals. Preserves item order by createdAt
 * if caller already ordered the input — mapper does NOT re-sort.
 */
export function buildCartSummary(cart: Cart, items: CartItemWithShop[]): CartSummary {
    const byShop = new Map<string, CartShopGroup>();
    let totalItemCount = 0;
    let selectedItemCount = 0;
    let selectedSubtotal = new Prisma.Decimal(0);

    for (const item of items) {
        const view = toItemView(item);
        totalItemCount += 1;

        // Get or create shop group (preserve first-seen order for stable UI)
        let group = byShop.get(item.shopId);
        if (!group) {
            group = {
                shopId: item.shopId,
                shopName: item.shopName,
                items: [],
                subtotal: '0.0000',
                selectedSubtotal: '0.0000',
                selectedItemCount: 0,
            };
            byShop.set(item.shopId, group);
        }

        group.items.push(view);

        // Aggregate shop-level totals using Decimal (never float!)
        const lineTotal = new Prisma.Decimal(item.price).mul(item.quantity);
        group.subtotal = new Prisma.Decimal(group.subtotal).plus(lineTotal).toFixed(4);

        if (item.isSelected) {
            selectedItemCount += 1;
            selectedSubtotal = selectedSubtotal.plus(lineTotal);
            group.selectedItemCount += 1;
            group.selectedSubtotal = new Prisma.Decimal(group.selectedSubtotal).plus(lineTotal).toFixed(4);
        }
    }

    return {
        cartId: cart.id,
        status: cart.status,
        shops: Array.from(byShop.values()),
        totalItemCount,
        selectedItemCount,
        selectedSubtotal: toMoneyString(selectedSubtotal),
        updatedAt: cart.updatedAt.toISOString(),
    };
}
