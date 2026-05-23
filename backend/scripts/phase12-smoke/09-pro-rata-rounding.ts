/**
 * Phase 12 Smoke 09 — Hamilton pro-rata sum invariant.
 * Tests DiscountCalculator with irrational ratios.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/09-pro-rata-rounding.ts
 */
import { Prisma } from '../../src/generated/prisma/client';
import { DiscountCalculator } from '../../src/modules/voucher/discount-calculator';

const D = (n: number) => new Prisma.Decimal(n);

function main() {
    const calc = new DiscountCalculator();

    // 100/3 — guarantees rounding edge case
    const out = calc.apply({
        orders: [
            { shopId: 'a', subTotal: D(100_000), shippingFee: D(30_000) },
            { shopId: 'b', subTotal: D(100_000), shippingFee: D(30_000) },
            { shopId: 'c', subTotal: D(100_000), shippingFee: D(30_000) },
        ],
        platformCoupon: {
            id: 's', code: 'X', kind: 'DISCOUNT', type: 'FIXED_AMOUNT',
            discountValue: D(100), shopId: null, minOrderValue: null, maxDiscount: null,
        },
    });

    const sum = out.perOrder.reduce((s, o) => s.plus(o.discount), D(0));
    if (!sum.equals(100)) {
        console.error(`FAIL: sum=${sum.toString()}, expected 100`);
        process.exit(1);
    }
    console.log('PASS — sum equals total (100)');
    process.exit(0);
}

main();
