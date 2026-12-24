import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { BadRequestException, ConflictException, GoneException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { VoucherRepository } from './voucher.repository';
import { DiscountCalculator } from './discount-calculator';
import { VoucherService } from './voucher.service';
import { VOUCHER_ERROR_CODE, WALLET_EXPIRY_DAYS } from './constants/voucher-errors';

const D = (n: number | string) => new Prisma.Decimal(n);

// ─── Fixture factories ───────────────────────────────────────────────────────

function makeCampaign(overrides: Partial<Record<string, unknown>> = {}) {
    const now = new Date();
    return {
        id: 'camp-1',
        name: 'Test Campaign',
        isActive: true,
        startDate: new Date(now.getTime() - 86_400_000), // yesterday
        endDate: new Date(now.getTime() + 86_400_000 * 30), // 30 days ahead
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
}

function makeCoupon(overrides: Partial<Record<string, unknown>> = {}) {
    const now = new Date();
    return {
        id: 'coupon-1',
        campaignId: 'camp-1',
        campaign: makeCampaign(),
        shopId: null,
        shop: null,
        code: 'SAVE10',
        kind: 'DISCOUNT' as const,
        type: 'PERCENTAGE' as const,
        discountValue: D(10),
        minOrderValue: null,
        maxDiscount: null,
        usageLimit: 100,
        usageCount: 0,
        perUserLimit: 1,
        isActive: true,
        deleted: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
}

function makeWalletEntry(overrides: Partial<Record<string, unknown>> = {}) {
    const now = new Date();
    return {
        id: 'wallet-1',
        userId: 'user-1',
        couponId: 'coupon-1',
        claimedAt: now,
        usedAt: null,
        orderGroupId: null,
        expiresAt: new Date(now.getTime() + 86_400_000 * WALLET_EXPIRY_DAYS),
        coupon: makeCoupon(),
        ...overrides,
    };
}

// ─── Test Suite ───────────────────────────────────────────────────────────────

describe('VoucherService', () => {
    let service: VoucherService;
    let prisma: DeepMockProxy<PrismaService>;
    let repo: DeepMockProxy<VoucherRepository>;
    let calculator: DeepMockProxy<DiscountCalculator>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        repo = mockDeep<VoucherRepository>();
        calculator = mockDeep<DiscountCalculator>();

        const ref = await Test.createTestingModule({
            providers: [
                VoucherService,
                { provide: PrismaService, useValue: prisma },
                { provide: VoucherRepository, useValue: repo },
                { provide: DiscountCalculator, useValue: calculator },
            ],
        }).compile();

        service = ref.get(VoucherService);
    });

    // ── listPublic ──────────────────────────────────────────────────────────

    describe('listPublic', () => {
        it('returns items and null nextCursor when ≤ limit rows', async () => {
            const c = makeCoupon();
            repo.findActivePublic.mockResolvedValue([c]);

            const result = await service.listPublic({ limit: 20 });

            expect(result.items).toHaveLength(1);
            expect(result.nextCursor).toBeNull();
        });

        it('returns nextCursor when rows > limit', async () => {
            const rows = Array.from({ length: 21 }, (_, i) => makeCoupon({ id: `c-${i}`, code: `CODE${i}` }));
            repo.findActivePublic.mockResolvedValue(rows);

            const result = await service.listPublic({ limit: 20 });

            expect(result.items).toHaveLength(20);
            expect(result.nextCursor).toBe('c-19');
        });

        it('caps limit at 50', async () => {
            repo.findActivePublic.mockResolvedValue([]);

            await service.listPublic({ limit: 200 });

            expect(repo.findActivePublic).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }));
        });

        it('defaults limit to 20 when not provided', async () => {
            repo.findActivePublic.mockResolvedValue([]);

            await service.listPublic({});

            expect(repo.findActivePublic).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }));
        });
    });

    // ── getByCode ───────────────────────────────────────────────────────────

    describe('getByCode', () => {
        it('returns dto for valid active code', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon() as any);

            const result = await service.getByCode('SAVE10');

            expect(result.code).toBe('SAVE10');
        });

        it('throws NotFoundException when coupon does not exist', async () => {
            repo.findByCode.mockResolvedValue(null);

            await expect(service.getByCode('GHOST')).rejects.toThrow(NotFoundException);
        });

        it('throws NotFoundException when coupon is soft-deleted', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ deleted: 1 }) as any);

            await expect(service.getByCode('SAVE10')).rejects.toThrow(NotFoundException);
        });
    });

    // ── listMy ──────────────────────────────────────────────────────────────

    describe('listMy', () => {
        it('returns items for status=usable', async () => {
            repo.listWallet.mockResolvedValue([makeWalletEntry()]);

            const result = await service.listMy('user-1', { status: 'usable' });

            expect(result.items).toHaveLength(1);
            expect(result.nextCursor).toBeNull();
            expect(repo.listWallet).toHaveBeenCalledWith(expect.objectContaining({ usable: true }));
        });

        it('paginates with nextCursor when rows > limit', async () => {
            const rows = Array.from({ length: 21 }, (_, i) => makeWalletEntry({ id: `w-${i}` }));
            repo.listWallet.mockResolvedValue(rows);

            const result = await service.listMy('user-1', { limit: 20 });

            expect(result.items).toHaveLength(20);
            expect(result.nextCursor).toBe('w-19');
        });
    });

    // ── listShopVouchers ────────────────────────────────────────────────────

    describe('listShopVouchers', () => {
        it('returns items from repo', async () => {
            const c = makeCoupon({ shopId: 'shop-1' });
            repo.findByShop.mockResolvedValue([c]);

            const result = await service.listShopVouchers('shop-1', {});

            expect(result.items).toHaveLength(1);
            expect(repo.findByShop).toHaveBeenCalledWith('shop-1', expect.objectContaining({ includeInactive: false }));
        });
    });

    // ── claim ───────────────────────────────────────────────────────────────

    describe('claim', () => {
        const userId = 'user-1';
        const code = 'SAVE10';

        it('creates wallet entry and returns dto on success', async () => {
            const entry = makeWalletEntry();
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(null);
            prisma.voucherWallet.create.mockResolvedValue(entry);

            const result = await service.claim(userId, code);

            expect(result.id).toBe('wallet-1');
            expect(prisma.voucherWallet.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ userId, couponId: 'coupon-1' }),
                }),
            );
        });

        it('throws NotFoundException when coupon not found', async () => {
            repo.findByCode.mockResolvedValue(null);

            await expect(service.claim(userId, code)).rejects.toThrow(NotFoundException);
        });

        it('throws NotFoundException when coupon soft-deleted', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ deleted: 1 }) as any);

            await expect(service.claim(userId, code)).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when coupon is inactive', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ isActive: false }) as any);

            await expect(service.claim(userId, code)).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.INACTIVE }),
            });
        });

        it('throws GoneException when campaign has ended', async () => {
            const pastEnd = makeCoupon({ campaign: makeCampaign({ endDate: new Date(Date.now() - 1000) }) });
            repo.findByCode.mockResolvedValue(pastEnd as any);

            await expect(service.claim(userId, code)).rejects.toThrow(GoneException);
        });

        it('throws GoneException when campaign has not started yet', async () => {
            const futureCamp = makeCoupon({
                campaign: makeCampaign({
                    startDate: new Date(Date.now() + 86_400_000),
                }),
            });
            repo.findByCode.mockResolvedValue(futureCamp as any);

            await expect(service.claim(userId, code)).rejects.toThrow(GoneException);
        });

        it('throws GoneException when campaign is inactive', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ campaign: makeCampaign({ isActive: false }) }) as any);

            await expect(service.claim(userId, code)).rejects.toThrow(GoneException);
        });

        it('throws ConflictException when usageLimit exceeded', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ usageLimit: 10, usageCount: 10 }) as any);

            await expect(service.claim(userId, code)).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.EXHAUSTED }),
            });
        });

        it('does NOT throw for unlimited voucher (usageLimit=0)', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ usageLimit: 0, usageCount: 9999 }) as any);
            repo.findWalletEntry.mockResolvedValue(null);
            prisma.voucherWallet.create.mockResolvedValue(makeWalletEntry());

            await expect(service.claim(userId, code)).resolves.toBeDefined();
        });

        it('throws ConflictException ALREADY_CLAIMED when wallet entry exists', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());

            await expect(service.claim(userId, code)).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.ALREADY_CLAIMED }),
            });
        });

        it('sets expiresAt to min(campaign.endDate, now+WALLET_EXPIRY_DAYS)', async () => {
            const nearEnd = new Date(Date.now() + 86_400_000); // 1 day ahead (less than 30)
            repo.findByCode.mockResolvedValue(makeCoupon({ campaign: makeCampaign({ endDate: nearEnd }) }) as any);
            repo.findWalletEntry.mockResolvedValue(null);
            prisma.voucherWallet.create.mockResolvedValue(makeWalletEntry());

            await service.claim(userId, code);

            const createCall = (prisma.voucherWallet.create as jest.MockedFunction<any>).mock.calls[0][0];
            const expiresAt: Date = createCall.data.expiresAt;
            // Should be clamped to campaign end (1 day), not 30 days
            expect(expiresAt.getTime()).toBeLessThanOrEqual(nearEnd.getTime() + 1000);
        });
    });

    // ── validateAndCompute ──────────────────────────────────────────────────

    describe('validateAndCompute', () => {
        const userId = 'user-1';
        const orders = [{ shopId: 'shop-1', subTotal: D(500_000), shippingFee: D(30_000) }];

        const baseCalcResult = {
            perOrder: [],
            breakdown: { platform: D(0), shop: new Map(), shipping: D(0) },
            totalDiscount: D(0),
            finalAmount: D(530_000),
            warnings: [],
            blocking: [],
        };

        it('returns calculator result directly when no coupon codes', async () => {
            calculator.apply.mockReturnValue(baseCalcResult);

            const result = await service.validateAndCompute({ userId, orders, couponCodes: [], autoClaim: false });

            expect(calculator.apply).toHaveBeenCalledWith({ orders });
            expect(result).toBe(baseCalcResult);
        });

        it('deduplicates coupon codes', async () => {
            const coupon = makeCoupon();
            repo.findByCode.mockResolvedValue(coupon as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(baseCalcResult);

            await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10', 'SAVE10'],
                autoClaim: false,
            });

            expect(repo.findByCode).toHaveBeenCalledTimes(1);
        });

        it('adds blocking message for non-existent coupon code', async () => {
            repo.findByCode.mockResolvedValue(null);
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['GHOST'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('GHOST'))).toBe(true);
        });

        it('adds blocking message for soft-deleted coupon', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ deleted: 1 }) as any);
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when coupon is inactive (eligibility check)', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ isActive: false }) as any);
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when coupon usage exhausted (eligibility check)', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon({ usageLimit: 5, usageCount: 5 }) as any);
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when campaign has not started yet (eligibility check)', async () => {
            repo.findByCode.mockResolvedValue(
                makeCoupon({
                    campaign: makeCampaign({ startDate: new Date(Date.now() + 86_400_000) }),
                }) as any,
            );
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when coupon not in wallet and autoClaim=false', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(null);
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('auto-claims when autoClaim=true and wallet entry missing', async () => {
            const coupon = makeCoupon();
            repo.findByCode.mockResolvedValue(coupon as any);
            repo.findWalletEntry.mockResolvedValue(null);
            prisma.voucherWallet.create.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            // claim() calls repo.findByCode again internally
            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: true,
            });

            expect(prisma.voucherWallet.create).toHaveBeenCalled();
            expect(result.blocking).toHaveLength(0);
        });

        it('blocks auto-claim failure gracefully', async () => {
            // First call (validateAndCompute loop) returns coupon, but claim internally will fail
            const coupon = makeCoupon();
            repo.findByCode.mockResolvedValue(coupon as any);
            repo.findWalletEntry.mockResolvedValue(null);
            // claim() calls repo.findByCode again, but prisma.create fails
            prisma.voucherWallet.create.mockRejectedValue(new Error('DB error'));
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: true,
            });

            // Should be blocked due to claim failure
            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when wallet entry already used', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry({ usedAt: new Date() }));
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('blocks when wallet entry expired', async () => {
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry({ expiresAt: new Date(Date.now() - 1000) }));
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SAVE10'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SAVE10'))).toBe(true);
        });

        it('classifies shop voucher into shopCoupons map', async () => {
            const shopCoupon = makeCoupon({ shopId: 'shop-1', code: 'SHOP10' });
            repo.findByCode.mockResolvedValue(shopCoupon as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SHOP10'],
                autoClaim: false,
            });

            expect(calculator.apply).toHaveBeenCalledWith(
                expect.objectContaining({
                    shopCoupons: expect.any(Map),
                }),
            );
            const call = (calculator.apply as jest.MockedFunction<any>).mock.calls[0][0];
            expect(call.shopCoupons.has('shop-1')).toBe(true);
        });

        it('classifies shipping voucher into shippingCoupon slot', async () => {
            const shipCoupon = makeCoupon({ kind: 'SHIPPING' as const, code: 'FREESHIP' });
            repo.findByCode.mockResolvedValue(shipCoupon as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['FREESHIP'],
                autoClaim: false,
            });

            const call = (calculator.apply as jest.MockedFunction<any>).mock.calls[0][0];
            expect(call.shippingCoupon).toBeDefined();
        });

        it('blocks second shop voucher for same shop', async () => {
            const c1 = makeCoupon({ shopId: 'shop-1', code: 'SHOP10' });
            const c2 = makeCoupon({ id: 'c2', shopId: 'shop-1', code: 'SHOP20' });

            repo.findByCode.mockResolvedValueOnce(c1 as any).mockResolvedValueOnce(c2 as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SHOP10', 'SHOP20'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('SHOP20'))).toBe(true);
        });

        it('blocks shop voucher when shop not in orders', async () => {
            const c = makeCoupon({ shopId: 'shop-OTHER', code: 'OTHER' });
            repo.findByCode.mockResolvedValue(c as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders: [{ shopId: 'shop-1', subTotal: D(100_000), shippingFee: D(0) }],
                couponCodes: ['OTHER'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('OTHER'))).toBe(true);
        });

        it('blocks multiple platform coupons', async () => {
            const c1 = makeCoupon({ id: 'c1', code: 'PLAT1', shopId: null });
            const c2 = makeCoupon({ id: 'c2', code: 'PLAT2', shopId: null });
            repo.findByCode.mockResolvedValueOnce(c1 as any).mockResolvedValueOnce(c2 as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['PLAT1', 'PLAT2'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('platform'))).toBe(true);
        });

        it('blocks multiple shipping coupons', async () => {
            const c1 = makeCoupon({ id: 'c1', code: 'SHIP1', kind: 'SHIPPING' as const });
            const c2 = makeCoupon({ id: 'c2', code: 'SHIP2', kind: 'SHIPPING' as const });
            repo.findByCode.mockResolvedValueOnce(c1 as any).mockResolvedValueOnce(c2 as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue({ ...baseCalcResult, blocking: [] });

            const result = await service.validateAndCompute({
                userId,
                orders,
                couponCodes: ['SHIP1', 'SHIP2'],
                autoClaim: false,
            });

            expect(result.blocking.some((b: string) => b.includes('ship'))).toBe(true);
        });
    });

    // ── consume ─────────────────────────────────────────────────────────────

    describe('consume', () => {
        const userId = 'user-1';
        const groupId = 'group-1';
        const orders = [{ shopId: 'shop-1', subTotal: D(500_000), shippingFee: D(30_000) }];
        const couponCodes = ['SAVE10'];

        function makeTx() {
            return {
                coupon: {
                    findUnique: jest
                        .fn<any>()
                        .mockResolvedValue({ id: 'coupon-1', version: 1, kind: 'DISCOUNT', shopId: null }),
                },
                $executeRaw: jest.fn<any>().mockResolvedValue(1),
                voucherWallet: {
                    updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
                },
                paymentDiscount: {
                    createMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
                },
            };
        }

        it('throws ConflictException STACKING_VIOLATION when validateAndCompute returns blocking', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(0), shop: new Map(), shipping: D(0) },
                totalDiscount: D(0),
                finalAmount: D(0),
                warnings: [],
                blocking: ['some blocking reason'],
            };

            // Set up validateAndCompute path
            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();

            await expect(service.consume(tx as any, { userId, groupId, orders, couponCodes })).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.STACKING_VIOLATION }),
            });
        });

        it('throws ConflictException EXHAUSTED when $executeRaw returns 0', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(50_000), shop: new Map(), shipping: D(0) },
                totalDiscount: D(50_000),
                finalAmount: D(480_000),
                warnings: [],
                blocking: [],
            };

            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();
            tx.$executeRaw.mockResolvedValue(0); // simulate exhausted/version mismatch

            await expect(service.consume(tx as any, { userId, groupId, orders, couponCodes })).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.EXHAUSTED }),
            });
        });

        it('throws ConflictException ALREADY_USED when wallet updateMany returns count=0', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(50_000), shop: new Map(), shipping: D(0) },
                totalDiscount: D(50_000),
                finalAmount: D(480_000),
                warnings: [],
                blocking: [],
            };

            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();
            tx.voucherWallet.updateMany.mockResolvedValue({ count: 0 }); // already used

            await expect(service.consume(tx as any, { userId, groupId, orders, couponCodes })).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.ALREADY_USED }),
            });
        });

        it('creates PaymentDiscount snapshot for platform discount', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(50_000), shop: new Map(), shipping: D(0) },
                totalDiscount: D(50_000),
                finalAmount: D(480_000),
                warnings: [],
                blocking: [],
            };

            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();

            await service.consume(tx as any, { userId, groupId, orders, couponCodes });

            expect(tx.paymentDiscount.createMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.arrayContaining([expect.objectContaining({ couponKind: 'DISCOUNT', shopId: null })]),
                }),
            );
        });

        it('creates PaymentDiscount snapshot for shipping discount', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(0), shop: new Map(), shipping: D(30_000) },
                totalDiscount: D(30_000),
                finalAmount: D(500_000),
                warnings: [],
                blocking: [],
            };

            const shipCoupon = makeCoupon({ kind: 'SHIPPING' as const, code: 'FREESHIP' });
            repo.findByCode.mockResolvedValue(shipCoupon as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();
            tx.coupon.findUnique.mockResolvedValue({ id: 'coupon-1', version: 1, kind: 'SHIPPING', shopId: null });

            await service.consume(tx as any, { userId, groupId, orders, couponCodes: ['FREESHIP'] });

            expect(tx.paymentDiscount.createMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.arrayContaining([expect.objectContaining({ couponKind: 'SHIPPING' })]),
                }),
            );
        });

        it('creates PaymentDiscount snapshot for shop discount', async () => {
            const shopBreakdown = new Map([['shop-1', D(20_000)]]);
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(0), shop: shopBreakdown, shipping: D(0) },
                totalDiscount: D(20_000),
                finalAmount: D(510_000),
                warnings: [],
                blocking: [],
            };

            const shopCoupon = makeCoupon({ shopId: 'shop-1', code: 'SHOP10' });
            repo.findByCode.mockResolvedValue(shopCoupon as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();
            tx.coupon.findUnique.mockResolvedValue({ id: 'coupon-1', version: 1, kind: 'DISCOUNT', shopId: 'shop-1' });

            await service.consume(tx as any, { userId, groupId, orders, couponCodes: ['SHOP10'] });

            expect(tx.paymentDiscount.createMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.arrayContaining([
                        expect.objectContaining({ shopId: 'shop-1', couponKind: 'DISCOUNT' }),
                    ]),
                }),
            );
        });

        it('skips createMany when no snapshots (all breakdowns zero)', async () => {
            const calcResult = {
                perOrder: [],
                breakdown: { platform: D(0), shop: new Map(), shipping: D(0) },
                totalDiscount: D(0),
                finalAmount: D(530_000),
                warnings: [],
                blocking: [],
            };

            repo.findByCode.mockResolvedValue(makeCoupon() as any);
            repo.findWalletEntry.mockResolvedValue(makeWalletEntry());
            calculator.apply.mockReturnValue(calcResult);

            const tx = makeTx();

            await service.consume(tx as any, { userId, groupId, orders, couponCodes });

            expect(tx.paymentDiscount.createMany).not.toHaveBeenCalled();
        });
    });

    // ── release ─────────────────────────────────────────────────────────────

    describe('release', () => {
        it('decrements usageCount and clears wallet entries for each discount', async () => {
            const tx = {
                paymentDiscount: {
                    findMany: jest
                        .fn<any>()
                        .mockResolvedValue([
                            { couponId: 'coupon-1', couponCode: 'SAVE10', couponKind: 'DISCOUNT', groupId: 'group-1' },
                        ]),
                },
                coupon: {
                    update: jest.fn<any>().mockResolvedValue({}),
                },
                voucherWallet: {
                    updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
                },
            };

            await service.release(tx as any, { groupId: 'group-1', userId: 'user-1' });

            expect(tx.coupon.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { usageCount: { decrement: 1 } } }),
            );
            expect(tx.voucherWallet.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({ data: { usedAt: null, orderGroupId: null } }),
            );
        });

        it('does nothing when no discounts found for groupId', async () => {
            const tx = {
                paymentDiscount: { findMany: jest.fn<any>().mockResolvedValue([]) },
                coupon: { update: jest.fn<any>() },
                voucherWallet: { updateMany: jest.fn<any>() },
            };

            await service.release(tx as any, { groupId: 'group-1', userId: 'user-1' });

            expect(tx.coupon.update).not.toHaveBeenCalled();
            expect(tx.voucherWallet.updateMany).not.toHaveBeenCalled();
        });
    });

    // ── createSellerVoucher ─────────────────────────────────────────────────

    describe('createSellerVoucher', () => {
        const dto = {
            code: 'SHOP-PROMO',
            type: 'PERCENTAGE' as const,
            discountValue: '15',
            usageLimit: 100,
            perUserLimit: 1,
            startDate: '2030-01-01T00:00:00Z',
            endDate: '2030-12-31T23:59:59Z',
        };

        it('creates campaign and coupon and returns dto', async () => {
            const camp = { id: 'camp-new', name: 'Shop shop-1 voucher' };
            const c = makeCoupon({ shopId: 'shop-1', code: 'SHOP-PROMO' });
            prisma.campaign.create.mockResolvedValue(camp as any);
            prisma.coupon.create.mockResolvedValue(c);

            const result = await service.createSellerVoucher('user-1', 'shop-1', dto);

            expect(prisma.campaign.create).toHaveBeenCalled();
            expect(prisma.coupon.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ shopId: 'shop-1', code: 'SHOP-PROMO' }),
                }),
            );
            expect(result.code).toBe('SHOP-PROMO');
        });

        it('uses provided campaignName when given', async () => {
            const camp = { id: 'camp-new', name: 'Custom Name' };
            const c = makeCoupon({ shopId: 'shop-1', code: 'SHOP-PROMO' });
            prisma.campaign.create.mockResolvedValue(camp as any);
            prisma.coupon.create.mockResolvedValue(c);

            await service.createSellerVoucher('user-1', 'shop-1', {
                ...dto,
                campaignName: 'Custom Name',
            });

            expect(prisma.campaign.create).toHaveBeenCalledWith(
                expect.objectContaining({ data: expect.objectContaining({ name: 'Custom Name' }) }),
            );
        });

        it('FIXED_AMOUNT discountValue "5000.5" ⇒ 400 VOUCHER_AMOUNT_NOT_INTEGER, không tạo gì', async () => {
            const err = await service
                .createSellerVoucher('user-1', 'shop-1', { ...dto, type: 'FIXED_AMOUNT', discountValue: '5000.5' })
                .catch((e: unknown) => e);

            expect(err).toBeInstanceOf(BadRequestException);
            expect((err as BadRequestException).getResponse()).toEqual({
                code: 'VOUCHER_AMOUNT_NOT_INTEGER',
                message: 'discountValue phải là số nguyên đồng khi type = FIXED_AMOUNT',
            });
            expect(prisma.campaign.create).not.toHaveBeenCalled();
            expect(prisma.coupon.create).not.toHaveBeenCalled();
        });

        it('FIXED_AMOUNT discountValue "5000" ⇒ qua', async () => {
            prisma.campaign.create.mockResolvedValue({ id: 'camp-new' } as any);
            prisma.coupon.create.mockResolvedValue(makeCoupon({ shopId: 'shop-1', code: 'SHOP-PROMO' }));

            await service.createSellerVoucher('user-1', 'shop-1', {
                ...dto,
                type: 'FIXED_AMOUNT',
                discountValue: '5000',
            });

            expect(prisma.coupon.create).toHaveBeenCalled();
        });

        it('PERCENTAGE discountValue "12.5" ⇒ qua', async () => {
            prisma.campaign.create.mockResolvedValue({ id: 'camp-new' } as any);
            prisma.coupon.create.mockResolvedValue(makeCoupon({ shopId: 'shop-1', code: 'SHOP-PROMO' }));

            await service.createSellerVoucher('user-1', 'shop-1', { ...dto, discountValue: '12.5' });

            expect(prisma.coupon.create).toHaveBeenCalledWith(
                expect.objectContaining({ data: expect.objectContaining({ discountValue: D('12.5') }) }),
            );
        });
    });

    // ── updateVoucherForOwner ───────────────────────────────────────────────

    describe('updateVoucherForOwner', () => {
        const ownerId = 'owner-1';
        const couponId = 'coupon-1';

        function makeCouponWithOwner(overrides: Partial<Record<string, unknown>> = {}) {
            return makeCoupon({
                shop: { id: 'shop-1', name: 'Shop A', ownerId },
                ...overrides,
            });
        }

        it('throws NotFoundException when coupon not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.updateVoucherForOwner(couponId, ownerId, {})).rejects.toThrow(NotFoundException);
        });

        it('throws NotFoundException when coupon soft-deleted', async () => {
            repo.findById.mockResolvedValue(makeCouponWithOwner({ deleted: 1 }) as any);

            await expect(service.updateVoucherForOwner(couponId, ownerId, {})).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when caller is not the owner', async () => {
            repo.findById.mockResolvedValue(
                makeCouponWithOwner({ shop: { id: 'shop-1', name: 'X', ownerId: 'other-user' } }) as any,
            );

            await expect(service.updateVoucherForOwner(couponId, ownerId, {})).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT }),
            });
        });

        it('throws ConflictException EDIT_CONFLICT when decreasing usageLimit with existing usage', async () => {
            repo.findById.mockResolvedValue(makeCouponWithOwner({ usageLimit: 100, usageCount: 5 }) as any);

            await expect(service.updateVoucherForOwner(couponId, ownerId, { usageLimit: 50 })).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT }),
            });
        });

        it('throws ConflictException EDIT_CONFLICT when shortening endDate', async () => {
            const farFuture = new Date(Date.now() + 86_400_000 * 60);
            repo.findById.mockResolvedValue(
                makeCouponWithOwner({ campaign: makeCampaign({ endDate: farFuture }) }) as any,
            );

            const earlierEnd = new Date(Date.now() + 86_400_000).toISOString();

            await expect(
                service.updateVoucherForOwner(couponId, ownerId, { endDate: earlierEnd }),
            ).rejects.toMatchObject({
                response: expect.objectContaining({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT }),
            });
        });

        it('updates campaign endDate when extending', async () => {
            repo.findById.mockResolvedValue(makeCouponWithOwner() as any);
            prisma.campaign.update.mockResolvedValue({} as any);
            prisma.coupon.update.mockResolvedValue(makeCouponWithOwner());

            const farFuture = new Date(Date.now() + 86_400_000 * 90).toISOString();
            await service.updateVoucherForOwner(couponId, ownerId, { endDate: farFuture });

            expect(prisma.campaign.update).toHaveBeenCalled();
        });

        it('allows increasing usageLimit even when already used', async () => {
            repo.findById.mockResolvedValue(makeCouponWithOwner({ usageLimit: 100, usageCount: 50 }) as any);
            prisma.coupon.update.mockResolvedValue(makeCouponWithOwner({ usageLimit: 200 }));

            const result = await service.updateVoucherForOwner(couponId, ownerId, { usageLimit: 200 });

            expect(result).toBeDefined();
        });
    });

    // ── softDeleteVoucherForOwner ───────────────────────────────────────────

    describe('softDeleteVoucherForOwner', () => {
        const ownerId = 'owner-1';
        const couponId = 'coupon-1';

        it('throws NotFoundException when coupon not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.softDeleteVoucherForOwner(couponId, ownerId)).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when not the owner', async () => {
            repo.findById.mockResolvedValue(makeCoupon({ shop: { id: 'shop-1', name: 'X', ownerId: 'other' } }) as any);

            await expect(service.softDeleteVoucherForOwner(couponId, ownerId)).rejects.toThrow(ConflictException);
        });

        it('marks coupon as isActive=false and deleted=1', async () => {
            repo.findById.mockResolvedValue(makeCoupon({ shop: { id: 'shop-1', name: 'X', ownerId } }) as any);
            prisma.coupon.update.mockResolvedValue({} as any);

            await service.softDeleteVoucherForOwner(couponId, ownerId);

            expect(prisma.coupon.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { isActive: false, deleted: 1 } }),
            );
        });
    });

    // ── statsForOwner ───────────────────────────────────────────────────────

    describe('statsForOwner', () => {
        const ownerId = 'owner-1';
        const couponId = 'coupon-1';

        it('throws NotFoundException when coupon not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.statsForOwner(couponId, ownerId)).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when not the owner', async () => {
            repo.findById.mockResolvedValue(makeCoupon({ shop: { id: 'shop-1', name: 'X', ownerId: 'other' } }) as any);

            await expect(service.statsForOwner(couponId, ownerId)).rejects.toThrow(ConflictException);
        });

        it('returns claimed/used/totalDiscount stats', async () => {
            repo.findById.mockResolvedValue(makeCoupon({ shop: { id: 'shop-1', name: 'X', ownerId } }) as any);
            (prisma.voucherWallet.count as jest.MockedFunction<any>)
                .mockResolvedValueOnce(50)
                .mockResolvedValueOnce(30);
            (prisma.paymentDiscount.aggregate as jest.MockedFunction<any>).mockResolvedValue({
                _sum: { discountAmount: D(150_000) },
            });

            const result = await service.statsForOwner(couponId, ownerId);

            expect(result).toEqual({ claimed: 50, used: 30, totalDiscount: '150000' });
        });

        it('returns totalDiscount=0 when no discounts exist', async () => {
            repo.findById.mockResolvedValue(makeCoupon({ shop: { id: 'shop-1', name: 'X', ownerId } }) as any);
            (prisma.voucherWallet.count as jest.MockedFunction<any>).mockResolvedValueOnce(0).mockResolvedValueOnce(0);
            (prisma.paymentDiscount.aggregate as jest.MockedFunction<any>).mockResolvedValue({
                _sum: { discountAmount: null },
            });

            const result = await service.statsForOwner(couponId, ownerId);

            expect(result.totalDiscount).toBe('0');
        });
    });

    // ── listOwnerVouchers ───────────────────────────────────────────────────

    describe('listOwnerVouchers', () => {
        it('includes inactive vouchers by default', async () => {
            repo.findByShop.mockResolvedValue([]);

            await service.listOwnerVouchers('shop-1', {});

            expect(repo.findByShop).toHaveBeenCalledWith('shop-1', expect.objectContaining({ includeInactive: true }));
        });

        it('paginates with nextCursor when rows exceed limit', async () => {
            const rows = Array.from({ length: 21 }, (_, i) => makeCoupon({ id: `c-${i}`, code: `OWN${i}` }));
            repo.findByShop.mockResolvedValue(rows);

            const result = await service.listOwnerVouchers('shop-1', { limit: 20 });

            expect(result.items).toHaveLength(20);
            expect(result.nextCursor).toBe('c-19');
        });
    });

    // ── createAdminVoucher ──────────────────────────────────────────────────

    describe('createAdminVoucher', () => {
        const dto = {
            code: 'PLATFORM10',
            kind: 'DISCOUNT' as const,
            type: 'PERCENTAGE' as const,
            discountValue: '10',
            usageLimit: 1000,
            perUserLimit: 1,
            startDate: '2030-01-01T00:00:00Z',
            endDate: '2030-12-31T23:59:59Z',
        };

        it('creates campaign and coupon when no campaignId provided', async () => {
            const camp = { id: 'camp-new' };
            prisma.campaign.create.mockResolvedValue(camp as any);
            prisma.coupon.create.mockResolvedValue(makeCoupon({ code: 'PLATFORM10' }));

            await service.createAdminVoucher('admin-1', dto);

            expect(prisma.campaign.create).toHaveBeenCalled();
            expect(prisma.coupon.create).toHaveBeenCalledWith(
                expect.objectContaining({ data: expect.objectContaining({ campaignId: 'camp-new' }) }),
            );
        });

        it('reuses existing campaign when campaignId provided', async () => {
            prisma.coupon.create.mockResolvedValue(makeCoupon({ code: 'PLATFORM10' }));

            await service.createAdminVoucher('admin-1', { ...dto, campaignId: 'existing-camp' });

            expect(prisma.campaign.create).not.toHaveBeenCalled();
            expect(prisma.coupon.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ campaignId: 'existing-camp' }),
                }),
            );
        });

        it.each(['DISCOUNT', 'SHIPPING'] as const)(
            'FIXED_AMOUNT (%s) discountValue "5000.5" ⇒ 400 VOUCHER_AMOUNT_NOT_INTEGER, không tạo gì',
            async (kind) => {
                const err = await service
                    .createAdminVoucher('admin-1', { ...dto, kind, type: 'FIXED_AMOUNT', discountValue: '5000.5' })
                    .catch((e: unknown) => e);

                expect(err).toBeInstanceOf(BadRequestException);
                expect((err as BadRequestException).getResponse()).toEqual({
                    code: 'VOUCHER_AMOUNT_NOT_INTEGER',
                    message: 'discountValue phải là số nguyên đồng khi type = FIXED_AMOUNT',
                });
                expect(prisma.campaign.create).not.toHaveBeenCalled();
                expect(prisma.coupon.create).not.toHaveBeenCalled();
            },
        );

        it('FIXED_AMOUNT discountValue "5000" ⇒ qua', async () => {
            prisma.coupon.create.mockResolvedValue(makeCoupon({ code: 'PLATFORM10' }));

            await service.createAdminVoucher('admin-1', {
                ...dto,
                campaignId: 'existing-camp',
                type: 'FIXED_AMOUNT',
                discountValue: '5000',
            });

            expect(prisma.coupon.create).toHaveBeenCalled();
        });

        it('PERCENTAGE discountValue "12.5" ⇒ qua', async () => {
            prisma.coupon.create.mockResolvedValue(makeCoupon({ code: 'PLATFORM10' }));

            await service.createAdminVoucher('admin-1', { ...dto, campaignId: 'existing-camp', discountValue: '12.5' });

            expect(prisma.coupon.create).toHaveBeenCalledWith(
                expect.objectContaining({ data: expect.objectContaining({ discountValue: D('12.5') }) }),
            );
        });
    });

    // ── listAllAdmin ────────────────────────────────────────────────────────

    describe('listAllAdmin', () => {
        it('returns paginated results', async () => {
            const rows = Array.from({ length: 5 }, (_, i) => makeCoupon({ id: `c-${i}`, code: `C${i}` }));
            repo.findAllAdmin.mockResolvedValue(rows);

            const result = await service.listAllAdmin({ limit: 10 });

            expect(result.items).toHaveLength(5);
            expect(result.nextCursor).toBeNull();
        });
    });

    // ── updateAdmin ─────────────────────────────────────────────────────────

    describe('updateAdmin', () => {
        it('throws NotFoundException when coupon not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.updateAdmin('coupon-1', {})).rejects.toThrow(NotFoundException);
        });

        it('updates endDate when provided', async () => {
            repo.findById.mockResolvedValue(makeCoupon() as any);
            prisma.campaign.update.mockResolvedValue({} as any);
            prisma.coupon.update.mockResolvedValue(makeCoupon());

            await service.updateAdmin('coupon-1', { endDate: '2035-12-31T00:00:00Z' });

            expect(prisma.campaign.update).toHaveBeenCalled();
        });

        it('updates coupon fields without endDate', async () => {
            repo.findById.mockResolvedValue(makeCoupon() as any);
            prisma.coupon.update.mockResolvedValue(makeCoupon({ isActive: false }));

            const result = await service.updateAdmin('coupon-1', { isActive: false });

            expect(result).toBeDefined();
            expect(prisma.campaign.update).not.toHaveBeenCalled();
        });
    });

    // ── softDeleteAdmin ─────────────────────────────────────────────────────

    describe('softDeleteAdmin', () => {
        it('marks coupon as inactive and deleted', async () => {
            prisma.coupon.update.mockResolvedValue({} as any);

            await service.softDeleteAdmin('coupon-1');

            expect(prisma.coupon.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { isActive: false, deleted: 1 } }),
            );
        });
    });

    // ── auditAdmin ──────────────────────────────────────────────────────────

    describe('auditAdmin', () => {
        it('delegates to repo.auditUsage', async () => {
            const records = [{ id: 'pd-1' }];
            repo.auditUsage.mockResolvedValue(records as any);

            const result = await service.auditAdmin('coupon-1');

            expect(repo.auditUsage).toHaveBeenCalledWith('coupon-1');
            expect(result).toBe(records);
        });
    });
});
