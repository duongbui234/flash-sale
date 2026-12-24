import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { BadRequestException, CanActivate, NestInterceptor } from '@nestjs/common';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { Prisma } from 'src/generated/prisma/client';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { IdempotencyInterceptor } from '@modules/idempotency/idempotency.interceptor';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import type { Request } from 'express';
import { canActivateAs } from '@modules/authz/testing/code-role-guard';

const allowAllGuard: CanActivate = { canActivate: () => true };
const passthroughInterceptor: NestInterceptor = { intercept: (_ctx, next) => next.handle() };

function makeRequest(overrides: Partial<Request> = {}): Partial<Request> {
    return {
        user: { id: 'user-1', role: 'CUSTOMER' },
        ip: '127.0.0.1',
        headers: { 'user-agent': 'test-agent' },
        ...overrides,
    };
}

describe('PaymentController', () => {
    let controller: PaymentController;
    let paymentService: DeepMockProxy<PaymentService>;

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();

        const module = await Test.createTestingModule({
            controllers: [PaymentController],
            providers: [{ provide: PaymentService, useValue: paymentService }],
        })
            .overrideGuard(JwtAuthGuard)
            .useValue(allowAllGuard)
            .overrideGuard(PoliciesGuard)
            .useValue(allowAllGuard)
            .overrideGuard(RequireRecentAuthGuard)
            .useValue(allowAllGuard)
            .overrideInterceptor(IdempotencyInterceptor)
            .useValue(passthroughInterceptor)
            .compile();

        controller = module.get(PaymentController);
    });

    describe('createPayment', () => {
        const dto = {
            groupId: 'grp-1',
            provider: 'VNPAY' as const,
            returnUrl: 'https://example.com/return',
        };

        const serviceResult = {
            paymentId: 'pay-uuid-1',
            paymentUrl: 'https://pay.vnpay.vn/...',
            amount: new Prisma.Decimal('100000'),
            currencyCode: 'VND',
            provider: 'VNPAY' as any,
            expiredAt: new Date('2026-06-05T12:00:00Z'),
        };

        it('throws BadRequestException when idempotency key missing', async () => {
            await expect(controller.createPayment(dto, makeRequest() as Request, undefined as any)).rejects.toThrow(
                BadRequestException,
            );
        });

        it('throws BadRequestException when idempotency key too short', async () => {
            await expect(controller.createPayment(dto, makeRequest() as Request, 'short')).rejects.toThrow(
                BadRequestException,
            );
        });

        it('calls paymentService.createPayment with correct input', async () => {
            paymentService.createPayment.mockResolvedValue(serviceResult);
            const result = await controller.createPayment(dto, makeRequest() as Request, 'idempotency-key-1234');
            expect(paymentService.createPayment).toHaveBeenCalledWith({
                userId: 'user-1',
                dto,
                idempotencyKey: 'idempotency-key-1234',
                clientIp: '127.0.0.1',
                userAgent: 'test-agent',
            });
            expect(result.paymentId).toBe('pay-uuid-1');
            expect(result.amount).toBe('100000');
            expect(result.expiredAt).toBe('2026-06-05T12:00:00.000Z');
        });

        it('uses 127.0.0.1 when req.ip is undefined', async () => {
            paymentService.createPayment.mockResolvedValue(serviceResult);
            const req = makeRequest({ ip: undefined });
            await controller.createPayment(dto, req as Request, 'key-1234567890');
            expect(paymentService.createPayment).toHaveBeenCalledWith(
                expect.objectContaining({ clientIp: '127.0.0.1' }),
            );
        });

        it('returns formatted response with ISO expiredAt', async () => {
            paymentService.createPayment.mockResolvedValue(serviceResult);
            const result = await controller.createPayment(dto, makeRequest() as Request, 'key-1234567890');
            expect(result).toEqual({
                paymentId: 'pay-uuid-1',
                paymentUrl: 'https://pay.vnpay.vn/...',
                amount: '100000',
                currencyCode: 'VND',
                provider: 'VNPAY',
                expiredAt: '2026-06-05T12:00:00.000Z',
            });
        });
    });

    describe('listProviders', () => {
        it('delegates to paymentService.listProviders', () => {
            const providers = [{ name: 'VNPAY', displayName: 'VNPay', logoUrl: '/logos/vnpay.svg', enabled: true }];
            paymentService.listProviders.mockReturnValue(providers as any);
            const result = controller.listProviders();
            expect(result).toBe(providers);
            expect(paymentService.listProviders).toHaveBeenCalled();
        });
    });

    describe('getPayment', () => {
        it('returns payment formatted response', async () => {
            const payment = {
                id: 'pay-1',
                groupId: 'grp-1',
                status: 'PENDING',
                provider: 'VNPAY',
                amount: new Prisma.Decimal('100000'),
                refundedAmount: new Prisma.Decimal('0'),
                currencyCode: 'VND',
                paidAt: null,
                failedAt: null,
                refundedAt: null,
                expiredAt: new Date('2026-06-06T00:00:00Z'),
                failureCode: null,
                createdAt: new Date('2026-06-05T00:00:00Z'),
            } as any;

            paymentService.getPaymentForUser.mockResolvedValue(payment);
            const result = await controller.getPayment('pay-1', makeRequest() as Request);
            expect(result.id).toBe('pay-1');
            expect(result.amount).toBe('100000');
            expect(result.refundedAmount).toBe('0');
            expect(result.paidAt).toBeNull();
            expect(result.expiredAt).toBe('2026-06-06T00:00:00.000Z');
            expect(result.createdAt).toBe('2026-06-05T00:00:00.000Z');
        });

        it('formats paidAt/failedAt/refundedAt as ISO strings when present', async () => {
            const now = new Date('2026-06-05T10:00:00Z');
            const payment = {
                id: 'pay-1',
                groupId: 'grp-1',
                status: 'COMPLETED',
                provider: 'MOMO',
                amount: new Prisma.Decimal('50000'),
                refundedAmount: new Prisma.Decimal('0'),
                currencyCode: 'VND',
                paidAt: now,
                failedAt: null,
                refundedAt: null,
                expiredAt: new Date('2026-06-06T00:00:00Z'),
                failureCode: null,
                createdAt: new Date('2026-06-05T00:00:00Z'),
            } as any;

            paymentService.getPaymentForUser.mockResolvedValue(payment);
            const result = await controller.getPayment('pay-1', makeRequest() as Request);
            expect(result.paidAt).toBe('2026-06-05T10:00:00.000Z');
        });
    });

    // NB-047: tách quyền admin không được làm hỏng trang thanh toán của người mua.
    describe.each(['listProviders', 'getPayment'] as const)('quyền %s', (handler) => {
        it.each(['USER', 'SELLER'])('%s vẫn qua guard (payment:read)', async (role) => {
            await expect(canActivateAs(PaymentController, handler, role)).resolves.toBe(true);
        });
    });
});
