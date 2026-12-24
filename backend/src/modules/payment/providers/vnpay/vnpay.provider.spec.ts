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
    createdAt: new Date('2026-12-24T02:55:07.000Z'),
};

describe('VNPayProvider', () => {
    describe('name', () => {
        it('is VNPAY', () => {
            const { provider } = makeProvider();
            expect(provider.name).toBe('VNPAY');
        });

        it('refundTimeoutMs = timeout HTTP của API (VNPAY_API_TIMEOUT_MS)', () => {
            const { provider } = makeProvider();
            expect(provider.refundTimeoutMs).toBe(5000);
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

        it('vnp_CreateDate = request.createdAt (payments.created_at), không lấy giờ dựng URL', async () => {
            const { provider } = makeProvider();
            const first = await provider.createPayment(baseRequest);
            // Dựng lại vài phút sau (nhánh trả lại PENDING) vẫn giữ đúng ngày gốc.
            jest.useFakeTimers({ now: new Date('2026-12-24T03:05:00.000Z') });
            try {
                const rebuilt = await provider.createPayment(baseRequest);
                // 02:55:07 UTC = 09:55:07 giờ VN
                expect(new URL(first.paymentUrl).searchParams.get('vnp_CreateDate')).toBe('20261224095507');
                expect(new URL(rebuilt.paymentUrl).searchParams.get('vnp_CreateDate')).toBe('20261224095507');
            } finally {
                jest.useRealTimers();
            }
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
            fullRefund: true,
            originalCreatedAt: new Date('2026-12-20T01:02:03.000Z'),
        };

        function sentBody(httpService: { post: jest.Mock }): Record<string, string> {
            return httpService.post.mock.calls[0][1] as Record<string, string>;
        }

        it('returns success=true when provider returns 00', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(
                of({ data: { vnp_ResponseCode: '00', vnp_TransactionNo: 'refund-txn-1' } }),
            );
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('SUCCEEDED');
            expect(result.success).toBe(true);
            expect(result.providerRefundId).toBe('refund-txn-1');
            expect(result.errorCode).toBeUndefined();
        });

        it('returns success=false with errorCode when provider returns non-00', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '99', vnp_TransactionNo: '' } }));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('99');
            expect(result.providerRefundId).toBeUndefined();
        });

        it('returns success=false on network error', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(throwError(() => new Error('Network timeout')));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('NETWORK_ERROR');
            expect(result.errorMessage).toBe('Network timeout');
        });

        it('handles missing vnp_ResponseCode in response', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: {} }));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('');
        });

        it.each(['02', '03', '91', '95', '97'])('mã %s ⇒ DECLINED (từ chối rõ ràng)', async (code) => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: code } }));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('DECLINED');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe(code);
        });

        it('mã 94 (VNPAY đang xử lý yêu cầu trước) ⇒ UNKNOWN', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '94' } }));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
        });

        it('HTTP không 2xx (axios ném) ⇒ UNKNOWN', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(throwError(() => new Error('Request failed with status code 502')));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.errorCode).toBe('NETWORK_ERROR');
        });

        it('thân trả về không phải object ⇒ UNKNOWN', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: '<html>gateway</html>' }));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('UNKNOWN');
        });

        it('breaker đang mở (request chưa gửi) ⇒ DECLINED, không gọi HTTP', async () => {
            const { provider, httpService, cb } = makeProvider();
            const open = Object.assign(new Error('Breaker is open'), { code: 'EOPENBREAKER' });
            (cb.fire as unknown as jest.Mock).mockImplementation(() => Promise.reject(open));
            const result = await provider.refund(refundRequest);
            expect(result.outcome).toBe('DECLINED');
            expect(result.errorCode).toBe('CIRCUIT_OPEN');
            expect(httpService.post).not.toHaveBeenCalled();
        });

        it("hoàn đủ ⇒ vnp_TransactionType '02'; hoàn một phần ⇒ '03'", async () => {
            const full = makeProvider();
            full.httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '00' } }));
            await full.provider.refund(refundRequest);
            expect(sentBody(full.httpService).vnp_TransactionType).toBe('02');

            const partial = makeProvider();
            partial.httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '00' } }));
            await partial.provider.refund({ ...refundRequest, fullRefund: false, amount: new Prisma.Decimal('40000') });
            expect(sentBody(partial.httpService).vnp_TransactionType).toBe('03');
            expect(sentBody(partial.httpService).vnp_Amount).toBe('4000000');
        });

        it('vnp_TransactionDate = originalCreatedAt (giờ VN), không phải giờ gọi hoàn', async () => {
            const { provider, httpService } = makeProvider();
            httpService.post.mockReturnValue(of({ data: { vnp_ResponseCode: '00' } }));
            await provider.refund(refundRequest);
            // 01:02:03 UTC = 08:02:03 giờ VN
            expect(sentBody(httpService).vnp_TransactionDate).toBe('20261220080203');
            expect(sentBody(httpService).vnp_CreateDate).not.toBe('20261220080203');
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
