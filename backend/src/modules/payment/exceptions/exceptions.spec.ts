import { describe, it, expect } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { UnprocessableEntityException } from '@nestjs/common';
import { ConcurrentModificationException } from './concurrent-modification.exception';
import { IdempotentReplayException } from './idempotent-replay.exception';
import { RefundFailedException } from './refund-failed.exception';

describe('ConcurrentModificationException', () => {
    it('extends ConflictException', () => {
        const ex = new ConcurrentModificationException('race condition');
        expect(ex).toBeInstanceOf(ConflictException);
    });

    it('contains PAYMENT_CONCURRENT_MODIFICATION code', () => {
        const ex = new ConcurrentModificationException('detail');
        const response = ex.getResponse() as Record<string, unknown>;
        expect(response.code).toBe('PAYMENT_CONCURRENT_MODIFICATION');
    });

    it('stores the detail message', () => {
        const ex = new ConcurrentModificationException('test detail');
        const response = ex.getResponse() as Record<string, unknown>;
        expect(response.message).toBe('test detail');
    });
});

describe('IdempotentReplayException', () => {
    it('extends Error', () => {
        const ex = new IdempotentReplayException('dup providerRef');
        expect(ex).toBeInstanceOf(Error);
    });

    it('is NOT an HttpException', () => {
        const ex = new IdempotentReplayException('detail');
        expect(ex).not.toBeInstanceOf(ConflictException);
    });

    it('message contains the detail', () => {
        const ex = new IdempotentReplayException('dup ref=abc');
        expect(ex.message).toContain('dup ref=abc');
    });
});

describe('RefundFailedException', () => {
    it('extends UnprocessableEntityException', () => {
        const ex = new RefundFailedException('provider failed');
        expect(ex).toBeInstanceOf(UnprocessableEntityException);
    });

    it('contains REFUND_FAILED code', () => {
        const ex = new RefundFailedException('provider failed');
        const response = ex.getResponse() as Record<string, unknown>;
        expect(response.code).toBe('REFUND_FAILED');
    });

    it('stores the errorCode when provided', () => {
        const ex = new RefundFailedException('err', 'TIMEOUT');
        const response = ex.getResponse() as Record<string, unknown>;
        expect(response.providerErrorCode).toBe('TIMEOUT');
    });

    it('works without errorCode', () => {
        const ex = new RefundFailedException('err');
        const response = ex.getResponse() as Record<string, unknown>;
        expect(response.providerErrorCode).toBeUndefined();
    });
});
