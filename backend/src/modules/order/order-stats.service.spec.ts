import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderStatsService } from './order-stats.service';

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderStatsService', () => {
    let service: OrderStatsService;
    let prisma: DeepMockProxy<PrismaService>;
    let redis: DeepMockProxy<RedisService>;
    let redisClient: any;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        redis = mockDeep<RedisService>();

        // Build a minimal redis client mock
        redisClient = {
            get: jest.fn(),
            setex: jest.fn(),
            del: jest.fn(),
        };
        (redis.getClient as any).mockReturnValue(redisClient);

        const module = await Test.createTestingModule({
            providers: [
                OrderStatsService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redis },
            ],
        }).compile();

        service = module.get(OrderStatsService);
    });

    // ─── cacheKey (private — indirectly tested via getSellerStats) ───────────

    // ─── getSellerStats ──────────────────────────────────────────────────────

    describe('getSellerStats', () => {
        it('returns cached stats immediately when Redis has a hit', async () => {
            const cached = JSON.stringify({ paid: 3, processing: 1, shipped7d: 2 });
            redisClient.get.mockResolvedValue(cached);

            const result = await service.getSellerStats('owner-1');

            expect(result).toEqual({ paid: 3, processing: 1, shipped7d: 2 });
            expect(prisma.shop.findUnique).not.toHaveBeenCalled();
            expect(prisma.order.count).not.toHaveBeenCalled();
        });

        it('returns zeros when cache misses and user has no shop', async () => {
            redisClient.get.mockResolvedValue(null);
            prisma.shop.findUnique.mockResolvedValue(null);

            const result = await service.getSellerStats('owner-no-shop');

            expect(result).toEqual({ paid: 0, processing: 0, shipped7d: 0 });
            expect(prisma.order.count).not.toHaveBeenCalled();
        });

        it('fetches counts and caches them when cache misses and shop exists', async () => {
            redisClient.get.mockResolvedValue(null);
            redisClient.setex.mockResolvedValue('OK');
            prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' } as any);
            // Three COUNT calls via Promise.all
            prisma.order.count
                .mockResolvedValueOnce(5) // PAID
                .mockResolvedValueOnce(2) // PROCESSING
                .mockResolvedValueOnce(7); // SHIPPED 7d

            const result = await service.getSellerStats('owner-1');

            expect(result).toEqual({ paid: 5, processing: 2, shipped7d: 7 });
        });

        it('queries PAID, PROCESSING, and SHIPPED (updatedAt gt 7d) counts', async () => {
            redisClient.get.mockResolvedValue(null);
            redisClient.setex.mockResolvedValue('OK');
            prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' } as any);
            prisma.order.count.mockResolvedValue(0);

            await service.getSellerStats('owner-1');

            const calls = (prisma.order.count as any).mock.calls;
            expect(calls).toHaveLength(3);
            expect(calls[0][0].where.status).toBe(OrderStatus.PAID);
            expect(calls[1][0].where.status).toBe(OrderStatus.PROCESSING);
            expect(calls[2][0].where.status).toBe(OrderStatus.SHIPPED);
            expect(calls[2][0].where.updatedAt).toBeDefined();
        });

        it('stores computed stats in Redis with 60s TTL', async () => {
            redisClient.get.mockResolvedValue(null);
            redisClient.setex.mockResolvedValue('OK');
            prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' } as any);
            prisma.order.count.mockResolvedValue(1);

            await service.getSellerStats('owner-1');

            expect(redisClient.setex).toHaveBeenCalledWith(
                'stats:seller:owner-1',
                60,
                expect.stringContaining('"paid":1'),
            );
        });
    });

    // ─── invalidateSellerStats ───────────────────────────────────────────────

    describe('invalidateSellerStats', () => {
        it('calls redis.del with correct cache key', async () => {
            redisClient.del.mockResolvedValue(1);

            await service.invalidateSellerStats('owner-1');

            expect(redisClient.del).toHaveBeenCalledWith('stats:seller:owner-1');
        });

        it('resolves without throwing even when key does not exist', async () => {
            redisClient.del.mockResolvedValue(0);

            await expect(service.invalidateSellerStats('unknown-owner')).resolves.toBeUndefined();
        });
    });
});
