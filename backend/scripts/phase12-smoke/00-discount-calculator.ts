/**
 * Phase 12 Smoke 00 — DiscountCalculator pure-function checks.
 * Tests pure logic in isolation (no HTTP, no DB).
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/00-discount-calculator.ts
 */
import { Prisma } from 'src/generated/prisma/client';
import { DiscountCalculator } from '../../src/modules/voucher/discount-calculator';

const D = (n: number | string) => new Prisma.Decimal(n);

function assertEq(label: string, actual: Prisma.Decimal, expected: Prisma.Decimal | number | string) {
    const exp = expected instanceof Prisma.Decimal ? expected : D(expected);
    if (!actual.equals(exp)) {
        console.error(`FAIL [${label}]: expected ${exp.toString()}, got ${actual.toString()}`);
        process.exit(1);
    }
}

function main() {
    const calc = new DiscountCalculator();

    // Case 1: shop discount FIXED 30k applies to 1 shop's subtotal only
    {
        const out = calc.apply({
            orders: [
                { shopId: 's1', subTotal: D(300_000), shippingFee: D(30_000) },
                { shopId: 's2', subTotal: D(200_000), shippingFee: D(30_000) },
            ],
            shopCoupons: new Map([
                ['s1', stubCoupon({ kind: 'DISCOUNT', type: 'FIXED_AMOUNT', value: 30_000, shopId: 's1' })],
            ]),
        });
        assertEq('case1 perOrder[0].discount', out.perOrder[0].discount, 30_000);
        assertEq('case1 perOrder[1].discount', out.perOrder[1].discount, 0);
        assertEq('case1 totalDiscount', out.totalDiscount, 30_000);
    }

    // Case 2: pro-rata Hamilton — platform 100 on 3 shops weight 1:1:1 → 34,33,33 sum 100
    {
        const out = calc.apply({
            orders: [
                { shopId: 'a', subTotal: D(100_000), shippingFee: D(30_000) },
                { shopId: 'b', subTotal: D(100_000), shippingFee: D(30_000) },
                { shopId: 'c', subTotal: D(100_000), shippingFee: D(30_000) },
            ],
            platformCoupon: stubCoupon({
                kind: 'DISCOUNT', type: 'FIXED_AMOUNT', value: 100, shopId: null,
            }),
        });
        const sum = out.perOrder.reduce((s, o) => s.plus(o.discount), D(0));
        assertEq('case2 sum equals total', sum, 100);
    }

    // Case 3: shipping voucher capped at sum(shippingFee)
    {
        const out = calc.apply({
            orders: [
                { shopId: 'a', subTotal: D(300_000), shippingFee: D(30_000) },
                { shopId: 'b', subTotal: D(300_000), shippingFee: D(30_000) },
            ],
            shippingCoupon: stubCoupon({
                kind: 'SHIPPING', type: 'FIXED_AMOUNT', value: 100_000, shopId: null,
            }),
        });
        const shipDiscountSum = out.perOrder.reduce((s, o) => s.plus(D(30_000).minus(o.shippingFee)), D(0));
        assertEq('case3 ship cap at 60k', shipDiscountSum, 60_000);
    }

    console.log('PASS — DiscountCalculator (3 cases)');
    process.exit(0);
}

function stubCoupon(props: {
    kind: 'DISCOUNT' | 'SHIPPING';
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    shopId: string | null;
    minOrderValue?: number;
    maxDiscount?: number;
}): any {
    return {
        id: `stub-${props.shopId ?? 'platform'}-${props.kind}`,
        code: 'STUB',
        kind: props.kind,
        type: props.type,
        discountValue: D(props.value),
        shopId: props.shopId,
        minOrderValue: props.minOrderValue != null ? D(props.minOrderValue) : null,
        maxDiscount: props.maxDiscount != null ? D(props.maxDiscount) : null,
    };
}

main();
