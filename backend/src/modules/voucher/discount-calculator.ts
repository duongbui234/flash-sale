import { Injectable } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';

const D = (n: number | string) => new Prisma.Decimal(n);
const ZERO = D(0);

export interface CouponSnapshot {
    id: string;
    code: string;
    kind: 'DISCOUNT' | 'SHIPPING';
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    discountValue: Prisma.Decimal;
    shopId: string | null;
    minOrderValue: Prisma.Decimal | null;
    maxDiscount: Prisma.Decimal | null;
}

export interface ApplyInput {
    orders: { shopId: string; subTotal: Prisma.Decimal; shippingFee: Prisma.Decimal }[];
    platformCoupon?: CouponSnapshot;
    shopCoupons?: Map<string, CouponSnapshot>;
    shippingCoupon?: CouponSnapshot;
}

export interface PerOrderResult {
    shopId: string;
    discount: Prisma.Decimal;
    shippingFee: Prisma.Decimal;
}

export interface ApplyOutput {
    perOrder: PerOrderResult[];
    breakdown: {
        platform: Prisma.Decimal;
        shop: Map<string, Prisma.Decimal>;
        shipping: Prisma.Decimal;
    };
    totalDiscount: Prisma.Decimal;
    finalAmount: Prisma.Decimal;
    warnings: string[];
    blocking: string[];
}

@Injectable()
export class DiscountCalculator {
    apply(input: ApplyInput): ApplyOutput {
        const warnings: string[] = [];
        const blocking: string[] = [];

        // Working state: discount + shippingFee per order (mutated through stages)
        const work = input.orders.map((o) => ({
            shopId: o.shopId,
            subTotal: o.subTotal,
            discount: ZERO,
            shippingFee: o.shippingFee,
        }));

        const shopBreakdown = new Map<string, Prisma.Decimal>();
        let platformDiscount = ZERO;
        let shippingDiscount = ZERO;

        // Stage B: shop voucher per shop
        if (input.shopCoupons) {
            for (const [shopId, coupon] of input.shopCoupons) {
                const order = work.find((o) => o.shopId === shopId);
                if (!order) {
                    warnings.push(`Shop voucher ${coupon.code} skipped — shop ${shopId} not in cart`);
                    continue;
                }
                const min = coupon.minOrderValue ?? ZERO;
                if (order.subTotal.lt(min)) {
                    blocking.push(`Voucher ${coupon.code} cần đơn shop ≥ ${min.toString()}`);
                    continue;
                }
                const amount = this.computeDiscountAmount(coupon, order.subTotal);
                order.discount = order.discount.plus(amount);
                shopBreakdown.set(shopId, amount);
            }
        }

        // Stage A: platform voucher — pro-rata on remaining subtotal-after-shop
        if (input.platformCoupon) {
            const c = input.platformCoupon;
            const remainingSum = work.reduce((s, o) => s.plus(o.subTotal.minus(o.discount)), ZERO);
            const min = c.minOrderValue ?? ZERO;
            if (remainingSum.lt(min)) {
                blocking.push(`Voucher ${c.code} cần đơn ≥ ${min.toString()}`);
            } else {
                const totalAmount = this.computeDiscountAmount(c, remainingSum);
                const weights = work.map((o) => o.subTotal.minus(o.discount));
                const dist = this.distribute(totalAmount, weights);
                dist.forEach((d, i) => {
                    work[i].discount = work[i].discount.plus(d);
                });
                platformDiscount = totalAmount;
            }
        }

        // Stage C: shipping voucher — capped at sum(shippingFee), pro-rata distribute the discount
        if (input.shippingCoupon) {
            const c = input.shippingCoupon;
            const itemSum = work.reduce((s, o) => s.plus(o.subTotal), ZERO);
            const shipSum = work.reduce((s, o) => s.plus(o.shippingFee), ZERO);
            const min = c.minOrderValue ?? ZERO;
            if (itemSum.lt(min)) {
                blocking.push(`Voucher ship ${c.code} cần đơn hàng ≥ ${min.toString()}`);
            } else {
                const cap = c.discountValue.lt(shipSum) ? c.discountValue : shipSum;
                const weights = work.map((o) => o.shippingFee);
                const dist = this.distribute(cap, weights);
                dist.forEach((d, i) => {
                    work[i].shippingFee = work[i].shippingFee.minus(d);
                });
                shippingDiscount = cap;
            }
        }

        const perOrder = work.map((o) => ({
            shopId: o.shopId,
            discount: o.discount,
            shippingFee: o.shippingFee,
        }));

        const shopSum = Array.from(shopBreakdown.values()).reduce((s, v) => s.plus(v), ZERO);
        const totalDiscount = platformDiscount.plus(shopSum).plus(shippingDiscount);
        const finalAmount = work.reduce((s, o) => s.plus(o.subTotal).minus(o.discount).plus(o.shippingFee), ZERO);

        return {
            perOrder,
            breakdown: { platform: platformDiscount, shop: shopBreakdown, shipping: shippingDiscount },
            totalDiscount,
            finalAmount,
            warnings,
            blocking,
        };
    }

    private computeDiscountAmount(c: CouponSnapshot, subtotal: Prisma.Decimal): Prisma.Decimal {
        if (c.type === 'PERCENTAGE') {
            // Làm tròn xuống tới đồng trước khi so maxDiscount (QĐ4b-10), để tổng đơn ra số nguyên đồng.
            const raw = subtotal.mul(c.discountValue).div(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN);
            return c.maxDiscount && raw.gt(c.maxDiscount) ? c.maxDiscount : raw;
        }
        // FIXED_AMOUNT
        return c.discountValue.lt(subtotal) ? c.discountValue : subtotal;
    }

    /**
     * Hamilton's largest-remainder method.
     * Distributes integer `total` across `weights.length` slots,
     * minimising rounding error and guaranteeing sum(result) === total.
     */
    private distribute(total: Prisma.Decimal, weights: Prisma.Decimal[]): Prisma.Decimal[] {
        const sumW = weights.reduce((s, w) => s.plus(w), ZERO);
        if (sumW.isZero()) return weights.map(() => ZERO);

        const exact = weights.map((w) => total.mul(w).div(sumW));
        const floored = exact.map((e) => e.floor());
        const flooredSum = floored.reduce((s, f) => s.plus(f), ZERO);
        const remainder = total.minus(flooredSum);

        const fracs = exact.map((e, i) => ({ i, frac: e.minus(floored[i]) })).sort((a, b) => b.frac.cmp(a.frac));

        const remainderNum = remainder.toNumber();
        for (let k = 0; k < remainderNum; k++) {
            floored[fracs[k % fracs.length].i] = floored[fracs[k % fracs.length].i].plus(1);
        }
        return floored;
    }
}
