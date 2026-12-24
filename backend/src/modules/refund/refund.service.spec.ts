import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { BadGatewayException, ConflictException } from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma, RefundRequestStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { PaymentService } from '@modules/payment/payment.service';
import { RefundFailedException } from '@modules/payment/exceptions/refund-failed.exception';
import { RefundService } from './refund.service';

const DAY = 86_400_000;

function makeRequest(overrides: Record<string, unknown> = {}, order: Record<string, unknown> = {}) {
    return {
        id: 'rr-1',
        orderId: 'order-1',
        userId: 'buyer-1',
        reasonCode: 'OTHER',
        reasonText: 'Hết hàng',
        evidenceUrls: [],
        status: RefundRequestStatus.PENDING,
        adminNote: null,
        adminUserId: null,
        paymentId: 'pay-1',
        refundedAmount: null,
        providerRefundId: null,
        createdAt: new Date(),
        processedAt: null,
        order: {
            id: 'order-1',
            groupId: 'grp-1',
            userId: 'buyer-1',
            status: OrderStatus.CANCELLED,
            deliveredAt: null,
            totalPrice: new Prisma.Decimal('60000'),
            ...order,
        },
        ...overrides,
    };
}

function makePayment(overrides: Record<string, unknown> = {}) {
    return {
        id: 'pay-1',
        groupId: 'grp-1',
        userId: 'buyer-1',
        amount: new Prisma.Decimal('100000'),
        refundedAmount: new Prisma.Decimal('0'),
        status: PaymentStatus.COMPLETED,
        ...overrides,
    };
}

