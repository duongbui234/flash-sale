import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { OrderRepository } from './order.repository';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeOrder(overrides: Record<string, unknown> = {}) {
    return {
        id: 'order-1',
        orderNumber: 'ORD-001',
        userId: 'user-1',
        shopId: 'shop-1',
        groupId: null,
        status: OrderStatus.PENDING,
        version: 0,
        items: [],
        statusHistories: [],
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deliveredAt: null,
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderRepository', () => {
    let repo: OrderRepository;
    let prisma: DeepMockProxy<PrismaService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();

        const module = await Test.createTestingModule({
            providers: [OrderRepository, { provide: PrismaService, useValue: prisma }],
        }).compile();

        repo = module.get(OrderRepository);
    });

    // ─── findOneWithItems ────────────────────────────────────────────────────

    describe('findOneWithItems', () => {
        it('calls prisma.order.findUnique with id and items include', async () => {
            const expected = makeOrder({ items: [{ skuId: 'sku-1', quantity: 2 }] });
            prisma.order.findUnique.mockResolvedValue(expected as any);

            const result = await repo.findOneWithItems('order-1');

            expect(prisma.order.findUnique).toHaveBeenCalledWith({
                where: { id: 'order-1' },
                include: { items: true, statusHistories: false },
            });
            expect(result).toEqual(expected);
        });

        it('includes statusHistories when includeHistories=true', async () => {
            prisma.order.findUnique.mockResolvedValue(makeOrder() as any);

            await repo.findOneWithItems('order-1', true);

            expect(prisma.order.findUnique).toHaveBeenCalledWith({
                where: { id: 'order-1' },
                include: {
                    items: true,
                    statusHistories: { orderBy: { createdAt: 'asc' } },
                },
            });
        });

        it('returns null when order does not exist', async () => {
            prisma.order.findUnique.mockResolvedValue(null);
            const result = await repo.findOneWithItems('nonexistent');
            expect(result).toBeNull();
        });
    });

    // ─── resolveSkuMeta ──────────────────────────────────────────────────────

    describe('resolveSkuMeta', () => {
        it('returns empty Map when skuIds is empty', async () => {
            const result = await repo.resolveSkuMeta([]);
            expect(result).toEqual(new Map());
            expect(prisma.$queryRaw).not.toHaveBeenCalled();
        });

        it('calls queryRaw and returns a Map keyed by sku_id', async () => {
            const rows = [
                {
                    sku_id: 'sku-1',
                    product_id: 'prod-1',
                    product_name: 'Product One',
                    attributes: { color: 'red' },
                },
            ];
            prisma.$queryRaw.mockResolvedValue(rows);

            const result = await repo.resolveSkuMeta(['sku-1']);

            expect(prisma.$queryRaw).toHaveBeenCalled();
            expect(result.has('sku-1')).toBe(true);
            expect(result.get('sku-1')).toEqual({
                productId: 'prod-1',
                productName: 'Product One',
                attributes: { color: 'red' },
            });
        });

        it('maps multiple rows correctly', async () => {
            const rows = [
                { sku_id: 'sku-1', product_id: 'prod-1', product_name: 'P1', attributes: null },
                { sku_id: 'sku-2', product_id: 'prod-2', product_name: 'P2', attributes: {} },
            ];
            prisma.$queryRaw.mockResolvedValue(rows);

            const result = await repo.resolveSkuMeta(['sku-1', 'sku-2']);

            expect(result.size).toBe(2);
            expect(result.get('sku-2')?.productName).toBe('P2');
        });
    });

    // ─── findOneInTx ─────────────────────────────────────────────────────────

    describe('findOneInTx', () => {
        it('calls tx.order.findUnique with correct select', async () => {
            const tx = mockDeep<any>();
            const expected = {
                id: 'order-1',
                orderNumber: 'ORD-001',
                status: OrderStatus.PENDING,
                version: 0,
                userId: 'user-1',
                shopId: 'shop-1',
                items: [],
            };
            tx.order.findUnique.mockResolvedValue(expected);

            const result = await repo.findOneInTx(tx, 'order-1');

            expect(tx.order.findUnique).toHaveBeenCalledWith({
                where: { id: 'order-1' },
                select: {
                    id: true,
                    orderNumber: true,
                    status: true,
                    version: true,
                    userId: true,
                    shopId: true,
                    items: { select: { skuId: true, quantity: true, skuInfo: true } },
                },
            });
            expect(result).toEqual(expected);
        });

        it('returns null when order not found in tx', async () => {
            const tx = mockDeep<any>();
            tx.order.findUnique.mockResolvedValue(null);
            const result = await repo.findOneInTx(tx, 'nope');
            expect(result).toBeNull();
        });
    });

    // ─── findByUserCursor ────────────────────────────────────────────────────

    describe('findByUserCursor', () => {
        it('returns data + hasMore=false when items <= limit', async () => {
            const orders = [makeOrder({ id: 'o1' }), makeOrder({ id: 'o2' })];
            prisma.order.findMany.mockResolvedValue(orders as any);

            const result = await repo.findByUserCursor('user-1', { limit: 5 });

            expect(result.hasMore).toBe(false);
            expect(result.data).toHaveLength(2);
            expect(result.nextCursor).toBeNull();
        });

        it('sets hasMore=true and nextCursor when items > limit', async () => {
            // limit=2, return 3 items (limit+1)
            const orders = [
                makeOrder({ id: 'o1', createdAt: new Date('2025-01-03') }),
                makeOrder({ id: 'o2', createdAt: new Date('2025-01-02') }),
                makeOrder({ id: 'o3', createdAt: new Date('2025-01-01') }), // extra
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);

            const result = await repo.findByUserCursor('user-1', { limit: 2 });

            expect(result.hasMore).toBe(true);
            expect(result.data).toHaveLength(2);
            expect(result.nextCursor).not.toBeNull();
            expect(result.nextCursor?.id).toBe('o2');
        });

        it('passes cursor as OR filter', async () => {
            prisma.order.findMany.mockResolvedValue([]);
            const cursor = { id: 'o5', createdAt: new Date('2025-01-01') };

            await repo.findByUserCursor('user-1', { limit: 10, cursor });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.OR).toBeDefined();
        });

        it('applies single status filter', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByUserCursor('user-1', { limit: 10, status: OrderStatus.PENDING });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.status).toBe(OrderStatus.PENDING);
        });

        it('applies statuses array filter (overrides status)', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByUserCursor('user-1', {
                limit: 10,
                statuses: [OrderStatus.PAID, OrderStatus.PROCESSING],
            });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.status).toEqual({ in: [OrderStatus.PAID, OrderStatus.PROCESSING] });
        });

        it('applies groupId filter when provided', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByUserCursor('user-1', { limit: 10, groupId: 'grp-1' });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.groupId).toBe('grp-1');
        });

        it('does NOT add groupId to where when not provided', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByUserCursor('user-1', { limit: 10 });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.groupId).toBeUndefined();
        });
    });

    // ─── findByShopCursor ────────────────────────────────────────────────────

    describe('findByShopCursor', () => {
        it('returns data without cursor', async () => {
            const orders = [makeOrder({ id: 'o1', shopId: 'shop-1' })];
            prisma.order.findMany.mockResolvedValue(orders as any);

            const result = await repo.findByShopCursor('shop-1', { limit: 5 });

            expect(result.hasMore).toBe(false);
            expect(result.data).toHaveLength(1);
        });

        it('hasMore and nextCursor set correctly when over limit', async () => {
            const orders = [
                makeOrder({ id: 'o1', shopId: 'shop-1', createdAt: new Date('2025-01-03') }),
                makeOrder({ id: 'o2', shopId: 'shop-1', createdAt: new Date('2025-01-02') }),
                makeOrder({ id: 'o3', shopId: 'shop-1', createdAt: new Date('2025-01-01') }),
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);

            const result = await repo.findByShopCursor('shop-1', { limit: 2 });

            expect(result.hasMore).toBe(true);
            expect(result.data).toHaveLength(2);
            expect(result.nextCursor?.id).toBe('o2');
        });

        it('passes cursor as OR filter', async () => {
            prisma.order.findMany.mockResolvedValue([]);
            const cursor = { id: 'o5', createdAt: new Date('2025-01-01') };

            await repo.findByShopCursor('shop-1', { limit: 10, cursor });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.OR).toBeDefined();
        });

        it('applies status filter', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByShopCursor('shop-1', { limit: 10, status: OrderStatus.SHIPPED });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.status).toBe(OrderStatus.SHIPPED);
        });

        it('statuses array overrides status', async () => {
            prisma.order.findMany.mockResolvedValue([]);

            await repo.findByShopCursor('shop-1', {
                limit: 10,
                statuses: [OrderStatus.PAID],
            });

            const call = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
            expect(call.where.status).toEqual({ in: [OrderStatus.PAID] });
        });
    });

    // ─── findManyByShopOwner ─────────────────────────────────────────────────

    describe('findManyByShopOwner', () => {
        it('returns empty result when user has no shop', async () => {
            prisma.shop.findUnique.mockResolvedValue(null);

            const result = await repo.findManyByShopOwner('owner-1', { limit: 10, cursor: null });

            expect(result).toEqual({ data: [], hasMore: false, nextCursor: null });
            expect(prisma.order.findMany).not.toHaveBeenCalled();
        });

        it('delegates to findByShopCursor when shop exists', async () => {
            prisma.shop.findUnique.mockResolvedValue({ id: 'shop-1' } as any);
            const orders = [makeOrder({ shopId: 'shop-1' })];
            prisma.order.findMany.mockResolvedValue(orders as any);

            const result = await repo.findManyByShopOwner('owner-1', { limit: 10, cursor: null });

            expect(result.data).toHaveLength(1);
        });
    });

    // ─── findTimelineByOrderId ───────────────────────────────────────────────

    describe('findTimelineByOrderId', () => {
        it('calls prisma.orderStatusHistory.findMany ordered by createdAt asc', async () => {
            const history = [
                { id: 'h1', orderId: 'order-1', fromStatus: OrderStatus.PENDING, toStatus: OrderStatus.PAID },
            ];
            prisma.orderStatusHistory.findMany.mockResolvedValue(history as any);

            const result = await repo.findTimelineByOrderId('order-1');

            expect(prisma.orderStatusHistory.findMany).toHaveBeenCalledWith({
                where: { orderId: 'order-1' },
                orderBy: { createdAt: 'asc' },
            });
            expect(result).toEqual(history);
        });
    });
});
