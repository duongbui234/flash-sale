import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Prisma } from 'src/generated/prisma/client';
import { MockProvider } from './mock.provider';
import { MockSigner } from './mock.signer';
import type { MockConfig } from './mock.config';
import type { CreatePaymentRequest } from '../payment-provider.interface';

const FAKE_CONFIG: Partial<MockConfig> = {
    hashSecret: 'test-secret-1234567890',
    delayMs: 500,
    failRate: 0.0,
    frontendUrl: 'https://frontend.test',
};

function makeProvider() {
    const confirmQueue = {
        add: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as any;

    const provider = new MockProvider(FAKE_CONFIG as MockConfig, confirmQueue);
    return { provider, confirmQueue };
}

const baseRequest: CreatePaymentRequest = {
    paymentId: 'pay-mock-1234',
    amount: new Prisma.Decimal('75000'),
    currencyCode: 'VND',
    orderDescription: 'Mock order',
    clientIpAddress: '127.0.0.1',
    returnUrl: 'https://frontend.test/payment/return',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    createdAt: new Date(),
};

describe('MockProvider', () => {
    describe('name', () => {
        it('is MOCK', () => {
            const { provider } = makeProvider();
            expect(provider.name).toBe('MOCK');
        });

        it('refundTimeoutMs = 0 (hoàn giả không gọi mạng)', () => {
            const { provider } = makeProvider();
            expect(provider.refundTimeoutMs).toBe(0);
        });
    });

    describe('createPayment', () => {
        it('schedules a BullMQ job', async () => {
            const { provider, confirmQueue } = makeProvider();
            await provider.createPayment(baseRequest);
            expect(confirmQueue.add).toHaveBeenCalledTimes(1);
            expect(confirmQueue.add).toHaveBeenCalledWith(
                'mock-confirm',
                expect.objectContaining({ paymentId: 'pay-mock-1234' }),
                expect.objectContaining({ delay: 500, jobId: 'pay-mock-1234' }),
            );
        });

        it('returns a mock paymentUrl', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment(baseRequest);
            expect(result.paymentUrl).toContain('pay-mock-1234');
            expect(result.paymentUrl).toContain('mock-pending');
        });

        it('returns a MOCK-prefixed providerTxnId', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment(baseRequest);
            expect(result.providerTxnId).toMatch(/^MOCK-[A-F0-9]{8}$/);
        });

        it('returns expiresAt ~15 minutes from now', async () => {
            const before = Date.now();
            const { provider } = makeProvider();
            const result = await provider.createPayment(baseRequest);
            const after = Date.now();
            expect(result.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + 14 * 60 * 1000);
            expect(result.expiresAt!.getTime()).toBeLessThanOrEqual(after + 15 * 60 * 1000 + 1000);
        });

        it('uses paymentId as jobId for idempotency', async () => {
            const { provider, confirmQueue } = makeProvider();
            await provider.createPayment(baseRequest);
            const callArgs = confirmQueue.add.mock.calls[0];
            expect((callArgs[2] as Record<string, unknown>).jobId).toBe('pay-mock-1234');
        });
    });

    describe('verifyWebhook', () => {
        let provider: MockProvider;
        let signer: MockSigner;

        beforeEach(() => {
            provider = makeProvider().provider;
            signer = new MockSigner(FAKE_CONFIG.hashSecret!);
        });

        it('returns isValid=false for missing hash', () => {
            const result = provider.verifyWebhook({ mock_TxnRef: 'p1' });
            expect(result.isValid).toBe(false);
        });

        it('returns isValid=true for valid signature', () => {
            const payload = {
                mock_TxnRef: 'p1',
                mock_TransactionNo: 'txn-1',
                mock_Amount: '75000',
                mock_ResponseCode: '00',
                mock_TransactionStatus: '00',
                mock_PayDate: '20260101120000',
            };
            const sig = signer.sign(payload);
            const result = provider.verifyWebhook({ ...payload, mock_SecureHash: sig });
            expect(result.isValid).toBe(true);
            expect(result.isSuccess).toBe(true);
            expect(result.paymentId).toBe('p1');
            expect(result.amount.toString()).toBe('75000');
        });

        it('isSuccess=false when responseCode != 00', () => {
            const payload = {
                mock_TxnRef: 'p1',
                mock_TransactionNo: 'txn-2',
                mock_Amount: '50000',
                mock_ResponseCode: '24',
                mock_TransactionStatus: '02',
                mock_PayDate: '20260101120000',
            };
            const sig = signer.sign(payload);
            const result = provider.verifyWebhook({ ...payload, mock_SecureHash: sig });
            expect(result.isValid).toBe(true);
            expect(result.isSuccess).toBe(false);
            expect(result.responseCode).toBe('24');
        });

        it('handles empty payload gracefully', () => {
            const result = provider.verifyWebhook({});
            expect(result.paymentId).toBe('');
            expect(result.amount.toString()).toBe('0');
        });
    });

    describe('refund', () => {
        it('always returns success=true', async () => {
            const { provider } = makeProvider();
            const result = await provider.refund({
                paymentId: 'p1',
                providerTxnId: 'txn-1',
                amount: new Prisma.Decimal('50000'),
                reason: 'test',
                clientIpAddress: '127.0.0.1',
                initiatedBy: 'admin-1',
                fullRefund: true,
                originalCreatedAt: new Date(),
            });
            expect(result.success).toBe(true);
            expect(result.outcome).toBe('SUCCEEDED');
        });

        it('returns MOCK-RFND-prefixed providerRefundId', async () => {
            const { provider } = makeProvider();
            const result = await provider.refund({
                paymentId: 'p1',
                providerTxnId: 'txn-1',
                amount: new Prisma.Decimal('100'),
                reason: 'test',
                clientIpAddress: '127.0.0.1',
                initiatedBy: 'admin-1',
                fullRefund: false,
                originalCreatedAt: new Date(),
            });
            expect(result.providerRefundId).toMatch(/^MOCK-RFND-[A-F0-9]{8}$/);
        });
    });

    describe('getPaymentStatus', () => {
        it('returns PENDING stub', async () => {
            const { provider } = makeProvider();
            const result = await provider.getPaymentStatus('txn-stub');
            expect(result.status).toBe('PENDING');
            expect(result.rawResponse['simulated']).toBe(true);
        });
    });
});
