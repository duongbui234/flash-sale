import { describe, it, expect } from '@jest/globals';
import { PaymentStatus } from 'src/generated/prisma/client';
import { canTransition, assertPaymentTransition } from './payment-state-machine';

describe('payment-state-machine', () => {
    describe('canTransition', () => {
        it('PENDING → COMPLETED is valid', () => {
            expect(canTransition(PaymentStatus.PENDING, PaymentStatus.COMPLETED)).toBe(true);
        });

        it('PENDING → FAILED is valid', () => {
            expect(canTransition(PaymentStatus.PENDING, PaymentStatus.FAILED)).toBe(true);
        });

        it('PENDING → EXPIRED is valid', () => {
            expect(canTransition(PaymentStatus.PENDING, PaymentStatus.EXPIRED)).toBe(true);
        });

        it('COMPLETED → REFUNDED is valid', () => {
            expect(canTransition(PaymentStatus.COMPLETED, PaymentStatus.REFUNDED)).toBe(true);
        });

        it('PENDING → REFUNDED is invalid', () => {
            expect(canTransition(PaymentStatus.PENDING, PaymentStatus.REFUNDED)).toBe(false);
        });

        it('COMPLETED → PENDING is invalid', () => {
            expect(canTransition(PaymentStatus.COMPLETED, PaymentStatus.PENDING)).toBe(false);
        });

        it('FAILED → COMPLETED is invalid', () => {
            expect(canTransition(PaymentStatus.FAILED, PaymentStatus.COMPLETED)).toBe(false);
        });

        it('EXPIRED → PENDING is invalid', () => {
            expect(canTransition(PaymentStatus.EXPIRED, PaymentStatus.PENDING)).toBe(false);
        });

        it('REFUNDED → COMPLETED is invalid', () => {
            expect(canTransition(PaymentStatus.REFUNDED, PaymentStatus.COMPLETED)).toBe(false);
        });

        it('returns false for unknown from status', () => {
            expect(canTransition('UNKNOWN' as PaymentStatus, PaymentStatus.COMPLETED)).toBe(false);
        });
    });

    describe('assertPaymentTransition', () => {
        it('does not throw for valid transition', () => {
            expect(() => assertPaymentTransition(PaymentStatus.PENDING, PaymentStatus.COMPLETED)).not.toThrow();
        });

        it('throws for invalid transition', () => {
            expect(() => assertPaymentTransition(PaymentStatus.FAILED, PaymentStatus.COMPLETED)).toThrow(
                /Invalid payment transition/,
            );
        });

        it('throws with REFUNDED → PENDING', () => {
            expect(() => assertPaymentTransition(PaymentStatus.REFUNDED, PaymentStatus.PENDING)).toThrow(
                /REFUNDED → PENDING/,
            );
        });
    });
});
