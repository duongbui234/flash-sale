import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from 'src/generated/prisma/client';
import { CouponSnapshot, DiscountCalculator } from './discount-calculator';

const D = (n: number | string) => new Prisma.Decimal(n);

interface RoundingCase {
    name: string;
    subtotal: string;
    discountValue: string;
    maxDiscount: string | null;
    expected: string;
}

// Bảng ca làm tròn dùng chung với Go (spec SP4b §5.6, §8): sửa ở file JSON, không sửa ở đây.
const corpus = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'rounding-corpus.json'), 'utf8')) as {
    cases: RoundingCase[];
};

function percentCoupon(c: RoundingCase): CouponSnapshot {
    return {
        id: 'coupon-1',
        code: 'PCT',
        kind: 'DISCOUNT',
        type: 'PERCENTAGE',
        discountValue: D(c.discountValue),
        shopId: 'shop-1',
        minOrderValue: null,
        maxDiscount: c.maxDiscount === null ? null : D(c.maxDiscount),
    };
}

describe('DiscountCalculator — voucher phần trăm làm tròn xuống tới đồng', () => {
    const calc = new DiscountCalculator();

    it('corpus có đủ bốn ca của plan', () => {
        expect(corpus.cases.map((c) => c.name)).toEqual([
            '12.5% của 99999 ⇒ 12499',
            '10% của 15 ⇒ 1',
            '33% của 100 với maxDiscount 30 ⇒ 30',
            'làm tròn trước khi so maxDiscount: 12.5% của 1001, max 125 ⇒ 125',
        ]);
    });

    describe.each(corpus.cases)('$name', (c) => {
        it('voucher shop', () => {
            const out = calc.apply({
                orders: [{ shopId: 'shop-1', subTotal: D(c.subtotal), shippingFee: D(0) }],
                shopCoupons: new Map([['shop-1', percentCoupon(c)]]),
            });
            expect(out.breakdown.shop.get('shop-1')?.toString()).toBe(c.expected);
            expect(out.perOrder[0].discount.toString()).toBe(c.expected);
            expect(out.finalAmount.toString()).toBe(D(c.subtotal).minus(c.expected).toString());
        });

        it('voucher sàn', () => {
            const out = calc.apply({
                orders: [{ shopId: 'shop-1', subTotal: D(c.subtotal), shippingFee: D(0) }],
                platformCoupon: { ...percentCoupon(c), shopId: null },
            });
            expect(out.breakdown.platform.toString()).toBe(c.expected);
            expect(out.totalDiscount.toString()).toBe(c.expected);
            expect(out.finalAmount.toString()).toBe(D(c.subtotal).minus(c.expected).toString());
        });
    });
});
