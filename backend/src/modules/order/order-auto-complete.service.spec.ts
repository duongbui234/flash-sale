import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { OrderAutoCompleteService } from 'src/modules/order/order-auto-complete.service';
import { OrderService } from 'src/modules/order/order.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';

describe('OrderAutoCompleteService', () => {
    let service: OrderAutoCompleteService;
    let orderService: { transition: ReturnType<typeof jest.fn> };
    let prisma: { order: { findMany: ReturnType<typeof jest.fn> } };
    let redisClient: { set: ReturnType<typeof jest.fn>; del: ReturnType<typeof jest.fn> };

    beforeEach(async () => {
        orderService = { transition: jest.fn() };
        prisma = { order: { findMany: jest.fn() } };
        redisClient = { set: jest.fn(), del: jest.fn() };

        const moduleRef = await Test.createTestingModule({
            providers: [
                OrderAutoCompleteService,
                { provide: OrderService, useValue: orderService },
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: { getClient: () => redisClient } },
            ],
        }).compile();

        service = moduleRef.get(OrderAutoCompleteService);
    });

    it('skip nếu lock không acquire được', async () => {
        redisClient.set.mockResolvedValue(null); // SETNX fail — lock đang bị giữ
        await service.processBatch();
        expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('process orders DELIVERED đã quá 7 ngày', async () => {
        redisClient.set.mockResolvedValue('OK');
        prisma.order.findMany.mockResolvedValue([
            { id: 'o1', shopId: 's1' },
            { id: 'o2', shopId: 's2' },
        ]);
        await service.processBatch();
        expect(orderService.transition).toHaveBeenCalledTimes(2);
        expect(orderService.transition).toHaveBeenCalledWith({
            orderId: 'o1',
            toStatus: 'COMPLETED',
            changedBy: 'SYSTEM',
            reason: 'auto-complete-7d',
        });
        expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
    });

    it('không call transition khi không có order nào cần complete', async () => {
        redisClient.set.mockResolvedValue('OK');
        prisma.order.findMany.mockResolvedValue([]);
        await service.processBatch();
        expect(orderService.transition).not.toHaveBeenCalled();
        // Lock vẫn phải được release dù batch rỗng.
        expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
    });

    it('release lock kể cả khi 1 transition fail', async () => {
        redisClient.set.mockResolvedValue('OK');
        prisma.order.findMany.mockResolvedValue([{ id: 'o1', shopId: 's1' }]);
        orderService.transition.mockRejectedValue(new Error('boom'));
        await service.processBatch();
        expect(redisClient.del).toHaveBeenCalledWith('cron:order-auto-complete');
    });
});
