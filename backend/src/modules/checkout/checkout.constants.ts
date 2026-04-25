import { Prisma } from 'src/generated/prisma/client';

/** Phí ship cố định cho dev — Phase Shipping Provider sau sẽ tính per shop/distance */
export const SHIPPING_FEE_FLAT = new Prisma.Decimal(30000);

/** Error codes domain Checkout */
export const CHECKOUT_ERROR_CODE = {
    NO_SELECTED_ITEMS: 'NO_SELECTED_ITEMS',
    CART_VALIDATION_FAILED: 'CART_VALIDATION_FAILED',
    OUT_OF_STOCK_AT_RESERVE: 'OUT_OF_STOCK_AT_RESERVE',
    IDEMPOTENCY_KEY_MISSING: 'IDEMPOTENCY_KEY_MISSING',
} as const;
