import { describe, it, expect, beforeEach, jest, afterEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { Prisma, PaymentStatus, OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { PaymentService } from './payment.service';
import { PaymentRepository } from './payment.repository';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import { PaymentConfig } from './payment.config';
import { OrderService } from '@modules/order/order.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { VoucherService } from '@modules/voucher/voucher.service';
import { WEBHOOK_RESPONSE } from './payment.constants';
import { ConcurrentModificationException } from './exceptions/concurrent-modification.exception';
import { IdempotentReplayException } from './exceptions/idempotent-replay.exception';
import { RefundFailedException } from './exceptions/refund-failed.exception';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeOrder(overrides: Record<string, unknown> = {}) {
    return {
        id: 'order-1',
        status: 'PENDING',
        totalPrice: new Prisma.Decimal('100000'),
        currencyCode: 'VND',
        orderNumber: 'ORD-001',
        version: 1,
        shopId: 'shop-1',
        groupId: 'grp-1',
        items: [{ skuId: 'sku-1', quantity: 1 }],
        ...overrides,
    };
}

function makePayment(overrides: Record<string, unknown> = {}) {
    return {
        id: 'pay-1',
        groupId: 'grp-1',
        userId: 'user-1',
        amount: new Prisma.Decimal('100000'),
        currencyCode: 'VND',
        provider: 'VNPAY',
        status: PaymentStatus.PENDING,
        providerTxnId: 'txn-abc',
        refundedAmount: new Prisma.Decimal('0'),
        metadata: { returnUrl: 'https://example.com/return' },
        version: 1,
        expiredAt: new Date('2026-06-06T00:00:00Z'),
        paidAt: null,
        failedAt: null,
        refundedAt: null,
        failureCode: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    } as any;
}

describe('PaymentService', () => {
    let service: PaymentService;
    let prisma: DeepMockProxy<PrismaService>;
    let repo: DeepMockProxy<PaymentRepository>;
    let registry: DeepMockProxy<PaymentProviderRegistry>;
    let orderService: DeepMockProxy<OrderService>;
    let outboxWriter: DeepMockProxy<OutboxWriterService>;
    let config: Partial<PaymentConfig>;
    let eventBus: DeepMockProxy<EventBus>;
    let voucherService: DeepMockProxy<VoucherService>;

    let mockProvider: any;

    const originalEnv = process.env.NODE_ENV;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        repo = mockDeep<PaymentRepository>();
        registry = mockDeep<PaymentProviderRegistry>();
        orderService = mockDeep<OrderService>();
        outboxWriter = mockDeep<OutboxWriterService>();
        config = { timeoutMs: 15 * 60 * 1000, timeoutMinutes: 15, expiryBatchSize: 10, expiryLockTtlSeconds: 60 };
        eventBus = mockDeep<EventBus>();
        voucherService = mockDeep<VoucherService>();

        // jest.fn<() => any> avoids 'never' inference in strict-mode jest-mock-extended
        const createPaymentMock = jest.fn<() => any>();
        createPaymentMock.mockResolvedValue({
            paymentUrl: 'https://pay.vnpay.vn/...',
            providerTxnId: 'txn-provider-1',
        });
        mockProvider = {
            name: 'VNPAY',
            createPayment: createPaymentMock,
            verifyWebhook: jest.fn<() => any>(),
            refund: jest.fn<() => any>(),
            getPaymentStatus: jest.fn<() => any>(),
        };

        registry.get.mockReturnValue(mockProvider);
        registry.available.mockReturnValue(['VNPAY', 'MOMO', 'MOCK'] as any);

        // Setup prisma.$transaction to execute callback inline
        prisma.$transaction.mockImplementation((cbOrArray: unknown) => {
            if (typeof cbOrArray === 'function') {
                return cbOrArray(prisma);
            }
            return Promise.resolve([]);
        });

        const module = await Test.createTestingModule({
            providers: [
                PaymentService,
                { provide: PrismaService, useValue: prisma },
                { provide: PaymentRepository, useValue: repo },
                { provide: PaymentProviderRegistry, useValue: registry },
                { provide: OrderService, useValue: orderService },
                { provide: OutboxWriterService, useValue: outboxWriter },
                { provide: PaymentConfig, useValue: config },
                { provide: EventBus, useValue: eventBus },
                { provide: VoucherService, useValue: voucherService },
            ],
        }).compile();

        service = module.get(PaymentService);
    });

    afterEach(() => {
        process.env.NODE_ENV = originalEnv;
        jest.restoreAllMocks();
    });

    // ─── createPayment ──────────────────────────────────────────────────────────

    describe('createPayment', () => {
        const baseInput = {
            userId: 'user-1',
            dto: {
                groupId: 'grp-1',
                provider: 'VNPAY' as const,
                returnUrl: 'https://example.com/return',
                locale: 'vn' as const,
            },
            idempotencyKey: 'key-1234567890',
            clientIp: '127.0.0.1',
            userAgent: 'Mozilla/5.0',
        };

        it('throws NotFoundException when group has no orders', async () => {
            prisma.order.findMany.mockResolvedValue([]);
            await expect(service.createPayment(baseInput)).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when orders are not all PENDING', async () => {
            prisma.order.findMany.mockResolvedValue([
                makeOrder({ status: 'PENDING' }),
                makeOrder({ id: 'order-2', status: 'PAID' }),
            ] as any);
            await expect(service.createPayment(baseInput)).rejects.toThrow(ConflictException);
        });

        it('throws BadRequestException for mixed currencies', async () => {
            prisma.order.findMany.mockResolvedValue([
                makeOrder({ currencyCode: 'VND' }),
                makeOrder({ id: 'order-2', currencyCode: 'USD' }),
            ] as any);
            await expect(service.createPayment(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws ForbiddenException for MOCK in production', async () => {
            process.env.NODE_ENV = 'production';
            prisma.order.findMany.mockResolvedValue([makeOrder()] as any);
            const mockInput = { ...baseInput, dto: { ...baseInput.dto, provider: 'MOCK' as const } };
            await expect(service.createPayment(mockInput)).rejects.toThrow(ForbiddenException);
        });

        it('replays existing PENDING payment', async () => {
            const orders = [makeOrder()];
            prisma.order.findMany.mockResolvedValue(orders as any);
            const existingPayment = makePayment();
            repo.findPendingByGroupId.mockResolvedValue(existingPayment);
            mockProvider.createPayment.mockResolvedValue({
                paymentUrl: 'https://replay.url',
                providerTxnId: 'txn-existing',
            });

            const result = await service.createPayment(baseInput);
            expect(result.paymentId).toBe('pay-1');
            expect(result.paymentUrl).toBe('https://replay.url');
        });

        it('creates new payment when no existing PENDING', async () => {
            const orders = [makeOrder()];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.payment.update.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);

            const result = await service.createPayment(baseInput);
            expect(result.paymentId).toBe('pay-1');
            expect(result.paymentUrl).toBe('https://pay.vnpay.vn/...');
        });

        it('marks payment FAILED and throws ServiceUnavailableException when provider fails', async () => {
            const orders = [makeOrder()];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            mockProvider.createPayment.mockRejectedValue(new Error('Provider timeout'));

            await expect(service.createPayment(baseInput)).rejects.toThrow(ServiceUnavailableException);
            expect(prisma.payment.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: PaymentStatus.FAILED }),
                }),
            );
        });

        it('sums all order amounts for total', async () => {
            const orders = [
                makeOrder({ totalPrice: new Prisma.Decimal('50000') }),
                makeOrder({ id: 'order-2', totalPrice: new Prisma.Decimal('75000') }),
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment({ amount: new Prisma.Decimal('125000') }));
            prisma.paymentTransaction.create.mockResolvedValue({} as any);

            const result = await service.createPayment(baseInput);
            expect(result.amount.toString()).toBe('125000');
        });

        it('skips providerTxnId update when provider returns no txnId', async () => {
            const orders = [makeOrder()];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);
            mockProvider.createPayment.mockResolvedValue({
                paymentUrl: 'https://pay.url',
                providerTxnId: undefined,
            });

            const result = await service.createPayment(baseInput);
            expect(result.paymentUrl).toBe('https://pay.url');
            // payment.update should NOT be called for providerTxnId
            expect(prisma.payment.update).not.toHaveBeenCalled();
        });

        it('builds description for single order', async () => {
            const orders = [makeOrder({ orderNumber: 'ORD-001' })];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);

            await service.createPayment(baseInput);
            const createCall = mockProvider.createPayment.mock.calls[0][0];
            expect(createCall.orderDescription).toContain('ORD-001');
        });

        it('builds description for multiple orders (> 3)', async () => {
            const orders = [
                makeOrder({ id: '1', orderNumber: 'ORD-001' }),
                makeOrder({ id: '2', orderNumber: 'ORD-002' }),
                makeOrder({ id: '3', orderNumber: 'ORD-003' }),
                makeOrder({ id: '4', orderNumber: 'ORD-004' }),
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);

            await service.createPayment(baseInput);
            const createCall = mockProvider.createPayment.mock.calls[0][0];
            expect(createCall.orderDescription).toContain('+1');
        });

        it('builds description for exactly 3 orders (no + suffix)', async () => {
            const orders = [
                makeOrder({ id: '1', orderNumber: 'ORD-001' }),
                makeOrder({ id: '2', orderNumber: 'ORD-002' }),
                makeOrder({ id: '3', orderNumber: 'ORD-003' }),
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);
            repo.findPendingByGroupId.mockResolvedValue(null);
            prisma.payment.create.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);

            await service.createPayment(baseInput);
            const createCall = mockProvider.createPayment.mock.calls[0][0];
            expect(createCall.orderDescription).not.toContain('(+');
        });
    });

    // ─── handleWebhook ──────────────────────────────────────────────────────────

    describe('handleWebhook', () => {
        const validPayload = { vnp_TxnRef: 'pay-1', vnp_Amount: '10000000' };

        beforeEach(() => {
            mockProvider.verifyWebhook.mockReturnValue({
                isValid: true,
                paymentId: 'pay-1',
                providerTxnId: 'txn-abc',
                amount: new Prisma.Decimal('100000'),
                isSuccess: true,
                responseCode: '00',
                rawData: validPayload,
            });
            prisma.order.findMany.mockResolvedValue([makeOrder()] as any);
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            prisma.paymentTransaction.create.mockResolvedValue({} as any);
            orderService.transition.mockResolvedValue(undefined as any);
        });

        it('returns INVALID_SIGNATURE for invalid webhook', async () => {
            mockProvider.verifyWebhook.mockReturnValue({ isValid: false, paymentId: 'p1' } as any);
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.INVALID_SIGNATURE);
        });

        it('returns PAYMENT_NOT_FOUND when payment doesnt exist', async () => {
            repo.findById.mockResolvedValue(null);
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.PAYMENT_NOT_FOUND);
        });

        it('returns ALREADY_PROCESSED for non-PENDING payment', async () => {
            repo.findById.mockResolvedValue(makePayment({ status: PaymentStatus.COMPLETED }));
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
        });

        it('logs AUTO_REFUND_NEEDED when FAILED payment gets success webhook', async () => {
            repo.findById.mockResolvedValue(makePayment({ status: PaymentStatus.FAILED }));
            // verifyWebhook returns isSuccess=true
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
        });

        it('returns ALREADY_PROCESSED when EXPIRED payment gets success webhook', async () => {
            repo.findById.mockResolvedValue(makePayment({ status: PaymentStatus.EXPIRED }));
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
        });

        it('returns AMOUNT_MISMATCH when amount differs', async () => {
            repo.findById.mockResolvedValue(makePayment({ amount: new Prisma.Decimal('200000') }));
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.AMOUNT_MISMATCH);
        });

        it('returns INTERNAL_ERROR and marks FAILED when no orders found', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.order.findMany.mockResolvedValue([]);
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.INTERNAL_ERROR);
            expect(prisma.payment.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ failureCode: 'NO_ORDERS_FOUND' }),
                }),
            );
        });

        it('returns SUCCESS and publishes PaymentConfirmedEvent on success', async () => {
            repo.findById.mockResolvedValue(makePayment());
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.SUCCESS);
            expect(eventBus.publish).toHaveBeenCalled();
        });

        it('returns SUCCESS and publishes PaymentFailedEvent on failure', async () => {
            repo.findById.mockResolvedValue(makePayment());
            mockProvider.verifyWebhook.mockReturnValue({
                isValid: true,
                paymentId: 'pay-1',
                providerTxnId: 'txn-abc',
                amount: new Prisma.Decimal('100000'),
                isSuccess: false,
                responseCode: '24',
                rawData: validPayload,
            });
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.SUCCESS);
            expect(eventBus.publish).toHaveBeenCalled();
        });

        it('transitions orders to PAID on success', async () => {
            repo.findById.mockResolvedValue(makePayment());
            await service.handleWebhook('VNPAY', validPayload);
            expect(orderService.transition).toHaveBeenCalledWith(expect.objectContaining({ toStatus: 'PAID' }));
        });

        it('transitions orders to CANCELLED on failure', async () => {
            repo.findById.mockResolvedValue(makePayment());
            mockProvider.verifyWebhook.mockReturnValue({
                isValid: true,
                paymentId: 'pay-1',
                providerTxnId: null,
                amount: new Prisma.Decimal('100000'),
                isSuccess: false,
                responseCode: '51',
                rawData: {},
            });
            await service.handleWebhook('VNPAY', validPayload);
            expect(orderService.transition).toHaveBeenCalledWith(expect.objectContaining({ toStatus: 'CANCELLED' }));
        });

        it('skips already-non-PENDING orders during transition', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.order.findMany.mockResolvedValue([
                makeOrder({ status: 'PAID' }),
                makeOrder({ id: 'order-2', status: 'PENDING' }),
            ] as any);

            await service.handleWebhook('VNPAY', validPayload);
            // Only PENDING order should be transitioned
            expect(orderService.transition).toHaveBeenCalledTimes(1);
        });

        it('returns ALREADY_PROCESSED on IdempotentReplayException (P2002)', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.$transaction.mockImplementation((cb: unknown) => {
                if (typeof cb === 'function') {
                    throw new IdempotentReplayException('dup providerRef');
                }
                return Promise.resolve();
            });
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
        });

        it('returns PAYMENT_EXPIRED on ConcurrentModificationException', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.$transaction.mockImplementation((cb: unknown) => {
                if (typeof cb === 'function') {
                    throw new ConcurrentModificationException('concurrent race');
                }
                return Promise.resolve();
            });
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.PAYMENT_EXPIRED);
        });

        it('rethrows unknown errors from transaction', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.$transaction.mockImplementation((cb: unknown) => {
                if (typeof cb === 'function') {
                    throw new Error('DB connection lost');
                }
                return Promise.resolve();
            });
            await expect(service.handleWebhook('VNPAY', validPayload)).rejects.toThrow('DB connection lost');
        });

        it('rethrows non-P2002 error from paymentTransaction.create inside tx (line 358)', async () => {
            repo.findById.mockResolvedValue(makePayment());
            // Simulate a non-P2002 DB error from paymentTransaction.create inside the transaction
            const nonP2002Error = new Error('DB write conflict');
            (nonP2002Error as any).code = 'P5000';
            prisma.$transaction.mockImplementation((cb: unknown) => {
                if (typeof cb === 'function') {
                    // The callback will call prisma.paymentTransaction.create which throws non-P2002
                    prisma.paymentTransaction.create.mockRejectedValueOnce(nonP2002Error);
                    return Promise.resolve(cb(prisma) as unknown);
                }
                return Promise.resolve();
            });
            await expect(service.handleWebhook('VNPAY', validPayload)).rejects.toThrow('DB write conflict');
        });

        it('handles P2002 inside transaction (idempotent txn create)', async () => {
            repo.findById.mockResolvedValue(makePayment());
            // Simulate P2002 on paymentTransaction.create inside tx
            prisma.paymentTransaction.create.mockRejectedValue({ code: 'P2002' });
            prisma.$transaction.mockImplementation(async (cb: unknown) => {
                if (typeof cb === 'function') {
                    try {
                        await cb(prisma);
                    } catch (e: unknown) {
                        if ((e as any) instanceof IdempotentReplayException) throw e;
                        // Simulate Prisma behavior — the tx callback throws IdempotentReplayException
                        throw new IdempotentReplayException('dup');
                    }
                }
            });
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
        });

        it('throws ConcurrentModificationException inside tx when updateMany returns count=0', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.paymentTransaction.create.mockResolvedValue({} as any);
            prisma.payment.updateMany.mockResolvedValue({ count: 0 });

            // The tx callback should throw ConcurrentModificationException
            // Our mock tx runs inline, so the service catch block handles it
            const result = await service.handleWebhook('VNPAY', validPayload);
            expect(result).toEqual(WEBHOOK_RESPONSE.PAYMENT_EXPIRED);
        });
    });

    // ─── refund ──────────────────────────────────────────────────────────────────

    describe('refund', () => {
        const baseInput = {
            paymentId: 'pay-1',
            adminUserId: 'admin-1',
            reason: 'Customer request',
            clientIp: '10.0.0.1',
        };

        const completedPayment = makePayment({
            status: PaymentStatus.COMPLETED,
            providerTxnId: 'txn-abc',
            refundedAmount: new Prisma.Decimal('0'),
        });

        beforeEach(() => {
            repo.findById.mockResolvedValue(completedPayment);
            prisma.order.findMany.mockResolvedValue([makeOrder({ status: 'PAID' })] as any);
            prisma.paymentTransaction.create.mockResolvedValue({ id: 'refund-txn-1' } as any);
            prisma.paymentTransaction.update.mockResolvedValue({} as any);
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            orderService.transition.mockResolvedValue(undefined as any);
            voucherService.release.mockResolvedValue(undefined);
            mockProvider.refund.mockResolvedValue({
                success: true,
                providerRefundId: 'prov-rfnd-1',
                rawResponse: {},
            });
        });

        it('throws NotFoundException when payment not found', async () => {
            repo.findById.mockResolvedValue(null);
            await expect(service.refund(baseInput)).rejects.toThrow(NotFoundException);
        });

        it('throws BadRequestException when payment is not COMPLETED', async () => {
            repo.findById.mockResolvedValue(makePayment({ status: PaymentStatus.PENDING }));
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when already refunded', async () => {
            repo.findById.mockResolvedValue(
                makePayment({ status: PaymentStatus.COMPLETED, refundedAmount: new Prisma.Decimal('100000') }),
            );
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when missing providerTxnId', async () => {
            repo.findById.mockResolvedValue(
                makePayment({
                    status: PaymentStatus.COMPLETED,
                    providerTxnId: null,
                    refundedAmount: new Prisma.Decimal('0'),
                }),
            );
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException for shipped orders without allowFulfilledOrders', async () => {
            prisma.order.findMany.mockResolvedValue([makeOrder({ status: 'SHIPPED' })] as any);
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('succeeds for shipped orders when allowFulfilledOrders=true', async () => {
            const shippedOrder = makeOrder({ id: 'order-1', status: OrderStatus.DELIVERED });
            prisma.order.findMany.mockResolvedValue([shippedOrder] as any);
            const result = await service.refund({
                ...baseInput,
                allowFulfilledOrders: true,
                targetOrderId: 'order-1',
            });
            expect(result.success).toBe(true);
        });

        it('throws BadRequestException when targetOrderId not in group (allowFulfilledOrders=true)', async () => {
            prisma.order.findMany.mockResolvedValue([makeOrder({ id: 'order-other', status: 'PAID' })] as any);
            await expect(
                service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'not-in-group' }),
            ).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when target order not fulfilled', async () => {
            prisma.order.findMany.mockResolvedValue([makeOrder({ id: 'order-1', status: 'PAID' })] as any);
            await expect(
                service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-1' }),
            ).rejects.toThrow(BadRequestException);
        });

        it('returns success result on successful refund', async () => {
            const result = await service.refund(baseInput);
            expect(result.success).toBe(true);
            expect(result.refundTransactionId).toBe('refund-txn-1');
            expect(result.providerRefundId).toBe('prov-rfnd-1');
        });

        it('throws RefundFailedException when provider refund fails', async () => {
            mockProvider.refund.mockResolvedValue({
                success: false,
                errorCode: 'PROVIDER_FAIL',
                errorMessage: 'Provider error',
                rawResponse: {},
            });
            await expect(service.refund(baseInput)).rejects.toThrow(RefundFailedException);
        });

        it('emits PaymentRefundedEvent after successful refund', async () => {
            await service.refund(baseInput);
            expect(eventBus.publish).toHaveBeenCalled();
        });

        it('releases vouchers on full refund (no targetOrderId)', async () => {
            await service.refund(baseInput);
            expect(voucherService.release).toHaveBeenCalled();
        });

        it('does NOT release vouchers on targeted refund (targetOrderId set)', async () => {
            const deliveredOrder = makeOrder({ id: 'order-1', status: OrderStatus.DELIVERED });
            prisma.order.findMany.mockResolvedValue([deliveredOrder] as any);
            await service.refund({
                ...baseInput,
                allowFulfilledOrders: true,
                targetOrderId: 'order-1',
            });
            expect(voucherService.release).not.toHaveBeenCalled();
        });

        it('refunds only targetOrderId orders when specified', async () => {
            const orders = [
                makeOrder({ id: 'order-1', status: OrderStatus.DELIVERED }),
                makeOrder({ id: 'order-2', status: 'PAID' }),
            ];
            prisma.order.findMany.mockResolvedValue(orders as any);
            await service.refund({
                ...baseInput,
                allowFulfilledOrders: true,
                targetOrderId: 'order-1',
            });
            // Only order-1 should be transitioned
            expect(orderService.transition).toHaveBeenCalledTimes(1);
            expect(orderService.transition).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-1' }));
        });

        it('refunds PAID+PROCESSING orders when no targetOrderId', async () => {
            prisma.order.findMany.mockResolvedValue([
                makeOrder({ id: 'order-paid', status: 'PAID' }),
                makeOrder({ id: 'order-processing', status: 'PROCESSING' }),
                makeOrder({ id: 'order-cancelled', status: 'CANCELLED' }),
            ] as any);
            await service.refund(baseInput);
            expect(orderService.transition).toHaveBeenCalledTimes(2);
        });

        it('throws ConcurrentModificationException when updateMany returns count=0 in refund tx', async () => {
            prisma.payment.updateMany.mockResolvedValue({ count: 0 });
            await expect(service.refund(baseInput)).rejects.toThrow(ConcurrentModificationException);
        });
    });

    // ─── expireSinglePayment ────────────────────────────────────────────────────

    describe('expireSinglePayment', () => {
        it('does nothing when payment not found', async () => {
            repo.findById.mockResolvedValue(null);
            await service.expireSinglePayment('non-existent', 1);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('updates payment to EXPIRED and cancels orders', async () => {
            const payment = makePayment();
            repo.findById
                .mockResolvedValueOnce(payment) // First findById
                .mockResolvedValueOnce(makePayment({ status: PaymentStatus.EXPIRED })); // After tx
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            prisma.order.findMany.mockResolvedValue([makeOrder()] as any);
            orderService.transition.mockResolvedValue(undefined as any);

            await service.expireSinglePayment('pay-1', 1);

            expect(prisma.payment.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: PaymentStatus.EXPIRED, failureCode: 'TIMEOUT' }),
                }),
            );
            expect(orderService.transition).toHaveBeenCalledWith(
                expect.objectContaining({ toStatus: 'CANCELLED', changedBy: 'PAYMENT_EXPIRY_CRON' }),
            );
        });

        it('emits PaymentExpiredEvent after tx commits', async () => {
            const payment = makePayment();
            repo.findById
                .mockResolvedValueOnce(payment)
                .mockResolvedValueOnce(makePayment({ status: PaymentStatus.EXPIRED }));
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            prisma.order.findMany.mockResolvedValue([]);

            await service.expireSinglePayment('pay-1', 1);
            expect(eventBus.publish).toHaveBeenCalled();
        });

        it('does not emit event when refreshed payment is null', async () => {
            const payment = makePayment();
            repo.findById.mockResolvedValueOnce(payment).mockResolvedValueOnce(null); // Refreshed payment not found
            prisma.payment.updateMany.mockResolvedValue({ count: 1 });
            prisma.order.findMany.mockResolvedValue([]);

            await service.expireSinglePayment('pay-1', 1);
            expect(eventBus.publish).not.toHaveBeenCalled();
        });

        it('throws ConcurrentModificationException when updateMany count=0', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.payment.updateMany.mockResolvedValue({ count: 0 });
            await expect(service.expireSinglePayment('pay-1', 1)).rejects.toThrow(ConcurrentModificationException);
        });
    });

    // ─── Read APIs ──────────────────────────────────────────────────────────────

    describe('getPaymentForUser', () => {
        it('throws NotFoundException when payment not found', async () => {
            repo.findByIdWithTransactions.mockResolvedValue(null);
            await expect(service.getPaymentForUser('pay-1', 'user-1')).rejects.toThrow(NotFoundException);
        });

        it('throws NotFoundException when payment belongs to different user', async () => {
            repo.findByIdWithTransactions.mockResolvedValue({
                ...makePayment(),
                userId: 'user-other',
                transactions: [],
            });
            await expect(service.getPaymentForUser('pay-1', 'user-1')).rejects.toThrow(NotFoundException);
        });

        it('returns payment for correct user', async () => {
            const payment = { ...makePayment(), userId: 'user-1', transactions: [] };
            repo.findByIdWithTransactions.mockResolvedValue(payment);
            const result = await service.getPaymentForUser('pay-1', 'user-1');
            expect(result).toBe(payment);
        });
    });

    describe('listForAdmin', () => {
        it('delegates to repo.listForAdmin with cursor and limit', async () => {
            repo.listForAdmin.mockResolvedValue([]);
            await service.listForAdmin({ cursor: 'c1', limit: 10 });
            expect(repo.listForAdmin).toHaveBeenCalledWith(
                expect.objectContaining({ cursor: 'c1', limit: 10 }),
                'c1',
                10,
            );
        });

        it('uses default limit=20 when not specified', async () => {
            repo.listForAdmin.mockResolvedValue([]);
            await service.listForAdmin({});
            expect(repo.listForAdmin).toHaveBeenCalledWith(expect.anything(), undefined, 20);
        });
    });

    describe('getTransactionsForAdmin', () => {
        it('throws NotFoundException when payment not found', async () => {
            repo.findById.mockResolvedValue(null);
            await expect(service.getTransactionsForAdmin('non-existent')).rejects.toThrow(NotFoundException);
        });

        it('returns transactions when found', async () => {
            repo.findById.mockResolvedValue(makePayment());
            const txns = [] as any[];
            repo.getTransactionsForPayment.mockResolvedValue(txns);
            const result = await service.getTransactionsForAdmin('pay-1');
            expect(result).toBe(txns);
        });
    });

    describe('findStalePayments', () => {
        it('delegates to repo.findStalePayments', async () => {
            const stale = [makePayment()] as any[];
            repo.findStalePayments.mockResolvedValue(stale);
            const result = await service.findStalePayments(10);
            expect(result).toBe(stale);
            expect(repo.findStalePayments).toHaveBeenCalledWith(10);
        });
    });

    describe('listProviders', () => {
        it('returns all providers in non-production', () => {
            process.env.NODE_ENV = 'development';
            const result = service.listProviders();
            expect(result.length).toBe(3);
        });

        it('filters out MOCK in production', () => {
            process.env.NODE_ENV = 'production';
            const result = service.listProviders();
            expect(result.every((p) => p.name !== 'MOCK')).toBe(true);
        });

        it('includes all providers in test env', () => {
            process.env.NODE_ENV = 'test';
            const result = service.listProviders();
            expect(result.some((p) => p.name === 'MOCK')).toBe(true);
        });
    });
});
