import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { OrderService } from './order.service';
import { OrderExpiryService } from './order-expiry.service';

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderExpiryService', () => {
    let service: OrderExpiryService;
    let prisma: DeepMockProxy<PrismaService>;
    let orderService: DeepMockProxy<OrderService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        orderService = mockDeep<OrderService>();

        const module = await Test.createTestingModule({
            providers: [
                OrderExpiryService,
                { provide: PrismaService, useValue: prisma },
                { provide: OrderService, useValue: orderService },
            ],
        }).compile();

        service = module.get(OrderExpiryService);
    });

    // ─── expirePendingOrders ─────────────────────────────────────────────────

    describe('expirePendingOrders', () => {
        it('does nothing when no expired orders found (returns found=0, success=0)', async () => {
            // $transaction invokes cb, which returns {found:0, success:0}
            prisma.$transaction.mockImplementation((cb: any) => {
                const tx = mockDeep<any>();
                tx.$queryRaw.mockResolvedValue([]); // empty
                return cb(tx);
            });

            await service.expirePendingOrders();

            expect(orderService.transition).not.toHaveBeenCalled();
        });

        it('cancels each expired order via orderService.transition', async () => {
            const expiredIds = [{ id: 'order-1' }, { id: 'order-2' }];

            prisma.$transaction.mockImplementation((cb: any) => {
                const tx = mockDeep<any>();
                tx.$queryRaw.mockResolvedValue(expiredIds);
                orderService.transition.mockResolvedValue({
                    orderId: 'order-1',
                    fromStatus: OrderStatus.PENDING,
                    toStatus: OrderStatus.CANCELLED,
                    version: 1,
                });
                return cb(tx);
            });

            await service.expirePendingOrders();

            expect(orderService.transition).toHaveBeenCalledTimes(2);
            expect(orderService.transition).toHaveBeenCalledWith(
                expect.objectContaining({
                    orderId: 'order-1',
                    toStatus: OrderStatus.CANCELLED,
                    changedBy: 'SYSTEM',
                    reason: 'auto-cancel-timeout',
                }),
            );
            expect(orderService.transition).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-2' }));
        });

        it('passes timeout=30000 and maxWait=5000 to $transaction', async () => {
            prisma.$transaction.mockImplementation((cb: any) => {
                const tx = mockDeep<any>();
                tx.$queryRaw.mockResolvedValue([]);
                return cb(tx);
            });

            await service.expirePendingOrders();

            expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 30_000, maxWait: 5_000 });
        });

        it('logs and does not rethrow when transaction fails', async () => {
            prisma.$transaction.mockRejectedValue(new Error('DB connection lost'));

            await expect(service.expirePendingOrders()).resolves.toBeUndefined();
        });

        it('includes correct metadata in transition call', async () => {
            prisma.$transaction.mockImplementation((cb: any) => {
                const tx = mockDeep<any>();
                tx.$queryRaw.mockResolvedValue([{ id: 'order-99' }]);
                orderService.transition.mockResolvedValue({
                    orderId: 'order-99',
                    fromStatus: OrderStatus.PENDING,
                    toStatus: OrderStatus.CANCELLED,
                    version: 1,
                });
                return cb(tx);
            });

            await service.expirePendingOrders();

            expect(orderService.transition).toHaveBeenCalledWith(
                expect.objectContaining({
                    metadata: {
                        timeoutMinutes: 15,
                        gracePeriodSeconds: 30,
                    },
                }),
            );
        });
    });
});
