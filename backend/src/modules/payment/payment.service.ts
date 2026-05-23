import {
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
    PaymentProvider as PaymentProviderEnum,
    PaymentStatus,
    Prisma,
} from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

import { PaymentRepository, AdminPaymentFilter } from './payment.repository';
import { PaymentConfig } from './payment.config';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import { PaymentProviderInfoDto } from './dto/payment-provider-info.dto';
import { OrderService } from '@modules/order/order.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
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
     * Optional order to mark REFUNDED when full group payment is refunded for
     * the Phase 8.10 full-order MVP. Money movement remains payment-level.
     */
    targetOrderId?: string;
}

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
                expiredAt: new Date(Date.now() + this.config.timeoutMs),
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
            // Special: app cancelled but provider charged → AUTO_REFUND alert
            if ((payment.status === PaymentStatus.FAILED || payment.status === PaymentStatus.EXPIRED) && v.isSuccess) {
                this.logger.error('AUTO_REFUND_NEEDED — payment cancelled but provider charged', {
                    paymentId: payment.id,
                    providerTxnId: v.providerTxnId,
                });
                // Phase 12: implement auto-refund queue. Phase 8: log + alert.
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

        try {
            await this.prisma.$transaction(
                async (tx) => {
                    // LAYER 2 idempotency — INSERT PaymentTransaction with UNIQUE providerRef
                    try {
                        await tx.paymentTransaction.create({
                            data: {
                                paymentId: payment.id,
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
                this.logger.warn(`Concurrent modification — payment likely expired: ${payment.id}`);
                return WEBHOOK_RESPONSE.PAYMENT_EXPIRED;
            }
            throw error; // 500, provider retry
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
    // refund — Admin trigger, full refund, atomic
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

        if (payment.status !== PaymentStatus.COMPLETED) {
            throw new BadRequestException({
                code: 'CANNOT_REFUND',
                message: `Cannot refund payment with status=${payment.status}`,
            });
        }
        if (!payment.refundedAmount.equals(0)) {
            throw new BadRequestException({
                code: 'ALREADY_REFUNDED',
                message: 'Payment đã được refund — Phase 8 không support double refund',
            });
        }
        if (!payment.providerTxnId) {
            throw new BadRequestException('Missing providerTxnId — cannot trigger refund');
        }

        // Legacy admin override rejects shipped/delivered groups. RefundRequest
        // workflow explicitly opts into fulfilled-order refund after validation.
        const orders = await this.prisma.order.findMany({
            where: { groupId: payment.groupId },
            select: { id: true, status: true, version: true },
        });
        const shipped = orders.filter((o) => ['SHIPPED', 'DELIVERED', 'COMPLETED'].includes(o.status));
        if (shipped.length > 0 && !input.allowFulfilledOrders) {
            throw new BadRequestException({
                code: 'CANNOT_FULL_REFUND',
                message: `${shipped.length} orders đã ship — cần Return Flow (Phase 12)`,
                shippedOrderIds: shipped.map((o) => o.id),
            });
        }
        if (input.allowFulfilledOrders) {
            const target = orders.find((o) => o.id === input.targetOrderId);
            if (!target) {
                throw new BadRequestException({
                    code: 'REFUND_TARGET_ORDER_NOT_FOUND',
                    message: 'Target order không thuộc payment group',
                });
            }
            if (!([OrderStatus.DELIVERED, OrderStatus.COMPLETED] as OrderStatus[]).includes(target.status)) {
                throw new BadRequestException({
                    code: 'REFUND_TARGET_ORDER_NOT_FULFILLED',
                    message: `Target order status=${target.status} không đủ điều kiện refund workflow`,
                });
            }
        }

        // Pre-record PaymentTransaction(REFUND, status=PENDING)
        const refundTxn = await this.prisma.paymentTransaction.create({
            data: {
                paymentId: payment.id,
                type: 'REFUND',
                status: 'PENDING',
                amount: payment.amount,
                rawRequest: {
                    reason: input.reason,
                    initiatedBy: input.adminUserId,
                    amount: payment.amount.toString(),
                },
            },
        });

        // Provider refund call OUTSIDE tx (slow API, 5-30s)
        const provider = this.registry.get(payment.provider);
        const result = await provider.refund({
            paymentId: payment.id,
            providerTxnId: payment.providerTxnId,
            amount: payment.amount,
            reason: input.reason,
            clientIpAddress: input.clientIp,
            initiatedBy: input.adminUserId,
        });

        // $transaction — Update PaymentTransaction + Payment + N Orders
        await this.prisma.$transaction(async (tx) => {
            await tx.paymentTransaction.update({
                where: { id: refundTxn.id },
                data: {
                    status: result.success ? 'SUCCESS' : 'FAILED',
                    providerRef: result.providerRefundId,
                    providerCode: result.errorCode,
                    rawResponse: result.rawResponse as Prisma.InputJsonValue,
                    errorMessage: result.errorMessage,
                },
            });

            if (result.success) {
                const updateResult = await tx.payment.updateMany({
                    where: {
                        id: payment.id,
                        version: payment.version,
                        status: PaymentStatus.COMPLETED,
                    },
                    data: {
                        status: PaymentStatus.REFUNDED,
                        refundedAmount: payment.amount,
                        refundedAt: new Date(),
                        version: { increment: 1 },
                    },
                });
                if (updateResult.count === 0) {
                    throw new ConcurrentModificationException(`Payment ${payment.id} modified during refund`);
                }

                const ordersToRefund = input.targetOrderId
                    ? orders.filter((o) => o.id === input.targetOrderId)
                    : orders.filter((o) => ['PAID', 'PROCESSING'].includes(o.status));

                for (const order of ordersToRefund) {
                    await this.orderService.transition({
                        orderId: order.id,
                        toStatus: 'REFUNDED',
                        changedBy: input.adminUserId,
                        reason: `Refund: ${input.reason}`,
                        metadata: {
                            paymentId: payment.id,
                            refundTxnId: refundTxn.id,
                            refundAmount: payment.amount.toString(),
                        },
                        tx,
                    });
                }

                // Phase 12 — release vouchers on full refund (skip on partial/targeted refund)
                const isFullRefund = !input.targetOrderId;
                if (isFullRefund && payment.userId) {
                    await this.voucherService.release(tx, {
                        groupId: payment.groupId,
                        userId: payment.userId,
                    });
                }
            }
        });

        if (!result.success) {
            throw new RefundFailedException(result.errorMessage ?? 'Provider refund failed', result.errorCode);
        }

        // Emit event AFTER commit
        this.eventBus.publish(
            new PaymentRefundedEvent({
                paymentId: payment.id,
                groupId: payment.groupId,
                userId: payment.userId,
                amount: payment.amount,
                refundReason: input.reason,
                refundedBy: input.adminUserId,
                refundTxnId: refundTxn.id,
                providerRefundId: result.providerRefundId ?? null,
                refundedAt: new Date(),
                occurredAt: new Date(),
            }),
        );

        return {
            success: true,
            refundTransactionId: refundTxn.id,
            providerRefundId: result.providerRefundId ?? null,
            amount: payment.amount.toString(),
            refundedAt: new Date().toISOString(),
        };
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
