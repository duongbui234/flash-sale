import { describe, it, expect } from '@jest/globals';
import { Money, CurrencyCode } from './money';

describe('Money', () => {
    describe('of()', () => {
        it('rounds float input to integer (đồng)', () => {
            expect(Money.of(99000.4).amount).toBe(99000);
            expect(Money.of(99000.6).amount).toBe(99001);
        });
        it('defaults to VND', () => {
            expect(Money.of(1000).currency).toBe(CurrencyCode.VND);
        });
        it('throws on negative', () => {
            expect(() => Money.of(-1)).toThrow('cannot be negative');
        });
    });

    it('zero() is 0 VND', () => {
        expect(Money.zero().amount).toBe(0);
    });

    describe('add / subtract', () => {
        it('adds same currency', () => {
            expect(Money.of(1000).add(Money.of(500)).amount).toBe(1500);
        });
        it('subtracts same currency', () => {
            expect(Money.of(1000).subtract(Money.of(400)).amount).toBe(600);
        });
        it('throws when subtraction goes negative', () => {
            expect(() => Money.of(100).subtract(Money.of(200))).toThrow('negative after subtraction');
        });
        it('throws on currency mismatch', () => {
            expect(() => Money.of(100, CurrencyCode.VND).add(Money.of(100, CurrencyCode.USD))).toThrow(
                'Currency mismatch',
            );
        });
    });

    describe('multiply / applyDiscount', () => {
        it('multiplies and rounds', () => {
            expect(Money.of(1000).multiply(1.5).amount).toBe(1500);
            expect(Money.of(333).multiply(0.5).amount).toBe(167);
        });
        it('applies discount percentage', () => {
            expect(Money.of(1000).applyDiscount(10).amount).toBe(900);
        });
        it('throws on invalid discount', () => {
            expect(() => Money.of(1000).applyDiscount(-1)).toThrow('Invalid discount');
            expect(() => Money.of(1000).applyDiscount(101)).toThrow('Invalid discount');
        });
    });

    describe('comparison', () => {
        it('isGreaterThan', () => {
            expect(Money.of(1000).isGreaterThan(Money.of(500))).toBe(true);
            expect(Money.of(500).isGreaterThan(Money.of(1000))).toBe(false);
        });
        it('isGreaterThan throws on mismatch', () => {
            expect(() => Money.of(1, CurrencyCode.VND).isGreaterThan(Money.of(1, CurrencyCode.USD))).toThrow(
                'Currency mismatch',
            );
        });
        it('equals checks amount + currency', () => {
            expect(Money.of(1000).equals(Money.of(1000))).toBe(true);
            expect(Money.of(1000).equals(Money.of(1000, CurrencyCode.USD))).toBe(false);
        });
    });

    describe('serialization', () => {
        it('toJSON', () => {
            expect(Money.of(1000).toJSON()).toEqual({ amount: 1000, currency: 'VND' });
        });
        it('toDisplay formats vi-VN', () => {
            expect(Money.of(99000).toDisplay()).toContain('99');
        });
    });
});
