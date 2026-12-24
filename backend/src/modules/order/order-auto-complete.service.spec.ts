import { describe, it, expect, beforeEach, afterAll, jest } from '@jest/globals';
import Redis from 'ioredis';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderService } from './order.service';
import { OrderAutoCompleteService } from './order-auto-complete.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
            eval: jest.fn(),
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

    /** Nhả khoá bằng Lua so-giá-trị-rồi-xoá với đúng token đã SET, không DEL thẳng. */
    function expectReleasedWithOwnToken(): void {
        const token = redisClient.set.mock.calls[0][1];
        expect(redisClient.del).not.toHaveBeenCalled();
        expect(redisClient.eval).toHaveBeenCalledWith(
            expect.stringContaining('GET'),
            1,
            'cron:order-auto-complete',
            token,
        );
    }

    // ─── processBatch ────────────────────────────────────────────────────────

    describe('processBatch', () => {
        it('skips processing when lock is not acquired', async () => {
            // Redis SET NX returns null = lock already held
            redisClient.set.mockResolvedValue(null);

            await service.processBatch();

            expect(prisma.order.findMany).not.toHaveBeenCalled();
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(redisClient.del).not.toHaveBeenCalled();
            expect(redisClient.eval).not.toHaveBeenCalled();
        });

        it('acquires lock with correct key and TTL', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockResolvedValue([]);

            await service.processBatch();

            // Giá trị khoá là token UUID riêng của instance (spec SP4b §5.9), TTL giữ 300s.
            expect(redisClient.set).toHaveBeenCalledWith(
                'cron:order-auto-complete',
                expect.stringMatching(UUID_RE),
                'EX',
                300,
                'NX',
            );
        });

        it('returns early and logs debug when no candidates found', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.del.mockResolvedValue(1);
            prisma.order.findMany.mockResolvedValue([]);

            await service.processBatch();

            expect(orderService.transition).not.toHaveBeenCalled();
            expectReleasedWithOwnToken();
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

            expectReleasedWithOwnToken();
        });

        it('lỗi Redis khi nhả khoá không làm nhịp ném lỗi (khoá tự hết hạn theo TTL)', async () => {
            redisClient.set.mockResolvedValue('OK');
            redisClient.eval.mockRejectedValue(new Error('Redis unavailable'));
            prisma.order.findMany.mockResolvedValue([]);

            await expect(service.processBatch()).resolves.toBeUndefined();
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
            expectReleasedWithOwnToken();
        });
    });
});

// Redis thật ở localhost:6379 (như lua/flash_purchase.spec.ts): khoá hết hạn giữa nhịp, instance khác
// lấy khoá ⇒ nhịp cũ nhả khoá không được xoá khoá của bên kia (spec SP4b §5.9).
describe('OrderAutoCompleteService — khoá Redis thật', () => {
    const LOCK_KEY = 'cron:order-auto-complete';
    const client = new Redis({
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
        lazyConnect: true,
    });

    afterAll(async () => {
        await client.del(LOCK_KEY);
        await client.quit();
    });

    function makeService(prisma: DeepMockProxy<PrismaService>): OrderAutoCompleteService {
        const redis = mockDeep<RedisService>();
        redis.getClient.mockReturnValue(client);
        return new OrderAutoCompleteService(mockDeep<OrderService>(), prisma, redis);
    }

    it('nhả khoá không xoá khoá của bên khác', async () => {
        await client.del(LOCK_KEY);
        const prisma = mockDeep<PrismaService>();
        prisma.order.findMany.mockImplementation((async () => {
            // Giữa nhịp: khoá của nhịp này hết hạn, instance khác SET khoá mới.
            await client.set(LOCK_KEY, 'other-instance-token', 'EX', 300);
            return [];
        }) as never);

        await makeService(prisma).processBatch();

        expect(await client.get(LOCK_KEY)).toBe('other-instance-token');
    });

    it('khoá của chính nhịp: giá trị UUID, TTL 300s, nhả xong thì xoá', async () => {
        await client.del(LOCK_KEY);
        const prisma = mockDeep<PrismaService>();
        let seen: { value: string | null; ttl: number } | undefined;
        prisma.order.findMany.mockImplementation((async () => {
            seen = { value: await client.get(LOCK_KEY), ttl: await client.ttl(LOCK_KEY) };
            return [];
        }) as never);

        await makeService(prisma).processBatch();

        expect(seen?.value).toMatch(UUID_RE);
        expect(seen?.ttl).toBeGreaterThan(290);
        expect(seen?.ttl).toBeLessThanOrEqual(300);
        expect(await client.exists(LOCK_KEY)).toBe(0);
    });
});
