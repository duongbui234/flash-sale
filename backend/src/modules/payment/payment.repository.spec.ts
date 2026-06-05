import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { Payment, PaymentStatus, PaymentTransaction, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { PaymentRepository } from './payment.repository';

function makePayment(overrides: Partial<Payment> = {}): Payment {
    return {
        id: 'pay-1',
        groupId: 'group-1',
        userId: 'user-1',
        amount: new Prisma.Decimal('100000'),
        currencyCode: 'VND',
        provider: 'VNPAY',
        status: PaymentStatus.PENDING,
        providerTxnId: null,
        refundedAmount: new Prisma.Decimal('0'),
        metadata: null,
        paidAt: null,
        failedAt: null,
        refundedAt: null,
        failureCode: null,
        expiredAt: new Date('2026-06-06T00:00:00Z'),
        version: 1,
        createdAt: new Date('2026-06-05T00:00:00Z'),
        updatedAt: new Date('2026-06-05T00:00:00Z'),
        ...overrides,
    };
}

describe('PaymentRepository', () => {
    let repo: PaymentRepository;
    let prisma: DeepMockProxy<PrismaService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();

        const module = await Test.createTestingModule({
            providers: [PaymentRepository, { provide: PrismaService, useValue: prisma }],
        }).compile();

        repo = module.get(PaymentRepository);
    });

    describe('findById', () => {
        it('returns payment when found', async () => {
            const p = makePayment();
            prisma.payment.findUnique.mockResolvedValue(p);
            const result = await repo.findById('pay-1');
            expect(result).toBe(p);
            expect(prisma.payment.findUnique).toHaveBeenCalledWith({ where: { id: 'pay-1' } });
        });

        it('returns null when not found', async () => {
            prisma.payment.findUnique.mockResolvedValue(null);
            const result = await repo.findById('non-existent');
            expect(result).toBeNull();
        });
    });

    describe('findByIdWithTransactions', () => {
        it('includes transactions ordered by createdAt desc', async () => {
            const p = { ...makePayment(), transactions: [] } as any;
            prisma.payment.findUnique.mockResolvedValue(p);
            const result = await repo.findByIdWithTransactions('pay-1');
            expect(result).toBe(p);
            expect(prisma.payment.findUnique).toHaveBeenCalledWith({
                where: { id: 'pay-1' },
                include: { transactions: { orderBy: { createdAt: 'desc' } } },
            });
        });
    });

    describe('findPendingByGroupId', () => {
        it('queries for PENDING status', async () => {
            const p = makePayment();
            prisma.payment.findFirst.mockResolvedValue(p);
            const result = await repo.findPendingByGroupId('group-1');
            expect(result).toBe(p);
            expect(prisma.payment.findFirst).toHaveBeenCalledWith({
                where: { groupId: 'group-1', status: 'PENDING' },
            });
        });

        it('returns null if none found', async () => {
            prisma.payment.findFirst.mockResolvedValue(null);
            const result = await repo.findPendingByGroupId('no-group');
            expect(result).toBeNull();
        });
    });

    describe('findStalePayments', () => {
        it('queries PENDING with expiredAt < now, ordered by expiredAt asc', async () => {
            const payments = [makePayment()];
            prisma.payment.findMany.mockResolvedValue(payments);
            const result = await repo.findStalePayments(10);
            expect(result).toBe(payments);
            expect(prisma.payment.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({ status: 'PENDING' }),
                    take: 10,
                    orderBy: { expiredAt: 'asc' },
                }),
            );
        });
    });

    describe('listForAdmin', () => {
        it('passes status filter', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ status: PaymentStatus.COMPLETED });
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect((call?.where as Record<string, unknown>)?.status).toBe(PaymentStatus.COMPLETED);
        });

        it('passes provider filter', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ provider: 'MOMO' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect((call?.where as Record<string, unknown>)?.provider).toBe('MOMO');
        });

        it('passes userId filter', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ userId: 'user-abc' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect((call?.where as Record<string, unknown>)?.userId).toBe('user-abc');
        });

        it('passes groupId filter', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ groupId: 'grp-1' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect((call?.where as Record<string, unknown>)?.groupId).toBe('grp-1');
        });

        it('sets createdAt.gte from fromDate', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ fromDate: '2026-01-01' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            const createdAt = (call?.where as Record<string, unknown>)?.createdAt as Record<string, unknown>;
            expect(createdAt?.gte).toEqual(new Date('2026-01-01'));
        });

        it('sets createdAt.lte from toDate', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ toDate: '2026-12-31' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            const createdAt = (call?.where as Record<string, unknown>)?.createdAt as Record<string, unknown>;
            expect(createdAt?.lte).toEqual(new Date('2026-12-31'));
        });

        it('sets amount.gte from minAmount', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ minAmount: '10000' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            const amount = (call?.where as Record<string, unknown>)?.amount as Record<string, unknown>;
            expect(amount?.gte?.toString()).toBe('10000');
        });

        it('sets amount.lte from maxAmount', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ maxAmount: '500000' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            const amount = (call?.where as Record<string, unknown>)?.amount as Record<string, unknown>;
            expect(amount?.lte?.toString()).toBe('500000');
        });

        it('applies cursor pagination when cursor provided', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({}, 'cursor-id', 10);
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect(call?.cursor).toEqual({ id: 'cursor-id' });
            expect(call?.skip).toBe(1);
        });

        it('no cursor param when not provided', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({});
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect(call?.cursor).toBeUndefined();
            expect(call?.skip).toBeUndefined();
        });

        it('uses default limit=20', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({});
            const call = prisma.payment.findMany.mock.calls[0][0];
            expect(call?.take).toBe(20);
        });

        it('both fromDate and toDate sets both bounds', async () => {
            prisma.payment.findMany.mockResolvedValue([]);
            await repo.listForAdmin({ fromDate: '2026-01-01', toDate: '2026-12-31' });
            const call = prisma.payment.findMany.mock.calls[0][0];
            const createdAt = (call?.where as Record<string, unknown>)?.createdAt as Record<string, unknown>;
            expect(createdAt?.gte).toBeDefined();
            expect(createdAt?.lte).toBeDefined();
        });
    });

    describe('getTransactionsForPayment', () => {
        it('queries transactions ordered by createdAt desc', async () => {
            const txns: PaymentTransaction[] = [];
            prisma.paymentTransaction.findMany.mockResolvedValue(txns);
            const result = await repo.getTransactionsForPayment('pay-1');
            expect(result).toBe(txns);
            expect(prisma.paymentTransaction.findMany).toHaveBeenCalledWith({
                where: { paymentId: 'pay-1' },
                orderBy: { createdAt: 'desc' },
            });
        });
    });
});
