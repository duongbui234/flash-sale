import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { of, throwError } from 'rxjs';
import { Prisma } from 'src/generated/prisma/client';
import { VNPayProvider } from './vnpay.provider';
import { VNPaySigner } from './vnpay.signer';
import type { VNPayConfig } from './vnpay.config';
import type { CreatePaymentRequest, RefundRequest } from '../payment-provider.interface';
import type { CircuitBreakerService } from '../../../../resilience/circuit-breaker.service';

// ─── Fake config ──────────────────────────────────────────────────────────────
const FAKE_CONFIG: Partial<VNPayConfig> = {
    tmnCode: 'VNPAYTESTCODE',
    hashSecret: 'test-hash-secret-for-vnpay',
    baseUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    apiUrl: 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction',
    ipnUrl: 'https://example.com/webhooks/vnpay/ipn',
    returnUrl: 'https://example.com/payment/return',
    apiTimeoutMs: 5000,
    locale: 'vn',
};

function makeProvider() {
    const httpService = {
        post: jest.fn<() => ReturnType<typeof of>>(),
    } as any;
    const cb = {
        fire: jest.fn<(name: string, fn: () => Promise<unknown>) => Promise<unknown>>(
            (_name: string, fn: () => Promise<unknown>) => fn(),
        ),
    } as unknown as CircuitBreakerService;

    const provider = new VNPayProvider(FAKE_CONFIG as VNPayConfig, httpService, cb);
    return { provider, httpService, cb };
}

const baseRequest: CreatePaymentRequest = {
    paymentId: 'pay-uuid-1234',
    amount: new Prisma.Decimal('100000'),
    currencyCode: 'VND',
    orderDescription: 'Thanh toan don hang 001',
    clientIpAddress: '127.0.0.1',
    returnUrl: 'https://example.com/return',
    locale: 'vn',
    expiresAt: new Date('2026-12-24T03:10:00.000Z'),
};

