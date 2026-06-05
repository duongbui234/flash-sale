import { describe, it, expect, beforeEach, jest, afterEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PaymentExpiryService } from './payment-expiry.service';
import { PaymentService } from './payment.service';
import { PaymentConfig } from './payment.config';
import { RedisService } from 'src/core/cache/redis.service';
import { Prisma } from 'src/generated/prisma/client';

function makeStalePayment(id: string, version = 1) {
    return {
        id,
        version,
        amount: new Prisma.Decimal('100000'),
        groupId: 'grp-1',
        userId: 'user-1',
        status: 'PENDING',
    } as any;
}

// Minimal config that satisfies PaymentConfig interface via object literal
const FAKE_CONFIG = {
    expiryLockTtlSeconds: 60,
    expiryBatchSize: 10,
    timeoutMs: 900000,
    timeoutMinutes: 15,
};

describe('PaymentExpiryService', () => {
    let service: PaymentExpiryService;
    let paymentService: DeepMockProxy<PaymentService>;
    let redis: DeepMockProxy<RedisService>;
    let mockRedisClient: { set: jest.Mock; eval: jest.Mock };

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();
        redis = mockDeep<RedisService>();

        const setMock = jest.fn<() => any>();
        setMock.mockResolvedValue('OK');
        const evalMock = jest.fn<() => any>();
        evalMock.mockResolvedValue(1);
        mockRedisClient = { set: setMock, eval: evalMock };
        redis.getClient.mockReturnValue(mockRedisClient as any);

        const module = await Test.createTestingModule({
            providers: [
                PaymentExpiryService,
                { provide: PaymentService, useValue: paymentService },
                { provide: RedisService, useValue: redis },
                { provide: PaymentConfig, useValue: FAKE_CONFIG },
            ],
        }).compile();

        service = module.get(PaymentExpiryService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('tick', () => {
        it('skips processing when lock is not acquired', async () => {
            (mockRedisClient.set as jest.Mock<() => any>).mockResolvedValue(null);
            await service.tick();
            expect(paymentService.findStalePayments).not.toHaveBeenCalled();
        });

        it('processes batch when lock acquired', async () => {
            paymentService.findStalePayments.mockResolvedValue([]);
            await service.tick();
            expect(paymentService.findStalePayments).toHaveBeenCalled();
        });

        it('releases lock even when batch crashes', async () => {
            paymentService.findStalePayments.mockRejectedValue(new Error('DB crash'));
            await service.tick(); // Should not throw
            expect(mockRedisClient.eval).toHaveBeenCalled();
        });

        it('releases lock after successful batch', async () => {
            paymentService.findStalePayments.mockResolvedValue([]);
            await service.tick();
            expect(mockRedisClient.eval).toHaveBeenCalled();
        });

        it('calls expireSinglePayment for each stale payment', async () => {
            const stalePayments = [makeStalePayment('pay-1'), makeStalePayment('pay-2')];
            paymentService.findStalePayments.mockResolvedValue(stalePayments as any);
            paymentService.expireSinglePayment.mockResolvedValue(undefined);
            await service.tick();
            expect(paymentService.expireSinglePayment).toHaveBeenCalledTimes(2);
        });

        it('does not call expireSinglePayment when no stale payments', async () => {
            paymentService.findStalePayments.mockResolvedValue([]);
            await service.tick();
            expect(paymentService.expireSinglePayment).not.toHaveBeenCalled();
        });
    });

    describe('processBatch (via tick)', () => {
        it('skips individual failures and continues processing remaining', async () => {
            const stale = [makeStalePayment('pay-err'), makeStalePayment('pay-ok')];
            paymentService.findStalePayments.mockResolvedValue(stale as any);
            paymentService.expireSinglePayment
                .mockRejectedValueOnce(new Error('concurrent mod'))
                .mockResolvedValueOnce(undefined);

            await service.tick(); // Should not throw
            expect(paymentService.expireSinglePayment).toHaveBeenCalledTimes(2);
        });
    });

    describe('releaseLock (via tick)', () => {
        it('does not throw when eval throws', async () => {
            mockRedisClient.eval.mockRejectedValue(new Error('Redis unavailable') as never);
            paymentService.findStalePayments.mockResolvedValue([]);

            await expect(service.tick()).resolves.not.toThrow();
        });
    });

    describe('acquireLock (via tick)', () => {
        it('uses NX and EX options with config lock TTL', async () => {
            paymentService.findStalePayments.mockResolvedValue([]);
            await service.tick();

            expect(mockRedisClient.set).toHaveBeenCalledWith('cron:payment-expire', expect.any(String), 'EX', 60, 'NX');
        });
    });
});
