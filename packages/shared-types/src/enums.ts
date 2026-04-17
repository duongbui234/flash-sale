/**
 * Shared enums mirroring Prisma enums in backend/prisma/models/.
 * Use `as const` pattern so values are frozen and produce union types.
 *
 * Source of truth: PostgreSQL schema (backend/prisma/models/).
 * When Prisma enum changes, update here too.
 */

export const Role = {
    ADMIN: 'ADMIN',
    SELLER: 'SELLER',
    USER: 'USER',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const ApplicationStatus = {
    PENDING: 'PENDING',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED',
} as const;
export type ApplicationStatus = (typeof ApplicationStatus)[keyof typeof ApplicationStatus];

export const CartStatus = {
    ACTIVE: 'ACTIVE',
    CONVERTED: 'CONVERTED',
    CHECKOUT: 'CHECKOUT',
    ABANDONED: 'ABANDONED',
} as const;
export type CartStatus = (typeof CartStatus)[keyof typeof CartStatus];

export const OrderStatus = {
    PENDING: 'PENDING',
    PAID: 'PAID',
    PROCESSING: 'PROCESSING',
    SHIPPED: 'SHIPPED',
    DELIVERED: 'DELIVERED',
    CANCELLED: 'CANCELLED',
    REFUNDED: 'REFUNDED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const DiscountType = {
    PERCENTAGE: 'PERCENTAGE',
    FIXED_AMOUNT: 'FIXED_AMOUNT',
} as const;
export type DiscountType = (typeof DiscountType)[keyof typeof DiscountType];

export const FileStatus = {
    PENDING: 'PENDING',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
} as const;
export type FileStatus = (typeof FileStatus)[keyof typeof FileStatus];

/**
 * PaymentStatus — planned for Phase 8 (payment integration).
 * Added here to share across frontend/backend once Payment model lands.
 */
export const PaymentStatus = {
    PENDING: 'PENDING',
    PROCESSING: 'PROCESSING',
    SUCCEEDED: 'SUCCEEDED',
    FAILED: 'FAILED',
    REFUNDED: 'REFUNDED',
    CANCELLED: 'CANCELLED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];
