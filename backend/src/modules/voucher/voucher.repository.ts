import { Injectable } from '@nestjs/common';
import { Prisma, CouponKind } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class VoucherRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Used by Voucher Hub — public list of currently-claimable platform vouchers. */
    findActivePublic(params: { kind?: CouponKind; shopId?: string | null; cursor?: string; limit: number }) {
        const where: Prisma.CouponWhereInput = {
            isActive: true,
            deleted: 0,
            campaign: { isActive: true, startDate: { lte: new Date() }, endDate: { gte: new Date() } },
        };
        if (params.kind) where.kind = params.kind;
        if (params.shopId !== undefined) where.shopId = params.shopId;

        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: { campaign: { select: { name: true, endDate: true } } },
        });
    }

    findByCode(code: string) {
        return this.prisma.coupon.findUnique({
            where: { code },
            include: { campaign: true, shop: { select: { id: true, name: true } } },
        });
    }

    findById(id: string) {
        return this.prisma.coupon.findUnique({
            where: { id },
            include: { campaign: true, shop: { select: { id: true, name: true, ownerId: true } } },
        });
    }

    /** List wallet entries for a user. status filter handled in service via boolean flags. */
    listWallet(params: {
        userId: string;
        cursor?: string;
        limit: number;
        usable?: boolean;
        used?: boolean;
        expired?: boolean;
    }) {
        const now = new Date();
        const where: Prisma.VoucherWalletWhereInput = { userId: params.userId };

        if (params.usable) {
            where.usedAt = null;
            where.expiresAt = { gt: now };
        } else if (params.used) {
            where.usedAt = { not: null };
        } else if (params.expired) {
            where.usedAt = null;
            where.expiresAt = { lte: now };
        }

        return this.prisma.voucherWallet.findMany({
            where,
            orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: {
                coupon: {
                    include: {
                        campaign: { select: { name: true, endDate: true } },
                        shop: { select: { id: true, name: true } },
                    },
                },
            },
        });
    }

    findWalletEntry(userId: string, couponId: string) {
        return this.prisma.voucherWallet.findUnique({
            where: { userId_couponId: { userId, couponId } },
        });
    }

    /** List shop's own active vouchers — used by /dashboard/vouchers + /shops/:slug/vouchers. */
    findByShop(shopId: string, params: { cursor?: string; limit: number; includeInactive: boolean }) {
        const where: Prisma.CouponWhereInput = { shopId, deleted: 0 };
        if (!params.includeInactive) where.isActive = true;
        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
        });
    }

    /** Admin list — all coupons + filters. */
    findAllAdmin(params: {
        kind?: CouponKind;
        shopId?: string | null;
        isActive?: boolean;
        campaignId?: string;
        cursor?: string;
        limit: number;
    }) {
        const where: Prisma.CouponWhereInput = { deleted: 0 };
        if (params.kind) where.kind = params.kind;
        if (params.shopId !== undefined) where.shopId = params.shopId;
        if (params.isActive !== undefined) where.isActive = params.isActive;
        if (params.campaignId) where.campaignId = params.campaignId;
        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: { campaign: { select: { name: true } }, shop: { select: { id: true, name: true } } },
        });
    }

    auditUsage(couponId: string) {
        return this.prisma.paymentDiscount.findMany({
            where: { couponId },
            orderBy: { createdAt: 'desc' },
            take: 100,
        });
    }
}
