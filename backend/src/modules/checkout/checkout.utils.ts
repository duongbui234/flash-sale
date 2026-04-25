import { randomBytes } from 'crypto';
import { CartItem } from 'src/generated/prisma/client';

/** Order number human-readable: ORD-20260425-A3F2C1 */
export function generateOrderNumber(): string {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, ''); // YYYYMMDD
    const random = randomBytes(3).toString('hex').toUpperCase(); // 6 hex chars
    return `ORD-${date}-${random}`;
}

/** Group cart items by shopId. Preserves shopName from snapshot. */
export interface ShopGroup {
    shopId: string;
    shopName: string;
    items: CartItem[];
}

export function groupItemsByShop(items: CartItem[]): ShopGroup[] {
    const map = new Map<string, ShopGroup>();
    for (const item of items) {
        let group = map.get(item.shopId);
        if (!group) {
            group = { shopId: item.shopId, shopName: item.shopName ?? '', items: [] };
            map.set(item.shopId, group);
        }
        group.items.push(item);
    }
    return Array.from(map.values());
}
