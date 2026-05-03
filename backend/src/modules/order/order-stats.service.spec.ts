import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { OrderStatsService } from './order-stats.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';

// Spec đặt cạnh service vì jest rootDir=src — match pattern order.repository.spec.ts.
// RedisService chỉ expose getClient() trong code thật, nên mock cũng theo pattern đó:
// fakeRedis.getClient() trả về object có get/setex/del.
describe('OrderStatsService', () => {
    let service: OrderStatsService;
    let prisma: { shop: { findUnique: ReturnType<typeof jest.fn> }; order: { count: ReturnType<typeof jest.fn> } };
    let redisClient: {
        get: ReturnType<typeof jest.fn>;
        setex: ReturnType<typeof jest.fn>;
        del: ReturnType<typeof jest.fn>;
    };
    let redis: { getClient: ReturnType<typeof jest.fn> };

    beforeEach(async () => {
        prisma = {
            shop: { findUnique: jest.fn() },
            order: { count: jest.fn() },
        };
        redisClient = {
            get: jest.fn(),
            setex: jest.fn(),
            del: jest.fn(),
        };
        redis = { getClient: jest.fn() };
        redis.getClient.mockReturnValue(redisClient);

        const moduleRef = await Test.createTestingModule({
            providers: [
                OrderStatsService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redis },
            ],
        }).compile();
        service = moduleRef.get(OrderStatsService);
    });

    it('returns zeros khi user không có shop', async () => {
        redisClient.get.mockResolvedValue(null);
        prisma.shop.findUnique.mockResolvedValue(null);

        const stats = await service.getSellerStats('owner-1');

        expect(stats).toEqual({ paid: 0, processing: 0, shipped7d: 0 });
        expect(prisma.order.count).not.toHaveBeenCalled();
        // Không có shop → không cache (tránh ghi noise vào Redis).
        expect(redisClient.setex).not.toHaveBeenCalled();
    });

    it('returns cached stats khi cache hit', async () => {
        redisClient.get.mockResolvedValue(JSON.stringify({ paid: 5, processing: 3, shipped7d: 2 }));

        const stats = await service.getSellerStats('owner-1');

        expect(stats).toEqual({ paid: 5, processing: 3, shipped7d: 2 });
        expect(prisma.shop.findUnique).not.toHaveBeenCalled();
        expect(prisma.order.count).not.toHaveBeenCalled();
    });

    it('counts từ DB và cache 60s khi cache miss', async () => {
        redisClient.get.mockResolvedValue(null);
        prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' });
        prisma.order.count
            .mockResolvedValueOnce(7) // PAID
            .mockResolvedValueOnce(2) // PROCESSING
            .mockResolvedValueOnce(1); // SHIPPED 7d

        const stats = await service.getSellerStats('owner-1');

        expect(stats).toEqual({ paid: 7, processing: 2, shipped7d: 1 });
        expect(redisClient.setex).toHaveBeenCalledWith(
            'stats:seller:owner-1',
            60,
            JSON.stringify({ paid: 7, processing: 2, shipped7d: 1 }),
        );
    });

    it('invalidate xoá cache key', async () => {
        await service.invalidateSellerStats('owner-1');
        expect(redisClient.del).toHaveBeenCalledWith('stats:seller:owner-1');
    });
});
