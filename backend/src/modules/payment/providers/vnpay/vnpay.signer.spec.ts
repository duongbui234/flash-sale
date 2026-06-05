import { describe, it, expect } from '@jest/globals';
import * as crypto from 'crypto';
import { VNPaySigner } from './vnpay.signer';

const SECRET = 'test-secret-1234';

function computeExpectedHmac(rawString: string): string {
    return crypto.createHmac('sha512', SECRET).update(rawString, 'utf-8').digest('hex');
}

describe('VNPaySigner', () => {
    describe('constructor', () => {
        it('throws for empty secret', () => {
            expect(() => new VNPaySigner('')).toThrow('VNPaySigner requires non-trivial hashSecret');
        });

        it('throws for short secret', () => {
            expect(() => new VNPaySigner('abc')).toThrow('VNPaySigner requires non-trivial hashSecret');
        });

        it('constructs with valid secret', () => {
            expect(() => new VNPaySigner(SECRET)).not.toThrow();
        });
    });

    describe('buildPaymentUrl', () => {
        const signer = new VNPaySigner(SECRET);

        it('produces a URL with vnp_SecureHash appended', () => {
            const params = {
                vnp_Version: '2.1.0' as const,
                vnp_Command: 'pay' as const,
                vnp_TmnCode: 'TESTCODE',
                vnp_Locale: 'vn' as const,
                vnp_CurrCode: 'VND' as const,
                vnp_TxnRef: 'payment-uuid-1',
                vnp_OrderInfo: 'Test order',
                vnp_OrderType: 'other' as const,
                vnp_Amount: '10000000',
                vnp_ReturnUrl: 'https://example.com/return',
                vnp_IpAddr: '127.0.0.1',
                vnp_CreateDate: '20260605120000',
                vnp_ExpireDate: '20260605123000',
            };
            const url = signer.buildPaymentUrl('https://pay.vnpay.vn/vpcpay.html', params);
            expect(url).toContain('vnp_SecureHash=');
            expect(url).toContain('https://pay.vnpay.vn/vpcpay.html?');
            expect(url).toContain('vnp_SecureHashType=HmacSHA512');
        });

        it('sorts params alphabetically before signing', () => {
            const params = {
                vnp_Version: '2.1.0' as const,
                vnp_Command: 'pay' as const,
                vnp_TmnCode: 'T',
                vnp_Locale: 'en' as const,
                vnp_CurrCode: 'VND' as const,
                vnp_TxnRef: 'pmt-2',
                vnp_OrderInfo: 'Order 2',
                vnp_OrderType: 'other' as const,
                vnp_Amount: '500000',
                vnp_ReturnUrl: 'https://example.com/ret',
                vnp_IpAddr: '192.168.1.1',
                vnp_CreateDate: '20260101000000',
                vnp_ExpireDate: '20260101001500',
            };
            const url = signer.buildPaymentUrl('https://base.com', params);
            // vnp_Amount (A) should come before vnp_Command (C)
            const queryPart = url.split('?')[1];
            const amountIdx = queryPart.indexOf('vnp_Amount');
            const commandIdx = queryPart.indexOf('vnp_Command');
            expect(amountIdx).toBeLessThan(commandIdx);
        });

        it('excludes undefined/empty fields', () => {
            const params = {
                vnp_Version: '2.1.0' as const,
                vnp_Command: 'pay' as const,
                vnp_TmnCode: 'T',
                vnp_Locale: 'vn' as const,
                vnp_CurrCode: 'VND' as const,
                vnp_TxnRef: 'pmt-3',
                vnp_OrderInfo: 'Order 3',
                vnp_OrderType: 'other' as const,
                vnp_Amount: '100',
                vnp_ReturnUrl: 'https://example.com',
                vnp_IpAddr: '1.1.1.1',
                vnp_CreateDate: '20260101000000',
                vnp_ExpireDate: '20260101001500',
                vnp_NotifyUrl: undefined,
            };
            const url = signer.buildPaymentUrl('https://base.com', params);
            expect(url).not.toContain('vnp_NotifyUrl');
        });
    });

    describe('verifyHmac', () => {
        const signer = new VNPaySigner(SECRET);

        it('returns false for missing vnp_SecureHash', () => {
            expect(signer.verifyHmac({ vnp_TxnRef: 'p1' })).toBe(false);
        });

        it('returns false for invalid hash format (too short)', () => {
            expect(signer.verifyHmac({ vnp_SecureHash: 'abc123', vnp_TxnRef: 'p1' })).toBe(false);
        });

        it('returns false for tampered payload', () => {
            const payload = { vnp_TxnRef: 'p1', vnp_Amount: '100' };
            const qs = 'vnp_Amount=100&vnp_TxnRef=p1';
            const hash = computeExpectedHmac(qs);
            const tampered = { ...payload, vnp_Amount: '999', vnp_SecureHash: hash };
            expect(signer.verifyHmac(tampered)).toBe(false);
        });

        it('returns true for valid signature', () => {
            const payload = { vnp_TxnRef: 'p1', vnp_Amount: '100' };
            // Build the signature the same way the signer does
            const qs = 'vnp_Amount=100&vnp_TxnRef=p1';
            const hash = computeExpectedHmac(qs);
            const signed = { ...payload, vnp_SecureHash: hash };
            expect(signer.verifyHmac(signed)).toBe(true);
        });

        it('strips vnp_SecureHashType before computing', () => {
            const payload = { vnp_TxnRef: 'p1', vnp_Amount: '200' };
            const qs = 'vnp_Amount=200&vnp_TxnRef=p1';
            const hash = computeExpectedHmac(qs);
            const signed = { ...payload, vnp_SecureHash: hash, vnp_SecureHashType: 'HmacSHA512' };
            expect(signer.verifyHmac(signed)).toBe(true);
        });
    });

    describe('buildRefundPayload', () => {
        const signer = new VNPaySigner(SECRET);

        it('adds vnp_SecureHash field', () => {
            const params = {
                vnp_RequestId: 'req-1',
                vnp_Version: '2.1.0' as const,
                vnp_Command: 'refund' as const,
                vnp_TmnCode: 'T',
                vnp_TransactionType: '02' as const,
                vnp_TxnRef: 'pmt-1',
                vnp_Amount: '50000',
                vnp_TransactionNo: 'txn-abc',
                vnp_TransactionDate: '20260101000000',
                vnp_CreateBy: 'admin-1',
                vnp_CreateDate: '20260101000001',
                vnp_IpAddr: '1.2.3.4',
                vnp_OrderInfo: 'Refund: reason',
            };
            const result = signer.buildRefundPayload(params);
            expect(result).toHaveProperty('vnp_SecureHash');
            expect(typeof result.vnp_SecureHash).toBe('string');
            expect(result.vnp_SecureHash.length).toBe(128); // SHA512 hex
        });
    });

    describe('formatVNDate', () => {
        it('formats date in UTC+7 yyyyMMddHHmmss', () => {
            // 2026-06-05 00:00:00 UTC → 2026-06-05 07:00:00 UTC+7
            const date = new Date('2026-06-05T00:00:00.000Z');
            const result = VNPaySigner.formatVNDate(date);
            expect(result).toBe('20260605070000');
        });

        it('pads single-digit months and days', () => {
            // 2026-01-02 10:05:09 UTC → 2026-01-02 17:05:09 UTC+7
            const date = new Date('2026-01-02T10:05:09.000Z');
            const result = VNPaySigner.formatVNDate(date);
            expect(result).toBe('20260102170509');
        });
    });
});
