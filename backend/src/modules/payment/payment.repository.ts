import { Injectable } from '@nestjs/common';
import { Payment, PaymentStatus, PaymentTransaction, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

export interface AdminPaymentFilter {
    status?: PaymentStatus;
    provider?: string;
    userId?: string;
    groupId?: string;
    fromDate?: string;
    toDate?: string;
    minAmount?: string;
    maxAmount?: string;
}

@Injectable()
export class PaymentRepository {
    constructor(private readonly prisma: PrismaService) {}

    async findById(id: string): Promise<Payment | null> {
        return this.prisma.payment.findUnique({ where: { id } });
    }

    async findByIdWithTransactions(id: string) {
        return this.prisma.payment.findUnique({
            where: { id },
            include: { transactions: { orderBy: { createdAt: 'desc' } } },
        });
    }

    async findPendingByGroupId(groupId: string): Promise<Payment | null> {
        return this.prisma.payment.findFirst({
            where: { groupId, status: 'PENDING' },
        });
    }

    async findStalePayments(batchSize: number): Promise<Payment[]> {
        return this.prisma.payment.findMany({
            where: { status: 'PENDING', expiredAt: { lt: new Date() } },
            take: batchSize,
            orderBy: { expiredAt: 'asc' },
        });
    }

    async listForAdmin(filter: AdminPaymentFilter, cursor?: string, limit = 20): Promise<Payment[]> {
        const where: Prisma.PaymentWhereInput = {};
        if (filter.status) where.status = filter.status;
        if (filter.provider) where.provider = filter.provider as Prisma.PaymentWhereInput['provider'];
        if (filter.userId) where.userId = filter.userId;
        if (filter.groupId) where.groupId = filter.groupId;
        if (filter.fromDate || filter.toDate) {
            where.createdAt = {};
            if (filter.fromDate) where.createdAt.gte = new Date(filter.fromDate);
            if (filter.toDate) where.createdAt.lte = new Date(filter.toDate);
        }
        if (filter.minAmount || filter.maxAmount) {
            where.amount = {};
            if (filter.minAmount) where.amount.gte = new Prisma.Decimal(filter.minAmount);
            if (filter.maxAmount) where.amount.lte = new Prisma.Decimal(filter.maxAmount);
        }

        return this.prisma.payment.findMany({
            where,
            take: limit,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
    }

    async getTransactionsForPayment(paymentId: string): Promise<PaymentTransaction[]> {
        return this.prisma.paymentTransaction.findMany({
            where: { paymentId },
            orderBy: { createdAt: 'desc' },
        });
    }
}
