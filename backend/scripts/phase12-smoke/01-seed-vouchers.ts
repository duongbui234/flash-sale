/**
 * Phase 12 Smoke 01 — Seed 5 platform DISCOUNT + 5 shop DISCOUNT + 2 SHIPPING vouchers.
 * Idempotent: re-run safe (skips existing codes).
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/01-seed-vouchers.ts
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, CouponKind, DiscountType, Prisma } from '../../src/generated/prisma/client';

const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });
const D = (n: number | string) => new Prisma.Decimal(n);

async function main() {
    // Ensure 1 campaign exists
    const campaign = await prisma.campaign.upsert({
        where: { id: '00000000-0000-7000-8000-000000000012' },
        update: {},
        create: {
            id: '00000000-0000-7000-8000-000000000012',
            name: 'Phase 12 Smoke Campaign',
            startDate: new Date(Date.now() - 86_400_000),
            endDate: new Date(Date.now() + 30 * 86_400_000),
        },
    });

    const platformCodes = [
        { code: 'PHASE12_PLATFORM_50K', type: DiscountType.FIXED_AMOUNT, value: 50_000, min: 200_000 },
        { code: 'PHASE12_PLATFORM_10P', type: DiscountType.PERCENTAGE, value: 10, min: 300_000, max: 50_000 },
        { code: 'PHASE12_PLATFORM_FLASH', type: DiscountType.FIXED_AMOUNT, value: 100_000, min: 500_000, limit: 10 },
        { code: 'PHASE12_PLATFORM_NEW', type: DiscountType.FIXED_AMOUNT, value: 20_000, min: 100_000 },
        { code: 'PHASE12_PLATFORM_PAYDAY', type: DiscountType.PERCENTAGE, value: 5, min: 200_000, max: 30_000 },
    ] as const;

    for (const p of platformCodes) {
        await prisma.coupon.upsert({
            where: { code: p.code },
            update: {},
            create: {
                campaignId: campaign.id,
                code: p.code,
                kind: CouponKind.DISCOUNT,
                type: p.type,
                discountValue: D(p.value),
                minOrderValue: D(p.min),
                maxDiscount: 'max' in p && p.max ? D(p.max) : null,
                usageLimit: 'limit' in p && p.limit ? p.limit : 0,
                perUserLimit: 1,
            },
        });
    }

    // Pick first active shop (status=1 means Active)
    const shop = await prisma.shop.findFirst({ where: { status: 1, deleted: 0 } });
    if (!shop) {
        console.error('FAIL: no active shop in DB — seed shops first');
        process.exit(1);
    }

    const shopCodes = [
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_A`, type: DiscountType.FIXED_AMOUNT, value: 30_000, min: 100_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_B`, type: DiscountType.PERCENTAGE, value: 15, min: 200_000, max: 50_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_C`, type: DiscountType.FIXED_AMOUNT, value: 10_000, min: 50_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_D`, type: DiscountType.FIXED_AMOUNT, value: 25_000, min: 150_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_E`, type: DiscountType.PERCENTAGE, value: 8, min: 100_000, max: 20_000 },
    ] as const;
    for (const s of shopCodes) {
        await prisma.coupon.upsert({
            where: { code: s.code },
            update: {},
            create: {
                campaignId: campaign.id,
                shopId: shop.id,
                code: s.code,
                kind: CouponKind.DISCOUNT,
                type: s.type,
                discountValue: D(s.value),
                minOrderValue: D(s.min),
                maxDiscount: 'max' in s && s.max ? D(s.max) : null,
                usageLimit: 0,
                perUserLimit: 1,
            },
        });
    }

    const shippingCodes = [
        { code: 'PHASE12_FREESHIP_25K', value: 25_000, min: 100_000 },
        { code: 'PHASE12_FREESHIP_50K', value: 50_000, min: 300_000 },
    ];
    for (const sh of shippingCodes) {
        await prisma.coupon.upsert({
            where: { code: sh.code },
            update: {},
            create: {
                campaignId: campaign.id,
                code: sh.code,
                kind: CouponKind.SHIPPING,
                type: DiscountType.FIXED_AMOUNT,
                discountValue: D(sh.value),
                minOrderValue: D(sh.min),
                usageLimit: 0,
                perUserLimit: 1,
            },
        });
    }

    const total = await prisma.coupon.count({ where: { code: { startsWith: 'PHASE12_' } } });
    console.log(`PASS — ${total} vouchers seeded`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e); process.exit(1); }).finally(() => prisma.$disconnect());
