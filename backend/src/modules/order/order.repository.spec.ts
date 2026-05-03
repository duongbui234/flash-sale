import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { OrderRepository } from './order.repository';
import { PrismaService } from 'src/core/database/prisma.service';

// Spec đặt cạnh repo (jest rootDir=src) thay vì test/order/ — match pattern
// payment module hiện có. Plan ghi test/order/ nhưng cấu hình jest hiện chỉ
// scan src/**/*.spec.ts.
describe('OrderRepository.findManyByShopOwner', () => {
    let repo: OrderRepository;
    let prisma: { shop: { findUnique: ReturnType<typeof jest.fn> }; order: { findMany: ReturnType<typeof jest.fn> } };

    beforeEach(async () => {
        prisma = {
            shop: { findUnique: jest.fn() },
            order: { findMany: jest.fn() },
        };
        const moduleRef = await Test.createTestingModule({
            providers: [OrderRepository, { provide: PrismaService, useValue: prisma }],
        }).compile();
        repo = moduleRef.get(OrderRepository);
    });

    it('returns empty list when ownerId không có shop', async () => {
        prisma.shop.findUnique.mockResolvedValue(null);
        const res = await repo.findManyByShopOwner('owner-1', { limit: 10 });
        expect(res).toEqual({ data: [], hasMore: false, nextCursor: null });
        expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('delegates to findByShopCursor khi shop tồn tại', async () => {
        prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' });
        prisma.order.findMany.mockResolvedValue([{ id: 'o1', createdAt: new Date('2026-05-01'), items: [] }]);
        const res = await repo.findManyByShopOwner('owner-1', { limit: 10 });
        expect(prisma.shop.findUnique).toHaveBeenCalledWith({
            where: { ownerId: 'owner-1' },
            select: { id: true },
        });
        expect(res.data).toHaveLength(1);
        expect(res.hasMore).toBe(false);
    });
});