describe('RefundService', () => {
    let service: RefundService;
    let prisma: DeepMockProxy<PrismaService>;
    let paymentService: DeepMockProxy<PaymentService>;
    let outboxWriter: DeepMockProxy<OutboxWriterService>;
    let auditService: DeepMockProxy<AuditService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        paymentService = mockDeep<PaymentService>();
        outboxWriter = mockDeep<OutboxWriterService>();
        auditService = mockDeep<AuditService>();
        prisma.$transaction.mockImplementation(((cb: (tx: unknown) => unknown) => cb(prisma)) as any);

        const module = await Test.createTestingModule({
            providers: [
                RefundService,
                { provide: PrismaService, useValue: prisma },
                { provide: PaymentService, useValue: paymentService },
                { provide: OutboxWriterService, useValue: outboxWriter },
                { provide: AuditService, useValue: auditService },
            ],
        }).compile();

        service = module.get(RefundService);
    });

    describe('approve', () => {
        const refundOk = {
            success: true,
            refundTransactionId: 'txn-1',
            providerRefundId: 'prov-1',
            amount: '60000',
            refundedAt: new Date().toISOString(),
        };

        beforeEach(() => {
            prisma.refundRequest.findUnique.mockResolvedValue(makeRequest() as any);
            prisma.payment.findFirst.mockResolvedValue(makePayment() as any);
            prisma.refundRequest.update.mockImplementation(((args: any) =>
                Promise.resolve({ ...makeRequest(), ...args.data })) as any);
            paymentService.refund.mockResolvedValue(refundOk);
        });

        it('duyệt yêu cầu của đơn CANCELLED (payment COMPLETED) ⇒ hoàn đúng đơn đó, bỏ cửa sổ 7 ngày, APPROVED', async () => {
            const result = await service.approve('admin-1', 'rr-1', 'ok', '10.0.0.1');

            expect(paymentService.refund).toHaveBeenCalledWith({
                paymentId: 'pay-1',
                adminUserId: 'admin-1',
                reason: 'Refund request approved (rr-1): Hết hàng',
                clientIp: '10.0.0.1',
                allowFulfilledOrders: true,
                targetOrderId: 'order-1',
                refundRequestId: 'rr-1',
            });
            expect(prisma.refundRequest.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: RefundRequestStatus.APPROVED, refundedAmount: '60000' }),
                }),
            );
            expect(outboxWriter.writeEvent).toHaveBeenCalledWith(
                prisma,
                expect.objectContaining({ eventType: 'refund.approved' }),
            );
            expect(result.status).toBe(RefundRequestStatus.APPROVED);
        });

        it('đơn CANCELLED mà payment không COMPLETED ⇒ 409, không gọi hoàn', async () => {
            prisma.payment.findFirst.mockResolvedValue(makePayment({ status: PaymentStatus.FAILED }) as any);
            await expect(service.approve('admin-1', 'rr-1', undefined, '10.0.0.1')).rejects.toThrow(ConflictException);
            expect(paymentService.refund).not.toHaveBeenCalled();
        });

        it('payment đã hoàn một đơn khác (cộng dồn) ⇒ vẫn duyệt được đơn này', async () => {
            prisma.payment.findFirst.mockResolvedValue(
                makePayment({ refundedAmount: new Prisma.Decimal('40000') }) as any,
            );
            await service.approve('admin-1', 'rr-1', undefined, '10.0.0.1');
            expect(paymentService.refund).toHaveBeenCalledTimes(1);
        });

        it('payment đã REFUNDED ⇒ 409 "Payment group đã được hoàn tiền" như cũ (thân lỗi giữ nguyên), không gọi hoàn', async () => {
            prisma.refundRequest.findUnique.mockResolvedValue(
                makeRequest({}, { status: OrderStatus.DELIVERED, deliveredAt: new Date(Date.now() - DAY) }) as any,
            );
            prisma.payment.findFirst.mockResolvedValue(
                makePayment({ status: PaymentStatus.REFUNDED, refundedAmount: new Prisma.Decimal('100000') }) as any,
            );

            const err = await service.approve('admin-1', 'rr-1', undefined, '10.0.0.1').catch((e: unknown) => e);

            expect(err).toBeInstanceOf(ConflictException);
            expect((err as ConflictException).getResponse()).toEqual({
                statusCode: 409,
                message: 'Payment group đã được hoàn tiền',
                error: 'Conflict',
            });
            expect(paymentService.refund).not.toHaveBeenCalled();
        });

        it('đơn DELIVERED quá 7 ngày ⇒ 409 như cũ', async () => {
            prisma.refundRequest.findUnique.mockResolvedValue(
                makeRequest({}, { status: OrderStatus.DELIVERED, deliveredAt: new Date(Date.now() - 8 * DAY) }) as any,
            );
            await expect(service.approve('admin-1', 'rr-1', undefined, '10.0.0.1')).rejects.toThrow(ConflictException);
            expect(paymentService.refund).not.toHaveBeenCalled();
        });

        it('đơn DELIVERED trong 7 ngày ⇒ duyệt như cũ', async () => {
            prisma.refundRequest.findUnique.mockResolvedValue(
                makeRequest({}, { status: OrderStatus.DELIVERED, deliveredAt: new Date(Date.now() - DAY) }) as any,
            );
            await service.approve('admin-1', 'rr-1', undefined, '10.0.0.1');
            expect(paymentService.refund).toHaveBeenCalledTimes(1);
        });

        it('approve gặp UNKNOWN ⇒ 502 REFUND_OUTCOME_UNKNOWN, yêu cầu giữ PENDING', async () => {
            paymentService.refund.mockRejectedValue(
                new BadGatewayException({ code: 'REFUND_OUTCOME_UNKNOWN', message: 'unknown' }),
            );

            const err = await service.approve('admin-1', 'rr-1', undefined, '10.0.0.1').catch((e: unknown) => e);

            expect(err).toBeInstanceOf(BadGatewayException);
            expect((err as BadGatewayException).getResponse()).toEqual(
                expect.objectContaining({ code: 'REFUND_OUTCOME_UNKNOWN' }),
            );
            expect(prisma.refundRequest.update).not.toHaveBeenCalled();
            expect(outboxWriter.writeEvent).not.toHaveBeenCalled();
        });

        it('approve gặp DECLINED ⇒ lỗi như nhánh thất bại cũ, yêu cầu giữ PENDING', async () => {
            paymentService.refund.mockRejectedValue(new RefundFailedException('declined', '95'));
            await expect(service.approve('admin-1', 'rr-1', undefined, '10.0.0.1')).rejects.toThrow(
                RefundFailedException,
            );
            expect(prisma.refundRequest.update).not.toHaveBeenCalled();
        });

        it('yêu cầu không PENDING ⇒ 409 như cũ', async () => {
            prisma.refundRequest.findUnique.mockResolvedValue(
                makeRequest({ status: RefundRequestStatus.APPROVED }) as any,
            );
            await expect(service.approve('admin-1', 'rr-1', undefined, '10.0.0.1')).rejects.toThrow(ConflictException);
        });
    });

    describe('create', () => {
        const dto = { reasonCode: 'OTHER' as const, reasonText: 'Hàng giao sai size, shop không phản hồi' };
        const orderB = {
            id: 'order-B',
            groupId: 'grp-1',
            userId: 'buyer-1',
            status: OrderStatus.DELIVERED,
            deliveredAt: new Date(Date.now() - DAY),
            totalPrice: new Prisma.Decimal('40000'),
        };

        beforeEach(() => {
            prisma.order.findUnique.mockResolvedValue(orderB as any);
            // Nhóm hai đơn đã giao, đơn A (60000) đã hoàn: payment COMPLETED, refunded_amount = 60000.
            prisma.payment.findFirst.mockResolvedValue(
                makePayment({ refundedAmount: new Prisma.Decimal('60000') }) as any,
            );
            prisma.refundRequest.findFirst.mockResolvedValue(null);
            prisma.refundRequest.create.mockImplementation(((args: any) =>
                Promise.resolve({ ...makeRequest({ id: 'rr-B' }), ...args.data })) as any);
        });

        it('nhóm đã hoàn đơn A ⇒ người mua vẫn tạo được yêu cầu cho đơn B (hoàn cộng dồn); duyệt ⇒ chỉ hoàn đơn B', async () => {
            paymentService.isOrderRefunded.mockResolvedValue(false);

            await service.create('buyer-1', 'order-B', dto);

            expect(paymentService.isOrderRefunded).toHaveBeenCalledWith('pay-1', 'order-B');
            expect(prisma.refundRequest.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ orderId: 'order-B', userId: 'buyer-1', paymentId: 'pay-1' }),
            });

            prisma.refundRequest.findUnique.mockResolvedValue(
                makeRequest({ id: 'rr-B', orderId: 'order-B', reasonText: dto.reasonText }, orderB) as any,
            );
            prisma.refundRequest.update.mockImplementation(((args: any) =>
                Promise.resolve({ ...makeRequest({ id: 'rr-B' }), ...args.data })) as any);
            paymentService.refund.mockResolvedValue({
                success: true,
                refundTransactionId: 'txn-B',
                providerRefundId: 'prov-B',
                amount: '40000',
                refundedAt: new Date().toISOString(),
            });

            await service.approve('admin-1', 'rr-B', undefined, '10.0.0.1');

            expect(paymentService.refund).toHaveBeenCalledTimes(1);
            expect(paymentService.refund).toHaveBeenCalledWith(
                expect.objectContaining({ paymentId: 'pay-1', targetOrderId: 'order-B', refundRequestId: 'rr-B' }),
            );
        });

        it('đơn này đã được hoàn ⇒ 409 "Payment group đã được hoàn tiền" như cũ, không tạo yêu cầu', async () => {
            paymentService.isOrderRefunded.mockResolvedValue(true);

            const err = await service.create('buyer-1', 'order-B', dto).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(ConflictException);
            expect((err as ConflictException).message).toBe('Payment group đã được hoàn tiền');
            expect(prisma.refundRequest.create).not.toHaveBeenCalled();
        });

        it('payment không COMPLETED ⇒ 409 như cũ', async () => {
            prisma.payment.findFirst.mockResolvedValue(makePayment({ status: PaymentStatus.REFUNDED }) as any);
            await expect(service.create('buyer-1', 'order-B', dto)).rejects.toThrow('Payment chưa hoàn tất');
            expect(prisma.refundRequest.create).not.toHaveBeenCalled();
        });
    });

    describe('cancel', () => {
        beforeEach(() => {
            prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
            prisma.refundRequest.findUniqueOrThrow.mockResolvedValue(
                makeRequest({ status: RefundRequestStatus.CANCELLED }) as any,
            );
        });

        it('người mua huỷ yêu cầu của đơn CANCELLED ⇒ 409 REFUND_REQUEST_LOCKED, không đổi gì', async () => {
            prisma.refundRequest.findFirst.mockResolvedValue({
                id: 'rr-1',
                status: RefundRequestStatus.PENDING,
                order: { status: OrderStatus.CANCELLED },
            } as any);

            const err = await service.cancel('buyer-1', 'rr-1').catch((e: unknown) => e);

            expect(err).toBeInstanceOf(ConflictException);
            expect((err as ConflictException).getResponse()).toEqual(
                expect.objectContaining({ code: 'REFUND_REQUEST_LOCKED' }),
            );
            expect(prisma.refundRequest.updateMany).not.toHaveBeenCalled();
        });

        it('đơn DELIVERED ⇒ huỷ như cũ', async () => {
            prisma.refundRequest.findFirst.mockResolvedValue({
                id: 'rr-1',
                status: RefundRequestStatus.PENDING,
                order: { status: OrderStatus.DELIVERED },
            } as any);

            const result = await service.cancel('buyer-1', 'rr-1');

            expect(prisma.refundRequest.updateMany).toHaveBeenCalledWith({
                where: { id: 'rr-1', userId: 'buyer-1', status: RefundRequestStatus.PENDING },
                data: expect.objectContaining({ status: RefundRequestStatus.CANCELLED }),
            });
            expect(result.status).toBe(RefundRequestStatus.CANCELLED);
        });

        it('yêu cầu không thuộc người gọi ⇒ 409 chung như cũ (không lộ yêu cầu khoá)', async () => {
            prisma.refundRequest.findFirst.mockResolvedValue(null);
            prisma.refundRequest.updateMany.mockResolvedValue({ count: 0 });

            const err = await service.cancel('other', 'rr-1').catch((e: unknown) => e);

            expect(err).toBeInstanceOf(ConflictException);
            expect((err as ConflictException).getResponse()).not.toEqual(
                expect.objectContaining({ code: 'REFUND_REQUEST_LOCKED' }),
            );
        });
    });
});