describe('VNPayProvider', () => {
    describe('name', () => {
        it('is VNPAY', () => {
            const { provider } = makeProvider();
            expect(provider.name).toBe('VNPAY');
        });
    });

    describe('createPayment', () => {
        it('returns paymentUrl with vnp_SecureHash', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment(baseRequest);
            expect(result.paymentUrl).toContain('vnp_SecureHash=');
            expect(result.paymentUrl).toContain('https://sandbox.vnpayment.vn');
            expect(result.providerTxnId).toBeUndefined();
        });

        it('uses locale from request when provided', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment({ ...baseRequest, locale: 'en' });
            expect(result.paymentUrl).toContain('vnp_Locale=en');
        });

        it('falls back to config locale when request.locale is undefined', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment({ ...baseRequest, locale: undefined });
            expect(result.paymentUrl).toContain('vnp_Locale=vn');
        });

        it('includes vnp_NotifyUrl when ipnUrl configured', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment(baseRequest);
            expect(result.paymentUrl).toContain('vnp_NotifyUrl=');
        });

        it('excludes vnp_NotifyUrl when ipnUrl is empty', async () => {
            const noIpnConfig = { ...FAKE_CONFIG, ipnUrl: '' } as VNPayConfig;
            const httpService = { post: jest.fn<() => ReturnType<typeof of>>() } as any;
            const cb = {
                fire: jest.fn((_: string, fn: () => Promise<unknown>) => fn()),
            } as unknown as CircuitBreakerService;
            const provider = new VNPayProvider(noIpnConfig, httpService, cb);
            const result = await provider.createPayment(baseRequest);
            expect(result.paymentUrl).not.toContain('vnp_NotifyUrl=');
        });

        it('multiplies amount ×100 for VNPay smallest unit', async () => {
            const { provider } = makeProvider();
            const result = await provider.createPayment({ ...baseRequest, amount: new Prisma.Decimal('50000') });
            // 50000 × 100 = 5000000
            expect(result.paymentUrl).toContain('vnp_Amount=5000000');
        });

        it('vnp_ExpireDate = request.expiresAt (hạn đã kẹp theo hạn đơn), không tự đặt now + 15 phút', async () => {
            const { provider } = makeProvider();
            const expiresAt = new Date('2026-12-24T03:10:00.000Z');
            const result = await provider.createPayment({ ...baseRequest, expiresAt });
            const params = new URL(result.paymentUrl).searchParams;
            // 03:10 UTC = 10:10 giờ VN
            expect(params.get('vnp_ExpireDate')).toBe('20261224101000');
            expect(result.expiresAt).toEqual(expiresAt);
        });
    });

    describe('verifyWebhook', () => {
        let provider: VNPayProvider;
        let signer: VNPaySigner;

        beforeEach(() => {
            provider = makeProvider().provider;
            signer = new VNPaySigner(FAKE_CONFIG.hashSecret!);
        });

        it('returns isValid=false for missing hash', () => {
            const result = provider.verifyWebhook({ vnp_TxnRef: 'p1', vnp_Amount: '10000000' });
            expect(result.isValid).toBe(false);
        });

        it('returns isValid=true for valid signature', () => {
            const payload: Record<string, string> = {
                vnp_TxnRef: 'pay-uuid-1234',
                vnp_TransactionNo: 'txn-999',
                vnp_Amount: '10000000',
                vnp_ResponseCode: '00',
                vnp_TransactionStatus: '00',
            };
            const url = signer.buildPaymentUrl('https://base.com', payload as any);
            const qs = url.split('?')[1];
            const params = Object.fromEntries(new URLSearchParams(qs).entries());
            const result = provider.verifyWebhook(params);
            expect(result.isValid).toBe(true);
        });

        it('isSuccess=true when both response codes are 00', () => {
            const payload: Record<string, string> = {
                vnp_TxnRef: 'p1',
                vnp_TransactionNo: 'txn-1',
                vnp_Amount: '5000000',
                vnp_ResponseCode: '00',
                vnp_TransactionStatus: '00',
            };
            const url = signer.buildPaymentUrl('https://base.com', payload as any);
            const params = Object.fromEntries(new URLSearchParams(url.split('?')[1]).entries());
            const result = provider.verifyWebhook(params);
            expect(result.isSuccess).toBe(true);
            expect(result.amount.toString()).toBe('50000'); // 5000000 ÷ 100
        });

        it('isSuccess=false when responseCode != 00', () => {
            const payload: Record<string, string> = {
                vnp_TxnRef: 'p1',
                vnp_TransactionNo: 'txn-1',
                vnp_Amount: '5000000',
                vnp_ResponseCode: '24',
                vnp_TransactionStatus: '02',
            };
            const url = signer.buildPaymentUrl('https://base.com', payload as any);
            const params = Object.fromEntries(new URLSearchParams(url.split('?')[1]).entries());
            const result = provider.verifyWebhook(params);
            expect(result.isSuccess).toBe(false);
            expect(result.responseCode).toBe('24');
        });

        it('handles missing fields gracefully', () => {
            const result = provider.verifyWebhook({});
            expect(result.paymentId).toBe('');
            expect(result.providerTxnId).toBe('');
            expect(result.responseCode).toBe('');
            expect(result.amount.toString()).toBe('0');
        });
    });

    describe('refund', () => {
        const refundRequest: RefundRequest = {
            paymentId: 'pay-1',
            providerTxnId: 'txn-123',
            amount: new Prisma.Decimal('100000'),
            reason: 'Customer request',
            clientIpAddress: '10.0.0.1',
            initiatedBy: 'admin-1',
        };

        it('returns success=true when provider returns 00', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(
                of({ data: { vnp_ResponseCode: '00', vnp_TransactionNo: 'refund-txn-1' } }),
            );
            const result = await provider.refund(refundRequest);
            expect(result.success).toBe(true);
            expect(result.providerRefundId).toBe('refund-txn-1');
            expect(result.errorCode).toBeUndefined();
        });

        it('returns success=false with errorCode when provider returns non-00', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '99', vnp_TransactionNo: '' } }));
            const result = await provider.refund(refundRequest);
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('99');
            expect(result.providerRefundId).toBeUndefined();
        });

        it('returns success=false on network error', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(throwError(() => new Error('Network timeout')));
            const result = await provider.refund(refundRequest);
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('NETWORK_ERROR');
            expect(result.errorMessage).toBe('Network timeout');
        });

        it('handles missing vnp_ResponseCode in response', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: {} }));
            const result = await provider.refund(refundRequest);
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('');
        });
    });

    describe('getPaymentStatus', () => {
        it('returns PENDING stub', async () => {
            const { provider } = makeProvider();
            const result = await provider.getPaymentStatus('txn-stub');
            expect(result.status).toBe('PENDING');
            expect(result.rawResponse['stub']).toBe(true);
        });
    });
});
