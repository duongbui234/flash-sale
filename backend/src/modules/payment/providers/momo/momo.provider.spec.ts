import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { HttpService } from '@nestjs/axios';
import { BadGatewayException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import * as crypto from 'crypto';
import { Prisma } from 'src/generated/prisma/client';

import { MoMoProvider } from './momo.provider';
import { MoMoSigner } from './momo.signer';
import type { MoMoConfig } from './momo.config';
import type { CreatePaymentRequest, RefundRequest } from '../payment-provider.interface';

// ─── Test fixtures — fake config trực tiếp (không dùng ConfigService) ─────

const FAKE_CONFIG: MoMoConfig = {
    partnerCode: 'MOMO_TEST',
    accessKey: 'test-access-key',
    secretKey: 'test-secret-key',
    endpoint: 'https://test-payment.momo.vn/v2/gateway/api/create',
    refundEndpoint: 'https://test-payment.momo.vn/v2/gateway/api/refund',
    queryEndpoint: 'https://test-payment.momo.vn/v2/gateway/api/query',
    ipnUrl: 'https://app.example.com/api/payment/momo/ipn',
    redirectUrl: 'https://app.example.com/payment/return',
} as MoMoConfig;

// Helper: tính HMAC-SHA256 hex giống signer (dùng cho mock IPN signature)
const hmac = (rawString: string, secret: string): string =>
    crypto.createHmac('sha256', secret).update(rawString, 'utf-8').digest('hex');

// Helper: build raw string IPN giống MoMoSigner.verifyIpnSignature
const buildIpnRawString = (p: {
    accessKey: string;
    amount: string;
    extraData: string;
    message: string;
    orderId: string;
    orderInfo: string;
    orderType: string;
    partnerCode: string;
    payType: string;
    requestId: string;
    responseTime: string;
    resultCode: string;
    transId: string;
}): string =>
    `accessKey=${p.accessKey}` +
    `&amount=${p.amount}` +
    `&extraData=${p.extraData}` +
    `&message=${p.message}` +
    `&orderId=${p.orderId}` +
    `&orderInfo=${p.orderInfo}` +
    `&orderType=${p.orderType}` +
    `&partnerCode=${p.partnerCode}` +
    `&payType=${p.payType}` +
    `&requestId=${p.requestId}` +
    `&responseTime=${p.responseTime}` +
    `&resultCode=${p.resultCode}` +
    `&transId=${p.transId}`;

// Helper: tạo IPN payload (Record<string, string>) hợp lệ với signature đúng
const makeValidIpn = (overrides: Partial<Record<string, string>> = {}): Record<string, string> => {
    const base = {
        partnerCode: FAKE_CONFIG.partnerCode,
        orderId: 'pay-uuid-123',
        requestId: 'req-uuid-123',
        amount: '50000',
        orderInfo: 'Pay order',
        orderType: 'momo_wallet',
        transId: '987654321',
        resultCode: '0',
        message: 'Successful.',
        payType: 'qr',
        responseTime: '1700000000000',
        extraData: '',
        ...overrides,
    };
    const rawString = buildIpnRawString({
        accessKey: FAKE_CONFIG.accessKey,
        amount: base.amount,
        extraData: base.extraData,
        message: base.message,
        orderId: base.orderId,
        orderInfo: base.orderInfo,
        orderType: base.orderType,
        partnerCode: base.partnerCode,
        payType: base.payType,
        requestId: base.requestId,
        responseTime: base.responseTime,
        resultCode: base.resultCode,
        transId: base.transId,
    });
    const signature = hmac(rawString, FAKE_CONFIG.secretKey);
    return { ...base, signature };
};

// Helper: build minimal CreatePaymentRequest
const makeCreateRequest = (overrides: Partial<CreatePaymentRequest> = {}): CreatePaymentRequest => ({
    paymentId: 'pay-uuid-123',
    amount: new Prisma.Decimal(50000),
    currencyCode: 'VND',
    orderDescription: 'Thanh toán đơn ORD-1',
    clientIpAddress: '127.0.0.1',
    returnUrl: 'https://app.example.com/payment/return',
    locale: 'vn',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    createdAt: new Date(),
    ...overrides,
});

// Helper: build minimal RefundRequest
const makeRefundRequest = (overrides: Partial<RefundRequest> = {}): RefundRequest => ({
    paymentId: 'pay-uuid-123',
    providerTxnId: '987654321',
    amount: new Prisma.Decimal(50000),
    reason: 'Buyer dispute',
    clientIpAddress: '127.0.0.1',
    initiatedBy: 'admin-uuid',
    fullRefund: true,
    originalCreatedAt: new Date('2026-12-20T01:02:03.000Z'),
    ...overrides,
});

describe('MoMoProvider', () => {
    let provider: MoMoProvider;
    let httpService: jest.Mocked<Pick<HttpService, 'post'>>;
    let signer: MoMoSigner;

    beforeEach(() => {
        signer = new MoMoSigner();
        httpService = {
            post: jest.fn(),
        } as unknown as jest.Mocked<Pick<HttpService, 'post'>>;
        // Phase 13 — fake CircuitBreakerService that just executes the action (no breaker behavior in unit test).
        const fakeCb = {
            fire: async <T>(_name: string, action: () => Promise<T>) => action(),
            isOpen: () => false,
            getState: () => 'CLOSED' as const,
        };
        provider = new MoMoProvider(
            FAKE_CONFIG,
            signer,
            httpService as unknown as HttpService,
            fakeCb as unknown as ConstructorParameters<typeof MoMoProvider>[3],
        );
    });

    // ─── createPayment ────────────────────────────────────────────────

    describe('createPayment', () => {
        it('happy path — return paymentUrl, providerTxnId, expiresAt + signature đúng', async () => {
            const fakePayUrl = 'https://test-payment.momo.vn/pay/abc123';
            const fakeRequestId = 'srv-req-id-1';
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        requestId: fakeRequestId,
                        orderId: 'pay-uuid-123',
                        amount: 50000,
                        responseTime: 1700000000000,
                        message: 'Success',
                        resultCode: 0,
                        payUrl: fakePayUrl,
                    },
                }) as never,
            );

            const result = await provider.createPayment(makeCreateRequest());

            expect(result.paymentUrl).toBe(fakePayUrl);
            expect(result.providerTxnId).toBe(fakeRequestId);
            expect(result.expiresAt).toBeInstanceOf(Date);

            // Verify signature trong body POST đúng
            expect(httpService.post).toHaveBeenCalledTimes(1);
            const callArgs = httpService.post.mock.calls[0];
            expect(callArgs[0]).toBe(FAKE_CONFIG.endpoint);
            const body = callArgs[1] as Record<string, unknown>;
            expect(body.partnerCode).toBe(FAKE_CONFIG.partnerCode);
            expect(body.orderId).toBe('pay-uuid-123');
            expect(body.amount).toBe(50000);
            expect(body.requestType).toBe('captureWallet');
            expect(body.lang).toBe('vi');
            // MoMo không nhận hạn từ request (spec SP4b §5.2): body giữ đúng bộ trường cũ.
            expect(Object.keys(body).sort()).toEqual([
                'amount',
                'extraData',
                'ipnUrl',
                'lang',
                'orderId',
                'orderInfo',
                'partnerCode',
                'redirectUrl',
                'requestId',
                'requestType',
                'signature',
            ]);

            // Re-compute signature để verify khớp
            const expectedSig = signer.signCreatePayment(
                {
                    accessKey: FAKE_CONFIG.accessKey,
                    amount: '50000',
                    extraData: '',
                    ipnUrl: FAKE_CONFIG.ipnUrl,
                    orderId: 'pay-uuid-123',
                    orderInfo: 'Thanh toán đơn ORD-1',
                    partnerCode: FAKE_CONFIG.partnerCode,
                    redirectUrl: FAKE_CONFIG.redirectUrl,
                    requestId: body.requestId as string,
                    requestType: 'captureWallet',
                },
                FAKE_CONFIG.secretKey,
            );
            expect(body.signature).toBe(expectedSig);
        });

        it('MoMo trả resultCode khác 0 → throw BadGatewayException với message tiếng Việt', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        requestId: 'r1',
                        orderId: 'pay-uuid-123',
                        amount: 50000,
                        responseTime: 1700000000000,
                        message: 'Cancelled',
                        resultCode: 1003,
                    },
                }) as never,
            );

            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(BadGatewayException);
            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(/đã bị huỷ/);
        });

        it('HTTP timeout/error → throw BadGatewayException', async () => {
            httpService.post.mockReturnValue(throwError(() => new Error('ECONNABORTED: timeout')));

            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(BadGatewayException);
            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(/ECONNABORTED/);
        });
    });

    // ─── verifyWebhook ────────────────────────────────────────────────

    describe('verifyWebhook', () => {
        it('signature valid + resultCode=0 → isValid=true, isSuccess=true', () => {
            const ipn = makeValidIpn();
            const result = provider.verifyWebhook(ipn);

            expect(result.isValid).toBe(true);
            expect(result.isSuccess).toBe(true);
            expect(result.paymentId).toBe('pay-uuid-123');
            expect(result.providerTxnId).toBe('987654321');
            expect(result.amount.equals(new Prisma.Decimal(50000))).toBe(true);
            expect(result.responseCode).toBe('0');
        });

        it('signature valid + resultCode=1003 → isValid=true, isSuccess=false', () => {
            const ipn = makeValidIpn({ resultCode: '1003', message: 'Cancelled' });
            const result = provider.verifyWebhook(ipn);

            expect(result.isValid).toBe(true);
            expect(result.isSuccess).toBe(false);
            expect(result.responseCode).toBe('1003');
        });

        it('tampered signature → isValid=false, isSuccess=false', () => {
            const ipn = makeValidIpn();
            const lastChar = ipn.signature[ipn.signature.length - 1];
            const tamperedChar = lastChar === '0' ? '1' : '0';
            ipn.signature = ipn.signature.slice(0, -1) + tamperedChar;

            const result = provider.verifyWebhook(ipn);
            expect(result.isValid).toBe(false);
            // isSuccess vẫn theo resultCode field — caller phải check isValid trước khi tin isSuccess
            expect(result.isSuccess).toBe(true);
        });
    });

    // ─── refund ───────────────────────────────────────────────────────

    describe('refund', () => {
        it('refundTimeoutMs = timeout HTTP của API refund (15 s)', () => {
            expect(provider.refundTimeoutMs).toBe(15_000);
        });

        it('happy path — return success=true, providerRefundId', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        orderId: 'pay-uuid-123',
                        requestId: 'refund-req-1',
                        amount: 50000,
                        transId: 111222333,
                        resultCode: 0,
                        message: 'Success',
                        responseTime: 1700000000000,
                    },
                }) as never,
            );

            const result = await provider.refund(makeRefundRequest());

            expect(result.outcome).toBe('SUCCEEDED');
            expect(result.success).toBe(true);
            expect(result.providerRefundId).toBe('111222333');
            expect(result.errorCode).toBeUndefined();
            expect(httpService.post).toHaveBeenCalledWith(
                FAKE_CONFIG.refundEndpoint,
                expect.objectContaining({
                    partnerCode: FAKE_CONFIG.partnerCode,
                    orderId: 'pay-uuid-123',
                    transId: 987654321,
                    amount: 50000,
                }),
                expect.any(Object),
            );
        });

        it('HTTP error → return success=false với errorCode=HTTP_ERROR (KHÔNG throw)', async () => {
            httpService.post.mockReturnValue(throwError(() => new Error('Network down')));

            const result = await provider.refund(makeRefundRequest());

            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('HTTP_ERROR');
            expect(result.errorMessage).toContain('Network down');
        });

        it('providerTxnId không phải số → return success=false với INVALID_TXN_ID', async () => {
            const result = await provider.refund(makeRefundRequest({ providerTxnId: 'not-a-number' }));

            // Kiểm tra cục bộ trước khi gửi thất bại: cổng chưa nhận gì ⇒ từ chối rõ ràng.
            expect(result.outcome).toBe('DECLINED');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('INVALID_TXN_ID');
            expect(httpService.post).not.toHaveBeenCalled();
        });

        const refundResponse = (resultCode: unknown) =>
            of({ data: { orderId: 'pay-uuid-123', requestId: 'r', amount: 50000, resultCode, message: 'x' } });

        it.each([11, 12, 13, 20, 21, 22, 42, 1080, 1088])('resultCode %s ⇒ DECLINED', async (code) => {
            httpService.post.mockReturnValue(refundResponse(code) as never);
            const result = await provider.refund(makeRefundRequest());
            expect(result.outcome).toBe('DECLINED');
            expect(result.success).toBe(false);
            expect(result.errorCode).toBe(String(code));
        });

        it.each([1081, 1000, 7000, 7002, 8000, 9000, 40, 41, 99])(
            'resultCode %s ⇒ UNKNOWN (giữ PENDING cho admin kiểm)',
            async (code) => {
                httpService.post.mockReturnValue(refundResponse(code) as never);
                const result = await provider.refund(makeRefundRequest());
                expect(result.outcome).toBe('UNKNOWN');
                expect(result.success).toBe(false);
            },
        );

        it('thân không đọc được (không có resultCode số) ⇒ UNKNOWN', async () => {
            httpService.post.mockReturnValue(of({ data: '<html>bad gateway</html>' }) as never);
            const result = await provider.refund(makeRefundRequest());
            expect(result.outcome).toBe('UNKNOWN');
            expect(result.success).toBe(false);
        });

        it('breaker đang mở (request chưa gửi) ⇒ DECLINED, không gọi HTTP', async () => {
            const open = Object.assign(new Error('Breaker is open'), { code: 'EOPENBREAKER' });
            const openCb = { fire: () => Promise.reject(open) };
            const p = new MoMoProvider(
                FAKE_CONFIG,
                signer,
                httpService as unknown as HttpService,
                openCb as unknown as ConstructorParameters<typeof MoMoProvider>[3],
            );
            const result = await p.refund(makeRefundRequest());
            expect(result.outcome).toBe('DECLINED');
            expect(result.errorCode).toBe('CIRCUIT_OPEN');
            expect(httpService.post).not.toHaveBeenCalled();
        });

        it('gửi đúng số tiền hoàn một phần', async () => {
            httpService.post.mockReturnValue(refundResponse(0) as never);
            await provider.refund(makeRefundRequest({ amount: new Prisma.Decimal(20000), fullRefund: false }));
            expect(httpService.post).toHaveBeenCalledWith(
                FAKE_CONFIG.refundEndpoint,
                expect.objectContaining({ amount: 20000 }),
                expect.any(Object),
            );
        });
    });

    // ─── getPaymentStatus ─────────────────────────────────────────────

    describe('getPaymentStatus', () => {
        it('resultCode=0 → SUCCESS', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        orderId: 'pay-uuid-123',
                        requestId: 'q-1',
                        extraData: '',
                        amount: 50000,
                        transId: 987654321,
                        payType: 'qr',
                        resultCode: 0,
                        refundTrans: [],
                        message: 'Success',
                        responseTime: 1700000000000,
                    },
                }) as never,
            );

            const result = await provider.getPaymentStatus('pay-uuid-123');
            expect(result.status).toBe('SUCCESS');
        });

        it('resultCode=1006 → FAILED', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        orderId: 'pay-uuid-123',
                        requestId: 'q-1',
                        extraData: '',
                        amount: 0,
                        transId: 0,
                        payType: '',
                        resultCode: 1006,
                        refundTrans: [],
                        message: 'User declined',
                        responseTime: 1700000000000,
                    },
                }) as never,
            );

            const result = await provider.getPaymentStatus('pay-uuid-123');
            expect(result.status).toBe('FAILED');
        });

        it('resultCode=8000 → PENDING', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        orderId: 'pay-uuid-123',
                        requestId: 'q-1',
                        extraData: '',
                        amount: 50000,
                        transId: 0,
                        payType: '',
                        resultCode: 8000,
                        refundTrans: [],
                        message: 'Processing',
                        responseTime: 1700000000000,
                    },
                }) as never,
            );

            const result = await provider.getPaymentStatus('pay-uuid-123');
            expect(result.status).toBe('PENDING');
        });

        it('HTTP error in getPaymentStatus → returns PENDING (no throw)', async () => {
            httpService.post.mockReturnValue(throwError(() => new Error('Network down')));

            const result = await provider.getPaymentStatus('pay-uuid-123');
            expect(result.status).toBe('PENDING');
            expect(result.rawResponse['error']).toContain('Network down');
        });
    });

    describe('createPayment — resultCode=0 but missing payUrl', () => {
        it('throws BadGatewayException when payUrl is missing from response', async () => {
            httpService.post.mockReturnValue(
                of({
                    data: {
                        partnerCode: FAKE_CONFIG.partnerCode,
                        requestId: 'r-test',
                        orderId: 'pay-uuid-123',
                        amount: 50000,
                        responseTime: 1700000000000,
                        message: 'Success',
                        resultCode: 0,
                        // payUrl intentionally missing
                    },
                }) as never,
            );

            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(BadGatewayException);
            await expect(provider.createPayment(makeCreateRequest())).rejects.toThrow(/missing payUrl/);
        });
    });
});
