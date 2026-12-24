import { describe, it, expect } from '@jest/globals';
import { classifyMomoRefund, classifyVnpayRefund } from './refund-outcome';

describe('refund-outcome', () => {
    describe('classifyVnpayRefund (vnp_ResponseCode)', () => {
        it.each([['00', 'SUCCEEDED']])('%s ⇒ %s', (code, outcome) => {
            expect(classifyVnpayRefund(code)).toBe(outcome);
        });

        it.each(['02', '03', '91', '95', '97'])('%s ⇒ DECLINED (cổng từ chối, chưa xử lý)', (code) => {
            expect(classifyVnpayRefund(code)).toBe('DECLINED');
        });

        it.each(['94', '99', '01', '04', '', 'abc'])('%s ⇒ UNKNOWN (đang xử lý hay ngoài danh sách)', (code) => {
            expect(classifyVnpayRefund(code)).toBe('UNKNOWN');
        });

        it('undefined ⇒ UNKNOWN', () => {
            expect(classifyVnpayRefund(undefined)).toBe('UNKNOWN');
        });
    });

    describe('classifyMomoRefund (resultCode)', () => {
        it('0 ⇒ SUCCEEDED', () => {
            expect(classifyMomoRefund(0)).toBe('SUCCEEDED');
        });

        it.each([11, 12, 13, 20, 21, 22, 42, 1080, 1088])('%s ⇒ DECLINED', (code) => {
            expect(classifyMomoRefund(code)).toBe('DECLINED');
        });

        it.each([1081, 1000, 7000, 7002, 8000, 9000, 40, 41, 99, 1002, 4001, -1])(
            '%s ⇒ UNKNOWN (đang xử lý, có thể đã hoàn hay ngoài danh sách)',
            (code) => {
                expect(classifyMomoRefund(code)).toBe('UNKNOWN');
            },
        );

        it('undefined ⇒ UNKNOWN', () => {
            expect(classifyMomoRefund(undefined)).toBe('UNKNOWN');
        });
    });
});
