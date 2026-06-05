import { describe, it, expect } from 'vitest';
import { formatPrice, getPriceRange, getDiscountPercent } from './formatters';

describe('formatPrice', () => {
    it('formats zero correctly', () => {
        expect(formatPrice(0)).toBe('₫0');
    });

    it('formats round thousands', () => {
        const result = formatPrice(250000);
        expect(result).toMatch(/₫/);
        expect(result).toMatch(/250/);
    });

    it('formats negative price', () => {
        const result = formatPrice(-100);
        expect(result).toContain('₫');
    });
});

describe('getPriceRange', () => {
    it('returns ₫0 for empty SKU list', () => {
        expect(getPriceRange([])).toBe('₫0');
    });

    it('returns single price when all SKUs have same price', () => {
        const skus = [{ price: 100000 }, { price: 100000 }];
        const result = getPriceRange(skus);
        expect(result).not.toContain(' - ');
        expect(result).toContain('₫');
    });

    it('returns range when prices differ', () => {
        const skus = [{ price: 100000 }, { price: 200000 }];
        const result = getPriceRange(skus);
        expect(result).toContain(' - ');
    });

    it('works with a single SKU', () => {
        const result = getPriceRange([{ price: 50000 }]);
        expect(result).not.toContain(' - ');
    });
});

describe('getDiscountPercent', () => {
    it('returns 0 when originalPrice is 0', () => {
        expect(getDiscountPercent(0, 0)).toBe(0);
    });

    it('returns 0 when price equals originalPrice (no discount)', () => {
        expect(getDiscountPercent(100000, 100000)).toBe(0);
    });

    it('returns 0 when price is higher than originalPrice', () => {
        expect(getDiscountPercent(100000, 120000)).toBe(0);
    });

    it('calculates 50% discount correctly', () => {
        expect(getDiscountPercent(200000, 100000)).toBe(50);
    });

    it('calculates 20% discount correctly', () => {
        expect(getDiscountPercent(500000, 400000)).toBe(20);
    });

    it('rounds to nearest integer', () => {
        // 1/3 discount ≈ 33%
        const result = getDiscountPercent(30000, 20000);
        expect(result).toBe(33);
    });
});
