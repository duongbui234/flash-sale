import {
    BadRequestException,
    ConflictException,
    GoneException,
    Injectable,
    NotFoundException,
    Logger,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { CouponKind, Prisma } from 'src/generated/prisma/client';
import { VoucherRepository } from './voucher.repository';
import { DiscountCalculator } from './discount-calculator';
import { VOUCHER_ERROR_CODE, WALLET_EXPIRY_DAYS } from './constants/voucher-errors';
import { toVoucherResponseDto, toWalletEntryDto } from './voucher.mapper';

/**
 * Voucher FIXED_AMOUNT: discountValue là tiền nên phải là số nguyên đồng (QĐ4b-16).
 * PERCENTAGE giữ nhận số lẻ (12.5%); tiền giảm ra đồng chẵn nhờ DiscountCalculator làm tròn xuống.
 * Kiểm ở service vì luật phụ thuộc trường `type` (DTO chỉ kiểm từng trường).
 */
function assertFixedAmountIsInteger(dto: { type: string; discountValue: string }): void {
    if (dto.type === 'FIXED_AMOUNT' && !/^\d+$/.test(dto.discountValue)) {
        throw new BadRequestException({
            code: VOUCHER_ERROR_CODE.AMOUNT_NOT_INTEGER,
            message: 'discountValue phải là số nguyên đồng khi type = FIXED_AMOUNT',
        });
    }
}

@Injectable()
export class VoucherService {
    private readonly logger = new Logger(VoucherService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly repo: VoucherRepository,
        private readonly calculator: DiscountCalculator,
    ) {}

    async listPublic(params: { kind?: CouponKind; shopId?: string | null; cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findActivePublic({ ...params, limit });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map(toVoucherResponseDto),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async getByCode(code: string) {
        const c = await this.repo.findByCode(code);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND, message: 'Voucher không tồn tại' });
        }
        return toVoucherResponseDto(c);
    }

    async listMy(userId: string, params: { status?: 'usable' | 'used' | 'expired'; cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.listWallet({
            userId,
            cursor: params.cursor,
            limit,
            usable: params.status === 'usable',
            used: params.status === 'used',
            expired: params.status === 'expired',
        });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map(toWalletEntryDto),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async listShopVouchers(shopId: string, params: { cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findByShop(shopId, { ...params, limit, includeInactive: false });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    /**
     * Claim voucher into wallet. Idempotent — duplicate claim returns 409.
     * Auto-called by validateAndCompute when buyer enters code first time (Task 6).
     */
    async claim(userId: string, code: string) {
        const c = await this.repo.findByCode(code);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND, message: 'Voucher không tồn tại' });
        }
        if (!c.isActive) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.INACTIVE, message: 'Voucher đã bị tắt' });
        }
        const now = new Date();
        if (c.campaign.endDate <= now || c.campaign.startDate > now || !c.campaign.isActive) {
            throw new GoneException({ code: VOUCHER_ERROR_CODE.EXPIRED, message: 'Voucher hết hạn hoặc chưa bắt đầu' });
        }
        if (c.usageLimit > 0 && c.usageCount >= c.usageLimit) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EXHAUSTED, message: 'Voucher đã hết lượt' });
        }

        const existing = await this.repo.findWalletEntry(userId, c.id);
        if (existing) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.ALREADY_CLAIMED,
                message: 'Voucher đã có trong ví',
            });
        }

        const expiresAt = new Date(
            Math.min(c.campaign.endDate.getTime(), now.getTime() + WALLET_EXPIRY_DAYS * 86_400_000),
        );

        const entry = await this.prisma.voucherWallet.create({
            data: { userId, couponId: c.id, expiresAt },
            include: { coupon: { include: { campaign: true, shop: { select: { id: true, name: true } } } } },
        });

        return toWalletEntryDto(entry);
    }

    async validateAndCompute(params: {
        userId: string;
        orders: { shopId: string; subTotal: Prisma.Decimal; shippingFee: Prisma.Decimal }[];
        couponCodes: string[];
        autoClaim: boolean;
    }) {
        const codes = Array.from(new Set(params.couponCodes.filter(Boolean)));
        if (codes.length === 0) {
            return this.calculator.apply({ orders: params.orders });
        }

        // Resolve each code → coupon snapshot
        const coupons = await Promise.all(codes.map((code) => this.repo.findByCode(code)));
        const blocking: string[] = [];
        const platformCoupons: NonNullable<(typeof coupons)[number]>[] = [];
        const shopCoupons = new Map<string, NonNullable<(typeof coupons)[number]>>();
        const shippingCoupons: NonNullable<(typeof coupons)[number]>[] = [];

        for (let i = 0; i < codes.length; i++) {
            const c = coupons[i];
            const code = codes[i];
            if (!c || c.deleted !== 0) {
                blocking.push(`Voucher ${code} không tồn tại`);
                continue;
            }
            const elig = this.checkEligibility(c);
            if (elig) {
                blocking.push(`${code}: ${elig}`);
                continue;
            }

            // Wallet check (auto-claim if requested)
            const wallet = await this.repo.findWalletEntry(params.userId, c.id);
            if (!wallet) {
                if (params.autoClaim) {
                    try {
                        await this.claim(params.userId, code);
                    } catch {
                        blocking.push(`${code}: không claim được`);
                        continue;
                    }
                } else {
                    blocking.push(`Voucher ${code} chưa có trong ví`);
                    continue;
                }
            } else if (wallet.usedAt) {
                blocking.push(`Voucher ${code} đã sử dụng`);
                continue;
            } else if (wallet.expiresAt <= new Date()) {
                blocking.push(`Voucher ${code} đã hết hạn`);
                continue;
            }

            // Classify into slot
            if (c.kind === 'SHIPPING') {
                shippingCoupons.push(c);
            } else if (c.shopId) {
                if (shopCoupons.has(c.shopId)) {
                    blocking.push(`Mỗi shop chỉ được 1 voucher (${code} bị bỏ)`);
                    continue;
                }
                if (!params.orders.find((o) => o.shopId === c.shopId)) {
                    blocking.push(`Voucher ${code}: shop không có trong đơn`);
                    continue;
                }
                shopCoupons.set(c.shopId, c);
            } else {
                platformCoupons.push(c);
            }
        }

        if (platformCoupons.length > 1) blocking.push('Chỉ chọn 1 voucher platform');
        if (shippingCoupons.length > 1) blocking.push('Chỉ chọn 1 voucher ship');

        const result = this.calculator.apply({
            orders: params.orders,
            platformCoupon: platformCoupons[0] ? this.toSnapshot(platformCoupons[0]) : undefined,
            shopCoupons: new Map(Array.from(shopCoupons.entries()).map(([k, v]) => [k, this.toSnapshot(v)])),
            shippingCoupon: shippingCoupons[0] ? this.toSnapshot(shippingCoupons[0]) : undefined,
        });
        result.blocking.push(...blocking);
        return result;
    }

    private checkEligibility(c: NonNullable<Awaited<ReturnType<VoucherRepository['findByCode']>>>): string | null {
        if (!c.isActive) return 'Voucher đã bị tắt';
        const now = new Date();
        if (!c.campaign.isActive || c.campaign.endDate <= now || c.campaign.startDate > now) {
            return 'Voucher hết hạn hoặc chưa bắt đầu';
        }
        if (c.usageLimit > 0 && c.usageCount >= c.usageLimit) {
            return 'Voucher đã hết lượt';
        }
        return null;
    }

    private toSnapshot(c: NonNullable<Awaited<ReturnType<VoucherRepository['findByCode']>>>) {
        return {
            id: c.id,
            code: c.code,
            kind: c.kind,
            type: c.type,
            discountValue: c.discountValue,
            shopId: c.shopId,
            minOrderValue: c.minOrderValue,
            maxDiscount: c.maxDiscount,
        };
    }

    /**
     * Consume vouchers atomically inside the caller's transaction.
     * MUST be called inside `prisma.$transaction(async (tx) => { ... })` — pass tx.
     *
     * Returns the same shape as validateAndCompute (caller uses for distribution).
     * Throws VoucherExhausted / VoucherAlreadyUsed → rolls back tx.
     */
    async consume(
        tx: Prisma.TransactionClient,
        params: {
            userId: string;
            groupId: string;
            orders: { shopId: string; subTotal: Prisma.Decimal; shippingFee: Prisma.Decimal }[];
            couponCodes: string[];
        },
    ) {
        // Re-validate (don't trust caller — must read fresh) — inside tx for consistency
        const computed = await this.validateAndCompute({
            userId: params.userId,
            orders: params.orders,
            couponCodes: params.couponCodes,
            autoClaim: true,
        });

        if (computed.blocking.length > 0) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.STACKING_VIOLATION,
                message: computed.blocking.join('; '),
            });
        }

        // Resolve coupon IDs from codes (re-fetch inside tx to get fresh version)
        const couponsByCode = new Map<
            string,
            { id: string; version: number; kind: CouponKind; shopId: string | null }
        >();
        for (const code of params.couponCodes) {
            const c = await tx.coupon.findUnique({
                where: { code },
                select: { id: true, version: true, kind: true, shopId: true },
            });
            if (c) couponsByCode.set(code, c);
        }

        // Atomic conditional UPDATE per coupon
        for (const code of params.couponCodes) {
            const c = couponsByCode.get(code);
            if (!c) continue;
            const updated = await tx.$executeRaw`
                UPDATE marketing.coupons
                SET usage_count = usage_count + 1, version = version + 1
                WHERE id = ${c.id}::uuid
                  AND (usage_limit = 0 OR usage_count < usage_limit)
                  AND version = ${c.version}
                  AND is_active = true
                  AND deleted = 0`;
            if (updated === 0) {
                throw new ConflictException({
                    code: VOUCHER_ERROR_CODE.EXHAUSTED,
                    message: `Voucher ${code} đã hết lượt hoặc bị tắt`,
                });
            }
        }

        // Mark wallet entries used
        for (const code of params.couponCodes) {
            const c = couponsByCode.get(code);
            if (!c) continue;
            const r = await tx.voucherWallet.updateMany({
                where: { userId: params.userId, couponId: c.id, usedAt: null },
                data: { usedAt: new Date(), orderGroupId: params.groupId },
            });
            if (r.count === 0) {
                throw new ConflictException({
                    code: VOUCHER_ERROR_CODE.ALREADY_USED,
                    message: `Voucher ${code} đã dùng`,
                });
            }
        }

        // INSERT PaymentDiscount snapshots
        const snapshots: Prisma.PaymentDiscountCreateManyInput[] = [];
        if (computed.breakdown.platform.gt(0)) {
            const platformCode = params.couponCodes.find((code) => {
                const c = couponsByCode.get(code);
                return c && c.kind === 'DISCOUNT' && !c.shopId;
            });
            if (platformCode) {
                const c = couponsByCode.get(platformCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: platformCode,
                    couponKind: 'DISCOUNT',
                    shopId: null,
                    discountAmount: computed.breakdown.platform,
                });
            }
        }
        for (const [shopId, amt] of computed.breakdown.shop.entries()) {
            const shopCode = params.couponCodes.find((code) => {
                const c = couponsByCode.get(code);
                return c && c.kind === 'DISCOUNT' && c.shopId === shopId;
            });
            if (shopCode) {
                const c = couponsByCode.get(shopCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: shopCode,
                    couponKind: 'DISCOUNT',
                    shopId,
                    discountAmount: amt,
                });
            }
        }
        if (computed.breakdown.shipping.gt(0)) {
            const shipCode = params.couponCodes.find((code) => couponsByCode.get(code)?.kind === 'SHIPPING');
            if (shipCode) {
                const c = couponsByCode.get(shipCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: shipCode,
                    couponKind: 'SHIPPING',
                    shopId: null,
                    discountAmount: computed.breakdown.shipping,
                });
            }
        }

        if (snapshots.length > 0) {
            await tx.paymentDiscount.createMany({ data: snapshots });
        }

        return computed;
    }

    /**
     * Release vouchers used in a payment group on full refund.
     * MUST be called inside the refund tx — pass tx.
     */
    async release(tx: Prisma.TransactionClient, params: { groupId: string; userId: string }) {
        const pds = await tx.paymentDiscount.findMany({ where: { groupId: params.groupId } });
        for (const pd of pds) {
            await tx.coupon.update({
                where: { id: pd.couponId },
                data: { usageCount: { decrement: 1 } },
            });
            await tx.voucherWallet.updateMany({
                where: { userId: params.userId, couponId: pd.couponId },
                data: { usedAt: null, orderGroupId: null },
            });
        }
        this.logger.log(`released ${pds.length} voucher(s) for group ${params.groupId}`);
    }

    async createSellerVoucher(
        userId: string,
        ownedShopId: string,
        dto: import('./dto/create-seller-voucher.dto').CreateSellerVoucherDto,
    ) {
        assertFixedAmountIsInteger(dto);
        // 1. Create campaign owned by shop (single-coupon campaign for MVP)
        const campaign = await this.prisma.campaign.create({
            data: {
                name: dto.campaignName ?? `Shop ${ownedShopId} voucher`,
                startDate: new Date(dto.startDate),
                endDate: new Date(dto.endDate),
            },
        });
        // 2. Create coupon scoped to shop
        const c = await this.prisma.coupon.create({
            data: {
                campaignId: campaign.id,
                shopId: ownedShopId,
                code: dto.code,
                kind: 'DISCOUNT',
                type: dto.type,
                discountValue: new Prisma.Decimal(dto.discountValue),
                minOrderValue: dto.minOrderValue ? new Prisma.Decimal(dto.minOrderValue) : null,
                maxDiscount: dto.maxDiscount ? new Prisma.Decimal(dto.maxDiscount) : null,
                usageLimit: dto.usageLimit,
                perUserLimit: dto.perUserLimit,
            },
            include: {
                campaign: { select: { name: true, endDate: true } },
                shop: { select: { id: true, name: true } },
            },
        });
        return toVoucherResponseDto(c);
    }

    async updateVoucherForOwner(
        couponId: string,
        ownerUserId: string,
        dto: import('./dto/update-voucher.dto').UpdateVoucherDto,
    ) {
        const c = await this.repo.findById(couponId);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        }
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.EDIT_CONFLICT,
                message: 'Không phải voucher của bạn',
            });
        }
        // Restrictions: cannot decrease usageLimit once used; only endDate extend allowed
        if (dto.usageLimit !== undefined && dto.usageLimit < c.usageLimit && c.usageCount > 0) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.EDIT_CONFLICT,
                message: 'Không thể giảm usageLimit khi đã có người dùng',
            });
        }
        if (dto.endDate) {
            const newEnd = new Date(dto.endDate);
            if (newEnd < c.campaign.endDate) {
                throw new ConflictException({
                    code: VOUCHER_ERROR_CODE.EDIT_CONFLICT,
                    message: 'Chỉ được gia hạn (extend only)',
                });
            }
            await this.prisma.campaign.update({
                where: { id: c.campaignId },
                data: { endDate: newEnd },
            });
        }
        const updated = await this.prisma.coupon.update({
            where: { id: couponId },
            data: {
                ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
            include: {
                campaign: { select: { name: true, endDate: true } },
                shop: { select: { id: true, name: true } },
            },
        });
        return toVoucherResponseDto(updated);
    }

    async softDeleteVoucherForOwner(couponId: string, ownerUserId: string) {
        const c = await this.repo.findById(couponId);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        }
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT });
        }
        await this.prisma.coupon.update({
            where: { id: couponId },
            data: { isActive: false, deleted: 1 },
        });
    }

    async statsForOwner(couponId: string, ownerUserId: string) {
        const c = await this.repo.findById(couponId);
        if (!c) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        }
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT });
        }
        const [claimed, used, totalAmount] = await Promise.all([
            this.prisma.voucherWallet.count({ where: { couponId } }),
            this.prisma.voucherWallet.count({ where: { couponId, usedAt: { not: null } } }),
            this.prisma.paymentDiscount.aggregate({
                _sum: { discountAmount: true },
                where: { couponId },
            }),
        ]);
        return {
            claimed,
            used,
            totalDiscount: totalAmount._sum.discountAmount?.toString() ?? '0',
        };
    }

    async listOwnerVouchers(shopId: string, params: { cursor?: string; limit?: number; includeInactive?: boolean }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findByShop(shopId, {
            cursor: params.cursor,
            limit,
            includeInactive: params.includeInactive ?? true,
        });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async createAdminVoucher(_adminId: string, dto: import('./dto/create-admin-voucher.dto').CreateAdminVoucherDto) {
        assertFixedAmountIsInteger(dto);
        let campaignId = dto.campaignId;
        if (!campaignId) {
            const camp = await this.prisma.campaign.create({
                data: {
                    name: dto.campaignName ?? `Platform ${dto.kind}`,
                    startDate: new Date(dto.startDate),
                    endDate: new Date(dto.endDate),
                },
            });
            campaignId = camp.id;
        }
        const c = await this.prisma.coupon.create({
            data: {
                campaignId,
                shopId: null,
                code: dto.code,
                kind: dto.kind,
                type: dto.type,
                discountValue: new Prisma.Decimal(dto.discountValue),
                minOrderValue: dto.minOrderValue ? new Prisma.Decimal(dto.minOrderValue) : null,
                maxDiscount: dto.maxDiscount ? new Prisma.Decimal(dto.maxDiscount) : null,
                usageLimit: dto.usageLimit,
                perUserLimit: dto.perUserLimit,
            },
            include: {
                campaign: { select: { name: true, endDate: true } },
                shop: { select: { id: true, name: true } },
            },
        });
        return toVoucherResponseDto(c);
    }

    async listAllAdmin(params: {
        kind?: CouponKind;
        shopId?: string | null;
        isActive?: boolean;
        campaignId?: string;
        cursor?: string;
        limit?: number;
    }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findAllAdmin({ ...params, limit });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async updateAdmin(couponId: string, dto: import('./dto/update-voucher.dto').UpdateVoucherDto) {
        const c = await this.repo.findById(couponId);
        if (!c) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        }
        if (dto.endDate) {
            await this.prisma.campaign.update({
                where: { id: c.campaignId },
                data: { endDate: new Date(dto.endDate) },
            });
        }
        const updated = await this.prisma.coupon.update({
            where: { id: couponId },
            data: {
                ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
            include: {
                campaign: { select: { name: true, endDate: true } },
                shop: { select: { id: true, name: true } },
            },
        });
        return toVoucherResponseDto(updated);
    }

    async softDeleteAdmin(couponId: string) {
        await this.prisma.coupon.update({
            where: { id: couponId },
            data: { isActive: false, deleted: 1 },
        });
    }

    async auditAdmin(couponId: string) {
        return this.repo.auditUsage(couponId);
    }
}
