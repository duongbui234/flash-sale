import { CartStatus } from 'src/generated/prisma/client';

export const CART_POLICY = {
    /** Số CartItem tối đa trong 1 giỏ hàng */
    MAX_ITEMS_PER_CART: 100,
    /** Số lượng tối đa cho 1 SKU trong giỏ */
    MAX_QUANTITY_PER_ITEM: 99,
    /** TTL cho guest cart (tính bằng ngày) */
    GUEST_CART_TTL_DAYS: 30,
    /** Các trạng thái cart KHÔNG cho phép mutate */
    BLOCKED_MUTATION_STATUSES: [CartStatus.CHECKOUT, CartStatus.CONVERTED, CartStatus.ABANDONED] as const,
} as const;

/** Error codes chuyên biệt cho Cart domain (FE dùng để phân biệt) */
export const CART_ERROR_CODE = {
    CART_LOCKED: 'CART_LOCKED',
    ITEM_LIMIT_EXCEEDED: 'ITEM_LIMIT_EXCEEDED',
    QUANTITY_INVALID: 'QUANTITY_INVALID',
    VERSION_CONFLICT: 'CART_ITEM_VERSION_CONFLICT',
    SKU_INACTIVE: 'SKU_INACTIVE',
    PRODUCT_DELETED: 'PRODUCT_DELETED',
    SHOP_INACTIVE: 'SHOP_INACTIVE',
    OUT_OF_STOCK: 'OUT_OF_STOCK',
    ITEM_NOT_IN_CART: 'ITEM_NOT_IN_CART',
} as const;

export type CartErrorCode = (typeof CART_ERROR_CODE)[keyof typeof CART_ERROR_CODE];

export const CART_MESSAGE_CODE = {
    CART_LOCKED: 'Cart is currently locked for checkout',
    ITEM_LIMIT_EXCEEDED: 'Maximum number of items per cart reached',
    QUANTITY_INVALID: 'Quantity must be between 1 and {{limit}}',
    VERSION_CONFLICT: 'Cart item has been modified by another process',
    SKU_INACTIVE: 'SKU is currently inactive',
    PRODUCT_DELETED: 'Product is no longer available',
    SHOP_INACTIVE: 'Shop is currently inactive',
    OUT_OF_STOCK: 'Product is currently out of stock',
    ITEM_NOT_IN_CART: 'Item not found in cart',
} as const;

export type CartMessageCode = (typeof CART_MESSAGE_CODE)[keyof typeof CART_MESSAGE_CODE];
