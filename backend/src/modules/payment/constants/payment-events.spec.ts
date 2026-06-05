import { describe, it, expect } from '@jest/globals';
import { PAYMENT_ROUTING_KEYS } from './payment-events';

describe('PAYMENT_ROUTING_KEYS', () => {
    it('FAILED is payment.failed', () => {
        expect(PAYMENT_ROUTING_KEYS.FAILED).toBe('payment.failed');
    });

    it('is a const object with FAILED key', () => {
        expect(Object.keys(PAYMENT_ROUTING_KEYS)).toContain('FAILED');
    });
});
