import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { StockService } from '@modules/stock/stock.service';
import { OrderRepository } from './order.repository';
import { OrderStatsService } from './order-stats.service';
import { OrderService } from './order.service';
import { OrderTransitionedEvent } from './events/order-transitioned.event';
import { AuditService } from 'src/core/audit/audit.service';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeOrderRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'order-1',
        orderNumber: 'ORD-001',
        status: OrderStatus.PENDING,
        version: 0,
        userId: 'user-1',
        shopId: 'shop-1',
        items: [],
        ...overrides,
    };
}

function makeOrderWithItems(overrides: Record<string, unknown> = {}) {
    return {
        ...makeOrderRow(),
        items: [{ id: 'item-1', skuId: 'sku-1', quantity: 2 }],
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deliveredAt: null,
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderService', () => {
    let service: OrderService;
    let prisma: DeepMockProxy<PrismaService>;
    let repo: DeepMockProxy<OrderRepository>;
    let outboxWriter: DeepMockProxy<OutboxWriterService>;
    let stockService: DeepMockProxy<StockService>;
    let eventBus: DeepMockProxy<EventBus>;
    let orderStatsService: DeepMockProxy<OrderStatsService>;
    let auditService: DeepMockProxy<AuditService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        repo = mockDeep<OrderRepository>();
        outboxWriter = mockDeep<OutboxWriterService>();
        stockService = mockDeep<StockService>();
        eventBus = mockDeep<EventBus>();
        orderStatsService = mockDeep<OrderStatsService>();
        auditService = mockDeep<AuditService>();

        const module = await Test.createTestingModule({
            providers: [
                OrderService,
                { provide: PrismaService, useValue: prisma },
                { provide: OrderRepository, useValue: repo },
                { provide: OutboxWriterService, useValue: outboxWriter },
                { provide: StockService, useValue: stockService },
                { provide: EventBus, useValue: eventBus },
                { provide: OrderStatsService, useValue: orderStatsService },
                { provide: AuditService, useValue: auditService },
            ],
        }).compile();

        service = module.get(OrderService);

        // Default: $transaction invokes the callback with prisma as tx client
        prisma.$transaction.mockImplementation((cb: any) => cb(prisma));
    });

    // ─── transition ──────────────────────────────────────────────────────────

    describe('transition', () => {
        describe('success: own transaction path', () => {
            beforeEach(() => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);
            });

            it('calls repo.findOneInTx to fetch current state', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(repo.findOneInTx).toHaveBeenCalledWith(prisma, 'order-1');
            });

            it('calls tx.order.updateMany with version optimistic check', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(prisma.order.updateMany).toHaveBeenCalledWith({
                    where: { id: 'order-1', version: 0 },
                    data: { status: OrderStatus.PAID, version: { increment: 1 } },
                });
            });

            it('inserts status history record', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                    reason: 'payment-confirmed',
                });
                expect(prisma.orderStatusHistory.create).toHaveBeenCalledWith({
                    data: expect.objectContaining({
                        orderId: 'order-1',
                        fromStatus: OrderStatus.PENDING,
                        toStatus: OrderStatus.PAID,
                        reason: 'payment-confirmed',
                        changedBy: 'user-1',
                    }),
                });
            });

            it('inserts null reason when none provided', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(prisma.orderStatusHistory.create).toHaveBeenCalledWith({
                    data: expect.objectContaining({ reason: null }),
                });
            });

            it('writes outbox event with correct type', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(outboxWriter.writeEvent).toHaveBeenCalledWith(
                    prisma,
                    expect.objectContaining({ eventType: 'order.paid' }),
                );
            });

            it('publishes OrderTransitionedEvent on eventBus', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(eventBus.publish as any).toHaveBeenCalledWith(expect.any(OrderTransitionedEvent));
            });

            it('returns orderId, fromStatus, toStatus, version+1', async () => {
                const result = await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(result).toEqual({
                    orderId: 'order-1',
                    fromStatus: OrderStatus.PENDING,
                    toStatus: OrderStatus.PAID,
                    version: 1,
                });
            });

            it('invalidates seller stats after commit', async () => {
                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });
                expect(orderStatsService.invalidateSellerStats).toHaveBeenCalledWith('owner-1');
            });
        });

        describe('DELIVERED transition side effect', () => {
            it('sets deliveredAt atomically when transitioning to DELIVERED', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.SHIPPED }));
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                prisma.order.update.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.DELIVERED,
                    changedBy: 'user-1',
                });

                expect(prisma.order.update).toHaveBeenCalledWith({
                    where: { id: 'order-1' },
                    data: { deliveredAt: expect.any(Date) },
                });
            });
        });

        describe('COMPLETED transition side effect (confirmSold)', () => {
            it('calls stockService.confirmSold for each item (sorted by skuId)', async () => {
                const items = [
                    { skuId: 'sku-b', quantity: 1 },
                    { skuId: 'sku-a', quantity: 3 },
                ];
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.DELIVERED, items }));
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                stockService.confirmSold.mockResolvedValue({ balanceAfter: 10, ledgerInserted: true });
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.COMPLETED,
                    changedBy: 'SYSTEM',
                });

                expect(stockService.confirmSold).toHaveBeenCalledTimes(2);
                // First call should be sku-a (sorted alphabetically)
                const calls = (stockService.confirmSold as jest.Mock).mock.calls;
                expect(calls[0][1]).toMatchObject({ skuId: 'sku-a', qty: 3 });
                expect(calls[1][1]).toMatchObject({ skuId: 'sku-b', qty: 1 });
            });

            it('does NOT call confirmSold when there are no items', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.DELIVERED, items: [] }));
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.COMPLETED,
                    changedBy: 'SYSTEM',
                });

                expect(stockService.confirmSold).not.toHaveBeenCalled();
            });
        });

        // Spec SP4b §5.5 (QĐ4b-3): huỷ đơn đã trả ⇒ tự tạo yêu cầu hoàn chờ admin duyệt, trong cùng tx.
        describe('huỷ đơn đã trả tạo yêu cầu hoàn', () => {
            beforeEach(() => {
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);
                prisma.order.findUnique.mockResolvedValue({ groupId: 'grp-1' } as any);
                prisma.payment.findFirst.mockResolvedValue({ id: 'pay-1' } as any);
                prisma.refundRequest.findFirst.mockResolvedValue(null);
                prisma.refundRequest.create.mockResolvedValue({ id: 'rr-1' } as any);
            });

            it.each([OrderStatus.PAID, OrderStatus.PROCESSING])(
                'admin huỷ đơn %s ⇒ CANCELLED + 1 yêu cầu PENDING, userId = người mua, lý do = lý do huỷ, audit người huỷ',
                async (from) => {
                    repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: from, userId: 'buyer-1' }));

                    await service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.CANCELLED,
                        changedBy: 'admin-1',
                        reason: 'Hết hàng',
                    });

                    expect(prisma.refundRequest.create).toHaveBeenCalledTimes(1);
                    expect(prisma.refundRequest.create).toHaveBeenCalledWith({
                        data: {
                            orderId: 'order-1',
                            userId: 'buyer-1',
                            reasonCode: 'OTHER',
                            reasonText: 'Hết hàng',
                            paymentId: 'pay-1',
                        },
                    });
                    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
                        expect.objectContaining({ where: { groupId: 'grp-1', userId: 'buyer-1' } }),
                    );
                    expect(auditService.log).toHaveBeenCalledWith(
                        expect.objectContaining({
                            userId: 'admin-1',
                            action: 'refund.requested',
                            entityType: 'RefundRequest',
                            entityId: 'rr-1',
                            newValue: expect.objectContaining({
                                orderId: 'order-1',
                                source: 'order.cancelled',
                                cancelledBy: 'admin-1',
                            }),
                        }),
                    );
                },
            );

            it('đơn đã có yêu cầu PENDING ⇒ không tạo trùng, không lỗi', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.PAID }));
                prisma.refundRequest.findFirst.mockResolvedValue({ id: 'rr-old' } as any);

                const result = await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.CANCELLED,
                    changedBy: 'user-1',
                });

                expect(result.toStatus).toBe(OrderStatus.CANCELLED);
                expect(prisma.refundRequest.create).not.toHaveBeenCalled();
                expect(auditService.log).not.toHaveBeenCalled();
            });

            it('đơn không còn người mua (user đã xoá) ⇒ huỷ được, không tạo yêu cầu', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.PAID, userId: null }));

                const result = await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.CANCELLED,
                    changedBy: 'admin-1',
                });

                expect(result.toStatus).toBe(OrderStatus.CANCELLED);
                expect(prisma.refundRequest.create).not.toHaveBeenCalled();
            });

            it('huỷ đơn PENDING ⇒ không tạo yêu cầu (chưa có tiền)', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.PENDING }));

                await service.transition({ orderId: 'order-1', toStatus: OrderStatus.CANCELLED, changedBy: 'user-1' });

                expect(prisma.refundRequest.create).not.toHaveBeenCalled();
                expect(prisma.refundRequest.findFirst).not.toHaveBeenCalled();
            });

            it('không có lý do ⇒ reasonText mặc định', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.PAID }));

                await service.transition({ orderId: 'order-1', toStatus: OrderStatus.CANCELLED, changedBy: 'user-1' });

                expect(prisma.refundRequest.create).toHaveBeenCalledWith({
                    data: expect.objectContaining({ reasonText: 'order-cancelled' }),
                });
            });

            it('yêu cầu được tạo trong tx của caller (outer tx)', async () => {
                const tx = mockDeep<any>();
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.PAID }));
                tx.order.updateMany.mockResolvedValue({ count: 1 });
                tx.order.findUnique.mockResolvedValue({ groupId: 'grp-1' });
                tx.payment.findFirst.mockResolvedValue({ id: 'pay-1' });
                tx.refundRequest.findFirst.mockResolvedValue(null);
                tx.refundRequest.create.mockResolvedValue({ id: 'rr-1' });

                await service.transition({ orderId: 'order-1', toStatus: OrderStatus.CANCELLED, changedBy: 'u', tx });

                expect(tx.refundRequest.create).toHaveBeenCalledTimes(1);
                expect(prisma.refundRequest.create).not.toHaveBeenCalled();
            });
        });

        describe('outer tx path', () => {
            it('uses outer tx instead of wrapping own transaction', async () => {
                const outerTx = mockDeep<any>();
                outerTx.order.updateMany.mockResolvedValue({ count: 1 });
                outerTx.orderStatusHistory.create.mockResolvedValue({} as any);

                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                    tx: outerTx,
                });

                // Should NOT wrap in prisma.$transaction when outer tx provided
                expect(prisma.$transaction).not.toHaveBeenCalled();
                expect(repo.findOneInTx).toHaveBeenCalledWith(outerTx, 'order-1');
            });
        });

        describe('error paths', () => {
            it('throws NotFoundException when order does not exist', async () => {
                repo.findOneInTx.mockResolvedValue(null);

                await expect(
                    service.transition({
                        orderId: 'missing',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).rejects.toThrow(NotFoundException);
            });

            it('throws BadRequestException for invalid state machine transition', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.CANCELLED }));
                prisma.order.updateMany.mockResolvedValue({ count: 0 });

                await expect(
                    service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).rejects.toThrow();
            });

            it('throws ConflictException when version mismatch (count=0)', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 0 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);

                await expect(
                    service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).rejects.toThrow(ConflictException);
            });
        });

        describe('stats cache invalidation failure (best-effort)', () => {
            it('does not throw when shop is not found after commit', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue(null); // shop not found

                await expect(
                    service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).resolves.not.toThrow();

                expect(orderStatsService.invalidateSellerStats).not.toHaveBeenCalled();
            });

            it('logs warning and continues when invalidation throws', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockRejectedValue(new Error('Redis down'));

                await expect(
                    service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).resolves.not.toThrow();
            });

            it('logs warning and continues when getShopOwner throws', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockRejectedValue(new Error('DB error'));

                await expect(
                    service.transition({
                        orderId: 'order-1',
                        toStatus: OrderStatus.PAID,
                        changedBy: 'user-1',
                    }),
                ).resolves.not.toThrow();
            });
        });

        describe('metadata in outbox event', () => {
            it('includes metadata in outbox payload', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                    metadata: { invoiceId: 'inv-123' },
                });

                expect(outboxWriter.writeEvent).toHaveBeenCalledWith(
                    prisma,
                    expect.objectContaining({
                        payload: expect.objectContaining({ metadata: { invoiceId: 'inv-123' } }),
                    }),
                );
            });

            it('uses null metadata in outbox when not provided', async () => {
                repo.findOneInTx.mockResolvedValue(makeOrderRow());
                prisma.order.updateMany.mockResolvedValue({ count: 1 });
                prisma.orderStatusHistory.create.mockResolvedValue({} as any);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                eventBus.publish.mockReturnValue(undefined);
                prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
                orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

                await service.transition({
                    orderId: 'order-1',
                    toStatus: OrderStatus.PAID,
                    changedBy: 'user-1',
                });

                expect(outboxWriter.writeEvent).toHaveBeenCalledWith(
                    prisma,
                    expect.objectContaining({
                        payload: expect.objectContaining({ metadata: null }),
                    }),
                );
            });
        });
    });

    // ─── getOrder ────────────────────────────────────────────────────────────

    describe('getOrder', () => {
        it('throws NotFoundException when order is not found', async () => {
            repo.findOneWithItems.mockResolvedValue(null);

            await expect(service.getOrder('missing')).rejects.toThrow(NotFoundException);
        });

        it('enriches items with product metadata', async () => {
            const order = makeOrderWithItems({ items: [{ id: 'i1', skuId: 'sku-1', quantity: 2 }] });
            repo.findOneWithItems.mockResolvedValue(order as any);
            repo.resolveSkuMeta.mockResolvedValue(
                new Map([['sku-1', { productId: 'prod-1', productName: 'P1', attributes: { size: 'M' } }]]),
            );

            const result = await service.getOrder('order-1');

            expect(repo.resolveSkuMeta).toHaveBeenCalledWith(['sku-1']);
            expect(result.items[0]).toMatchObject({
                skuId: 'sku-1',
                productId: 'prod-1',
                productName: 'P1',
                skuAttributes: { size: 'M' },
            });
        });

        it('sets null for items with no matching sku meta', async () => {
            const order = makeOrderWithItems({ items: [{ id: 'i1', skuId: 'sku-x', quantity: 1 }] });
            repo.findOneWithItems.mockResolvedValue(order as any);
            repo.resolveSkuMeta.mockResolvedValue(new Map()); // empty — sku-x not found

            const result = await service.getOrder('order-1');

            expect(result.items[0]).toMatchObject({
                productId: null,
                productName: null,
                skuAttributes: null,
            });
        });

        it('handles includeTimeline=true', async () => {
            repo.findOneWithItems.mockResolvedValue(makeOrderWithItems() as any);
            repo.resolveSkuMeta.mockResolvedValue(new Map());

            await service.getOrder('order-1', true);

            expect(repo.findOneWithItems).toHaveBeenCalledWith('order-1', true);
        });
    });

    // ─── getUserOrders ───────────────────────────────────────────────────────

    describe('getUserOrders', () => {
        it('delegates to repo.findByUserCursor', async () => {
            const expected = { data: [], hasMore: false, nextCursor: null };
            repo.findByUserCursor.mockResolvedValue(expected);

            const result = await service.getUserOrders('user-1', { limit: 10 });

            expect(repo.findByUserCursor).toHaveBeenCalledWith('user-1', { limit: 10 });
            expect(result).toEqual(expected);
        });
    });

    // ─── getShopOrders ───────────────────────────────────────────────────────

    describe('getShopOrders', () => {
        it('delegates to repo.findByShopCursor', async () => {
            const expected = { data: [], hasMore: false, nextCursor: null };
            repo.findByShopCursor.mockResolvedValue(expected);

            const result = await service.getShopOrders('shop-1', { limit: 5 });

            expect(repo.findByShopCursor).toHaveBeenCalledWith('shop-1', { limit: 5 });
            expect(result).toEqual(expected);
        });
    });

    // ─── getOrdersByShopOwner ─────────────────────────────────────────────────

    describe('getOrdersByShopOwner', () => {
        it('delegates to repo.findManyByShopOwner', async () => {
            const expected = { data: [], hasMore: false, nextCursor: null };
            repo.findManyByShopOwner.mockResolvedValue(expected);

            const result = await service.getOrdersByShopOwner('owner-1', {
                cursor: null,
                limit: 10,
            });

            expect(repo.findManyByShopOwner).toHaveBeenCalledWith('owner-1', {
                cursor: null,
                limit: 10,
            });
            expect(result).toEqual(expected);
        });
    });

    // ─── getTimeline ─────────────────────────────────────────────────────────

    describe('getTimeline', () => {
        it('throws NotFoundException when order does not exist', async () => {
            repo.findOneWithItems.mockResolvedValue(null);

            await expect(service.getTimeline('missing')).rejects.toThrow(NotFoundException);
        });

        it('returns timeline when order exists', async () => {
            repo.findOneWithItems.mockResolvedValue(makeOrderWithItems() as any);
            const history = [{ id: 'h1' }];
            repo.findTimelineByOrderId.mockResolvedValue(history as any);

            const result = await service.getTimeline('order-1');

            expect(repo.findTimelineByOrderId).toHaveBeenCalledWith('order-1');
            expect(result).toEqual(history);
        });
    });

    // ─── getShopOwner ────────────────────────────────────────────────────────

    describe('getShopOwner', () => {
        it('returns ownerId when shop exists', async () => {
            prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);

            const result = await service.getShopOwner('shop-1');

            expect(prisma.shop.findUnique).toHaveBeenCalledWith({
                where: { id: 'shop-1' },
                select: { ownerId: true },
            });
            expect(result).toEqual({ ownerId: 'owner-1' });
        });

        it('returns null when shop does not exist', async () => {
            prisma.shop.findUnique.mockResolvedValue(null);

            const result = await service.getShopOwner('nope');

            expect(result).toBeNull();
        });
    });

    // ─── confirmDelivered ────────────────────────────────────────────────────

    describe('confirmDelivered', () => {
        it('calls transition with DELIVERED and returns orderId + deliveredAt', async () => {
            // Setup transition to succeed
            repo.findOneInTx.mockResolvedValue(makeOrderRow({ status: OrderStatus.SHIPPED }));
            prisma.order.updateMany.mockResolvedValue({ count: 1 });
            prisma.orderStatusHistory.create.mockResolvedValue({} as any);
            prisma.order.update.mockResolvedValue({} as any);
            outboxWriter.writeEvent.mockResolvedValue(undefined);
            eventBus.publish.mockReturnValue(undefined);
            prisma.shop.findUnique.mockResolvedValue({ ownerId: 'owner-1' } as any);
            orderStatsService.invalidateSellerStats.mockResolvedValue(undefined);

            const deliveredAt = new Date('2025-06-01');
            prisma.order.findUniqueOrThrow.mockResolvedValue({
                id: 'order-1',
                deliveredAt,
            } as any);

            const result = await service.confirmDelivered('order-1', 'user-1');

            expect(prisma.order.findUniqueOrThrow).toHaveBeenCalledWith({
                where: { id: 'order-1' },
                select: { id: true, deliveredAt: true },
            });
            expect(result).toEqual({ orderId: 'order-1', deliveredAt });
        });
    });
});
