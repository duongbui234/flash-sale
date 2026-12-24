import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import {
    BadRequestException,
    CanActivate,
    ForbiddenException,
    NestInterceptor,
    NotFoundException,
} from '@nestjs/common';
import { OrderStatus } from 'src/generated/prisma/client';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { IdempotencyInterceptor } from '@modules/idempotency/idempotency.interceptor';
import { OrderService } from './order.service';
import { OrderStatsService } from './order-stats.service';
import { OrderController } from './order.controller';
import { OrderListScope, encodeCursor, decodeCursor } from './dto/order-list-query.dto';
import { canActivateAs } from '@modules/authz/testing/code-role-guard';

// Stub guards that are applied at class level
const allowAllGuard: CanActivate = { canActivate: () => true };

// Passthrough interceptor for @UseIdempotency()
const passthroughInterceptor: NestInterceptor = {
    intercept: (_ctx, next) => next.handle(),
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(overrides: Partial<{ id: string; role: string }> = {}) {
    return { id: 'user-1', role: 'BUYER', ...overrides };
}

function makeOrder(overrides: Record<string, unknown> = {}) {
    return {
        id: 'order-1',
        orderNumber: 'ORD-001',
        userId: 'user-1',
        shopId: 'shop-1',
        status: OrderStatus.PENDING,
        version: 0,
        items: [],
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        ...overrides,
    };
}

function makeReq(user: { id: string; role: string }) {
    return { user } as any;
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('OrderController', () => {
    let controller: OrderController;
    let orderService: DeepMockProxy<OrderService>;
    let orderStatsService: DeepMockProxy<OrderStatsService>;

    beforeEach(async () => {
        orderService = mockDeep<OrderService>();
        orderStatsService = mockDeep<OrderStatsService>();

        const module = await Test.createTestingModule({
            controllers: [OrderController],
            providers: [
                { provide: OrderService, useValue: orderService },
                { provide: OrderStatsService, useValue: orderStatsService },
            ],
        })
            .overrideGuard(JwtAuthGuard)
            .useValue(allowAllGuard)
            .overrideGuard(PoliciesGuard)
            .useValue(allowAllGuard)
            .overrideInterceptor(IdempotencyInterceptor)
            .useValue(passthroughInterceptor)
            .compile();

        controller = module.get(OrderController);
    });

    // ─── getMyOrders ─────────────────────────────────────────────────────────

    describe('getMyOrders', () => {
        it('returns buyer orders when scope is default (BUYER)', async () => {
            const mockResult = { data: [makeOrder()], hasMore: false, nextCursor: null };
            orderService.getUserOrders.mockResolvedValue(mockResult as any);

            const result = await controller.getMyOrders({ limit: 10 }, makeReq(makeUser()));

            expect(orderService.getUserOrders).toHaveBeenCalledWith('user-1', {
                cursor: null,
                limit: 10,
                status: undefined,
                statuses: undefined,
                groupId: undefined,
            });
            expect(result.items).toHaveLength(1);
            expect(result.hasMore).toBe(false);
            expect(result.nextCursor).toBeNull();
        });

        it('returns seller orders when scope=SELLER', async () => {
            const mockResult = { data: [], hasMore: false, nextCursor: null };
            orderService.getOrdersByShopOwner.mockResolvedValue(mockResult);

            await controller.getMyOrders({ scope: OrderListScope.SELLER, limit: 20 }, makeReq(makeUser()));

            expect(orderService.getOrdersByShopOwner).toHaveBeenCalledWith('user-1', {
                cursor: null,
                limit: 20,
                status: undefined,
            });
        });

        it('decodes valid cursor and passes to service', async () => {
            const cursorPayload = { id: 'order-5', createdAt: new Date('2025-01-01') };
            const encoded = encodeCursor(cursorPayload);

            orderService.getUserOrders.mockResolvedValue({
                data: [],
                hasMore: false,
                nextCursor: null,
            });

            await controller.getMyOrders({ cursor: encoded, limit: 10 }, makeReq(makeUser()));

            expect(orderService.getUserOrders).toHaveBeenCalledWith(
                'user-1',
                expect.objectContaining({ cursor: expect.objectContaining({ id: 'order-5' }) }),
            );
        });

        it('throws BadRequestException for invalid cursor', async () => {
            await expect(
                controller.getMyOrders({ cursor: 'not-valid-base64-json!@#', limit: 10 } as any, makeReq(makeUser())),
            ).rejects.toThrow(BadRequestException);
        });

        it('encodes nextCursor in response when hasMore=true', async () => {
            const nextCursor = { id: 'order-10', createdAt: new Date('2025-01-01') };
            orderService.getUserOrders.mockResolvedValue({
                data: [makeOrder()],
                hasMore: true,
                nextCursor,
            } as any);

            const result = await controller.getMyOrders({ limit: 1 }, makeReq(makeUser()));

            expect(result.hasMore).toBe(true);
            expect(result.nextCursor).not.toBeNull();
            // Should be decodable back
            const decoded = decodeCursor(result.nextCursor!);
            expect(decoded?.id).toBe('order-10');
        });

        it('uses default limit of 20 when limit not provided', async () => {
            orderService.getUserOrders.mockResolvedValue({
                data: [],
                hasMore: false,
                nextCursor: null,
            });

            await controller.getMyOrders({ limit: undefined }, makeReq(makeUser()));

            expect(orderService.getUserOrders).toHaveBeenCalledWith('user-1', expect.objectContaining({ limit: 20 }));
        });
    });

    // ─── getSellerStats ──────────────────────────────────────────────────────

    describe('getSellerStats', () => {
        it('returns stats for SELLER role', async () => {
            const stats = { paid: 5, processing: 2, shipped7d: 8 };
            orderStatsService.getSellerStats.mockResolvedValue(stats);

            const result = await controller.getSellerStats(makeReq(makeUser({ role: 'SELLER' })));

            expect(orderStatsService.getSellerStats).toHaveBeenCalledWith('user-1');
            expect(result).toEqual(stats);
        });

        it('returns stats for ADMIN role', async () => {
            orderStatsService.getSellerStats.mockResolvedValue({ paid: 1, processing: 0, shipped7d: 3 });

            await controller.getSellerStats(makeReq(makeUser({ role: 'ADMIN' })));

            expect(orderStatsService.getSellerStats).toHaveBeenCalled();
        });

        it('throws ForbiddenException for BUYER role', async () => {
            await expect(controller.getSellerStats(makeReq(makeUser({ role: 'BUYER' })))).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('ForbiddenException has SELLER_ONLY code', async () => {
            try {
                await controller.getSellerStats(makeReq(makeUser({ role: 'BUYER' })));
                expect(true).toBe(false);
            } catch (err) {
                const e = err as ForbiddenException;
                expect((e.getResponse() as { code: string }).code).toBe('SELLER_ONLY');
            }
        });
    });

    // ─── getOrder ────────────────────────────────────────────────────────────

    describe('getOrder', () => {
        it('returns order when buyer is the owner', async () => {
            const order = makeOrder();
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'other-owner' });

            const result = await controller.getOrder('order-1', makeReq(makeUser()));

            expect(result).toEqual(order);
        });

        it('returns order when user is ADMIN', async () => {
            const order = makeOrder({ userId: 'another-user' });
            orderService.getOrder.mockResolvedValue(order as any);

            const result = await controller.getOrder('order-1', makeReq(makeUser({ role: 'ADMIN' })));

            expect(result).toEqual(order);
        });

        it('returns order when user is the shop seller', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'user-1' });

            const result = await controller.getOrder('order-1', makeReq(makeUser()));

            expect(result).toEqual(order);
        });

        it('throws ForbiddenException when user is neither buyer nor seller nor admin', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'yet-another-owner' });

            await expect(controller.getOrder('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });

        it('throws ForbiddenException with ORDER_ACCESS_DENIED when getShopOwner fails', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);
            // getShopOwner throws — simulated via catch(() => null) in controller
            orderService.getShopOwner.mockRejectedValue(new Error('DB error'));

            await expect(controller.getOrder('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });

        it('propagates NotFoundException from orderService.getOrder', async () => {
            orderService.getOrder.mockRejectedValue(new NotFoundException());

            await expect(controller.getOrder('missing', makeReq(makeUser()))).rejects.toThrow(NotFoundException);
        });
    });

    // ─── getTimeline ─────────────────────────────────────────────────────────

    describe('getTimeline', () => {
        it('returns timeline when buyer is order owner', async () => {
            const order = makeOrder();
            const timeline = [{ id: 'h1' }];
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'other' });
            orderService.getTimeline.mockResolvedValue(timeline as any);

            const result = await controller.getTimeline('order-1', makeReq(makeUser()));

            expect(orderService.getTimeline).toHaveBeenCalledWith('order-1');
            expect(result).toEqual(timeline);
        });

        it('throws ForbiddenException for unauthorized user', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'yet-another' });

            await expect(controller.getTimeline('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });
    });

    // ─── cancel ──────────────────────────────────────────────────────────────

    describe('cancel', () => {
        it('allows buyer to cancel their own order', async () => {
            const order = makeOrder();
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PENDING,
                toStatus: OrderStatus.CANCELLED,
                version: 1,
            });

            const result = await controller.cancel('order-1', { reason: 'changed-mind' }, makeReq(makeUser()));

            expect(orderService.transition).toHaveBeenCalledWith({
                orderId: 'order-1',
                toStatus: OrderStatus.CANCELLED,
                changedBy: 'user-1',
                reason: 'changed-mind',
            });
            expect(result.toStatus).toBe(OrderStatus.CANCELLED);
        });

        it('uses "user-cancel" as default reason when dto.reason is null/undefined', async () => {
            const order = makeOrder();
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PENDING,
                toStatus: OrderStatus.CANCELLED,
                version: 1,
            });

            await controller.cancel('order-1', {}, makeReq(makeUser()));

            expect(orderService.transition).toHaveBeenCalledWith(expect.objectContaining({ reason: 'user-cancel' }));
        });

        it('allows ADMIN to cancel any order', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PENDING,
                toStatus: OrderStatus.CANCELLED,
                version: 1,
            });

            await expect(
                controller.cancel('order-1', {} as any, makeReq(makeUser({ role: 'ADMIN' }))),
            ).resolves.not.toThrow();
        });

        it('throws ForbiddenException when user is NOT the buyer', async () => {
            const order = makeOrder({ userId: 'other-user' });
            orderService.getOrder.mockResolvedValue(order as any);

            await expect(controller.cancel('order-1', {} as any, makeReq(makeUser()))).rejects.toThrow(
                ForbiddenException,
            );
        });
    });

    // ─── confirm (seller) ────────────────────────────────────────────────────

    describe('confirm', () => {
        it('allows seller to confirm order (PAID → PROCESSING)', async () => {
            const order = makeOrder({ status: OrderStatus.PAID });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'user-1' });
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PAID,
                toStatus: OrderStatus.PROCESSING,
                version: 1,
            });

            const result = await controller.confirm('order-1', makeReq(makeUser()));

            expect(orderService.transition).toHaveBeenCalledWith({
                orderId: 'order-1',
                toStatus: OrderStatus.PROCESSING,
                changedBy: 'user-1',
                reason: 'seller-confirm',
            });
            expect(result.toStatus).toBe(OrderStatus.PROCESSING);
        });

        it('allows ADMIN to confirm any order', async () => {
            const order = makeOrder({ status: OrderStatus.PAID });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PAID,
                toStatus: OrderStatus.PROCESSING,
                version: 1,
            });

            await expect(controller.confirm('order-1', makeReq(makeUser({ role: 'ADMIN' })))).resolves.not.toThrow();
        });

        it('throws ForbiddenException when user is not the shop seller', async () => {
            const order = makeOrder({ status: OrderStatus.PAID });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'another-seller' });

            await expect(controller.confirm('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });

        it('throws ForbiddenException when getShopOwner returns null (no shop)', async () => {
            const order = makeOrder({ status: OrderStatus.PAID });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue(null);

            await expect(controller.confirm('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });

        it('throws ForbiddenException when getShopOwner rejects', async () => {
            const order = makeOrder({ status: OrderStatus.PAID });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockRejectedValue(new Error('DB error'));

            await expect(controller.confirm('order-1', makeReq(makeUser()))).rejects.toThrow(ForbiddenException);
        });
    });

    // ─── ship ────────────────────────────────────────────────────────────────

    describe('ship', () => {
        it('allows seller to ship order (PROCESSING → SHIPPED)', async () => {
            const order = makeOrder({ status: OrderStatus.PROCESSING });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'user-1' });
            orderService.transition.mockResolvedValue({
                orderId: 'order-1',
                fromStatus: OrderStatus.PROCESSING,
                toStatus: OrderStatus.SHIPPED,
                version: 1,
            });

            const dto = { trackingNumber: 'TRACK-123', provider: 'GHN', note: 'Handle with care' } as any;
            const result = await controller.ship('order-1', dto, makeReq(makeUser()));

            expect(orderService.transition).toHaveBeenCalledWith({
                orderId: 'order-1',
                toStatus: OrderStatus.SHIPPED,
                changedBy: 'user-1',
                reason: 'seller-ship',
                metadata: {
                    trackingNumber: 'TRACK-123',
                    provider: 'GHN',
                    note: 'Handle with care',
                },
            });
            expect(result.toStatus).toBe(OrderStatus.SHIPPED);
        });

        it('throws ForbiddenException when user is not the seller', async () => {
            const order = makeOrder({ status: OrderStatus.PROCESSING });
            orderService.getOrder.mockResolvedValue(order as any);
            orderService.getShopOwner.mockResolvedValue({ ownerId: 'another' });

            await expect(controller.ship('order-1', {} as any, makeReq(makeUser()))).rejects.toThrow(
                ForbiddenException,
            );
        });
    });

    // ─── confirmDelivered ────────────────────────────────────────────────────

    describe('confirmDelivered', () => {
        it('allows buyer to confirm delivery (SHIPPED → DELIVERED)', async () => {
            const order = makeOrder({ status: OrderStatus.SHIPPED });
            orderService.getOrder.mockResolvedValue(order as any);
            const deliveredAt = new Date('2025-06-01');
            orderService.confirmDelivered.mockResolvedValue({ orderId: 'order-1', deliveredAt });

            const result = await controller.confirmDelivered('order-1', makeReq(makeUser()));

            expect(orderService.confirmDelivered).toHaveBeenCalledWith('order-1', 'user-1');
            expect(result).toEqual({ orderId: 'order-1', deliveredAt });
        });

        it('throws ForbiddenException when user is not the buyer', async () => {
            const order = makeOrder({ userId: 'other-user', status: OrderStatus.SHIPPED });
            orderService.getOrder.mockResolvedValue(order as any);

            await expect(controller.confirmDelivered('order-1', makeReq(makeUser()))).rejects.toThrow(
                ForbiddenException,
            );
        });
    });

    // ─── encodeCursor / decodeCursor (re-exported helpers) ──────────────────

    describe('cursor helpers', () => {
        it('encodeCursor produces base64url that decodeCursor can round-trip', () => {
            const payload = { id: 'abc-123', createdAt: new Date('2025-01-15T10:00:00Z') };
            const encoded = encodeCursor(payload);
            const decoded = decodeCursor(encoded);
            expect(decoded?.id).toBe('abc-123');
            expect(decoded?.createdAt.toISOString()).toBe('2025-01-15T10:00:00.000Z');
        });

        it('decodeCursor returns null for invalid input', () => {
            expect(decodeCursor('!!invalid!!')).toBeNull();
            expect(decodeCursor('')).toBeNull();
        });
    });

    // ─── NB-048: USER có order:update ───────────────────────────────────────

    describe('quyền order:update của USER (NB-048)', () => {
        it.each(['cancel', 'confirmDelivered'] as const)('USER qua guard của %s', async (handler) => {
            await expect(canActivateAs(OrderController, handler, 'USER')).resolves.toBe(true);
        });

        // Guard giờ cho USER qua; confirm/ship vẫn chỉ seller của đơn hoặc admin (kiểm ở controller).
        describe.each([
            [
                'confirm',
                (c: OrderController, user: { id: string; role: string }) => c.confirm('order-1', makeReq(user)),
            ],
            [
                'ship',
                (c: OrderController, user: { id: string; role: string }) => c.ship('order-1', {} as any, makeReq(user)),
            ],
        ] as const)('%s', (handler, call) => {
            it('USER không phải seller của đơn ⇒ 403 ORDER_SELLER_ONLY', async () => {
                const user = { id: 'buyer-9', role: 'USER' };
                await expect(canActivateAs(OrderController, handler, user.role)).resolves.toBe(true);
                orderService.getOrder.mockResolvedValue(makeOrder({ userId: 'buyer-9' }) as any);
                orderService.getShopOwner.mockResolvedValue({ ownerId: 'seller-1' });

                const err = await call(controller, user).catch((e: unknown) => e);
                expect(err).toBeInstanceOf(ForbiddenException);
                expect((err as ForbiddenException).getResponse()).toMatchObject({ code: 'ORDER_SELLER_ONLY' });
                expect(orderService.transition).not.toHaveBeenCalled();
            });

            it('seller của đơn ⇒ qua', async () => {
                const user = { id: 'seller-1', role: 'SELLER' };
                await expect(canActivateAs(OrderController, handler, user.role)).resolves.toBe(true);
                orderService.getOrder.mockResolvedValue(makeOrder() as any);
                orderService.getShopOwner.mockResolvedValue({ ownerId: 'seller-1' });
                orderService.transition.mockResolvedValue({} as any);

                await expect(call(controller, user)).resolves.toBeDefined();
                expect(orderService.transition).toHaveBeenCalledWith(
                    expect.objectContaining({ changedBy: 'seller-1' }),
                );
            });
        });
    });
});
