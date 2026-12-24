import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from 'src/core/audit/audit.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { PaymentService } from '@modules/payment/payment.service';
import { OrderStatus, PaymentStatus, Prisma, RefundRequestStatus } from 'src/generated/prisma/client';
import { CreateRefundRequestDto } from './dto/create-refund-request.dto';
import { RefundRequestFilterDto } from './dto/refund-request-filter.dto';
import { REFUND_ROUTING_KEYS } from './constants/refund-events';
import { toAdminRefundRequestDto, toRefundRequestDto, type RefundRequestWithAdminDetail } from './refund.mapper';

const REFUND_WINDOW_DAYS = 7;
const REFUND_WINDOW_MS = REFUND_WINDOW_DAYS * 86_400_000;
const FINAL_OR_ACTIVE_STATUSES: RefundRequestStatus[] = [
    RefundRequestStatus.PENDING,
    RefundRequestStatus.APPROVED,
    RefundRequestStatus.REJECTED,
];

@Injectable()
export class RefundService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly paymentService: PaymentService,
        private readonly outboxWriter: OutboxWriterService,
        private readonly auditService: AuditService,
    ) {}

    async create(userId: string, orderId: string, dto: CreateRefundRequestDto) {
        const order = await this.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');
        if (order.userId !== userId) throw new ForbiddenException('Not your order');

        this.assertOrderEligible(order);

        const payment = await this.findRefundablePayment(order.groupId, userId);
        if (!payment) {
            throw new ConflictException('Đơn hàng chưa thanh toán hoặc không tìm thấy payment');
        }
        if (payment.status !== PaymentStatus.COMPLETED) {
            throw new ConflictException('Payment chưa hoàn tất');
        }
        // Hoàn từng đơn cộng dồn (spec SP4b §5.4): nhóm đã hoàn đơn khác vẫn mở yêu cầu được; chỉ chặn đơn đã hoàn.
        if (await this.paymentService.isOrderRefunded(payment.id, orderId)) {
            throw new ConflictException('Payment group đã được hoàn tiền');
        }

        const existing = await this.prisma.refundRequest.findFirst({
            where: { orderId, status: { in: FINAL_OR_ACTIVE_STATUSES } },
        });
        if (existing) {
            throw new ConflictException('Đơn này đã có yêu cầu hoàn tiền hoặc đã xử lý hoàn tiền');
        }

        const created = await this.prisma.refundRequest.create({
            data: {
                orderId,
                userId,
                reasonCode: dto.reasonCode,
                reasonText: dto.reasonText,
                evidenceUrls: dto.evidenceUrls ?? [],
                paymentId: payment.id,
            },
        });

        this.auditService.log({
            userId,
            action: 'refund.requested',
            entityType: 'RefundRequest',
            entityId: created.id,
            newValue: { orderId, reasonCode: dto.reasonCode },
        });

        return toRefundRequestDto(created);
    }

    async listMine(userId: string, filter: RefundRequestFilterDto) {
        const where: Prisma.RefundRequestWhereInput = { userId };
        if (filter.status) where.status = filter.status;
        return this.list(where, filter);
    }

    async listAdmin(filter: RefundRequestFilterDto) {
        const where: Prisma.RefundRequestWhereInput = {};
        if (filter.status) where.status = filter.status;

        const result = await this.listWithDetails(where, filter);
        return {
            items: result.items.map(toAdminRefundRequestDto),
            nextCursor: result.nextCursor,
        };
    }

    async getOne(userId: string, id: string, isAdmin = false) {
        const row = await this.prisma.refundRequest.findUnique({ where: { id } });
        if (!row) throw new NotFoundException('Refund request not found');
        if (!isAdmin && row.userId !== userId) throw new ForbiddenException('Not your refund request');
        return row;
    }

    async getAdminOne(id: string) {
        const row = await this.findOneWithAdminDetail(id);
        if (!row) throw new NotFoundException('Refund request not found');
        return toAdminRefundRequestDto(row);
    }

    async cancel(userId: string, id: string) {
        // Yêu cầu tự tạo khi huỷ đơn đã trả (spec SP4b §5.5): huỷ nó thì tiền kẹt, nên người mua không huỷ được.
        const own = await this.prisma.refundRequest.findFirst({
            where: { id, userId },
            select: { id: true, status: true, order: { select: { status: true } } },
        });
        if (own?.status === RefundRequestStatus.PENDING && own.order.status === OrderStatus.CANCELLED) {
            throw new ConflictException({
                code: 'REFUND_REQUEST_LOCKED',
                message: 'Yêu cầu hoàn của đơn đã huỷ đang chờ admin xử lý, không thể huỷ',
            });
        }

        const result = await this.prisma.refundRequest.updateMany({
            where: { id, userId, status: RefundRequestStatus.PENDING },
            data: { status: RefundRequestStatus.CANCELLED, processedAt: new Date() },
        });
        if (result.count === 0) {
            throw new ConflictException('Yêu cầu không tồn tại hoặc đã được xử lý');
        }
        const updated = await this.prisma.refundRequest.findUniqueOrThrow({ where: { id } });

        this.auditService.log({
            userId,
            action: 'refund.cancelled',
            entityType: 'RefundRequest',
            entityId: id,
            oldValue: { status: RefundRequestStatus.PENDING },
            newValue: { status: RefundRequestStatus.CANCELLED },
        });

        return toRefundRequestDto(updated);
    }

    async approve(adminUserId: string, id: string, adminNote: string | undefined, clientIp: string) {
        const req = await this.prisma.refundRequest.findUnique({
            where: { id },
            include: { order: true },
        });
        if (!req || req.status !== RefundRequestStatus.PENDING) {
            throw new ConflictException('Yêu cầu không tồn tại hoặc đã được xử lý');
        }

        // Đơn CANCELLED có yêu cầu hoàn = huỷ đơn đã trả (spec SP4b §5.5): bỏ cửa sổ 7 ngày, cần payment COMPLETED.
        const cancelledPaidOrder = req.order.status === OrderStatus.CANCELLED;
        if (!cancelledPaidOrder) this.assertOrderEligible(req.order);

        const payment = await this.findRefundablePayment(req.order.groupId, req.userId);
        if (!payment || payment.id !== req.paymentId) {
            throw new ConflictException('Payment không còn hợp lệ để hoàn tiền');
        }
        if (payment.status === PaymentStatus.REFUNDED) {
            throw new ConflictException('Payment group đã được hoàn tiền');
        }
        if (cancelledPaidOrder && payment.status !== PaymentStatus.COMPLETED) {
            throw new ConflictException('Payment chưa hoàn tất');
        }
        // Hoàn từng đơn cộng dồn (spec SP4b §5.4): payment đã hoàn đơn khác vẫn duyệt được; refund() kiểm số còn lại.

        // UNKNOWN ⇒ 502 REFUND_OUTCOME_UNKNOWN, DECLINED ⇒ RefundFailedException: yêu cầu giữ PENDING.
        const result = await this.paymentService.refund({
            paymentId: payment.id,
            adminUserId,
            reason: `Refund request approved (${id}): ${req.reasonText}`,
            clientIp,
            allowFulfilledOrders: true,
            targetOrderId: req.orderId,
            refundRequestId: id,
        });

        const updated = await this.prisma.$transaction(async (tx) => {
            const next = await tx.refundRequest.update({
                where: { id },
                data: {
                    status: RefundRequestStatus.APPROVED,
                    adminUserId,
                    adminNote,
                    paymentId: payment.id,
                    refundedAmount: result.amount,
                    providerRefundId: result.providerRefundId,
                    processedAt: new Date(),
                },
            });

            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.REFUND_REQUEST,
                aggregateId: id,
                eventType: REFUND_ROUTING_KEYS.APPROVED,
                payload: {
                    refundRequestId: id,
                    orderId: req.orderId,
                    buyerId: req.userId,
                    paymentId: payment.id,
                    amount: result.amount,
                },
            });

            return next;
        });

        this.auditService.log({
            userId: adminUserId,
            action: 'refund.approved',
            entityType: 'RefundRequest',
            entityId: id,
            oldValue: { status: RefundRequestStatus.PENDING },
            newValue: { status: RefundRequestStatus.APPROVED, amount: result.amount },
        });

        return toRefundRequestDto(updated);
    }

    async reject(adminUserId: string, id: string, adminNote: string) {
        const updated = await this.prisma.$transaction(async (tx) => {
            const result = await tx.refundRequest.updateMany({
                where: { id, status: RefundRequestStatus.PENDING },
                data: { status: RefundRequestStatus.REJECTED, adminUserId, adminNote, processedAt: new Date() },
            });
            if (result.count === 0) {
                throw new ConflictException('Yêu cầu không tồn tại hoặc đã được xử lý');
            }

            const req = await tx.refundRequest.findUniqueOrThrow({ where: { id } });
            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.REFUND_REQUEST,
                aggregateId: id,
                eventType: REFUND_ROUTING_KEYS.REJECTED,
                payload: { refundRequestId: id, orderId: req.orderId, buyerId: req.userId, reason: adminNote },
            });
            return req;
        });

        this.auditService.log({
            userId: adminUserId,
            action: 'refund.rejected',
            entityType: 'RefundRequest',
            entityId: id,
            oldValue: { status: RefundRequestStatus.PENDING },
            newValue: { status: RefundRequestStatus.REJECTED },
        });

        return toRefundRequestDto(updated);
    }

    private assertOrderEligible(order: { status: OrderStatus; deliveredAt: Date | null }) {
        if (!([OrderStatus.DELIVERED, OrderStatus.COMPLETED] as OrderStatus[]).includes(order.status)) {
            throw new ConflictException('Order chưa giao hoặc không đủ điều kiện hoàn tiền');
        }
        if (!order.deliveredAt) {
            throw new ConflictException('Order thiếu thông tin deliveredAt');
        }
        if (Date.now() - order.deliveredAt.getTime() > REFUND_WINDOW_MS) {
            throw new ConflictException(`Quá ${REFUND_WINDOW_DAYS} ngày kể từ khi nhận hàng, không thể hoàn tiền`);
        }
    }

    private async findRefundablePayment(groupId: string | null, userId: string) {
        if (!groupId) return null;
        return this.prisma.payment.findFirst({
            where: { groupId, userId },
            orderBy: { createdAt: 'desc' },
        });
    }

    private async list(where: Prisma.RefundRequestWhereInput, filter: RefundRequestFilterDto) {
        const limit = filter.limit ?? 20;
        const items = await this.prisma.refundRequest.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
        });
        const hasMore = items.length > limit;
        const list = hasMore ? items.slice(0, limit) : items;
        return { items: list.map(toRefundRequestDto), nextCursor: hasMore ? list[list.length - 1].id : null };
    }

    private async listWithDetails(where: Prisma.RefundRequestWhereInput, filter: RefundRequestFilterDto) {
        const limit = filter.limit ?? 20;
        const rows = await this.prisma.refundRequest.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
            include: {
                order: { include: { items: true } },
                user: { select: { id: true, email: true, name: true } },
            },
        });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        const items = await Promise.all(list.map((row) => this.attachPayment(row)));
        return { items, nextCursor: hasMore ? list[list.length - 1].id : null };
    }

    private async findOneWithAdminDetail(id: string) {
        const row = await this.prisma.refundRequest.findUnique({
            where: { id },
            include: {
                order: { include: { items: true } },
                user: { select: { id: true, email: true, name: true } },
            },
        });
        return row ? this.attachPayment(row) : null;
    }

    private async attachPayment<T extends { paymentId: string | null; order: { groupId: string | null } }>(
        row: T,
    ): Promise<T & { payment: RefundRequestWithAdminDetail['payment'] }> {
        const payment = row.paymentId
            ? await this.prisma.payment.findUnique({
                  where: { id: row.paymentId },
                  select: { id: true, provider: true, amount: true, status: true },
              })
            : row.order.groupId
              ? await this.prisma.payment.findFirst({
                    where: { groupId: row.order.groupId },
                    orderBy: { createdAt: 'desc' },
                    select: { id: true, provider: true, amount: true, status: true },
                })
              : null;
        return { ...row, payment };
    }
}
