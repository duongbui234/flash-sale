import { describe, it, expect, beforeEach, jest, afterEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import {
    BadGatewayException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import { Prisma, PaymentStatus, OrderStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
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
import { UnsupportedPaymentProviderException } from './exceptions/unsupported-provider.exception';
import { PaymentMetrics } from './payment.metrics';
import { VNPayProvider } from './providers/vnpay/vnpay.provider';
import { VNPaySigner } from './providers/vnpay/vnpay.signer';
import type { VNPayConfig } from './providers/vnpay/vnpay.config';
import type { CircuitBreakerService } from 'src/resilience/circuit-breaker.service';

// Hạn giữ đơn PENDING của cron order-expiry: 15 phút + 30 giây ân hạn.
const ORDER_HOLD_MS = (15 * 60 + 30) * 1000;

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
        createdAt: new Date(),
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
    let auditService: DeepMockProxy<AuditService>;
    let lateSuccessInc: jest.Mock<(labels: { provider: string; reason: string }) => void>;
    let refundUnknownInc: jest.Mock<(labels: { provider: string }) => void>;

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
        auditService = mockDeep<AuditService>();
        lateSuccessInc = jest.fn<(labels: { provider: string; reason: string }) => void>();
        refundUnknownInc = jest.fn<(labels: { provider: string }) => void>();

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
        registry.maxRefundTimeoutMs.mockReturnValue(15_000);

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
                { provide: AuditService, useValue: auditService },
                {
                    provide: PaymentMetrics,
                    useValue: { lateSuccess: { inc: lateSuccessInc }, refundUnknownOutcome: { inc: refundUnknownInc } },
                },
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

        // ─── Kẹp hạn thanh toán theo hạn đơn (spec SP4b §5.2) ─────────────────
        describe('hạn thanh toán không vượt hạn đơn', () => {
            const T = new Date('2026-12-24T10:00:00.000Z').getTime();

            beforeEach(() => {
                jest.spyOn(Date, 'now').mockReturnValue(T);
                repo.findPendingByGroupId.mockResolvedValue(null);
                prisma.payment.create.mockImplementation(((args: { data: { expiredAt: Date } }) =>
                    Promise.resolve(makePayment({ expiredAt: args.data.expiredAt }))) as any);
                prisma.paymentTransaction.create.mockResolvedValue({} as any);
            });

            it('expiredAt = min(now + timeoutMs, hạn sớm nhất của các đơn): hạn đơn sớm hơn', async () => {
                // Đơn sớm nhất tạo lúc T-10', hạn = T-10'+15'30" = T+5'30" < T+15'.
                prisma.order.findMany.mockResolvedValue([
                    makeOrder({ id: 'order-1', createdAt: new Date(T - 5 * 60_000) }),
                    makeOrder({ id: 'order-2', createdAt: new Date(T - 10 * 60_000) }),
                ] as any);
                const deadline = new Date(T - 10 * 60_000 + ORDER_HOLD_MS);

                const result = await service.createPayment(baseInput);

                expect(prisma.payment.create).toHaveBeenCalledWith(
                    expect.objectContaining({ data: expect.objectContaining({ expiredAt: deadline }) }),
                );
                expect(mockProvider.createPayment.mock.calls[0][0].expiresAt).toEqual(deadline);
                expect(result.expiredAt).toEqual(deadline);
            });

            it('expiredAt = min(now + timeoutMs, hạn sớm nhất của các đơn): timeout sớm hơn', async () => {
                // Đơn vừa tạo: hạn = T+15'30" > T+15' ⇒ giữ now + timeoutMs.
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T) })] as any);
                const timeoutAt = new Date(T + 15 * 60_000);

                await service.createPayment(baseInput);

                expect(prisma.payment.create).toHaveBeenCalledWith(
                    expect.objectContaining({ data: expect.objectContaining({ expiredAt: timeoutAt }) }),
                );
                expect(mockProvider.createPayment.mock.calls[0][0].expiresAt).toEqual(timeoutAt);
            });

            it('đọc createdAt của đơn để tính hạn', async () => {
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T) })] as any);

                await service.createPayment(baseInput);

                expect(prisma.order.findMany).toHaveBeenCalledWith(
                    expect.objectContaining({ select: expect.objectContaining({ createdAt: true }) }),
                );
            });

            it('nhóm có đơn đã quá hạn ⇒ 409 PAYMENT_ORDER_EXPIRED, không tạo payment', async () => {
                prisma.order.findMany.mockResolvedValue([
                    makeOrder({ id: 'order-1', createdAt: new Date(T - 60_000) }),
                    makeOrder({ id: 'order-2', createdAt: new Date(T - 16 * 60_000) }),
                ] as any);

                const err = await service.createPayment(baseInput).catch((e: unknown) => e);

                expect(err).toBeInstanceOf(ConflictException);
                expect((err as ConflictException).getResponse()).toEqual(
                    expect.objectContaining({ code: 'PAYMENT_ORDER_EXPIRED' }),
                );
                expect(prisma.payment.create).not.toHaveBeenCalled();
                expect(mockProvider.createPayment).not.toHaveBeenCalled();
            });

            it('hạn đơn đúng bằng bây giờ ⇒ 409 PAYMENT_ORDER_EXPIRED', async () => {
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T - ORDER_HOLD_MS) })] as any);

                await expect(service.createPayment(baseInput)).rejects.toThrow(ConflictException);
                expect(prisma.payment.create).not.toHaveBeenCalled();
            });

            it('nhóm có đơn đã quá hạn ⇒ 409 kể cả khi còn payment PENDING (không dựng lại URL)', async () => {
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T - 16 * 60_000) })] as any);
                repo.findPendingByGroupId.mockResolvedValue(makePayment());

                await expect(service.createPayment(baseInput)).rejects.toThrow(ConflictException);
                expect(mockProvider.createPayment).not.toHaveBeenCalled();
            });

            it('replay PENDING giữ ngày: URL VNPay dựng lại có vnp_ExpireDate = expired_at', async () => {
                const expiredAt = new Date(T + 4 * 60_000);
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T - 5 * 60_000) })] as any);
                repo.findPendingByGroupId.mockResolvedValue(makePayment({ expiredAt }));
                const vnpay = new VNPayProvider(
                    {
                        tmnCode: 'VNPAYTESTCODE',
                        hashSecret: 'test-hash-secret-for-vnpay',
                        baseUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
                        ipnUrl: '',
                        locale: 'vn',
                    } as VNPayConfig,
                    {} as any,
                    {} as CircuitBreakerService,
                );
                registry.get.mockReturnValue(vnpay);

                const result = await service.createPayment(baseInput);

                const params = new URL(result.paymentUrl).searchParams;
                expect(params.get('vnp_ExpireDate')).toBe(VNPaySigner.formatVNDate(expiredAt));
                expect(params.get('vnp_ExpireDate')).not.toBe(VNPaySigner.formatVNDate(new Date(T + 15 * 60_000)));
                expect(result.expiredAt).toEqual(expiredAt);
                expect(prisma.payment.create).not.toHaveBeenCalled();
            });

            it('payment mới: provider nhận createdAt = payments.created_at (vnp_CreateDate)', async () => {
                const createdAt = new Date(T - 1_000);
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T) })] as any);
                prisma.payment.create.mockImplementation(((args: { data: { expiredAt: Date } }) =>
                    Promise.resolve(makePayment({ expiredAt: args.data.expiredAt, createdAt }))) as any);

                await service.createPayment(baseInput);

                expect(mockProvider.createPayment.mock.calls[0][0].createdAt).toEqual(createdAt);
            });

            it('replay PENDING giữ ngày: URL VNPay dựng lại có vnp_CreateDate = created_at của payment', async () => {
                const createdAt = new Date(T - 3 * 60_000 - 7_000);
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(T - 5 * 60_000) })] as any);
                repo.findPendingByGroupId.mockResolvedValue(
                    makePayment({ createdAt, expiredAt: new Date(T + 4 * 60_000) }),
                );
                const vnpay = new VNPayProvider(
                    {
                        tmnCode: 'VNPAYTESTCODE',
                        hashSecret: 'test-hash-secret-for-vnpay',
                        baseUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
                        ipnUrl: '',
                        locale: 'vn',
                    } as VNPayConfig,
                    {} as any,
                    {} as CircuitBreakerService,
                );
                registry.get.mockReturnValue(vnpay);

                const result = await service.createPayment(baseInput);

                const params = new URL(result.paymentUrl).searchParams;
                expect(params.get('vnp_CreateDate')).toBe(VNPaySigner.formatVNDate(createdAt));
                expect(params.get('vnp_CreateDate')).not.toBe(VNPaySigner.formatVNDate(new Date(T)));
            });

            it('replay payment cũ (trước bản sửa) có expired_at vượt hạn đơn ⇒ URL kẹp về hạn đơn', async () => {
                const created = T - 5 * 60_000;
                prisma.order.findMany.mockResolvedValue([makeOrder({ createdAt: new Date(created) })] as any);
                repo.findPendingByGroupId.mockResolvedValue(makePayment({ expiredAt: new Date(T + 15 * 60_000) }));

                await service.createPayment(baseInput);

                expect(mockProvider.createPayment.mock.calls[0][0].expiresAt).toEqual(
                    new Date(created + ORDER_HOLD_MS),
                );
            });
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

        // ─── IPN trễ cho payment EXPIRED/FAILED (spec SP4b §5.2) ────────────────
        describe.each([
            [PaymentStatus.EXPIRED, 'payment_expired'],
            [PaymentStatus.FAILED, 'payment_failed'],
        ] as const)('IPN thành công, payment %s', (status, reason) => {
            const lateMetadata = { returnUrl: 'https://example.com/return', idempotencyKey: 'key-1' };

            beforeEach(() => {
                repo.findById.mockResolvedValue(makePayment({ status, version: 3, metadata: lateMetadata }));
            });

            it(`payment giữ ${status}, needsRefund = true, có dòng WEBHOOK SUCCESS, trả "00"`, async () => {
                const errorSpy = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);

                const result = await service.handleWebhook('VNPAY', validPayload);

                expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
                expect(result.rspCode).toBe('00');
                expect(prisma.paymentTransaction.create).toHaveBeenCalledWith({
                    data: expect.objectContaining({
                        paymentId: 'pay-1',
                        type: 'WEBHOOK',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('100000'),
                        providerRef: 'txn-abc',
                        providerCode: '00',
                    }),
                });
                expect(prisma.payment.updateMany).toHaveBeenCalledTimes(1);
                const update = prisma.payment.updateMany.mock.calls[0][0] as any;
                expect(update.where).toEqual({ id: 'pay-1', status, version: 3 });
                expect(update.data).toEqual({
                    metadata: { ...lateMetadata, needsRefund: true },
                    version: { increment: 1 },
                });
                expect(update.data.status).toBeUndefined();
                expect(orderService.transition).not.toHaveBeenCalled();
                expect(eventBus.publish).not.toHaveBeenCalled();
                expect(lateSuccessInc).toHaveBeenCalledWith({ provider: 'VNPAY', reason });
                expect(errorSpy).toHaveBeenCalled();
            });

            it('ghi số tiền cổng báo dù khác số của payment', async () => {
                mockProvider.verifyWebhook.mockReturnValue({
                    isValid: true,
                    paymentId: 'pay-1',
                    providerTxnId: 'txn-abc',
                    amount: new Prisma.Decimal('90000'),
                    isSuccess: true,
                    responseCode: '00',
                    rawData: validPayload,
                });

                await service.handleWebhook('VNPAY', validPayload);

                expect(prisma.paymentTransaction.create).toHaveBeenCalledWith({
                    data: expect.objectContaining({ amount: new Prisma.Decimal('90000') }),
                });
            });

            it('IPN lặp lại (P2002) ⇒ "00" Already processed, không ghi cờ lần hai, không tăng metric', async () => {
                prisma.paymentTransaction.create.mockRejectedValue({ code: 'P2002' });

                const result = await service.handleWebhook('VNPAY', validPayload);

                expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
                expect(prisma.payment.updateMany).not.toHaveBeenCalled();
                expect(lateSuccessInc).not.toHaveBeenCalled();
            });

            it('payment bị đổi giữa chừng (CAS thua) ⇒ 99 để cổng gửi lại, không tăng metric', async () => {
                prisma.payment.updateMany.mockResolvedValue({ count: 0 });

                const result = await service.handleWebhook('VNPAY', validPayload);

                expect(result).toEqual(WEBHOOK_RESPONSE.INTERNAL_ERROR);
                expect(lateSuccessInc).not.toHaveBeenCalled();
            });

            it('lỗi DB khác khi ghi dòng WEBHOOK ⇒ ném ra (500, cổng gửi lại)', async () => {
                prisma.paymentTransaction.create.mockRejectedValue(new Error('DB down'));

                await expect(service.handleWebhook('VNPAY', validPayload)).rejects.toThrow('DB down');
                expect(lateSuccessInc).not.toHaveBeenCalled();
            });

            it('IPN thất bại ⇒ như cũ: "00" Already processed, không ghi gì', async () => {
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

                expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
                expect(prisma.paymentTransaction.create).not.toHaveBeenCalled();
                expect(prisma.payment.updateMany).not.toHaveBeenCalled();
                expect(lateSuccessInc).not.toHaveBeenCalled();
            });
        });

        it('payment COMPLETED nhận IPN thành công lần nữa ⇒ như cũ, không ghi gì', async () => {
            repo.findById.mockResolvedValue(makePayment({ status: PaymentStatus.COMPLETED }));

            const result = await service.handleWebhook('VNPAY', validPayload);

            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
            expect(prisma.paymentTransaction.create).not.toHaveBeenCalled();
            expect(lateSuccessInc).not.toHaveBeenCalled();
        });

        // ─── IPN thành công khi đơn không còn PENDING (spec SP4b §5.2) ──────────
        it('IPN thành công, đơn đã CANCELLED ⇒ payment COMPLETED, metadata.needsRefund = true, metric reason=order_not_pending, đơn vẫn CANCELLED', async () => {
            const metadata = { returnUrl: 'https://example.com/return', idempotencyKey: 'key-1' };
            repo.findById.mockResolvedValue(makePayment({ metadata }));
            prisma.order.findMany.mockResolvedValue([makeOrder({ status: 'CANCELLED' })] as any);
            const errorSpy = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);

            const result = await service.handleWebhook('VNPAY', validPayload);

            expect(result).toEqual(WEBHOOK_RESPONSE.SUCCESS);
            const update = prisma.payment.updateMany.mock.calls[0][0] as any;
            expect(update.data.status).toBe(PaymentStatus.COMPLETED);
            expect(update.data.metadata).toEqual({ ...metadata, needsRefund: true });
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(lateSuccessInc).toHaveBeenCalledWith({ provider: 'VNPAY', reason: 'order_not_pending' });
            expect(errorSpy).toHaveBeenCalled();
        });

        it('IPN thành công, một đơn PENDING một đơn CANCELLED ⇒ đơn PENDING sang PAID, needsRefund = true', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.order.findMany.mockResolvedValue([
                makeOrder({ id: 'order-1', status: 'PENDING' }),
                makeOrder({ id: 'order-2', status: 'CANCELLED' }),
            ] as any);

            await service.handleWebhook('VNPAY', validPayload);

            expect(orderService.transition).toHaveBeenCalledTimes(1);
            expect(orderService.transition).toHaveBeenCalledWith(
                expect.objectContaining({ orderId: 'order-1', toStatus: 'PAID' }),
            );
            const update = prisma.payment.updateMany.mock.calls[0][0] as any;
            expect(update.data.metadata).toEqual(expect.objectContaining({ needsRefund: true }));
            expect(lateSuccessInc).toHaveBeenCalledTimes(1);
        });

        it('IPN thành công, mọi đơn PENDING ⇒ không đụng metadata, không tăng metric', async () => {
            repo.findById.mockResolvedValue(makePayment());

            await service.handleWebhook('VNPAY', validPayload);

            const update = prisma.payment.updateMany.mock.calls[0][0] as any;
            expect(update.data.status).toBe(PaymentStatus.COMPLETED);
            expect(update.data).not.toHaveProperty('metadata');
            expect(lateSuccessInc).not.toHaveBeenCalled();
        });

        it('IPN thất bại, đơn đã CANCELLED ⇒ không gắn needsRefund', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.order.findMany.mockResolvedValue([makeOrder({ status: 'CANCELLED' })] as any);
            mockProvider.verifyWebhook.mockReturnValue({
                isValid: true,
                paymentId: 'pay-1',
                providerTxnId: 'txn-abc',
                amount: new Prisma.Decimal('100000'),
                isSuccess: false,
                responseCode: '24',
                rawData: validPayload,
            });

            await service.handleWebhook('VNPAY', validPayload);

            const update = prisma.payment.updateMany.mock.calls[0][0] as any;
            expect(update.data).not.toHaveProperty('metadata');
            expect(lateSuccessInc).not.toHaveBeenCalled();
        });

        it('IPN thành công thua cron payment-expiry giữa chừng ⇒ đọc lại payment EXPIRED, gắn needsRefund, trả "00"', async () => {
            repo.findById
                .mockResolvedValueOnce(makePayment({ version: 1 }))
                .mockResolvedValueOnce(makePayment({ status: PaymentStatus.EXPIRED, version: 2 }));
            prisma.payment.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });

            const result = await service.handleWebhook('VNPAY', validPayload);

            expect(result).toEqual(WEBHOOK_RESPONSE.ALREADY_PROCESSED);
            const lateUpdate = prisma.payment.updateMany.mock.calls[1][0] as any;
            expect(lateUpdate.where).toEqual({ id: 'pay-1', status: PaymentStatus.EXPIRED, version: 2 });
            expect(lateUpdate.data.metadata).toEqual(expect.objectContaining({ needsRefund: true }));
            expect(lateSuccessInc).toHaveBeenCalledWith({ provider: 'VNPAY', reason: 'payment_expired' });
        });

        it('IPN thất bại thua cron payment-expiry ⇒ như cũ PAYMENT_EXPIRED, không đọc lại', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.payment.updateMany.mockResolvedValue({ count: 0 });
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

            expect(result).toEqual(WEBHOOK_RESPONSE.PAYMENT_EXPIRED);
            expect(repo.findById).toHaveBeenCalledTimes(1);
        });

        it('tx IPN bị lăn lại ⇒ không tăng metric order_not_pending', async () => {
            repo.findById.mockResolvedValue(makePayment());
            prisma.order.findMany.mockResolvedValue([makeOrder({ status: 'CANCELLED' })] as any);
            prisma.payment.updateMany.mockResolvedValue({ count: 0 });

            const result = await service.handleWebhook('VNPAY', validPayload);

            expect(result).toEqual(WEBHOOK_RESPONSE.PAYMENT_EXPIRED);
            expect(lateSuccessInc).not.toHaveBeenCalled();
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

        type Txn = {
            id: string;
            paymentId: string;
            type: string;
            status: string;
            amount: Prisma.Decimal;
            providerRef?: string | null;
            rawRequest?: Record<string, unknown> | null;
            rawResponse?: Record<string, unknown> | null;
            createdAt: Date;
            [k: string]: unknown;
        };
        type Ord = { id: string; status: string; version: number; totalPrice: Prisma.Decimal };

        /**
         * Bộ nhớ giả cho payment + payment_transactions + orders: các lệnh Prisma mà refund dùng đọc/ghi vào đây,
         * nên test kiểm được trạng thái cuối (refunded_amount, REFUND PENDING/SUCCESS/FAILED, trạng thái đơn).
         */
        type Req = { id: string; orderId: string; status: string };
        let state: { payment: any; txns: Txn[]; orders: Ord[]; requests: Req[] };
        let txnSeq: number;

        const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
            Object.entries(where).every(([k, v]) =>
                v !== null && typeof v === 'object' && 'in' in v
                    ? (v as { in: unknown[] }).in.includes(row[k])
                    : row[k] === v,
            );

        function applyDecimalOp(current: Prisma.Decimal, op: unknown): Prisma.Decimal {
            if (op && typeof op === 'object' && 'increment' in op) {
                return current.plus((op as { increment: Prisma.Decimal }).increment);
            }
            if (op && typeof op === 'object' && 'decrement' in op) {
                return current.minus((op as { decrement: Prisma.Decimal }).decrement);
            }
            return new Prisma.Decimal(op as Prisma.Decimal);
        }

        /** mockImplementation trả Promise mà không cần hàm async (luật require-await). */
        const asPromise = (fn: (args: any) => unknown) => ((args: any) => Promise.resolve(fn(args))) as any;

        function setupState(init: { payment: any; orders: Ord[]; txns?: Txn[]; requests?: Req[] }) {
            state = {
                payment: { ...init.payment },
                orders: init.orders.map((o) => ({ ...o })),
                txns: init.txns ?? [],
                requests: init.requests ?? [],
            };
            txnSeq = 0;

            repo.findById.mockImplementation(asPromise(() => ({ ...state.payment })));
            prisma.payment.findUniqueOrThrow.mockImplementation(asPromise(() => ({ ...state.payment })));
            prisma.payment.updateMany.mockImplementation(
                asPromise((args: any) => {
                    const w = args.where;
                    const p = state.payment;
                    if (w.id !== p.id) return { count: 0 };
                    if (w.version !== undefined && w.version !== p.version) return { count: 0 };
                    if (w.status !== undefined && w.status !== p.status) return { count: 0 };
                    const d = args.data;
                    if (d.refundedAmount !== undefined)
                        p.refundedAmount = applyDecimalOp(p.refundedAmount, d.refundedAmount);
                    if (d.status !== undefined) p.status = d.status;
                    if (d.refundedAt !== undefined) p.refundedAt = d.refundedAt;
                    if (d.metadata !== undefined) p.metadata = d.metadata;
                    if (d.version?.increment) p.version += d.version.increment;
                    return { count: 1 };
                }),
            );

            prisma.paymentTransaction.findFirst.mockImplementation(
                asPromise((args: any) => {
                    const rows = state.txns.filter((t) => matches(t, args.where));
                    const dir = args.orderBy?.createdAt;
                    rows.sort((a, b) =>
                        dir === 'desc'
                            ? b.createdAt.getTime() - a.createdAt.getTime()
                            : a.createdAt.getTime() - b.createdAt.getTime(),
                    );
                    return rows[0] ?? null;
                }),
            );
            prisma.paymentTransaction.findMany.mockImplementation(
                asPromise((args: any) => state.txns.filter((t) => matches(t, args.where))),
            );
            prisma.paymentTransaction.create.mockImplementation(
                asPromise((args: any) => {
                    const row: Txn = { id: `refund-txn-${++txnSeq}`, createdAt: new Date(), ...args.data };
                    state.txns.push(row);
                    return row;
                }),
            );
            prisma.paymentTransaction.updateMany.mockImplementation(
                asPromise((args: any) => {
                    const rows = state.txns.filter((t) => matches(t, args.where));
                    rows.forEach((r) => Object.assign(r, args.data));
                    return { count: rows.length };
                }),
            );

            prisma.order.findMany.mockImplementation(asPromise(() => state.orders.map((o) => ({ ...o }))));
            prisma.refundRequest.findMany.mockImplementation(
                asPromise((args: any) => state.requests.filter((r) => matches(r, args.where))),
            );
            orderService.transition.mockImplementation(
                asPromise((args: any) => {
                    const o = state.orders.find((x) => x.id === args.orderId);
                    if (o) o.status = args.toStatus;
                    return {};
                }),
            );
            voucherService.release.mockResolvedValue(undefined);
            mockProvider.refund.mockResolvedValue({
                outcome: 'SUCCEEDED',
                success: true,
                providerRefundId: 'prov-rfnd-1',
                rawResponse: {},
            });
        }

        const order = (id: string, status: string, total: string): Ord => ({
            id,
            status,
            version: 1,
            totalPrice: new Prisma.Decimal(total),
        });
        const completed = (overrides: Record<string, unknown> = {}) =>
            makePayment({ status: PaymentStatus.COMPLETED, providerTxnId: 'txn-abc', ...overrides });
        const refundTxns = () => state.txns.filter((t) => t.type === 'REFUND');
        const errorCode = (err: unknown) => (err as { getResponse(): { code?: string } }).getResponse().code;

        beforeEach(() => {
            setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
        });

        // ── Kiểm tra đầu vào (giữ như trước) ──

        it('throws NotFoundException when payment not found', async () => {
            repo.findById.mockResolvedValue(null);
            await expect(service.refund(baseInput)).rejects.toThrow(NotFoundException);
        });

        it('throws BadRequestException when payment is not COMPLETED', async () => {
            setupState({ payment: makePayment({ status: PaymentStatus.PENDING }), orders: [] });
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException ALREADY_REFUNDED when nothing remains to refund', async () => {
            setupState({ payment: completed({ refundedAmount: new Prisma.Decimal('100000') }), orders: [] });
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(err).toBeInstanceOf(BadRequestException);
            expect(errorCode(err)).toBe('ALREADY_REFUNDED');
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('throws BadRequestException when missing providerTxnId', async () => {
            setupState({ payment: completed({ providerTxnId: null }), orders: [order('order-1', 'PAID', '100000')] });
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException for shipped orders without allowFulfilledOrders', async () => {
            setupState({ payment: completed(), orders: [order('order-1', 'SHIPPED', '100000')] });
            await expect(service.refund(baseInput)).rejects.toThrow(BadRequestException);
        });

        it('succeeds for shipped orders when allowFulfilledOrders=true', async () => {
            setupState({ payment: completed(), orders: [order('order-1', OrderStatus.DELIVERED, '100000')] });
            const result = await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-1' });
            expect(result.success).toBe(true);
        });

        it('throws BadRequestException when targetOrderId not in group (allowFulfilledOrders=true)', async () => {
            setupState({ payment: completed(), orders: [order('order-other', 'PAID', '100000')] });
            await expect(
                service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'not-in-group' }),
            ).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when target order not fulfilled', async () => {
            setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
            await expect(
                service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-1' }),
            ).rejects.toThrow(BadRequestException);
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        // ── Thành công ──

        it('returns success result on successful refund', async () => {
            const result = await service.refund(baseInput);
            expect(result.success).toBe(true);
            expect(result.refundTransactionId).toBe('refund-txn-1');
            expect(result.providerRefundId).toBe('prov-rfnd-1');
            expect(result.amount).toBe('100000');
            expect(refundTxns()[0].status).toBe('SUCCESS');
            expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
            expect(state.payment.refundedAmount.toString()).toBe('100000');
        });

        it('emits PaymentRefundedEvent after successful refund', async () => {
            await service.refund(baseInput);
            expect(eventBus.publish).toHaveBeenCalled();
        });

        it("hoàn toàn bộ một lần ⇒ fullRefund (VNPay '02'), voucher nhả", async () => {
            await service.refund(baseInput);
            expect(mockProvider.refund).toHaveBeenCalledWith(
                expect.objectContaining({ fullRefund: true, amount: new Prisma.Decimal('100000') }),
            );
            expect(voucherService.release).toHaveBeenCalledTimes(1);
        });

        it('refunds only targetOrderId orders when specified', async () => {
            setupState({
                payment: completed(),
                orders: [order('order-1', OrderStatus.DELIVERED, '60000'), order('order-2', 'PAID', '40000')],
            });
            await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-1' });
            expect(orderService.transition).toHaveBeenCalledTimes(1);
            expect(orderService.transition).toHaveBeenCalledWith(
                expect.objectContaining({ orderId: 'order-1', toStatus: 'REFUNDED' }),
            );
        });

        it('refunds every PAID order when no targetOrderId (CANCELLED giữ nguyên)', async () => {
            setupState({
                payment: completed(),
                orders: [
                    order('order-paid-1', 'PAID', '50000'),
                    order('order-paid-2', 'PAID', '50000'),
                    order('order-cancelled', 'CANCELLED', '0'),
                ],
            });
            await service.refund(baseInput);
            expect(orderService.transition).toHaveBeenCalledTimes(2);
            expect(state.orders.map((o) => o.status)).toEqual(['REFUNDED', 'REFUNDED', 'CANCELLED']);
        });

        it('nhóm có đơn PROCESSING (không chuyển sang REFUNDED được) ⇒ 400 REFUND_ORDER_NOT_REFUNDABLE, không giữ tiền, không gọi cổng', async () => {
            setupState({
                payment: completed(),
                orders: [order('order-paid', 'PAID', '50000'), order('order-processing', 'PROCESSING', '50000')],
            });

            const err = await service.refund(baseInput).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(BadRequestException);
            expect((err as BadRequestException).getResponse()).toEqual(
                expect.objectContaining({ code: 'REFUND_ORDER_NOT_REFUNDABLE', orderIds: ['order-processing'] }),
            );
            expect(mockProvider.refund).not.toHaveBeenCalled();
            expect(refundTxns()).toHaveLength(0);
            expect(state.payment.refundedAmount.toString()).toBe('0');
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('provider chưa đăng ký ⇒ lỗi registry trước khi giữ tiền: không REFUND, refunded_amount giữ nguyên, không mở tx', async () => {
            registry.get.mockImplementation((name: any) => {
                throw new UnsupportedPaymentProviderException(String(name), ['MOMO']);
            });

            const err = await service.refund(baseInput).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(UnsupportedPaymentProviderException);
            expect(errorCode(err)).toBe('UNSUPPORTED_PROVIDER');
            expect(registry.get).toHaveBeenCalledWith('VNPAY');
            expect(refundTxns()).toHaveLength(0);
            expect(state.payment.refundedAmount.toString()).toBe('0');
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.payment.updateMany).not.toHaveBeenCalled();
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('ghi REFUND PENDING trước khi gọi cổng, kèm refundRequestId và targetOrderId trong rawRequest', async () => {
            setupState({ payment: completed(), orders: [order('order-1', OrderStatus.DELIVERED, '100000')] });
            mockProvider.refund.mockImplementation(() => {
                const pending = refundTxns()[0];
                expect(pending.status).toBe('PENDING');
                expect(state.payment.refundedAmount.toString()).toBe('100000');
                return Promise.resolve({ outcome: 'SUCCEEDED', success: true, providerRefundId: 'p', rawResponse: {} });
            });

            await service.refund({
                ...baseInput,
                allowFulfilledOrders: true,
                targetOrderId: 'order-1',
                refundRequestId: 'rr-1',
            });

            expect(refundTxns()[0].rawRequest).toEqual(
                expect.objectContaining({ refundRequestId: 'rr-1', targetOrderId: 'order-1', amount: '100000' }),
            );
        });

        // ── Hoàn từng đơn, cộng dồn (spec SP4b §5.4) ──

        describe('nhóm 2 đơn', () => {
            beforeEach(() => {
                setupState({
                    payment: completed(),
                    orders: [
                        order('order-A', OrderStatus.DELIVERED, '60000'),
                        order('order-B', OrderStatus.DELIVERED, '40000'),
                    ],
                });
            });

            it("hoàn A ⇒ payment COMPLETED, refunded_amount = A, voucher chưa nhả, VNPay '03'", async () => {
                const result = await service.refund({
                    ...baseInput,
                    allowFulfilledOrders: true,
                    targetOrderId: 'order-A',
                });

                expect(result.amount).toBe('60000');
                expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
                expect(state.payment.refundedAmount.toString()).toBe('60000');
                expect(voucherService.release).not.toHaveBeenCalled();
                expect(mockProvider.refund).toHaveBeenCalledWith(
                    expect.objectContaining({ fullRefund: false, amount: new Prisma.Decimal('60000') }),
                );
                expect(state.orders.find((o) => o.id === 'order-A')!.status).toBe('REFUNDED');
                expect(state.orders.find((o) => o.id === 'order-B')!.status).toBe(OrderStatus.DELIVERED);
            });

            it("hoàn lần hai đủ tiền ⇒ REFUNDED, voucher nhả đúng 1 lần, '03' (phần còn lại không phải toàn bộ)", async () => {
                await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' });
                await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-B' });

                expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
                expect(state.payment.refundedAmount.toString()).toBe('100000');
                expect(voucherService.release).toHaveBeenCalledTimes(1);
                expect(mockProvider.refund).toHaveBeenNthCalledWith(
                    2,
                    expect.objectContaining({ fullRefund: false, amount: new Prisma.Decimal('40000') }),
                );
            });

            it('hoàn lại đơn đã hoàn ⇒ 400 ALREADY_REFUNDED, không gọi cổng', async () => {
                await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' });
                state.orders.find((o) => o.id === 'order-A')!.status = OrderStatus.DELIVERED; // dù trạng thái đơn bị đổi
                mockProvider.refund.mockClear();

                const err = await service
                    .refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' })
                    .catch((e: unknown) => e);

                expect(errorCode(err)).toBe('ALREADY_REFUNDED');
                expect(mockProvider.refund).not.toHaveBeenCalled();
            });

            it('số hoàn vượt phần còn lại ⇒ 400 REFUND_AMOUNT_EXCEEDED, không gọi cổng', async () => {
                state.payment.refundedAmount = new Prisma.Decimal('70000');
                const err = await service
                    .refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' })
                    .catch((e: unknown) => e);
                expect(err).toBeInstanceOf(BadRequestException);
                expect(errorCode(err)).toBe('REFUND_AMOUNT_EXCEEDED');
                expect(mockProvider.refund).not.toHaveBeenCalled();
            });
        });

        it('đơn đích CANCELLED ⇒ giữ CANCELLED, không gọi transition (không ném INVALID_ORDER_TRANSITION)', async () => {
            setupState({
                payment: completed(),
                orders: [order('order-A', OrderStatus.CANCELLED, '60000'), order('order-B', 'PAID', '40000')],
            });

            const result = await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' });

            expect(result.amount).toBe('60000');
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(state.orders.find((o) => o.id === 'order-A')!.status).toBe(OrderStatus.CANCELLED);
            expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
        });

        // ── Ba kết cục (spec SP4b §5.3) ──

        it('UNKNOWN ⇒ REFUND PENDING, refunded_amount giữ, 502 REFUND_OUTCOME_UNKNOWN, metric; lượt sau 409 REFUND_IN_PROGRESS, provider không gọi lần 2', async () => {
            mockProvider.refund.mockResolvedValue({
                outcome: 'UNKNOWN',
                success: false,
                errorCode: 'NETWORK_ERROR',
                errorMessage: 'timeout',
                rawResponse: { error: 'timeout' },
            });

            const first = await service.refund(baseInput).catch((e: unknown) => e);

            expect(first).toBeInstanceOf(BadGatewayException);
            expect(errorCode(first)).toBe('REFUND_OUTCOME_UNKNOWN');
            expect(refundTxns()).toHaveLength(1);
            expect(refundTxns()[0].status).toBe('PENDING');
            expect(refundTxns()[0].providerCode).toBe('NETWORK_ERROR');
            expect(state.payment.refundedAmount.toString()).toBe('100000');
            expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
            expect(refundUnknownInc).toHaveBeenCalledWith({ provider: 'VNPAY' });
            expect(voucherService.release).not.toHaveBeenCalled();
            expect(eventBus.publish).not.toHaveBeenCalled();

            const second = await service.refund(baseInput).catch((e: unknown) => e);

            expect(second).toBeInstanceOf(ConflictException);
            expect(errorCode(second)).toBe('REFUND_IN_PROGRESS');
            expect(mockProvider.refund).toHaveBeenCalledTimes(1);
            expect(refundTxns()).toHaveLength(1);
        });

        it('provider ném lỗi (trái hợp đồng) ⇒ coi như UNKNOWN, giữ PENDING', async () => {
            mockProvider.refund.mockRejectedValue(new Error('boom'));
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(errorCode(err)).toBe('REFUND_OUTCOME_UNKNOWN');
            expect(refundTxns()[0].status).toBe('PENDING');
            expect(state.payment.refundedAmount.toString()).toBe('100000');
        });

        it('DECLINED ⇒ REFUND FAILED, refunded_amount trả về cũ, 422 RefundFailedException', async () => {
            mockProvider.refund.mockResolvedValue({
                outcome: 'DECLINED',
                success: false,
                errorCode: '95',
                errorMessage: 'VNPay refund failed: code=95',
                rawResponse: { vnp_ResponseCode: '95' },
            });

            await expect(service.refund(baseInput)).rejects.toThrow(RefundFailedException);

            expect(refundTxns()[0].status).toBe('FAILED');
            expect(refundTxns()[0].providerCode).toBe('95');
            expect(state.payment.refundedAmount.toString()).toBe('0');
            expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(voucherService.release).not.toHaveBeenCalled();
        });

        it('DECLINED rồi duyệt lại ⇒ gọi cổng được lần nữa', async () => {
            mockProvider.refund.mockResolvedValueOnce({
                outcome: 'DECLINED',
                success: false,
                errorCode: '03',
                rawResponse: {},
            });
            await expect(service.refund(baseInput)).rejects.toThrow(RefundFailedException);
            const result = await service.refund(baseInput);
            expect(result.success).toBe(true);
            expect(mockProvider.refund).toHaveBeenCalledTimes(2);
        });

        it('thua CAS lúc giành quyền ⇒ 409 REFUND_IN_PROGRESS, không ghi PENDING, không gọi cổng', async () => {
            repo.findById.mockResolvedValue({ ...state.payment, version: 0 }); // đọc bản cũ
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(err).toBeInstanceOf(ConflictException);
            expect(errorCode(err)).toBe('REFUND_IN_PROGRESS');
            expect(refundTxns()).toHaveLength(0);
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('payment có REFUND PENDING ⇒ 409 REFUND_IN_PROGRESS trước mọi kiểm tra số tiền', async () => {
            state.txns.push({
                id: 'old-pending',
                paymentId: 'pay-1',
                type: 'REFUND',
                status: 'PENDING',
                amount: new Prisma.Decimal('100000'),
                createdAt: new Date(),
            });
            state.payment.refundedAmount = new Prisma.Decimal('100000');
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(errorCode(err)).toBe('REFUND_IN_PROGRESS');
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('throws ConcurrentModificationException when the final payment update loses its CAS', async () => {
            const realUpdate = prisma.payment.updateMany.getMockImplementation()!;
            let calls = 0;
            prisma.payment.updateMany.mockImplementation(((args: any) => {
                calls += 1;
                return calls === 2 ? Promise.resolve({ count: 0 }) : realUpdate(args);
            }) as any);
            await expect(service.refund(baseInput)).rejects.toThrow(ConcurrentModificationException);
        });

        // ── Ngày gốc VNPay (spec SP4b §5.3) ──

        it('originalCreatedAt = payments.created_at khi không đọc được URL CHARGE', async () => {
            const createdAt = new Date('2026-12-20T01:02:03.000Z');
            setupState({ payment: completed({ createdAt }), orders: [order('order-1', 'PAID', '100000')] });
            await service.refund(baseInput);
            expect(mockProvider.refund).toHaveBeenCalledWith(expect.objectContaining({ originalCreatedAt: createdAt }));
        });

        it('đọc ngày gốc hỏng (lỗi DB) ⇒ chưa gửi gì: DECLINED, REFUND FAILED, nhả số đã giữ, 422, không gọi cổng', async () => {
            setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
            const readTxn = prisma.paymentTransaction.findFirst.getMockImplementation()!;
            prisma.paymentTransaction.findFirst.mockImplementation(((args: any) =>
                args.where.type === 'CHARGE'
                    ? Promise.reject(new Error('connection terminated'))
                    : readTxn(args)) as any);

            const err = await service.refund(baseInput).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(RefundFailedException);
            expect(mockProvider.refund).not.toHaveBeenCalled();
            expect(refundTxns()).toHaveLength(1);
            expect(refundTxns()[0].status).toBe('FAILED');
            expect(refundTxns()[0].providerCode).toBe('REFUND_NOT_SENT');
            expect(state.payment.refundedAmount.toString()).toBe('0');
            expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
            expect(refundUnknownInc).not.toHaveBeenCalled();
        });

        it('payment VNPay trước bản sửa: originalCreatedAt = vnp_CreateDate trong paymentUrl của dòng CHARGE', async () => {
            setupState({
                payment: completed({ createdAt: new Date('2026-12-20T01:02:03.000Z') }),
                orders: [order('order-1', 'PAID', '100000')],
                txns: [
                    {
                        id: 'charge-1',
                        paymentId: 'pay-1',
                        type: 'CHARGE',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('100000'),
                        rawResponse: {
                            paymentUrl:
                                'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_Amount=10000000&vnp_CreateDate=20261220080159&vnp_TxnRef=pay-1',
                        },
                        createdAt: new Date('2026-12-20T01:02:04.000Z'),
                    },
                ],
            });
            await service.refund(baseInput);
            // 08:01:59 giờ VN = 01:01:59 UTC
            expect(mockProvider.refund).toHaveBeenCalledWith(
                expect.objectContaining({ originalCreatedAt: new Date('2026-12-20T01:01:59.000Z') }),
            );
        });

        it('lượt khác ghi REFUND PENDING ngay trước tx giành quyền ⇒ 409 REFUND_IN_PROGRESS, không gọi cổng', async () => {
            const realFindFirst = prisma.paymentTransaction.findFirst.getMockImplementation()!;
            let pendingChecks = 0;
            prisma.paymentTransaction.findFirst.mockImplementation(((args: any) => {
                if (args.where.type === 'REFUND' && args.where.status === 'PENDING') {
                    pendingChecks += 1;
                    return Promise.resolve(pendingChecks === 1 ? null : { id: 'other-pending' });
                }
                return realFindFirst(args);
            }) as any);

            const err = await service.refund(baseInput).catch((e: unknown) => e);

            expect(errorCode(err)).toBe('REFUND_IN_PROGRESS');
            expect(state.payment.refundedAmount.toString()).toBe('0');
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('payment MoMo ⇒ originalCreatedAt = created_at, không đọc dòng CHARGE', async () => {
            const createdAt = new Date('2026-12-21T05:00:00.000Z');
            setupState({
                payment: completed({ provider: 'MOMO', createdAt }),
                orders: [order('order-1', 'PAID', '100000')],
            });
            await service.refund(baseInput);
            expect(mockProvider.refund).toHaveBeenCalledWith(expect.objectContaining({ originalCreatedAt: createdAt }));
            expect(prisma.paymentTransaction.findFirst).not.toHaveBeenCalledWith(
                expect.objectContaining({ where: expect.objectContaining({ type: 'CHARGE' }) }),
            );
        });

        it.each([
            ['paymentUrl không phải URL', 'not a url'],
            ['URL không có vnp_CreateDate', 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_TxnRef=pay-1'],
            [
                'vnp_CreateDate sai định dạng',
                'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_CreateDate=2026-12-20',
            ],
        ])('dòng CHARGE có %s ⇒ originalCreatedAt = created_at', async (_label, paymentUrl) => {
            const createdAt = new Date('2026-12-20T01:02:03.000Z');
            setupState({
                payment: completed({ createdAt }),
                orders: [order('order-1', 'PAID', '100000')],
                txns: [
                    {
                        id: 'charge-1',
                        paymentId: 'pay-1',
                        type: 'CHARGE',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('100000'),
                        rawResponse: { paymentUrl },
                        createdAt,
                    },
                ],
            });
            await service.refund(baseInput);
            expect(mockProvider.refund).toHaveBeenCalledWith(expect.objectContaining({ originalCreatedAt: createdAt }));
        });

        // ── needsRefund (spec SP4b §5.2) ──

        const webhookSuccess = (providerRef: string): Txn => ({
            id: 'wh-1',
            paymentId: 'pay-1',
            type: 'WEBHOOK',
            status: 'SUCCESS',
            amount: new Prisma.Decimal('100000'),
            providerRef,
            createdAt: new Date(),
        });

        it('payment EXPIRED + needsRefund ⇒ #21 hoàn đủ, mã giao dịch lấy từ dòng WEBHOOK, kết thúc REFUNDED, needsRefund = false', async () => {
            setupState({
                payment: makePayment({
                    status: PaymentStatus.EXPIRED,
                    providerTxnId: null,
                    metadata: { returnUrl: 'https://example.com/return', needsRefund: true },
                }),
                orders: [order('order-1', OrderStatus.CANCELLED, '100000')],
                txns: [webhookSuccess('vnp-late-1')],
            });

            const result = await service.refund(baseInput);

            expect(result.amount).toBe('100000');
            expect(mockProvider.refund).toHaveBeenCalledWith(
                expect.objectContaining({ providerTxnId: 'vnp-late-1', fullRefund: true }),
            );
            expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
            expect(state.payment.metadata).toEqual(
                expect.objectContaining({ needsRefund: false, returnUrl: 'https://example.com/return' }),
            );
            expect(orderService.transition).not.toHaveBeenCalled();
        });

        it('payment FAILED + needsRefund ⇒ #21 hoàn được', async () => {
            setupState({
                payment: makePayment({ status: PaymentStatus.FAILED, metadata: { needsRefund: true } }),
                orders: [order('order-1', OrderStatus.CANCELLED, '100000')],
                txns: [webhookSuccess('vnp-late-2')],
            });
            await service.refund(baseInput);
            expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
        });

        it('payment EXPIRED không cờ ⇒ 400 CANNOT_REFUND như cũ, không gọi cổng', async () => {
            setupState({
                payment: makePayment({ status: PaymentStatus.EXPIRED }),
                orders: [order('order-1', OrderStatus.CANCELLED, '100000')],
                txns: [webhookSuccess('vnp-late-3')],
            });
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(err).toBeInstanceOf(BadRequestException);
            expect(errorCode(err)).toBe('CANNOT_REFUND');
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('payment COMPLETED + needsRefund, nhóm lẫn (đơn CANCELLED + đơn PAID), không đơn đích ⇒ chỉ hoàn tổng đơn CANCELLED, đơn PAID giữ nguyên, gỡ cờ, payment giữ COMPLETED', async () => {
            setupState({
                payment: completed({ metadata: { needsRefund: true } }),
                orders: [order('order-A', OrderStatus.CANCELLED, '60000'), order('order-B', 'PAID', '40000')],
            });

            const result = await service.refund(baseInput);

            expect(result.amount).toBe('60000');
            expect(mockProvider.refund).toHaveBeenCalledWith(
                expect.objectContaining({ amount: new Prisma.Decimal('60000'), fullRefund: false }),
            );
            expect(orderService.transition).not.toHaveBeenCalled();
            expect(state.orders.find((o) => o.id === 'order-B')!.status).toBe('PAID');
            expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
            expect(state.payment.refundedAmount.toString()).toBe('60000');
            expect((state.payment.metadata as Record<string, unknown>).needsRefund).toBe(false);
            expect(voucherService.release).not.toHaveBeenCalled();
        });

        it('needsRefund nhóm lẫn: hoàn qua đơn đích CANCELLED cũng gỡ cờ; #21 sau đó không hoàn lại tiền đơn đó', async () => {
            setupState({
                payment: completed({ metadata: { needsRefund: true } }),
                orders: [order('order-A', OrderStatus.CANCELLED, '60000'), order('order-B', 'PAID', '40000')],
            });

            await service.refund({ ...baseInput, allowFulfilledOrders: true, targetOrderId: 'order-A' });
            expect((state.payment.metadata as Record<string, unknown>).needsRefund).toBe(false);

            // Cờ đã gỡ ⇒ #21 không đơn đích quay về luật cũ: phần còn lại (đơn PAID).
            const result = await service.refund(baseInput);
            expect(result.amount).toBe('40000');
            expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
            expect(voucherService.release).toHaveBeenCalledTimes(1);
        });

        it('needsRefund nhóm lẫn, tiền đơn CANCELLED đã hoàn hết ⇒ #21 không đơn đích 400 ALREADY_REFUNDED', async () => {
            setupState({
                payment: completed({ metadata: { needsRefund: true }, refundedAmount: new Prisma.Decimal('60000') }),
                orders: [order('order-A', OrderStatus.CANCELLED, '60000'), order('order-B', 'PAID', '40000')],
                txns: [
                    {
                        id: 'r-old',
                        paymentId: 'pay-1',
                        type: 'REFUND',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('60000'),
                        rawRequest: { targetOrderId: 'order-A' },
                        createdAt: new Date(),
                    },
                ],
            });
            const err = await service.refund(baseInput).catch((e: unknown) => e);
            expect(errorCode(err)).toBe('ALREADY_REFUNDED');
            expect(mockProvider.refund).not.toHaveBeenCalled();
        });

        it('lượt hoàn phần needsRefund ghi coveredOrderIds = các đơn CANCELLED nó hoàn', async () => {
            setupState({
                payment: completed({ metadata: { needsRefund: true } }),
                orders: [
                    order('order-X', OrderStatus.CANCELLED, '30000'),
                    order('order-Y', OrderStatus.CANCELLED, '50000'),
                    order('order-Z', 'PAID', '20000'),
                ],
            });
            await service.refund(baseInput);
            expect(refundTxns()[0].rawRequest).toEqual(
                expect.objectContaining({
                    needsRefund: true,
                    coveredOrderIds: ['order-X', 'order-Y'],
                    amount: '80000',
                }),
            );
        });

        it('isOrderRefunded: đúng với đơn đích đã hoàn và đơn nằm trong coveredOrderIds, sai với đơn khác', async () => {
            setupState({
                payment: completed(),
                orders: [order('order-A', OrderStatus.DELIVERED, '60000'), order('order-B', 'PAID', '40000')],
                txns: [
                    {
                        id: 'r-target',
                        paymentId: 'pay-1',
                        type: 'REFUND',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('60000'),
                        rawRequest: { targetOrderId: 'order-A' },
                        createdAt: new Date(),
                    },
                    {
                        id: 'r-scope',
                        paymentId: 'pay-1',
                        type: 'REFUND',
                        status: 'SUCCESS',
                        amount: new Prisma.Decimal('10000'),
                        rawRequest: { needsRefund: true, coveredOrderIds: ['order-C'] },
                        createdAt: new Date(),
                    },
                    {
                        id: 'r-failed',
                        paymentId: 'pay-1',
                        type: 'REFUND',
                        status: 'FAILED',
                        amount: new Prisma.Decimal('40000'),
                        rawRequest: { targetOrderId: 'order-B' },
                        createdAt: new Date(),
                    },
                ],
            });
            await expect(service.isOrderRefunded('pay-1', 'order-A')).resolves.toBe(true);
            await expect(service.isOrderRefunded('pay-1', 'order-C')).resolves.toBe(true);
            await expect(service.isOrderRefunded('pay-1', 'order-B')).resolves.toBe(false);
        });

        describe('needsRefund nhóm lẫn + đơn huỷ-đã-trả có yêu cầu hoàn PENDING (không hoàn hai lần)', () => {
            // X: CANCELLED do hết hạn (IPN trễ); Y: huỷ đơn đã trả, có yêu cầu rr-Y PENDING; Z: PAID.
            const mixedGroup = (requests: Req[]) =>
                setupState({
                    payment: completed({ metadata: { needsRefund: true } }),
                    orders: [
                        order('order-X', OrderStatus.CANCELLED, '30000'),
                        order('order-Y', OrderStatus.CANCELLED, '50000'),
                        order('order-Z', 'PAID', '20000'),
                    ],
                    requests,
                });
            const approveY = () =>
                service.refund({
                    ...baseInput,
                    allowFulfilledOrders: true,
                    targetOrderId: 'order-Y',
                    refundRequestId: 'rr-Y',
                });
            const sentAmounts = () =>
                (mockProvider.refund.mock.calls as Array<[{ amount: Prisma.Decimal }]>).map((c) =>
                    c[0].amount.toString(),
                );

            it('#21 không đơn đích trước ⇒ bỏ đơn có yêu cầu PENDING (chỉ hoàn X); duyệt rr-Y sau ⇒ hoàn Y đúng một lần', async () => {
                mixedGroup([{ id: 'rr-Y', orderId: 'order-Y', status: 'PENDING' }]);

                const first = await service.refund(baseInput);
                expect(first.amount).toBe('30000');
                expect(refundTxns()[0].rawRequest).toEqual(expect.objectContaining({ coveredOrderIds: ['order-X'] }));
                expect((state.payment.metadata as Record<string, unknown>).needsRefund).toBe(false);

                const second = await approveY();
                expect(second.amount).toBe('50000');
                expect(sentAmounts()).toEqual(['30000', '50000']);
                expect(state.payment.refundedAmount.toString()).toBe('80000');
                expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
                expect(state.orders.find((o) => o.id === 'order-Z')!.status).toBe('PAID');
            });

            it('#21 đã hoàn đơn Y trong lượt needsRefund (coveredOrderIds) ⇒ duyệt yêu cầu của Y 400 ALREADY_REFUNDED, cổng không gọi lần hai', async () => {
                mixedGroup([]); // lúc #21 chạy Y chưa có yêu cầu PENDING ⇒ nằm trong lượt hoàn
                await service.refund(baseInput);
                expect(refundTxns()[0].rawRequest).toEqual(
                    expect.objectContaining({ coveredOrderIds: ['order-X', 'order-Y'] }),
                );
                state.requests.push({ id: 'rr-Y', orderId: 'order-Y', status: 'PENDING' });

                const err = await approveY().catch((e: unknown) => e);

                expect(err).toBeInstanceOf(BadRequestException);
                expect(errorCode(err)).toBe('ALREADY_REFUNDED');
                expect(mockProvider.refund).toHaveBeenCalledTimes(1);
                expect(state.payment.refundedAmount.toString()).toBe('80000');
            });

            it('chiều ngược: duyệt rr-Y trước, #21 sau ⇒ #21 chỉ hoàn X, rồi gỡ cờ', async () => {
                mixedGroup([{ id: 'rr-Y', orderId: 'order-Y', status: 'PENDING' }]);

                await approveY();
                expect((state.payment.metadata as Record<string, unknown>).needsRefund).toBe(true);
                state.requests[0].status = 'APPROVED'; // như RefundService.approve sau khi refund() xong

                const second = await service.refund(baseInput);
                expect(second.amount).toBe('30000');
                expect(sentAmounts()).toEqual(['50000', '30000']);
                expect(state.payment.refundedAmount.toString()).toBe('80000');
                expect((state.payment.metadata as Record<string, unknown>).needsRefund).toBe(false);
            });
        });

        // ── Chốt tay REFUND PENDING (spec SP4b §5.3, route resolve) ──

        describe('resolveRefundTransaction', () => {
            const unknownResult = {
                outcome: 'UNKNOWN',
                success: false,
                errorCode: 'NETWORK_ERROR',
                rawResponse: { error: 'timeout' },
            };

            /** Lùi createdAt quá cửa sổ "cổng có thể còn chạy" (timeout refund lớn nhất 15 s + 30 s). */
            const ageOut = (txn: Txn) => {
                txn.createdAt = new Date(Date.now() - 46_000);
            };

            /** Tạo một REFUND PENDING thật qua refund() với cổng trả UNKNOWN, đã quá cửa sổ chờ. */
            async function leavePending(input: Record<string, unknown> = {}): Promise<Txn> {
                mockProvider.refund.mockResolvedValueOnce(unknownResult);
                await expect(service.refund({ ...baseInput, ...input })).rejects.toThrow(BadGatewayException);
                const txn = refundTxns()[0];
                ageOut(txn);
                return txn;
            }

            beforeEach(() => {
                prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
                prisma.refundRequest.findUniqueOrThrow.mockResolvedValue({
                    id: 'rr-1',
                    orderId: 'order-1',
                    userId: 'user-1',
                } as any);
            });

            it('resolve SUCCESS ⇒ REFUND SUCCESS, payment REFUNDED + voucher nhả, yêu cầu APPROVED + outbox refund.approved', async () => {
                setupState({ payment: completed(), orders: [order('order-1', OrderStatus.CANCELLED, '100000')] });
                const txn = await leavePending({
                    allowFulfilledOrders: true,
                    targetOrderId: 'order-1',
                    refundRequestId: 'rr-1',
                });

                const result = await service.resolveRefundTransaction({
                    paymentId: 'pay-1',
                    txnId: txn.id,
                    result: 'SUCCESS',
                    note: 'Đã thấy trên merchant',
                    adminUserId: 'admin-2',
                });

                expect(result).toEqual(
                    expect.objectContaining({ result: 'SUCCESS', amount: '100000', refundRequestId: 'rr-1' }),
                );
                expect(txn.status).toBe('SUCCESS');
                expect((txn.rawResponse as any).resolution).toEqual(
                    expect.objectContaining({
                        result: 'SUCCESS',
                        note: 'Đã thấy trên merchant',
                        resolvedBy: 'admin-2',
                    }),
                );
                expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
                expect(voucherService.release).toHaveBeenCalledTimes(1);
                expect(orderService.transition).not.toHaveBeenCalled(); // đơn CANCELLED giữ nguyên
                expect(prisma.refundRequest.updateMany).toHaveBeenCalledWith({
                    where: { id: 'rr-1', status: 'PENDING' },
                    data: expect.objectContaining({
                        status: 'APPROVED',
                        adminUserId: 'admin-2',
                        paymentId: 'pay-1',
                        refundedAmount: new Prisma.Decimal('100000'),
                        providerRefundId: null,
                    }),
                });
                expect(outboxWriter.writeEvent).toHaveBeenCalledWith(
                    prisma,
                    expect.objectContaining({
                        eventType: 'refund.approved',
                        aggregateId: 'rr-1',
                        payload: expect.objectContaining({
                            refundRequestId: 'rr-1',
                            paymentId: 'pay-1',
                            amount: '100000',
                        }),
                    }),
                );
                expect(mockProvider.refund).toHaveBeenCalledTimes(1); // route không gọi cổng
                expect(auditService.log).toHaveBeenCalledTimes(1);
                expect(auditService.log).toHaveBeenCalledWith({
                    userId: 'admin-2',
                    action: 'refund.approved',
                    entityType: 'RefundRequest',
                    entityId: 'rr-1',
                    oldValue: { status: 'PENDING' },
                    newValue: { status: 'APPROVED', amount: '100000' },
                });
            });

            it('resolve SUCCESS mà yêu cầu liên kết không còn PENDING ⇒ không outbox, không audit refund.approved', async () => {
                setupState({ payment: completed(), orders: [order('order-1', OrderStatus.CANCELLED, '100000')] });
                const txn = await leavePending({
                    allowFulfilledOrders: true,
                    targetOrderId: 'order-1',
                    refundRequestId: 'rr-1',
                });
                prisma.refundRequest.updateMany.mockResolvedValue({ count: 0 });

                await service.resolveRefundTransaction({
                    paymentId: 'pay-1',
                    txnId: txn.id,
                    result: 'SUCCESS',
                    note: 'x',
                    adminUserId: 'admin-2',
                });

                expect(txn.status).toBe('SUCCESS');
                expect(outboxWriter.writeEvent).not.toHaveBeenCalled();
                expect(auditService.log).not.toHaveBeenCalled();
            });

            it('REFUND PENDING còn trong cửa sổ timeout refund lớn nhất + 30 s ⇒ 409 REFUND_TXN_IN_FLIGHT, không đổi gì', async () => {
                setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
                mockProvider.refund.mockResolvedValueOnce(unknownResult);
                await expect(service.refund(baseInput)).rejects.toThrow(BadGatewayException);
                const txn = refundTxns()[0];
                const resolve = () =>
                    service.resolveRefundTransaction({
                        paymentId: 'pay-1',
                        txnId: txn.id,
                        result: 'FAILED',
                        note: 'chốt sớm',
                        adminUserId: 'a',
                    });

                // Cửa sổ lấy từ cấu hình provider: timeout 120 s ⇒ txn 60 s tuổi vẫn còn trong cửa sổ.
                registry.maxRefundTimeoutMs.mockReturnValue(120_000);
                txn.createdAt = new Date(Date.now() - 60_000);
                let err = await resolve().catch((e: unknown) => e);
                expect(err).toBeInstanceOf(ConflictException);
                expect(errorCode(err)).toBe('REFUND_TXN_IN_FLIGHT');

                // Timeout 15 s: 44 s tuổi vẫn chặn, 46 s tuổi chốt được.
                registry.maxRefundTimeoutMs.mockReturnValue(15_000);
                txn.createdAt = new Date(Date.now() - 44_000);
                err = await resolve().catch((e: unknown) => e);
                expect(errorCode(err)).toBe('REFUND_TXN_IN_FLIGHT');
                expect(txn.status).toBe('PENDING');
                expect(state.payment.refundedAmount.toString()).toBe('100000');

                txn.createdAt = new Date(Date.now() - 46_000);
                await resolve();
                expect(txn.status).toBe('FAILED');
                expect(state.payment.refundedAmount.toString()).toBe('0');
            });

            it('resolve FAILED ⇒ REFUND FAILED, nhả số đã giữ, yêu cầu giữ PENDING, duyệt lại gọi cổng được', async () => {
                setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
                const txn = await leavePending({ refundRequestId: 'rr-1' });
                expect(state.payment.refundedAmount.toString()).toBe('100000');

                await service.resolveRefundTransaction({
                    paymentId: 'pay-1',
                    txnId: txn.id,
                    result: 'FAILED',
                    note: 'Merchant không có giao dịch hoàn',
                    adminUserId: 'admin-2',
                });

                expect(txn.status).toBe('FAILED');
                expect(state.payment.refundedAmount.toString()).toBe('0');
                expect(prisma.refundRequest.updateMany).not.toHaveBeenCalled();
                expect(outboxWriter.writeEvent).not.toHaveBeenCalled();
                expect(auditService.log).not.toHaveBeenCalled();

                const again = await service.refund(baseInput);
                expect(again.success).toBe(true);
                expect(mockProvider.refund).toHaveBeenCalledTimes(2);
            });

            it('resolve một REFUND đã SUCCESS ⇒ 409 REFUND_TXN_NOT_PENDING, không đổi gì', async () => {
                await service.refund(baseInput);
                const txn = refundTxns()[0];
                const err = await service
                    .resolveRefundTransaction({
                        paymentId: 'pay-1',
                        txnId: txn.id,
                        result: 'FAILED',
                        note: 'x',
                        adminUserId: 'a',
                    })
                    .catch((e: unknown) => e);
                expect(err).toBeInstanceOf(ConflictException);
                expect(errorCode(err)).toBe('REFUND_TXN_NOT_PENDING');
                expect(state.payment.refundedAmount.toString()).toBe('100000');
            });

            it('cổng trả DECLINED sau khi admin đã chốt SUCCESS ⇒ 409, không nhả lần hai', async () => {
                setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
                let release!: (r: unknown) => void;
                mockProvider.refund.mockReturnValueOnce(new Promise((r) => (release = r)));
                const inFlight = service.refund(baseInput).catch((e: unknown) => e);
                await new Promise((r) => setImmediate(r));
                const txn = refundTxns()[0];
                ageOut(txn); // giả định đồng hồ đã qua cửa sổ mà lượt gọi cổng vẫn treo
                await service.resolveRefundTransaction({
                    paymentId: 'pay-1',
                    txnId: txn.id,
                    result: 'SUCCESS',
                    note: 'đã thấy trên merchant',
                    adminUserId: 'a',
                });
                release({ outcome: 'DECLINED', success: false, errorCode: '03', rawResponse: {} });

                const err = await inFlight;
                expect(errorCode(err)).toBe('REFUND_TXN_NOT_PENDING');
                expect(txn.status).toBe('SUCCESS');
                expect(state.payment.refundedAmount.toString()).toBe('100000');
                expect(state.payment.status).toBe(PaymentStatus.REFUNDED);
            });

            it('payment không tồn tại ⇒ 404', async () => {
                repo.findById.mockResolvedValue(null);
                await expect(
                    service.resolveRefundTransaction({
                        paymentId: 'nope',
                        txnId: 't',
                        result: 'SUCCESS',
                        note: 'x',
                        adminUserId: 'a',
                    }),
                ).rejects.toThrow(NotFoundException);
            });

            it('giao dịch không thuộc payment ⇒ 404 REFUND_TXN_NOT_FOUND', async () => {
                const err = await service
                    .resolveRefundTransaction({
                        paymentId: 'pay-1',
                        txnId: 'nope',
                        result: 'SUCCESS',
                        note: 'x',
                        adminUserId: 'a',
                    })
                    .catch((e: unknown) => e);
                expect(err).toBeInstanceOf(NotFoundException);
                expect(errorCode(err)).toBe('REFUND_TXN_NOT_FOUND');
            });

            it('cổng trả lời trễ sau khi admin đã chốt ⇒ 409, không áp kết quả lần hai', async () => {
                setupState({ payment: completed(), orders: [order('order-1', 'PAID', '100000')] });
                let release!: (r: unknown) => void;
                mockProvider.refund.mockReturnValueOnce(new Promise((r) => (release = r)));
                const inFlight = service.refund(baseInput).catch((e: unknown) => e);
                await new Promise((r) => setImmediate(r));
                const txn = refundTxns()[0];
                ageOut(txn); // giả định đồng hồ đã qua cửa sổ mà lượt gọi cổng vẫn treo
                await service.resolveRefundTransaction({
                    paymentId: 'pay-1',
                    txnId: txn.id,
                    result: 'FAILED',
                    note: 'chốt trước',
                    adminUserId: 'a',
                });
                release({ outcome: 'SUCCEEDED', success: true, providerRefundId: 'late', rawResponse: {} });

                const err = await inFlight;
                expect(errorCode(err)).toBe('REFUND_TXN_NOT_PENDING');
                expect(txn.status).toBe('FAILED');
                expect(state.payment.refundedAmount.toString()).toBe('0');
                expect(state.payment.status).toBe(PaymentStatus.COMPLETED);
            });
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
