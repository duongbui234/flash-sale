import {
    BadGatewayException,
    Injectable,
    Logger,
    NotFoundException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import {
    OrderStatus,
    Payment,
    PaymentProvider as PaymentProviderEnum,
    PaymentStatus,
    Prisma,
    RefundRequestStatus,
} from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

import { PaymentRepository, AdminPaymentFilter } from './payment.repository';
import { PaymentConfig } from './payment.config';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import { PaymentProviderInfoDto } from './dto/payment-provider-info.dto';
import {
    IPaymentProvider,
    RefundRequest,
    RefundResult,
    WebhookVerificationResult,
} from './providers/payment-provider.interface';
import { PaymentMetrics } from './payment.metrics';
import { AuditService } from 'src/core/audit/audit.service';
import { OrderService } from '@modules/order/order.service';
import { canTransition } from '@modules/order/order-state-machine';
import { ORDER_PENDING_HOLD_MS } from '@modules/order/constants/order-hold';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { REFUND_ROUTING_KEYS } from '@modules/refund/constants/refund-events';
import { VoucherService } from '@modules/voucher/voucher.service';

import { ConcurrentModificationException } from './exceptions/concurrent-modification.exception';
import { IdempotentReplayException } from './exceptions/idempotent-replay.exception';
import { RefundFailedException } from './exceptions/refund-failed.exception';
import { WEBHOOK_RESPONSE } from './payment.constants';

import { PaymentConfirmedEvent } from './events/payment-confirmed.event';
import { PaymentFailedEvent } from './events/payment-failed.event';
import { PaymentExpiredEvent } from './events/payment-expired.event';
import { PaymentRefundedEvent } from './events/payment-refunded.event';

export interface CreatePaymentInput {
    userId: string;
    dto: {
        groupId: string;
        provider: 'VNPAY' | 'MOCK' | 'MOMO';
        returnUrl: string;
        locale?: 'vn' | 'en';
    };
    idempotencyKey: string;
    clientIp: string;
    userAgent?: string;
}

export interface CreatePaymentOutput {
    paymentId: string;
    paymentUrl: string;
    amount: Prisma.Decimal;
    currencyCode: string;
    provider: PaymentProviderEnum;
    expiredAt: Date;
}

export interface RefundPaymentInput {
    paymentId: string;
    adminUserId: string;
    reason: string;
    clientIp: string;
    /**
     * Default false keeps the legacy admin override behavior: full refund is
     * blocked after shipping. RefundRequest workflow sets true for approved
     * post-delivery return/refund cases.
     */
    allowFulfilledOrders?: boolean;
    /**
     * Đơn đích: hoàn đúng `totalPrice` của đơn này, cộng dồn trên payment (spec SP4b §5.4).
     * Không có ⇒ hoàn phần còn lại (hay phần needsRefund, §5.2).
     */
    targetOrderId?: string;
    /** Yêu cầu hoàn đi kèm (#34, huỷ đơn đã trả) — ghi vào `raw_request` của giao dịch REFUND. */
    refundRequestId?: string;
}

/** Biên an toàn sau timeout refund lớn nhất trước khi cho chốt tay một REFUND PENDING (spec SP4b §5.3). */
const REFUND_RESOLVE_GRACE_MS = 30_000;

@Injectable()
export class PaymentService {
    private readonly logger = new Logger(PaymentService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly repo: PaymentRepository,
        private readonly registry: PaymentProviderRegistry,
        private readonly orderService: OrderService,
        private readonly outboxWriter: OutboxWriterService,
        private readonly config: PaymentConfig,
        private readonly eventBus: EventBus,
        private readonly voucherService: VoucherService,
        private readonly metrics: PaymentMetrics,
        private readonly auditService: AuditService,
    ) {}

    // ═══════════════════════════════════════════════════════════════
    // createPayment — Split-tx pattern: tránh long-running transaction
    // ═══════════════════════════════════════════════════════════════

    async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
        const { userId, dto, clientIp, userAgent, idempotencyKey } = input;

        // [B] Validate orders trong group
        const orders = await this.prisma.order.findMany({
            where: { groupId: dto.groupId, userId },
            select: {
                id: true,
                status: true,
                totalPrice: true,
                currencyCode: true,
                orderNumber: true,
                version: true,
                shopId: true,
                createdAt: true,
            },
        });

        if (orders.length === 0) {
            throw new NotFoundException({
                code: 'GROUP_NOT_FOUND',
                message: `Không tìm thấy orders cho groupId="${dto.groupId}"`,
            });
        }

        const nonPending = orders.filter((o) => o.status !== 'PENDING');
        if (nonPending.length > 0) {
            throw new ConflictException({
                code: 'ORDERS_NOT_PENDING',
                message: `${nonPending.length}/${orders.length} orders đã thay đổi trạng thái`,
            });
        }

        const currencies = new Set(orders.map((o) => o.currencyCode));
        if (currencies.size > 1) {
            throw new BadRequestException({
                code: 'MIXED_CURRENCY',
                message: 'Orders trong cùng group phải cùng currency',
                currencies: [...currencies],
            });
        }

        // [C] Provider guard at service layer
        if (dto.provider === 'MOCK' && process.env.NODE_ENV === 'production') {
            throw new ForbiddenException({
                code: 'MOCK_NOT_ALLOWED',
                message: 'Mock provider không khả dụng ở production',
            });
        }

        // [C.2] Hạn thanh toán không vượt hạn đơn (spec SP4b §5.2). Hạn đơn = createdAt + 15'30",
        // cùng hằng với cron order-expiry. Nhóm có đơn đã tới hạn thì không mở thanh toán nữa.
        const now = Date.now();
        const orderDeadlineMs = Math.min(...orders.map((o) => o.createdAt.getTime() + ORDER_PENDING_HOLD_MS));
        if (orderDeadlineMs <= now) {
            throw new ConflictException({
                code: 'PAYMENT_ORDER_EXPIRED',
                message: 'Đơn trong nhóm đã quá hạn thanh toán',
            });
        }

        // [D] DB-level idempotent check — replay existing PENDING
        const existing = await this.repo.findPendingByGroupId(dto.groupId);
        if (existing) {
            this.logger.log(`Replay PENDING payment: paymentId=${existing.id} groupId=${dto.groupId}`);
            const refreshed = await this.registry.get(existing.provider).createPayment({
                paymentId: existing.id,
                amount: existing.amount,
                currencyCode: existing.currencyCode as 'VND' | 'USD',
                orderDescription: this.buildOrderDescription(orders),
                clientIpAddress: clientIp,
                returnUrl: ((existing.metadata as Record<string, unknown>)?.returnUrl as string) ?? dto.returnUrl,
                locale: dto.locale,
                // URL dựng lại giữ hạn đã lưu, không lấy hạn mới. min() kẹp cả payment tạo trước bản sửa.
                expiresAt: new Date(Math.min(existing.expiredAt.getTime(), orderDeadlineMs)),
                // vnp_CreateDate giữ ngày tạo payment để lúc hoàn gửi lại đúng ngày gốc (spec SP4b §5.3).
                createdAt: existing.createdAt,
            });
            return {
                paymentId: existing.id,
                paymentUrl: refreshed.paymentUrl,
                amount: existing.amount,
                currencyCode: existing.currencyCode,
                provider: existing.provider,
                expiredAt: existing.expiredAt,
            };
        }

        // [E] Calc total từ Orders (server is source of truth)
        const totalAmount = orders.reduce(
            (sum, o) => sum.plus(new Prisma.Decimal(o.totalPrice)),
            new Prisma.Decimal(0),
        );
        const currencyCode = orders[0].currencyCode;

        // [F] Tx 1 — INSERT Payment (chưa có providerTxnId)
        const payment = await this.prisma.payment.create({
            data: {
                groupId: dto.groupId,
                userId,
                amount: totalAmount,
                currencyCode,
                provider: dto.provider,
                status: PaymentStatus.PENDING,
                expiredAt: new Date(Math.min(now + this.config.timeoutMs, orderDeadlineMs)),
                metadata: {
                    returnUrl: dto.returnUrl,
                    locale: dto.locale,
                    clientIp,
                    userAgent,
                    idempotencyKey,
                },
            },
        });

        // [G] Provider call OUTSIDE tx (slow)
        let providerResult;
        try {
            providerResult = await this.registry.get(dto.provider).createPayment({
                paymentId: payment.id,
                amount: totalAmount,
                currencyCode: currencyCode as 'VND' | 'USD',
                orderDescription: this.buildOrderDescription(orders),
                clientIpAddress: clientIp,
                returnUrl: dto.returnUrl,
                locale: dto.locale,
                expiresAt: payment.expiredAt,
                createdAt: payment.createdAt,
            });
        } catch (err) {
            const error = err as Error;
            this.logger.error(`Provider createPayment failed: ${error.message}`, error.stack);
            await this.prisma.payment.updateMany({
                where: { id: payment.id, status: PaymentStatus.PENDING },
                data: {
                    status: PaymentStatus.FAILED,
                    failedAt: new Date(),
                    failureCode: 'PROVIDER_ERROR',
                },
            });
            throw new ServiceUnavailableException({
                code: 'PROVIDER_UNAVAILABLE',
                message: 'Provider tạm thời không khả dụng, vui lòng thử lại',
            });
        }

        // [H] Tx 2 — UPDATE providerTxnId + INSERT PaymentTransaction(CHARGE)
        await this.prisma.$transaction(async (tx) => {
            if (providerResult.providerTxnId) {
                await tx.payment.update({
                    where: { id: payment.id },
                    data: { providerTxnId: providerResult.providerTxnId },
                });
            }
            await tx.paymentTransaction.create({
                data: {
                    paymentId: payment.id,
                    type: 'CHARGE',
                    status: 'SUCCESS',
                    amount: totalAmount,
                    providerRef: providerResult.providerTxnId,
                    rawRequest: {
                        groupId: dto.groupId,
                        provider: dto.provider,
                        returnUrl: dto.returnUrl,
                    },
                    rawResponse: {
                        paymentUrl: providerResult.paymentUrl,
                        providerTxnId: providerResult.providerTxnId,
                    },
                },
            });
        });

        return {
            paymentId: payment.id,
            paymentUrl: providerResult.paymentUrl,
            amount: totalAmount,
            currencyCode,
            provider: payment.provider,
            expiredAt: payment.expiredAt,
        };
    }

    // ═══════════════════════════════════════════════════════════════
    // handleWebhook — 3-layer idempotent webhook processing
    // ═══════════════════════════════════════════════════════════════

    async handleWebhook(
        providerName: PaymentProviderEnum | 'VNPAY' | 'MOCK',
        payload: Record<string, string>,
    ): Promise<{ rspCode: string; message: string }> {
        const provider = this.registry.get(providerName);
        const v = provider.verifyWebhook(payload);

        if (!v.isValid) {
            this.logger.error(`Invalid webhook signature from ${providerName}`, {
                paymentId: v.paymentId,
            });
            return WEBHOOK_RESPONSE.INVALID_SIGNATURE;
        }

        const payment = await this.repo.findById(v.paymentId);
        if (!payment) {
            this.logger.warn(`Webhook for non-existent payment: ${v.paymentId}`);
            return WEBHOOK_RESPONSE.PAYMENT_NOT_FOUND;
        }

        // LAYER 1 idempotency — status check
        if (payment.status !== PaymentStatus.PENDING) {
            this.logger.log(`Webhook for already-processed payment: ${payment.id} status=${payment.status}`);
            // Special: app cancelled but provider charged → ghi lại tiền đã thu, gắn needsRefund
            if ((payment.status === PaymentStatus.FAILED || payment.status === PaymentStatus.EXPIRED) && v.isSuccess) {
                return this.recordLateSuccessOnClosedPayment(providerName, payment, v);
            }
            return WEBHOOK_RESPONSE.ALREADY_PROCESSED;
        }

        if (!v.amount.equals(payment.amount)) {
            this.logger.error(`Amount mismatch: expected=${payment.amount.toString()} got=${v.amount.toString()}`, {
                paymentId: payment.id,
            });
            return WEBHOOK_RESPONSE.AMOUNT_MISMATCH;
        }

        const orders = await this.prisma.order.findMany({
            where: { groupId: payment.groupId },
            select: {
                id: true,
                status: true,
                version: true,
                shopId: true,
                items: { select: { skuId: true, quantity: true } },
            },
        });

        if (orders.length === 0) {
            this.logger.error('PAYMENT_FOR_EMPTY_GROUP', {
                paymentId: payment.id,
                groupId: payment.groupId,
            });
            await this.prisma.payment.updateMany({
                where: { id: payment.id, status: PaymentStatus.PENDING },
                data: {
                    status: PaymentStatus.FAILED,
                    failedAt: new Date(),
                    failureCode: 'NO_ORDERS_FOUND',
                },
            });
            return WEBHOOK_RESPONSE.INTERNAL_ERROR;
        }

        // Thu tiền thành công mà có đơn đã rời PENDING (vd. bị huỷ do hết hạn): payment vẫn
        // COMPLETED như cũ, đơn giữ nguyên, gắn needsRefund để admin hoàn tay (spec SP4b §5.2).
        const needsRefund = v.isSuccess && orders.some((o) => o.status !== 'PENDING');

        try {
            await this.prisma.$transaction(
                async (tx) => {
                    // LAYER 2 idempotency — INSERT PaymentTransaction with UNIQUE providerRef
                    await this.insertWebhookTransaction(tx, payment.id, v);

                    // LAYER 3 — UPDATE Payment với optimistic lock
                    const newStatus: PaymentStatus = v.isSuccess ? PaymentStatus.COMPLETED : PaymentStatus.FAILED;
                    const update = await tx.payment.updateMany({
                        where: {
                            id: payment.id,
                            status: PaymentStatus.PENDING,
                            version: payment.version,
                        },
                        data: {
                            status: newStatus,
                            providerTxnId: v.providerTxnId,
                            paidAt: v.isSuccess ? new Date() : undefined,
                            failedAt: !v.isSuccess ? new Date() : undefined,
                            failureCode: !v.isSuccess ? v.responseCode : undefined,
                            ...(needsRefund ? { metadata: this.withNeedsRefund(payment.metadata) } : {}),
                            version: { increment: 1 },
                        },
                    });
                    if (update.count === 0) {
                        throw new ConcurrentModificationException(
                            `Payment ${payment.id} updated concurrently (race với cron expire?)`,
                        );
                    }

                    // [F.3] Direct call OrderService.transition for each order
                    const targetOrderStatus = v.isSuccess ? 'PAID' : 'CANCELLED';
                    const reason = v.isSuccess
                        ? `Payment confirmed via ${providerName} webhook`
                        : `Payment failed: code=${v.responseCode}`;

                    for (const order of orders) {
                        if (order.status !== 'PENDING') continue;

                        await this.orderService.transition({
                            orderId: order.id,
                            toStatus: targetOrderStatus,
                            changedBy: 'PAYMENT_WEBHOOK',
                            reason,
                            metadata: {
                                paymentId: payment.id,
                                providerName: String(providerName),
                                providerTxnId: v.providerTxnId,
                                responseCode: v.responseCode,
                            },
                            tx,
                        });
                    }
                },
                { isolationLevel: 'ReadCommitted', timeout: 10000 },
            );
        } catch (error) {
            if (error instanceof IdempotentReplayException) {
                this.logger.log(`Idempotent replay handled: ${error.message}`);
                return WEBHOOK_RESPONSE.ALREADY_PROCESSED;
            }
            if (error instanceof ConcurrentModificationException) {
                // Thua cron payment-expiry giữa chừng mà cổng đã thu tiền: đi đường IPN trễ (spec SP4b §5.2),
                // nếu không "02" khiến cổng ngừng gửi và tiền đã thu không còn dấu vết để hoàn.
                if (v.isSuccess) {
                    const fresh = await this.repo.findById(payment.id);
                    if (fresh && (fresh.status === PaymentStatus.EXPIRED || fresh.status === PaymentStatus.FAILED)) {
                        return this.recordLateSuccessOnClosedPayment(providerName, fresh, v);
                    }
                }
                this.logger.warn(`Concurrent modification — payment likely expired: ${payment.id}`);
                return WEBHOOK_RESPONSE.PAYMENT_EXPIRED;
            }
            throw error; // 500, provider retry
        }

        if (needsRefund) {
            this.reportLateSuccess(providerName, payment.id, v, 'order_not_pending');
        }

        // Emit domain event AFTER commit
        if (v.isSuccess) {
            this.eventBus.publish(
                new PaymentConfirmedEvent({
                    paymentId: payment.id,
                    groupId: payment.groupId,
                    userId: payment.userId,
                    amount: payment.amount,
                    currencyCode: payment.currencyCode,
                    provider: String(providerName),
                    providerTxnId: v.providerTxnId,
                    paidAt: new Date(),
                    occurredAt: new Date(),
                }),
            );
        } else {
            this.eventBus.publish(
                new PaymentFailedEvent({
                    paymentId: payment.id,
                    groupId: payment.groupId,
                    userId: payment.userId,
                    amount: payment.amount,
                    provider: String(providerName),
                    providerTxnId: v.providerTxnId || null,
                    responseCode: v.responseCode,
                    failedAt: new Date(),
                    occurredAt: new Date(),
                }),
            );
        }

        return WEBHOOK_RESPONSE.SUCCESS;
    }

    // ═══════════════════════════════════════════════════════════════
    // refund — giành quyền trước khi gọi cổng, hoàn từng đơn cộng dồn (spec SP4b §5.2-§5.4)
    // ═══════════════════════════════════════════════════════════════

    async refund(input: RefundPaymentInput): Promise<{
        success: boolean;
        refundTransactionId: string;
        providerRefundId: string | null;
        amount: string;
        refundedAt: string;
    }> {
        const payment = await this.repo.findById(input.paymentId);
        if (!payment) throw new NotFoundException(`Payment ${input.paymentId} not found`);

        // COMPLETED như cũ; EXPIRED/FAILED chỉ khi cổng đã thu tiền trễ (metadata.needsRefund, spec SP4b §5.2).
        const needsRefund = this.hasNeedsRefund(payment.metadata);
        const closedWithLateCharge =
            needsRefund && (payment.status === PaymentStatus.EXPIRED || payment.status === PaymentStatus.FAILED);
        if (payment.status !== PaymentStatus.COMPLETED && !closedWithLateCharge) {
            throw new BadRequestException({
                code: 'CANNOT_REFUND',
                message: `Cannot refund payment with status=${payment.status}`,
            });
        }

        // Một lượt hoàn đang chờ kết quả (hay kết quả không rõ) ⇒ chặn mọi lượt mới, không gọi cổng.
        const inFlight = await this.prisma.paymentTransaction.findFirst({
            where: { paymentId: payment.id, type: 'REFUND', status: 'PENDING' },
            select: { id: true },
        });
        if (inFlight) throw this.refundInProgress(payment.id);

        // Payment EXPIRED/FAILED không ghi providerTxnId lúc IPN trễ: lấy mã giao dịch từ dòng WEBHOOK SUCCESS.
        const providerTxnId = closedWithLateCharge
            ? await this.findLateChargeProviderRef(payment.id)
            : payment.providerTxnId;
        if (!providerTxnId) {
            throw new BadRequestException('Missing providerTxnId — cannot trigger refund');
        }

        const orders = await this.prisma.order.findMany({
            where: { groupId: payment.groupId },
            select: { id: true, status: true, version: true, totalPrice: true },
        });
        const priorRefunds = await this.prisma.paymentTransaction.findMany({
            where: { paymentId: payment.id, type: 'REFUND', status: { in: ['SUCCESS', 'PENDING'] } },
            select: { rawRequest: true },
        });

        // Không đơn đích + needsRefund: chỉ hoàn tiền đã thu cho các đơn không giao (quyết định controller Task 12).
        const needsRefundScope = needsRefund && !input.targetOrderId;

        // Legacy admin override rejects shipped/delivered groups. RefundRequest
        // workflow explicitly opts into fulfilled-order refund after validation.
        // Hoàn phần needsRefund không đụng đơn đã giao nên không cần chặn.
        const shipped = orders.filter((o) => ['SHIPPED', 'DELIVERED', 'COMPLETED'].includes(o.status));
        if (shipped.length > 0 && !input.allowFulfilledOrders && !needsRefundScope) {
            throw new BadRequestException({
                code: 'CANNOT_FULL_REFUND',
                message: `${shipped.length} orders đã ship — cần Return Flow (Phase 12)`,
                shippedOrderIds: shipped.map((o) => o.id),
            });
        }

        let amount: Prisma.Decimal;
        // Lượt hoàn phần needsRefund ghi các đơn CANCELLED nó hoàn, để #34 sau đó không hoàn lại các đơn này.
        let coveredOrderIds: string[] = [];
        if (input.targetOrderId) {
            const target = orders.find((o) => o.id === input.targetOrderId);
            if (!target) {
                throw new BadRequestException({
                    code: 'REFUND_TARGET_ORDER_NOT_FOUND',
                    message: 'Target order không thuộc payment group',
                });
            }
            // Đơn CANCELLED có tiền (huỷ đơn đã trả, IPN trễ) được hoàn theo spec SP4b §5.3/§5.5.
            if (
                input.allowFulfilledOrders &&
                !([OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.CANCELLED] as OrderStatus[]).includes(
                    target.status,
                )
            ) {
                throw new BadRequestException({
                    code: 'REFUND_TARGET_ORDER_NOT_FULFILLED',
                    message: `Target order status=${target.status} không đủ điều kiện refund workflow`,
                });
            }
            // Đã hoàn qua đơn đích, hay nằm trong một lượt hoàn phần needsRefund (coveredOrderIds).
            if (priorRefunds.some((r) => this.refundCoversOrder(r.rawRequest, target.id))) {
                throw new BadRequestException({ code: 'ALREADY_REFUNDED', message: 'Đơn này đã được hoàn tiền' });
            }
            amount = new Prisma.Decimal(target.totalPrice);
        } else if (needsRefundScope && payment.status === PaymentStatus.COMPLETED) {
            const owed = await this.cancelledOrdersOwed(this.prisma, orders, priorRefunds);
            coveredOrderIds = owed.map((o) => o.id);
            amount = owed.reduce((sum, o) => sum.plus(o.totalPrice), new Prisma.Decimal(0));
        } else {
            if (needsRefundScope) {
                coveredOrderIds = orders.filter((o) => o.status === OrderStatus.CANCELLED).map((o) => o.id);
            }
            amount = payment.amount.minus(payment.refundedAmount);
        }

        if (amount.lte(0)) {
            throw new BadRequestException({ code: 'ALREADY_REFUNDED', message: 'Payment không còn tiền để hoàn' });
        }
        if (payment.refundedAmount.plus(amount).gt(payment.amount)) {
            throw new BadRequestException({
                code: 'REFUND_AMOUNT_EXCEEDED',
                message: `Số hoàn ${amount.toString()} vượt phần còn lại ${payment.amount.minus(payment.refundedAmount).toString()}`,
            });
        }
        // Đơn nào không chuyển sang REFUNDED được (vd. PROCESSING) ⇒ từ chối trước khi giữ tiền và gọi cổng,
        // nếu không cổng hoàn xong mà ghi nhận hỏng, REFUND kẹt PENDING.
        const notRefundable = this.ordersMovedByRefund(orders, input.targetOrderId, needsRefundScope).filter(
            (o) => !canTransition(o.status, OrderStatus.REFUNDED),
        );
        if (notRefundable.length > 0) {
            throw new BadRequestException({
                code: 'REFUND_ORDER_NOT_REFUNDABLE',
                message: `${notRefundable.length} đơn không chuyển sang REFUNDED được (${notRefundable.map((o) => o.status).join(', ')}) — không thể hoàn tiền`,
                orderIds: notRefundable.map((o) => o.id),
            });
        }
        const fullRefund = payment.refundedAmount.equals(0) && amount.equals(payment.amount);

        // Tra cổng trước khi giữ tiền: provider không đăng ký ⇒ lỗi registry ngay, chưa có REFUND PENDING
        // hay số giữ nào phải nhả (spec SP4b §5.3 "request chưa gửi").
        const provider = this.registry.get(payment.provider);

        // Tx 1 — giành quyền: CAS theo version + trạng thái, cộng trước số định hoàn, ghi REFUND PENDING.
        const refundTxn = await this.prisma.$transaction(
            async (tx) => {
                const pending = await tx.paymentTransaction.findFirst({
                    where: { paymentId: payment.id, type: 'REFUND', status: 'PENDING' },
                    select: { id: true },
                });
                if (pending) throw this.refundInProgress(payment.id);

                const claim = await tx.payment.updateMany({
                    where: { id: payment.id, version: payment.version, status: payment.status },
                    data: { refundedAmount: { increment: amount }, version: { increment: 1 } },
                });
                // Thua CAS = lượt khác vừa giành quyền (hay vừa đổi payment) ⇒ 409, không gọi cổng.
                if (claim.count === 0) throw this.refundInProgress(payment.id);

                return tx.paymentTransaction.create({
                    data: {
                        paymentId: payment.id,
                        type: 'REFUND',
                        status: 'PENDING',
                        amount,
                        rawRequest: {
                            reason: input.reason,
                            initiatedBy: input.adminUserId,
                            amount: amount.toString(),
                            ...(input.targetOrderId ? { targetOrderId: input.targetOrderId } : {}),
                            ...(input.refundRequestId ? { refundRequestId: input.refundRequestId } : {}),
                            ...(needsRefundScope ? { needsRefund: true, coveredOrderIds } : {}),
                        },
                    },
                });
            },
            { isolationLevel: 'ReadCommitted', timeout: 10000 },
        );

        // Provider refund call OUTSIDE tx (slow API, 5-30s)
        const result = await this.sendProviderRefund(provider, payment, refundTxn.id, {
            paymentId: payment.id,
            providerTxnId,
            amount,
            fullRefund,
            reason: input.reason,
            clientIpAddress: input.clientIp,
            initiatedBy: input.adminUserId,
        });

        const providerFields = {
            providerRef: result.providerRefundId,
            providerCode: result.errorCode,
            rawResponse: result.rawResponse as Prisma.InputJsonValue,
            errorMessage: result.errorMessage,
        };

        if (result.outcome === 'UNKNOWN') {
            // Giữ PENDING và số đã giữ; chỉ ghi lại câu trả lời để admin đối chiếu (QĐ4b-12).
            await this.prisma.paymentTransaction.updateMany({
                where: { id: refundTxn.id, status: 'PENDING' },
                data: providerFields,
            });
            this.logger.error(
                'REFUND_OUTCOME_UNKNOWN — refund kept PENDING, resolve manually after checking provider',
                {
                    paymentId: payment.id,
                    refundTxnId: refundTxn.id,
                    provider: String(payment.provider),
                    amount: amount.toString(),
                    errorCode: result.errorCode,
                },
            );
            this.metrics.refundUnknownOutcome.inc({ provider: String(payment.provider) });
            throw new BadGatewayException({
                code: 'REFUND_OUTCOME_UNKNOWN',
                message: 'Cổng hoàn tiền không trả kết quả rõ ràng — giao dịch hoàn giữ PENDING, cần chốt tay',
                refundTransactionId: refundTxn.id,
            });
        }

        if (result.outcome === 'DECLINED') {
            await this.prisma.$transaction(
                (tx) => this.applyRefundDeclined(tx, payment.id, refundTxn.id, amount, providerFields),
                { isolationLevel: 'ReadCommitted', timeout: 10000 },
            );
            throw new RefundFailedException(result.errorMessage ?? 'Provider refund failed', result.errorCode);
        }

        try {
            await this.prisma.$transaction(
                (tx) =>
                    this.applyRefundSucceeded(tx, {
                        paymentId: payment.id,
                        refundTxnId: refundTxn.id,
                        amount,
                        targetOrderId: input.targetOrderId,
                        needsRefundScope,
                        changedBy: input.adminUserId,
                        reason: input.reason,
                        txnFields: providerFields,
                    }),
                { isolationLevel: 'ReadCommitted', timeout: 10000 },
            );
        } catch (error) {
            // Cổng đã hoàn tiền mà không ghi nhận được (đã chốt tay trước, CAS thua...): cần người kiểm.
            this.logger.error('REFUND_SETTLE_FAILED — provider refunded but local settlement failed', {
                paymentId: payment.id,
                refundTxnId: refundTxn.id,
                providerRefundId: result.providerRefundId,
                amount: amount.toString(),
                error: (error as Error).message,
            });
            throw error;
        }

        // Emit event AFTER commit
        this.publishRefunded(payment, {
            amount,
            reason: input.reason,
            refundedBy: input.adminUserId,
            refundTxnId: refundTxn.id,
            providerRefundId: result.providerRefundId ?? null,
        });

        return {
            success: true,
            refundTransactionId: refundTxn.id,
            providerRefundId: result.providerRefundId ?? null,
            amount: amount.toString(),
            refundedAt: new Date().toISOString(),
        };
    }

    /**
     * Gọi cổng hoàn tiền. Ngày gốc đọc trước khi gửi: đọc hỏng thì request chưa gửi ⇒ DECLINED (nhả số đã giữ),
     * không phải UNKNOWN. Provider ném lỗi (trái hợp đồng) sau khi đã gửi ⇒ UNKNOWN.
     */
    private async sendProviderRefund(
        provider: IPaymentProvider,
        payment: Payment,
        refundTxnId: string,
        request: Omit<RefundRequest, 'originalCreatedAt'>,
    ): Promise<RefundResult> {
        let originalCreatedAt: Date;
        try {
            originalCreatedAt = await this.originalPaymentDate(payment);
        } catch (error) {
            const err = error as Error;
            this.logger.warn(`Refund not sent, original payment date unavailable: ${err.message}`, {
                paymentId: payment.id,
                refundTxnId,
            });
            return {
                outcome: 'DECLINED',
                success: false,
                errorCode: 'REFUND_NOT_SENT',
                errorMessage: `Không đọc được ngày thanh toán gốc, chưa gửi yêu cầu hoàn: ${err.message}`,
                rawResponse: { error: err.message },
            };
        }
        try {
            return await provider.refund({ ...request, originalCreatedAt });
        } catch (error) {
            const err = error as Error;
            return {
                outcome: 'UNKNOWN',
                success: false,
                errorCode: 'PROVIDER_THREW',
                errorMessage: err.message,
                rawResponse: { error: err.message },
            };
        }
    }

    /**
     * Admin chốt tay một REFUND đang PENDING sau khi xác minh trên trang merchant (spec SP4b §5.3). Không gọi cổng.
     * SUCCESS ⇒ như nhánh thành công của refund (và yêu cầu hoàn liên kết sang APPROVED, outbox `refund.approved`);
     * FAILED ⇒ như nhánh từ chối (nhả số đã giữ), yêu cầu hoàn liên kết giữ PENDING để duyệt lại.
     */
    async resolveRefundTransaction(input: {
        paymentId: string;
        txnId: string;
        result: 'SUCCESS' | 'FAILED';
        note: string;
        adminUserId: string;
    }): Promise<{
        refundTransactionId: string;
        result: 'SUCCESS' | 'FAILED';
        amount: string;
        paymentStatus: PaymentStatus;
        refundRequestId: string | null;
    }> {
        const payment = await this.repo.findById(input.paymentId);
        if (!payment) throw new NotFoundException(`Payment ${input.paymentId} not found`);

        const txn = await this.prisma.paymentTransaction.findFirst({
            where: { id: input.txnId, paymentId: input.paymentId, type: 'REFUND' },
        });
        if (!txn) {
            throw new NotFoundException({
                code: 'REFUND_TXN_NOT_FOUND',
                message: `Refund transaction ${input.txnId} not found`,
            });
        }
        if (txn.status !== 'PENDING') throw this.refundTxnNotPending(txn.id, txn.status);

        // Lượt gọi cổng của REFUND này có thể còn chạy: chưa cho chốt tay đến hết timeout refund lớn nhất + 30 s.
        const resolvableAt = txn.createdAt.getTime() + this.registry.maxRefundTimeoutMs() + REFUND_RESOLVE_GRACE_MS;
        if (Date.now() < resolvableAt) {
            throw new ConflictException({
                code: 'REFUND_TXN_IN_FLIGHT',
                message: `Giao dịch hoàn ${txn.id} có thể còn đang gọi cổng — chỉ chốt tay được từ ${new Date(resolvableAt).toISOString()}`,
                resolvableAt: new Date(resolvableAt).toISOString(),
            });
        }

        const raw = this.asJsonObject(txn.rawRequest);
        const targetOrderId = typeof raw.targetOrderId === 'string' ? raw.targetOrderId : undefined;
        const refundRequestId = typeof raw.refundRequestId === 'string' ? raw.refundRequestId : null;
        const reason = typeof raw.reason === 'string' ? raw.reason : input.note;
        const resolution = {
            result: input.result,
            note: input.note,
            resolvedBy: input.adminUserId,
            resolvedAt: new Date().toISOString(),
        };
        const txnFields = {
            rawResponse: { ...this.asJsonObject(txn.rawResponse), resolution } as Prisma.InputJsonValue,
            ...(input.result === 'FAILED' ? { errorMessage: `Admin chốt FAILED: ${input.note}` } : {}),
        };

        let approvedRequestId: string | null = null;
        await this.prisma.$transaction(
            async (tx) => {
                if (input.result === 'FAILED') {
                    await this.applyRefundDeclined(tx, payment.id, txn.id, txn.amount, txnFields);
                    return;
                }
                await this.applyRefundSucceeded(tx, {
                    paymentId: payment.id,
                    refundTxnId: txn.id,
                    amount: txn.amount,
                    targetOrderId,
                    needsRefundScope: raw.needsRefund === true,
                    changedBy: input.adminUserId,
                    reason,
                    txnFields,
                });
                if (refundRequestId) {
                    const approved = await tx.refundRequest.updateMany({
                        where: { id: refundRequestId, status: RefundRequestStatus.PENDING },
                        data: {
                            status: RefundRequestStatus.APPROVED,
                            adminUserId: input.adminUserId,
                            adminNote: input.note,
                            paymentId: payment.id,
                            refundedAmount: txn.amount,
                            providerRefundId: null,
                            processedAt: new Date(),
                        },
                    });
                    if (approved.count > 0) {
                        approvedRequestId = refundRequestId;
                        const req = await tx.refundRequest.findUniqueOrThrow({ where: { id: refundRequestId } });
                        await this.outboxWriter.writeEvent(tx, {
                            aggregateType: OUTBOX_AGGREGATE_TYPES.REFUND_REQUEST,
                            aggregateId: refundRequestId,
                            eventType: REFUND_ROUTING_KEYS.APPROVED,
                            payload: {
                                refundRequestId,
                                orderId: req.orderId,
                                buyerId: req.userId,
                                paymentId: payment.id,
                                amount: txn.amount.toString(),
                            },
                        });
                    }
                }
            },
            { isolationLevel: 'ReadCommitted', timeout: 10000 },
        );

        if (input.result === 'SUCCESS') {
            this.publishRefunded(payment, {
                amount: txn.amount,
                reason,
                refundedBy: input.adminUserId,
                refundTxnId: txn.id,
                providerRefundId: null,
            });
        }
        // Yêu cầu hoàn được duyệt qua route chốt tay: cùng dòng audit như #34.
        if (approvedRequestId) {
            this.auditService.log({
                userId: input.adminUserId,
                action: 'refund.approved',
                entityType: 'RefundRequest',
                entityId: approvedRequestId,
                oldValue: { status: RefundRequestStatus.PENDING },
                newValue: { status: RefundRequestStatus.APPROVED, amount: txn.amount.toString() },
            });
        }

        const fresh = await this.repo.findById(payment.id);
        return {
            refundTransactionId: txn.id,
            result: input.result,
            amount: txn.amount.toString(),
            paymentStatus: fresh?.status ?? payment.status,
            refundRequestId,
        };
    }

    /**
     * Nhánh thành công: REFUND SUCCESS; đơn đích (hay các đơn PAID/PROCESSING khi hoàn phần còn lại) sang REFUNDED,
     * đơn CANCELLED giữ nguyên; payment REFUNDED + nhả voucher khi refunded_amount = amount; gỡ needsRefund khi đã
     * hoàn đủ phần cần hoàn.
     */
    private async applyRefundSucceeded(
        tx: Prisma.TransactionClient,
        p: {
            paymentId: string;
            refundTxnId: string;
            amount: Prisma.Decimal;
            targetOrderId?: string;
            needsRefundScope: boolean;
            changedBy: string;
            reason: string;
            txnFields: Prisma.PaymentTransactionUpdateManyMutationInput;
        },
    ): Promise<void> {
        const settled = await tx.paymentTransaction.updateMany({
            where: { id: p.refundTxnId, status: 'PENDING' },
            data: { ...p.txnFields, status: 'SUCCESS' },
        });
        if (settled.count === 0) throw this.refundTxnNotPending(p.refundTxnId, 'not PENDING');

        const payment = await tx.payment.findUniqueOrThrow({ where: { id: p.paymentId } });

        const orders = await tx.order.findMany({
            where: { groupId: payment.groupId },
            select: { id: true, status: true, version: true, totalPrice: true },
        });
        for (const order of this.ordersMovedByRefund(orders, p.targetOrderId, p.needsRefundScope)) {
            await this.orderService.transition({
                orderId: order.id,
                toStatus: 'REFUNDED',
                changedBy: p.changedBy,
                reason: `Refund: ${p.reason}`,
                metadata: {
                    paymentId: payment.id,
                    refundTxnId: p.refundTxnId,
                    refundAmount: p.amount.toString(),
                },
                tx,
            });
        }

        const fullyRefunded = payment.refundedAmount.gte(payment.amount);
        let clearNeedsRefund = false;
        if (this.hasNeedsRefund(payment.metadata)) {
            if (fullyRefunded) {
                clearNeedsRefund = true;
            } else if (payment.status === PaymentStatus.COMPLETED) {
                const refunds = await tx.paymentTransaction.findMany({
                    where: { paymentId: payment.id, type: 'REFUND', status: { in: ['SUCCESS', 'PENDING'] } },
                    select: { rawRequest: true },
                });
                clearNeedsRefund = (await this.cancelledOrdersOwed(tx, orders, refunds)).length === 0;
            }
        }

        if (fullyRefunded || clearNeedsRefund) {
            const update = await tx.payment.updateMany({
                where: { id: payment.id, version: payment.version },
                data: {
                    ...(fullyRefunded ? { status: PaymentStatus.REFUNDED, refundedAt: new Date() } : {}),
                    ...(clearNeedsRefund
                        ? { metadata: this.withNeedsRefundCleared(payment.metadata, p.refundTxnId) }
                        : {}),
                    version: { increment: 1 },
                },
            });
            if (update.count === 0) {
                throw new ConcurrentModificationException(`Payment ${payment.id} modified during refund`);
            }
        }

        // Nhả voucher đúng một lần: chỉ khi cả payment đã hoàn đủ (spec SP4b §5.4).
        if (fullyRefunded && payment.userId) {
            await this.voucherService.release(tx, { groupId: payment.groupId, userId: payment.userId });
        }
    }

    /** Nhánh từ chối: REFUND FAILED, trừ lại số đã giữ trên payment. */
    private async applyRefundDeclined(
        tx: Prisma.TransactionClient,
        paymentId: string,
        refundTxnId: string,
        amount: Prisma.Decimal,
        txnFields: Prisma.PaymentTransactionUpdateManyMutationInput,
    ): Promise<void> {
        const settled = await tx.paymentTransaction.updateMany({
            where: { id: refundTxnId, status: 'PENDING' },
            data: { ...txnFields, status: 'FAILED' },
        });
        if (settled.count === 0) throw this.refundTxnNotPending(refundTxnId, 'not PENDING');
        await tx.payment.updateMany({
            where: { id: paymentId },
            data: { refundedAmount: { decrement: amount }, version: { increment: 1 } },
        });
    }

    private publishRefunded(
        payment: Payment,
        e: {
            amount: Prisma.Decimal;
            reason: string;
            refundedBy: string;
            refundTxnId: string;
            providerRefundId: string | null;
        },
    ): void {
        this.eventBus.publish(
            new PaymentRefundedEvent({
                paymentId: payment.id,
                groupId: payment.groupId,
                userId: payment.userId,
                amount: e.amount,
                refundReason: e.reason,
                refundedBy: e.refundedBy,
                refundTxnId: e.refundTxnId,
                providerRefundId: e.providerRefundId,
                refundedAt: new Date(),
                occurredAt: new Date(),
            }),
        );
    }

    // ═══════════════════════════════════════════════════════════════
    // Cron support
    // ═══════════════════════════════════════════════════════════════

    async findStalePayments(batchSize: number) {
        return this.repo.findStalePayments(batchSize);
    }

    async expireSinglePayment(paymentId: string, expectedVersion: number): Promise<void> {
        const payment = await this.repo.findById(paymentId);
        if (!payment) return;

        await this.prisma.$transaction(
            async (tx) => {
                const updateResult = await tx.payment.updateMany({
                    where: { id: paymentId, status: PaymentStatus.PENDING, version: expectedVersion },
                    data: {
                        status: PaymentStatus.EXPIRED,
                        failedAt: new Date(),
                        failureCode: 'TIMEOUT',
                        version: { increment: 1 },
                    },
                });
                if (updateResult.count === 0) {
                    throw new ConcurrentModificationException(`Payment ${paymentId} already transitioned (race)`);
                }

                const orders = await tx.order.findMany({
                    where: { groupId: payment.groupId, status: 'PENDING' },
                    select: { id: true, status: true, version: true },
                });

                for (const order of orders) {
                    await this.orderService.transition({
                        orderId: order.id,
                        toStatus: 'CANCELLED',
                        changedBy: 'PAYMENT_EXPIRY_CRON',
                        reason: `Payment timeout ${this.config.timeoutMinutes} phút`,
                        metadata: {
                            paymentId: payment.id,
                            expiredAt: payment.expiredAt.toISOString(),
                        },
                        tx,
                    });
                }
            },
            { isolationLevel: 'ReadCommitted', timeout: 8000 },
        );

        const refreshed = await this.repo.findById(paymentId);
        if (refreshed) {
            this.eventBus.publish(
                new PaymentExpiredEvent({
                    paymentId: refreshed.id,
                    groupId: refreshed.groupId,
                    userId: refreshed.userId,
                    amount: refreshed.amount,
                    expiredAt: refreshed.expiredAt,
                    occurredAt: new Date(),
                }),
            );
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // Read APIs
    // ═══════════════════════════════════════════════════════════════

    async getPaymentForUser(paymentId: string, userId: string) {
        const payment = await this.repo.findByIdWithTransactions(paymentId);
        if (!payment) throw new NotFoundException(`Payment ${paymentId} not found`);
        if (payment.userId !== userId) {
            // Don't reveal existence
            throw new NotFoundException(`Payment ${paymentId} not found`);
        }
        return payment;
    }

    async listForAdmin(filter: AdminPaymentFilter & { cursor?: string; limit?: number }) {
        return this.repo.listForAdmin(filter, filter.cursor, filter.limit ?? 20);
    }

    async getTransactionsForAdmin(paymentId: string) {
        const payment = await this.repo.findById(paymentId);
        if (!payment) throw new NotFoundException(`Payment ${paymentId} not found`);
        return this.repo.getTransactionsForPayment(paymentId);
    }

    // Liệt kê các payment provider khả dụng cho FE — ẩn MOCK ở production
    listProviders(): PaymentProviderInfoDto[] {
        const isProd = process.env.NODE_ENV === 'production';
        // Metadata hiển thị (displayName + logo) — keys khớp PaymentProvider enum
        const PROVIDER_META: Record<PaymentProviderEnum, Omit<PaymentProviderInfoDto, 'name'>> = {
            VNPAY: { displayName: 'VNPay', logoUrl: '/logos/vnpay.svg', enabled: true },
            MOMO: { displayName: 'MoMo', logoUrl: '/logos/momo.svg', enabled: true },
            MOCK: { displayName: 'Mock (Dev)', logoUrl: '/logos/mock.svg', enabled: true },
        };

        return this.registry
            .available()
            .filter((name) => !(isProd && name === 'MOCK'))
            .map((name) => ({ name: name, ...PROVIDER_META[name] }));
    }

    // ─── Helpers ──────────────────────────────────────────────────

    /**
     * Cổng báo thành công cho payment đã EXPIRED/FAILED (spec SP4b §5.2): tiền đã thu mà không còn
     * đơn nào chờ. Payment giữ trạng thái; ghi dòng WEBHOOK SUCCESS với số tiền cổng báo và gắn
     * `metadata.needsRefund` (cùng tx) để admin hoàn tay. Vẫn trả "00" như trước để cổng ngừng gửi.
     */
    private async recordLateSuccessOnClosedPayment(
        providerName: PaymentProviderEnum | 'VNPAY' | 'MOCK',
        payment: Payment,
        v: WebhookVerificationResult,
    ): Promise<{ rspCode: string; message: string }> {
        try {
            await this.prisma.$transaction(
                async (tx) => {
                    await this.insertWebhookTransaction(tx, payment.id, v);
                    const update = await tx.payment.updateMany({
                        where: { id: payment.id, status: payment.status, version: payment.version },
                        data: { metadata: this.withNeedsRefund(payment.metadata), version: { increment: 1 } },
                    });
                    if (update.count === 0) {
                        throw new ConcurrentModificationException(`Payment ${payment.id} updated concurrently`);
                    }
                },
                { isolationLevel: 'ReadCommitted', timeout: 10000 },
            );
        } catch (error) {
            if (error instanceof IdempotentReplayException) {
                this.logger.log(`Idempotent replay handled: ${error.message}`);
                return WEBHOOK_RESPONSE.ALREADY_PROCESSED;
            }
            if (error instanceof ConcurrentModificationException) {
                // Lăn lại cả dòng WEBHOOK ⇒ trả lỗi để cổng gửi lại, lần sau đọc version mới.
                this.logger.warn(`Concurrent modification on late success: ${payment.id}`);
                return WEBHOOK_RESPONSE.INTERNAL_ERROR;
            }
            throw error; // 500, provider retry
        }

        this.reportLateSuccess(
            providerName,
            payment.id,
            v,
            payment.status === PaymentStatus.EXPIRED ? 'payment_expired' : 'payment_failed',
        );
        return WEBHOOK_RESPONSE.ALREADY_PROCESSED;
    }

    /** LAYER 2 idempotency — INSERT PaymentTransaction(WEBHOOK) với providerRef UNIQUE. */
    private async insertWebhookTransaction(
        tx: Prisma.TransactionClient,
        paymentId: string,
        v: WebhookVerificationResult,
    ): Promise<void> {
        try {
            await tx.paymentTransaction.create({
                data: {
                    paymentId,
                    type: 'WEBHOOK',
                    status: v.isSuccess ? 'SUCCESS' : 'FAILED',
                    amount: v.amount,
                    providerRef: v.providerTxnId,
                    providerCode: v.responseCode,
                    rawRequest: v.rawData as Prisma.InputJsonValue,
                    rawResponse: {
                        processedAt: new Date().toISOString(),
                    },
                },
            });
        } catch (e) {
            const err = e as { code?: string };
            if (err.code === 'P2002') {
                throw new IdempotentReplayException(`Duplicate webhook for providerRef=${v.providerTxnId}`);
            }
            throw e;
        }
    }

    /** Giữ mọi khoá `metadata` sẵn có, thêm `needsRefund: true`. */
    private withNeedsRefund(metadata: Prisma.JsonValue | null): Prisma.InputJsonObject {
        const base =
            metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata)
                ? (metadata as Prisma.InputJsonObject)
                : {};
        return { ...base, needsRefund: true };
    }

    private reportLateSuccess(
        providerName: PaymentProviderEnum | 'VNPAY' | 'MOCK',
        paymentId: string,
        v: WebhookVerificationResult,
        reason: 'order_not_pending' | 'payment_expired' | 'payment_failed',
    ): void {
        this.logger.error('PAYMENT_LATE_SUCCESS — provider charged after order/payment closed, needsRefund set', {
            paymentId,
            provider: String(providerName),
            providerTxnId: v.providerTxnId,
            amount: v.amount.toString(),
            reason,
        });
        this.metrics.lateSuccess.inc({ provider: String(providerName), reason });
    }

    // ─── Refund helpers ───────────────────────────────────────────

    private hasNeedsRefund(metadata: Prisma.JsonValue | null): boolean {
        return this.asJsonObject(metadata).needsRefund === true;
    }

    private asJsonObject(value: Prisma.JsonValue | null | undefined): Record<string, Prisma.JsonValue> {
        return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, Prisma.JsonValue>)
            : {};
    }

    /** Gỡ cờ nhưng giữ vết: `needsRefund = false` cùng lúc và giao dịch đã gỡ (spec SP4b §5.2). */
    private withNeedsRefundCleared(metadata: Prisma.JsonValue | null, refundTxnId: string): Prisma.InputJsonObject {
        return {
            ...(this.asJsonObject(metadata) as Prisma.InputJsonObject),
            needsRefund: false,
            needsRefundClearedAt: new Date().toISOString(),
            needsRefundClearedByTxnId: refundTxnId,
        };
    }

    /** Lượt hoàn này đã (hay đang) hoàn đơn: đơn đích của nó, hay nằm trong coveredOrderIds của lượt hoàn needsRefund. */
    private refundCoversOrder(rawRequest: Prisma.JsonValue | null, orderId: string): boolean {
        const raw = this.asJsonObject(rawRequest);
        if (raw.targetOrderId === orderId) return true;
        return Array.isArray(raw.coveredOrderIds) && raw.coveredOrderIds.includes(orderId);
    }

    /** Đơn đã có lượt hoàn SUCCESS (hay PENDING) nhắm vào nó — dùng cho yêu cầu hoàn của người mua. */
    async isOrderRefunded(paymentId: string, orderId: string): Promise<boolean> {
        const refunds = await this.prisma.paymentTransaction.findMany({
            where: { paymentId, type: 'REFUND', status: { in: ['SUCCESS', 'PENDING'] } },
            select: { rawRequest: true },
        });
        return refunds.some((r) => this.refundCoversOrder(r.rawRequest, orderId));
    }

    /**
     * Các đơn mà nhánh thành công chuyển sang REFUNDED: đơn đích (trừ CANCELLED, giữ nguyên), hay các đơn
     * PAID/PROCESSING khi hoàn phần còn lại; phần needsRefund không chuyển đơn nào.
     */
    private ordersMovedByRefund<T extends { id: string; status: OrderStatus }>(
        orders: T[],
        targetOrderId: string | undefined,
        needsRefundScope: boolean,
    ): T[] {
        if (targetOrderId) return orders.filter((o) => o.id === targetOrderId && o.status !== OrderStatus.CANCELLED);
        if (needsRefundScope) return [];
        return orders.filter((o) => o.status === OrderStatus.PAID || o.status === OrderStatus.PROCESSING);
    }

    /**
     * Các đơn CANCELLED của nhóm mà tiền đã thu (IPN trễ) còn chưa hoàn: bỏ đơn đã có lượt hoàn nhắm vào (đơn đích
     * hay coveredOrderIds) và đơn có yêu cầu hoàn PENDING (huỷ đơn đã trả, spec SP4b §5.5 — hoàn qua #34).
     */
    private async cancelledOrdersOwed<T extends { id: string; status: OrderStatus; totalPrice: Prisma.Decimal }>(
        client: Prisma.TransactionClient,
        orders: T[],
        refunds: Array<{ rawRequest: Prisma.JsonValue | null }>,
    ): Promise<T[]> {
        const cancelled = orders.filter(
            (o) =>
                o.status === OrderStatus.CANCELLED && !refunds.some((r) => this.refundCoversOrder(r.rawRequest, o.id)),
        );
        if (cancelled.length === 0) return [];
        const requested = await client.refundRequest.findMany({
            where: { orderId: { in: cancelled.map((o) => o.id) }, status: RefundRequestStatus.PENDING },
            select: { orderId: true },
        });
        const withRequest = new Set(requested.map((r) => r.orderId));
        return cancelled.filter((o) => !withRequest.has(o.id));
    }

    /** Mã giao dịch cổng của lần thu trễ (payment EXPIRED/FAILED không ghi providerTxnId lúc IPN). */
    private async findLateChargeProviderRef(paymentId: string): Promise<string | null> {
        const webhook = await this.prisma.paymentTransaction.findFirst({
            where: { paymentId, type: 'WEBHOOK', status: 'SUCCESS' },
            orderBy: { createdAt: 'desc' },
            select: { providerRef: true },
        });
        return webhook?.providerRef ?? null;
    }

    /**
     * Ngày của lượt thanh toán gốc cho `vnp_TransactionDate`. Từ bản sửa, mọi URL VNPay dùng
     * `vnp_CreateDate = payments.created_at`; payment tạo trước đó lấy `vnp_CreateDate` trong `paymentUrl` của dòng
     * CHARGE đầu tiên (đúng với URL đầu, spec SP4b §5.3). MoMo không dùng.
     */
    private async originalPaymentDate(payment: Payment): Promise<Date> {
        if (payment.provider !== PaymentProviderEnum.VNPAY) return payment.createdAt;
        const charge = await this.prisma.paymentTransaction.findFirst({
            where: { paymentId: payment.id, type: 'CHARGE' },
            orderBy: { createdAt: 'asc' },
            select: { rawResponse: true },
        });
        const paymentUrl = this.asJsonObject(charge?.rawResponse).paymentUrl;
        if (typeof paymentUrl !== 'string') return payment.createdAt;
        let createDate: string | null = null;
        try {
            createDate = new URL(paymentUrl).searchParams.get('vnp_CreateDate');
        } catch {
            return payment.createdAt;
        }
        const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(createDate ?? '');
        if (!m) return payment.createdAt;
        // yyyyMMddHHmmss theo GMT+7 ⇒ UTC.
        const [y, mo, d, h, mi, sec] = m.slice(1).map(Number);
        return new Date(Date.UTC(y, mo - 1, d, h - 7, mi, sec));
    }

    private refundInProgress(paymentId: string): ConflictException {
        return new ConflictException({
            code: 'REFUND_IN_PROGRESS',
            message: `Payment ${paymentId} đang có lượt hoàn chờ kết quả hoặc vừa thay đổi — không gọi cổng lần nữa`,
        });
    }

    private refundTxnNotPending(txnId: string, status: string): ConflictException {
        return new ConflictException({
            code: 'REFUND_TXN_NOT_PENDING',
            message: `Giao dịch hoàn ${txnId} không còn PENDING (status=${status})`,
        });
    }

    private buildOrderDescription(orders: Array<{ orderNumber: string }>): string {
        if (orders.length === 1) return `Thanh toan don hang ${orders[0].orderNumber}`;
        const head = orders
            .slice(0, 3)
            .map((o) => o.orderNumber)
            .join(', ');
        const more = orders.length > 3 ? ` (+${orders.length - 3} đơn)` : '';
        return `Thanh toan ${orders.length} don: ${head}${more}`;
    }
}
