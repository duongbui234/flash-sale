import { describe, it, expect } from '@jest/globals';
import { VNPAY_RESPONSE_CODE_MAP, getVNPayResponseInfo } from './vnpay-response-codes';

describe('VNPAY_RESPONSE_CODE_MAP', () => {
    it('code 00 is SUCCESS with no retry', () => {
        const info = VNPAY_RESPONSE_CODE_MAP['00'];
        expect(info.status).toBe('SUCCESS');
        expect(info.retry).toBe(false);
    });

    it('code 07 is FAILED with FRAUD_REVIEW flag', () => {
        const info = VNPAY_RESPONSE_CODE_MAP['07'];
        expect(info.status).toBe('FAILED');
        expect(info.flag).toBe('FRAUD_REVIEW');
    });

    it('code 11 is EXPIRED and retryable', () => {
        const info = VNPAY_RESPONSE_CODE_MAP['11'];
        expect(info.status).toBe('EXPIRED');
        expect(info.retry).toBe(true);
    });

    it('code 75 is PENDING with RETRY_LATER action', () => {
        const info = VNPAY_RESPONSE_CODE_MAP['75'];
        expect(info.status).toBe('PENDING');
        expect(info.action).toBe('RETRY_LATER');
    });

    it('code 99 is FAILED with CONTACT_SUPPORT flag', () => {
        const info = VNPAY_RESPONSE_CODE_MAP['99'];
        expect(info.status).toBe('FAILED');
        expect(info.flag).toBe('CONTACT_SUPPORT');
    });
});

describe('getVNPayResponseInfo', () => {
    it('returns known code info for 00', () => {
        const info = getVNPayResponseInfo('00');
        expect(info.status).toBe('SUCCESS');
    });

    it('returns FAILED + CONTACT_SUPPORT for unknown code', () => {
        const info = getVNPayResponseInfo('ZZ');
        expect(info.status).toBe('FAILED');
        expect(info.flag).toBe('CONTACT_SUPPORT');
        expect(info.vi).toContain('ZZ');
        expect(info.retry).toBe(false);
    });

    it('returns info for code 51 (insufficient balance)', () => {
        const info = getVNPayResponseInfo('51');
        expect(info.status).toBe('FAILED');
        expect(info.retry).toBe(true);
    });
});
