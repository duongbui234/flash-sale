import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderService } from './order.service';
import { OrderAutoCompleteService } from './order-auto-complete.service';

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderAutoCompleteService', () => {
    let service: OrderAutoCompleteService;
    let orderService: DeepMockProxy<OrderService>;
    let prisma: DeepMockProxy<PrismaService>;
    let redis: DeepMockProxy<RedisService>;
    let redisClient: any;

    beforeEach(async () => {
        orderService = mockDeep<OrderService>();
        prisma = mockDeep<PrismaService>();
        redis = mockDeep<RedisService>();

        redisClient = {
            set: jest.fn(),
            del: jest.fn(),
        };
        (redis.getClient as any).mockReturnValue(redisClient);

        const module = await Test.createTestingModule({
            providers: [
                OrderAutoCompleteService,
                { provide: OrderService, useValue: orderService },
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redis },
            ],
        }).compile();

        service = module.get(OrderAutoCompleteService);
    });

    // ─── processBatch ────────────────────────────────────────────────────────

    describe('processBatch', () => {
        it('skips processing when lock is not acquired', async () => {
            // Redis SET NX returns null = lock already held
            redisClient.set.mockResolvedValue(null);

            await service.processBatch();

            expect(prisma.order.findMany).not.toHaveBeenCalled();
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(redisClient.del).not.toHaveBeenCalled();
        });

        it('acquires lock with correct key and TTL', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockResolvedValue([]);

            await service.processBatch();

            expect(redisClient.set).toHaveBeenCalledWith('cron:order-auto-complete', '1', 'EX', 300, 'NX');
        });

        it('returns early and logs debug when no candidates found', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockResolvedValue([]);

            await service.processBatch();

            expect(orderService.transition).not.toHaveBeenCalled();
            expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
        });

        it('auto-completes each candidate order', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);

            const candidates = [
                { id: 'order-1', shopId: 'shop-1' },
                { id: 'order-2', shopId: 'shop-1' },
            ];
            prisma.order.findMany.mockResolvedValue(candidates as any);
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.DELIVERED,
                toStatus: OrderStatus.COMPLETED,
                version: 1,
            });

            await service.processBatch();

            expect(orderService.transition).toHaveBeenCalledTimes(2);
            expect(orderService.transition).toHaveBeenCalledWith({
                orderId: 'order-1',
                toStatus: OrderStatus.COMPLETED,
                changedBy: 'SYSTEM',
                reason: 'auto-complete-7d',
            });
            expect(orderService.transition).toHaveBeenCalledWith({
                orderId: 'order-2',
                toStatus: OrderStatus.COMPLETED,
                changedBy: 'SYSTEM',
                reason: 'auto-complete-7d',
            });
        });

        it('queries DELIVERED orders with deliveredAt < 7 days ago, ordered by deliveredAt asc', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockResolvedValue([]);

            await service.processBatch();

            expect(prisma.order.findMany).toHaveBeenCalledWith({
                where: {
                    status: OrderStatus.DELIVERED,
                    deliveredAt: { lt: expect.any(Date), not: null },
                },
                select: { id: true, shopId: true },
                take: 100,
                orderBy: { deliveredAt: 'asc' },
            });
        });

        it('releases lock in finally even when processing throws', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockRejectedValue(new Error('DB error'));

            // processBatch propagates the error (try/finally ensures lock release but not swallow)
            await expect(service.processBatch()).rejects.toThrow('DB error');

            expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
        });

        it('logs warning and continues when individual order transition fails', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);

            const candidates = [
                { id: 'order-fail', shopId: 'shop-1' },
                { id: 'order-ok', shopId: 'shop-1' },
            ];
            prisma.order.findMany.mockResolvedValue(candidates as any);

            orderService.transition.mockRejectedValueOnce(new Error('Transition fail')).mockResolvedValueOnce({
                orderId: 'order-ok',
                fromStatus: OrderStatus.DELIVERED,
                toStatus: OrderStatus.COMPLETED,
                version: 1,
            });

            await service.processBatch();

            // Both transitions attempted
            expect(orderService.transition).toHaveBeenCalledTimes(2);
            // Lock released
            expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
        });
    });
});
