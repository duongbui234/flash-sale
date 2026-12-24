/**
 * Refund race + kết quả không rõ (spec SP4b §5.3, QĐ4b-12, QĐ4b-14) trên DB thật.
 *
 * Boots the real AppModule in-process; chỉ cổng thanh toán là giả (spy PaymentProviderRegistry.get).
 */
import { ConflictException, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/core/database/prisma.service';
import { OrderStatus, PaymentStatus, Prisma } from 'src/generated/prisma/client';
import { PaymentService } from 'src/modules/payment/payment.service';
import { PaymentProviderRegistry } from 'src/modules/payment/providers/payment-provider.registry';
import { OrderService } from 'src/modules/order/order.service';
import { RefundService } from 'src/modules/refund/refund.service';
import type { RefundRequest, RefundResult } from 'src/modules/payment/providers/payment-provider.interface';

// Fixed IDs from seed-test.ts
const BUYER_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
const ADMIN_ID = 'aaaaaaaa-0000-0000-0000-000000000003';
const SHOP_ID = 'bbbbbbbb-0000-0000-0000-000000000001';
const SKU_ID = 'cccccccc-0000-0000-0000-000000000002';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Refund race (integration)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let paymentService: PaymentService;
    let registry: PaymentProviderRegistry;
    let orderService: OrderService;
    let refundService: RefundService;
    let refundCalls: RefundRequest[];
    let nextResult: () => RefundResult;

    beforeAll(async () => {
        const moduleRef: TestingModule = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        app = moduleRef.createNestApplication();
        await app.init();

        prisma = moduleRef.get(PrismaService);
        paymentService = moduleRef.get(PaymentService);
        registry = moduleRef.get(PaymentProviderRegistry);
        orderService = moduleRef.get(OrderService);
        refundService = moduleRef.get(RefundService);
    }, 90000);

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        refundCalls = [];
        nextResult = () => ({ outcome: 'SUCCEEDED', success: true, providerRefundId: 'FAKE-RFND', rawResponse: {} });
        const fakeProvider = {
            name: 'MOCK',
            refund: async (req: RefundRequest): Promise<RefundResult> => {
                refundCalls.push(req);
                await sleep(150); // cổng chậm: lượt kia chạy chồng trong lúc chờ
                return nextResult();
            },
        };
        jest.spyOn(registry, 'get').mockReturnValue(fakeProvider as never);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    /** Nhóm đơn đã trả tiền (mặc định 1 đơn 100000), payment MOCK COMPLETED bằng tổng. */
    async function seedPaidGroup(
        totals: number[] = [100000],
    ): Promise<{ paymentId: string; orderId: string; orderIds: string[]; groupId: string }> {
        const groupId = randomUUID();
        const orderIds: string[] = [];
        for (const total of totals) {
            const order = await prisma.order.create({
                data: {
                    orderNumber: `RF-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                    groupId,
                    userId: BUYER_ID,
                    shopId: SHOP_ID,
                    shopName: 'Test Shop',
                    subTotal: new Prisma.Decimal(total),
                    shippingFee: new Prisma.Decimal(0),
                    discount: new Prisma.Decimal(0),
                    totalPrice: new Prisma.Decimal(total),
                    currencyCode: 'VND',
                    shippingAddress: { street: '123 Test St', city: 'HCM' },
                    status: OrderStatus.PAID,
                    items: { create: { skuId: SKU_ID, price: new Prisma.Decimal(total), quantity: 1 } },
                },
            });
            orderIds.push(order.id);
        }
        const amount = totals.reduce((a, b) => a + b, 0);
        const payment = await prisma.payment.create({
            data: {
                groupId,
                userId: BUYER_ID,
                amount: new Prisma.Decimal(amount),
                currencyCode: 'VND',
                provider: 'MOCK',
                providerTxnId: `MOCK-${randomUUID()}`,
                status: PaymentStatus.COMPLETED,
                paidAt: new Date(),
                expiredAt: new Date(Date.now() + 15 * 60_000),
            },
        });
        return { paymentId: payment.id, orderId: orderIds[0], orderIds, groupId };
    }

    /** Admin huỷ đơn PAID ⇒ yêu cầu hoàn PENDING tự tạo (spec SP4b §5.5). */
    async function cancelPaidOrder(orderId: string): Promise<string> {
        await orderService.transition({
            orderId,
            toStatus: OrderStatus.CANCELLED,
            changedBy: ADMIN_ID,
            reason: 'Shop hết hàng',
        });
        const req = await prisma.refundRequest.findFirstOrThrow({ where: { orderId, status: 'PENDING' } });
        expect(req.userId).toBe(BUYER_ID);
        return req.id;
    }

    /** Lùi created_at của REFUND quá cửa sổ "cổng có thể còn chạy" (timeout refund lớn nhất + 30 s). */
    async function ageOut(txnId: string): Promise<void> {
        await prisma.paymentTransaction.update({
            where: { id: txnId },
            data: { createdAt: new Date(Date.now() - registry.maxRefundTimeoutMs() - 31_000) },
        });
    }

    const refundInput = (paymentId: string) => ({
        paymentId,
        adminUserId: ADMIN_ID,
        reason: 'Integration race test',
        clientIp: '127.0.0.1',
    });

    it('hai lượt refund song song (#21) ⇒ cổng gọi đúng 1 lần, một bên 409 REFUND_IN_PROGRESS', async () => {
        const { paymentId, orderId } = await seedPaidGroup();

        const results = await Promise.allSettled([
            paymentService.refund(refundInput(paymentId)),
            paymentService.refund(refundInput(paymentId)),
        ]);

        expect(refundCalls).toHaveLength(1);
        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason).toBeInstanceOf(ConflictException);
        expect((rejected[0].reason as ConflictException).getResponse()).toEqual(
            expect.objectContaining({ code: 'REFUND_IN_PROGRESS' }),
        );

        const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.status).toBe(PaymentStatus.REFUNDED);
        expect(payment.refundedAmount.toString()).toBe('100000');
        const refunds = await prisma.paymentTransaction.findMany({ where: { paymentId, type: 'REFUND' } });
        expect(refunds).toHaveLength(1);
        expect(refunds[0].status).toBe('SUCCESS');
        const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        expect(order.status).toBe(OrderStatus.REFUNDED);
    });

    it('cổng trả UNKNOWN ⇒ REFUND giữ PENDING, số đã giữ không nhả, lượt sau 409 và không gọi cổng lần hai', async () => {
        const { paymentId } = await seedPaidGroup();
        nextResult = () => ({
            outcome: 'UNKNOWN',
            success: false,
            errorCode: 'NETWORK_ERROR',
            errorMessage: 'timeout',
            rawResponse: { error: 'timeout' },
        });

        await expect(paymentService.refund(refundInput(paymentId))).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'REFUND_OUTCOME_UNKNOWN' }),
        });
        await expect(paymentService.refund(refundInput(paymentId))).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'REFUND_IN_PROGRESS' }),
        });

        expect(refundCalls).toHaveLength(1);
        const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.status).toBe(PaymentStatus.COMPLETED);
        expect(payment.refundedAmount.toString()).toBe('100000');
        const refunds = await prisma.paymentTransaction.findMany({ where: { paymentId, type: 'REFUND' } });
        expect(refunds.map((r) => r.status)).toEqual(['PENDING']);
    });

    it('duyệt yêu cầu (#34) và #21 song song trên cùng payment ⇒ cổng gọi đúng 1 lần, bên thua 409', async () => {
        const { paymentId, orderIds } = await seedPaidGroup([60000, 40000]);
        const requestId = await cancelPaidOrder(orderIds[0]);

        const results = await Promise.allSettled([
            refundService.approve(ADMIN_ID, requestId, 'race', '127.0.0.1'),
            paymentService.refund(refundInput(paymentId)),
        ]);

        expect(refundCalls).toHaveLength(1);
        const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(rejected).toHaveLength(1);
        expect((rejected[0].reason as ConflictException).getResponse()).toEqual(
            expect.objectContaining({ code: 'REFUND_IN_PROGRESS' }),
        );
        const refunds = await prisma.paymentTransaction.findMany({ where: { paymentId, type: 'REFUND' } });
        expect(refunds.map((r) => r.status)).toEqual(['SUCCESS']);
        const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.refundedAmount.toString()).toBe(refunds[0].amount.toString());
    });

    it('huỷ đơn đã trả ⇒ duyệt gặp UNKNOWN (502, yêu cầu PENDING) ⇒ duyệt lại 409 không gọi cổng ⇒ chốt FAILED nhả ⇒ duyệt lại hoàn đúng totalPrice đơn đó', async () => {
        const { paymentId, orderIds } = await seedPaidGroup([60000, 40000]);
        const requestId = await cancelPaidOrder(orderIds[0]);
        nextResult = () => ({
            outcome: 'UNKNOWN',
            success: false,
            errorCode: 'HTTP_ERROR',
            errorMessage: 'socket hang up',
            rawResponse: {},
        });

        await expect(refundService.approve(ADMIN_ID, requestId, undefined, '127.0.0.1')).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'REFUND_OUTCOME_UNKNOWN' }),
        });
        expect((await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('PENDING');
        await expect(refundService.approve(ADMIN_ID, requestId, undefined, '127.0.0.1')).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'REFUND_IN_PROGRESS' }),
        });
        expect(refundCalls).toHaveLength(1);
        expect(refundCalls[0].amount.toString()).toBe('60000');
        expect(refundCalls[0].fullRefund).toBe(false);

        const pending = await prisma.paymentTransaction.findFirstOrThrow({
            where: { paymentId, type: 'REFUND', status: 'PENDING' },
        });
        expect(pending.rawRequest).toEqual(
            expect.objectContaining({ refundRequestId: requestId, targetOrderId: orderIds[0] }),
        );
        // Vừa gọi cổng xong: còn trong cửa sổ timeout refund ⇒ chưa cho chốt tay.
        await expect(
            paymentService.resolveRefundTransaction({
                paymentId,
                txnId: pending.id,
                result: 'FAILED',
                note: 'chốt sớm',
                adminUserId: ADMIN_ID,
            }),
        ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'REFUND_TXN_IN_FLIGHT' }) });
        await ageOut(pending.id);
        await paymentService.resolveRefundTransaction({
            paymentId,
            txnId: pending.id,
            result: 'FAILED',
            note: 'Merchant portal không có giao dịch hoàn',
            adminUserId: ADMIN_ID,
        });
        let payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.refundedAmount.toString()).toBe('0');
        expect((await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('PENDING');

        nextResult = () => ({ outcome: 'SUCCEEDED', success: true, providerRefundId: 'FAKE-2', rawResponse: {} });
        await refundService.approve(ADMIN_ID, requestId, undefined, '127.0.0.1');

        payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.status).toBe(PaymentStatus.COMPLETED);
        expect(payment.refundedAmount.toString()).toBe('60000');
        const req = await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } });
        expect(req.status).toBe('APPROVED');
        expect(req.refundedAmount?.toString()).toBe('60000');
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderIds[0] } })).status).toBe(
            OrderStatus.CANCELLED,
        );
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderIds[1] } })).status).toBe(OrderStatus.PAID);
    });

    it('chốt SUCCESS ⇒ yêu cầu APPROVED + outbox refund.approved, payment REFUNDED khi đủ tiền', async () => {
        const { paymentId, orderId } = await seedPaidGroup([100000]);
        const requestId = await cancelPaidOrder(orderId);
        nextResult = () => ({ outcome: 'UNKNOWN', success: false, errorCode: '94', rawResponse: {} });
        await expect(refundService.approve(ADMIN_ID, requestId, undefined, '127.0.0.1')).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'REFUND_OUTCOME_UNKNOWN' }),
        });
        const pending = await prisma.paymentTransaction.findFirstOrThrow({
            where: { paymentId, type: 'REFUND', status: 'PENDING' },
        });
        await ageOut(pending.id);

        const out = await paymentService.resolveRefundTransaction({
            paymentId,
            txnId: pending.id,
            result: 'SUCCESS',
            note: 'Thấy tiền hoàn trên merchant',
            adminUserId: ADMIN_ID,
        });

        expect(out).toEqual(expect.objectContaining({ result: 'SUCCESS', paymentStatus: PaymentStatus.REFUNDED }));
        const req = await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } });
        expect(req.status).toBe('APPROVED');
        expect(req.providerRefundId).toBeNull();
        const outbox = await prisma.outboxEvent.findFirst({
            where: { aggregateId: requestId, eventType: 'refund.approved' },
        });
        expect(outbox).not.toBeNull();
        await expect(
            paymentService.resolveRefundTransaction({
                paymentId,
                txnId: pending.id,
                result: 'FAILED',
                note: 'again',
                adminUserId: ADMIN_ID,
            }),
        ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'REFUND_TXN_NOT_PENDING' }) });
        expect(refundCalls).toHaveLength(1);
    });

    it('nhóm 2 đơn đã giao, đã hoàn đơn A ⇒ người mua vẫn mở yêu cầu cho đơn B; duyệt ⇒ hoàn đúng đơn B, payment REFUNDED', async () => {
        const { paymentId, orderIds } = await seedPaidGroup([60000, 40000]);
        await prisma.order.updateMany({
            where: { id: { in: orderIds } },
            data: { status: OrderStatus.DELIVERED, deliveredAt: new Date(Date.now() - 86_400_000) },
        });
        await paymentService.refund({
            ...refundInput(paymentId),
            allowFulfilledOrders: true,
            targetOrderId: orderIds[0],
        });

        const created = await refundService.create(BUYER_ID, orderIds[1], {
            reasonCode: 'OTHER',
            reasonText: 'Hàng giao sai size, shop không phản hồi',
        });
        await refundService.approve(ADMIN_ID, created.id, undefined, '127.0.0.1');

        expect(refundCalls.map((c) => c.amount.toString())).toEqual(['60000', '40000']);
        const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment.status).toBe(PaymentStatus.REFUNDED);
        expect(payment.refundedAmount.toString()).toBe('100000');
        const orders = await prisma.order.findMany({ where: { id: { in: orderIds } } });
        expect(orders.map((o) => o.status)).toEqual([OrderStatus.REFUNDED, OrderStatus.REFUNDED]);
        const refunds = await prisma.paymentTransaction.findMany({
            where: { paymentId, type: 'REFUND' },
            orderBy: { createdAt: 'asc' },
        });
        expect(refunds.map((r) => [r.status, (r.rawRequest as { targetOrderId?: string }).targetOrderId])).toEqual([
            ['SUCCESS', orderIds[0]],
            ['SUCCESS', orderIds[1]],
        ]);
    });
});
