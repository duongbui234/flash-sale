import { describe, it, expect, beforeEach } from '@jest/globals';
import { createHmac } from 'crypto';
import { MoMoSigner } from './momo.signer';

// Test fixtures — không phải vector chính thức từ MoMo, chỉ test tính
// deterministic + verify round-trip (sign rồi verify lại).
const SECRET_KEY = 'test-secret-key-for-unit-tests-only';

const CREATE_PAYLOAD = {
    accessKey: 'F8BBA842ECF85',
    amount: '50000',
    extraData: '',
    ipnUrl: 'https://example.com/ipn',
    orderId: 'order-123',
    orderInfo: 'Pay for order 123',
    partnerCode: 'MOMO',
    redirectUrl: 'https://example.com/return',
    requestId: 'req-123',
    requestType: 'captureWallet',
};

const IPN_PAYLOAD = {
    accessKey: 'F8BBA842ECF85',
    amount: '50000',
    extraData: '',
    message: 'Successful.',
    orderId: 'order-123',
    orderInfo: 'Pay for order 123',
    orderType: 'momo_wallet',
    partnerCode: 'MOMO',
    payType: 'qr',
    requestId: 'req-123',
    responseTime: '1700000000000',
    resultCode: '0',
    transId: '987654321',
};

const REFUND_PAYLOAD = {
    accessKey: 'F8BBA842ECF85',
    amount: '50000',
    description: 'Refund order 123',
    orderId: 'refund-123',
    partnerCode: 'MOMO',
    requestId: 'refund-req-123',
    transId: '987654321',
};

const QUERY_PAYLOAD = {
    accessKey: 'F8BBA842ECF85',
    orderId: 'order-123',
    partnerCode: 'MOMO',
    requestId: 'req-123',
};

describe('MoMoSigner', () => {
    let signer: MoMoSigner;

    beforeEach(() => {
        signer = new MoMoSigner();
    });

    describe('signCreatePayment', () => {
        it('produces hex SHA256 (64 chars lowercase)', () => {
            const sig = signer.signCreatePayment(CREATE_PAYLOAD, SECRET_KEY);
            expect(sig).toMatch(/^[a-f0-9]{64}$/);
        });

        it('is deterministic — same input → same output', () => {
            const a = signer.signCreatePayment(CREATE_PAYLOAD, SECRET_KEY);
            const b = signer.signCreatePayment(CREATE_PAYLOAD, SECRET_KEY);
            expect(a).toBe(b);
        });

        it('different secretKey → different signature', () => {
            const a = signer.signCreatePayment(CREATE_PAYLOAD, SECRET_KEY);
            const b = signer.signCreatePayment(CREATE_PAYLOAD, 'other-secret');
            expect(a).not.toBe(b);
        });

        it('different payload → different signature', () => {
            const a = signer.signCreatePayment(CREATE_PAYLOAD, SECRET_KEY);
            const b = signer.signCreatePayment({ ...CREATE_PAYLOAD, amount: '99999' }, SECRET_KEY);
            expect(a).not.toBe(b);
        });
    });

    describe('verifyIpnSignature', () => {
        // Helper: sign IPN payload bằng cách re-implement raw string của verify
        // (không phải reflection — chỉ là sign-back để test round-trip).
        const signIpn = (payload: typeof IPN_PAYLOAD, secret: string): string => {
            const rawString =
                `accessKey=${payload.accessKey}` +
                `&amount=${payload.amount}` +
                `&extraData=${payload.extraData}` +
                `&message=${payload.message}` +
                `&orderId=${payload.orderId}` +
                `&orderInfo=${payload.orderInfo}` +
                `&orderType=${payload.orderType}` +
                `&partnerCode=${payload.partnerCode}` +
                `&payType=${payload.payType}` +
                `&requestId=${payload.requestId}` +
                `&responseTime=${payload.responseTime}` +
                `&resultCode=${payload.resultCode}` +
                `&transId=${payload.transId}`;
            return createHmac('sha256', secret).update(rawString, 'utf-8').digest('hex');
        };

        it('returns true for valid signature (round-trip)', () => {
            const sig = signIpn(IPN_PAYLOAD, SECRET_KEY);
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, SECRET_KEY, sig)).toBe(true);
        });

        it('returns false when signature differs by 1 char', () => {
            const sig = signIpn(IPN_PAYLOAD, SECRET_KEY);
            // Đổi ký tự cuối — vẫn đúng format hex 64 chars
            const lastChar = sig[sig.length - 1];
            const tamperedChar = lastChar === '0' ? '1' : '0';
            const tampered = sig.slice(0, -1) + tamperedChar;
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, SECRET_KEY, tampered)).toBe(false);
        });

        it('returns false when payload is tampered (amount changed)', () => {
            const sig = signIpn(IPN_PAYLOAD, SECRET_KEY);
            const tamperedPayload = { ...IPN_PAYLOAD, amount: '99999' };
            expect(signer.verifyIpnSignature(tamperedPayload, SECRET_KEY, sig)).toBe(false);
        });

        it('returns false when secretKey is wrong', () => {
            const sig = signIpn(IPN_PAYLOAD, SECRET_KEY);
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, 'wrong-secret', sig)).toBe(false);
        });

        it('returns false for malformed signature (not hex 64)', () => {
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, SECRET_KEY, 'too-short')).toBe(false);
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, SECRET_KEY, '')).toBe(false);
            expect(signer.verifyIpnSignature(IPN_PAYLOAD, SECRET_KEY, 'z'.repeat(64))).toBe(false);
        });
    });

    describe('signRefund', () => {
        it('produces hex SHA256 (64 chars lowercase)', () => {
            const sig = signer.signRefund(REFUND_PAYLOAD, SECRET_KEY);
            expect(sig).toMatch(/^[a-f0-9]{64}$/);
        });

        it('is deterministic', () => {
            const a = signer.signRefund(REFUND_PAYLOAD, SECRET_KEY);
            const b = signer.signRefund(REFUND_PAYLOAD, SECRET_KEY);
            expect(a).toBe(b);
        });

        it('different transId → different signature', () => {
            const a = signer.signRefund(REFUND_PAYLOAD, SECRET_KEY);
            const b = signer.signRefund({ ...REFUND_PAYLOAD, transId: '111' }, SECRET_KEY);
            expect(a).not.toBe(b);
        });
    });

    describe('signQuery', () => {
        it('produces hex SHA256 (64 chars lowercase)', () => {
            const sig = signer.signQuery(QUERY_PAYLOAD, SECRET_KEY);
            expect(sig).toMatch(/^[a-f0-9]{64}$/);
        });

        it('is deterministic', () => {
            const a = signer.signQuery(QUERY_PAYLOAD, SECRET_KEY);
            const b = signer.signQuery(QUERY_PAYLOAD, SECRET_KEY);
            expect(a).toBe(b);
        });

        it('different orderId → different signature', () => {
            const a = signer.signQuery(QUERY_PAYLOAD, SECRET_KEY);
            const b = signer.signQuery({ ...QUERY_PAYLOAD, orderId: 'other' }, SECRET_KEY);
            expect(a).not.toBe(b);
        });
    });
});
