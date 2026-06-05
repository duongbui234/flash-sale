import { describe, it, expect } from '@jest/globals';
import { Prisma } from 'src/generated/prisma/client';
import { PaymentConfirmedEvent } from './payment-confirmed.event';
import { PaymentExpiredEvent } from './payment-expired.event';
import { PaymentFailedEvent } from './payment-failed.event';
import { PaymentRefundedEvent } from './payment-refunded.event';

const amount = new Prisma.Decimal('100000');

describe('PaymentConfirmedEvent', () => {
    it('stores payload', () => {
        const payload = {
            paymentId: 'p1',
            groupId: 'g1',
            userId: 'u1',
            amount,
            currencyCode: 'VND',
            provider: 'VNPAY',
            providerTxnId: 'txn-1',
            paidAt: new Date(),
            occurredAt: new Date(),
        };
        const ev = new PaymentConfirmedEvent(payload);
        expect(ev.payload).toBe(payload);
        expect(ev.payload.paymentId).toBe('p1');
    });
});

describe('PaymentExpiredEvent', () => {
    it('stores payload', () => {
        const payload = {
            paymentId: 'p2',
            groupId: 'g2',
            userId: null,
            amount,
            expiredAt: new Date(),
            occurredAt: new Date(),
        };
        const ev = new PaymentExpiredEvent(payload);
        expect(ev.payload).toBe(payload);
        expect(ev.payload.userId).toBeNull();
    });
});

describe('PaymentFailedEvent', () => {
    it('stores payload', () => {
        const payload = {
            paymentId: 'p3',
            groupId: 'g3',
            userId: 'u3',
            amount,
            provider: 'MOMO',
            providerTxnId: null,
            responseCode: '24',
            failedAt: new Date(),
            occurredAt: new Date(),
        };
        const ev = new PaymentFailedEvent(payload);
        expect(ev.payload).toBe(payload);
        expect(ev.payload.responseCode).toBe('24');
    });
});

describe('PaymentRefundedEvent', () => {
    it('stores payload', () => {
        const payload = {
            paymentId: 'p4',
            groupId: 'g4',
            userId: 'u4',
            amount,
            refundReason: 'customer request',
            refundedBy: 'admin-1',
            refundTxnId: 'rt-1',
            providerRefundId: 'prov-rfnd-1',
            refundedAt: new Date(),
            occurredAt: new Date(),
        };
        const ev = new PaymentRefundedEvent(payload);
        expect(ev.payload).toBe(payload);
        expect(ev.payload.refundReason).toBe('customer request');
    });
});
