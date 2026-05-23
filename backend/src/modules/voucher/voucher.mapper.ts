import { Coupon, VoucherWallet, CouponKind, DiscountType } from 'src/generated/prisma/client';

export interface VoucherResponseDto {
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
    campaignEndDate: string;
    createdAt: string;
}

export interface WalletEntryDto {
    id: string;
    claimedAt: string;
    usedAt: string | null;
    expiresAt: string;
    coupon: VoucherResponseDto;
}

type CouponWithRelations = Coupon & {
    campaign?: { name: string; endDate: Date };
    shop?: { id: string; name: string } | null;
};

export function toVoucherResponseDto(c: CouponWithRelations): VoucherResponseDto {
    return {
        id: c.id,
        code: c.code,
        kind: c.kind,
        type: c.type,
        discountValue: c.discountValue.toString(),
        minOrderValue: c.minOrderValue?.toString() ?? null,
        maxDiscount: c.maxDiscount?.toString() ?? null,
        usageLimit: c.usageLimit,
        usageCount: c.usageCount,
        perUserLimit: c.perUserLimit,
        isActive: c.isActive,
        shopId: c.shopId,
        shopName: c.shop?.name ?? null,
        campaignName: c.campaign?.name ?? null,
        campaignEndDate: (c.campaign?.endDate ?? new Date(0)).toISOString(),
        createdAt: c.createdAt.toISOString(),
    };
}

export function toWalletEntryDto(w: VoucherWallet & { coupon: CouponWithRelations }): WalletEntryDto {
    return {
        id: w.id,
        claimedAt: w.claimedAt.toISOString(),
        usedAt: w.usedAt?.toISOString() ?? null,
        expiresAt: w.expiresAt.toISOString(),
        coupon: toVoucherResponseDto(w.coupon),
    };
}
