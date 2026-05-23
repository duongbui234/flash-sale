// Khớp shape BE trả về từ VoucherResponseDto / WalletEntryDto (voucher.mapper.ts).
// Decimal field từ Prisma → BE stringify → FE giữ nguyên string để không mất precision.

export type CouponKind = 'DISCOUNT' | 'SHIPPING';
export type DiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT';

export interface Voucher {
    id: string;
    code: string;
    kind: CouponKind;
    type: DiscountType;
    discountValue: string;
    minOrderValue: string | null;
    maxDiscount: string | null;
    usageLimit: number;
    usageCount: number;
    perUserLimit: number;
    isActive: boolean;
    shopId: string | null;
    shopName: string | null;
    campaignName: string | null;
    campaignEndDate: string; // ISO
    createdAt: string; // ISO
}

export interface WalletEntry {
    id: string;
    claimedAt: string; // ISO
    usedAt: string | null; // ISO
    expiresAt: string; // ISO
    coupon: Voucher;
}

export interface PaginatedResult<T> {
    items: T[];
    nextCursor: string | null;
}

// Response của /checkout/preview-discount — BE trả tổng hợp breakdown + blocking/warnings.
export interface PreviewDiscountResult {
    perOrder: Array<{ shopId: string; discount: string; shippingFee: string }>;
    breakdown: {
        platform: string;
        shop: Record<string, string>;
        shipping: string;
    };
    totalDiscount: string;
    finalAmount: string;
    warnings: string[];
    blocking: string[];
}

export type WalletStatus = 'usable' | 'used' | 'expired';
