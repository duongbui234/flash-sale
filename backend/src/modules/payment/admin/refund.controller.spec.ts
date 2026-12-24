import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { CanActivate } from '@nestjs/common';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RefundController } from './refund.controller';
import { PaymentService } from '../payment.service';
import { AuditService } from 'src/core/audit/audit.service';
import type { Request } from 'express';
import type { AdminPaymentFilterDto } from '../dto/admin-payment-filter.dto';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { REQUIRE_PERMISSIONS_KEY } from '@modules/authz/decorators/check-policies.decorator';
import { canActivateAs } from '@modules/authz/testing/code-role-guard';

const allowAllGuard: CanActivate = { canActivate: () => true };

function makeRequest(userId = 'admin-user-1'): Partial<Request> {
    return {
        user: { id: userId, role: 'ADMIN' },
        ip: '10.0.0.1',
    };
}

describe('RefundController', () => {
    let controller: RefundController;
    let paymentService: DeepMockProxy<PaymentService>;
    let auditService: DeepMockProxy<AuditService>;

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();
        auditService = mockDeep<AuditService>();

        const module = await Test.createTestingModule({
            controllers: [RefundController],
            providers: [
                { provide: PaymentService, useValue: paymentService },
                { provide: AuditService, useValue: auditService },
            ],
        })
            .overrideGuard(JwtAuthGuard)
            .useValue(allowAllGuard)
            .overrideGuard(PoliciesGuard)
            .useValue(allowAllGuard)
            .overrideGuard(RequireRecentAuthGuard)
            .useValue(allowAllGuard)
            .compile();

        controller = module.get(RefundController);
    });

    describe('refund', () => {
        const refundResult = {
            success: true,
            refundTransactionId: 'rt-1',
            providerRefundId: 'prov-rfnd-1',
            amount: '100000',
            refundedAt: new Date().toISOString(),
        };

        it('calls paymentService.refund with correct input', async () => {
            paymentService.refund.mockResolvedValue(refundResult);
            const result = await controller.refund(
                'pay-uuid-1',
                { reason: 'Customer request' },
                makeRequest() as Request,
            );
            expect(paymentService.refund).toHaveBeenCalledWith({
                paymentId: 'pay-uuid-1',
                adminUserId: 'admin-user-1',
                reason: 'Customer request',
                clientIp: '10.0.0.1',
            });
            expect(result).toBe(refundResult);
        });

        it('calls auditService.log after successful refund', async () => {
            paymentService.refund.mockResolvedValue(refundResult);
            await controller.refund('pay-uuid-2', { reason: 'Fraud' }, makeRequest('admin-2') as Request);
            expect(auditService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'payment.refund',
                    entityType: 'Payment',
                    entityId: 'pay-uuid-2',
                    userId: 'admin-2',
                }),
            );
        });

        it('uses 127.0.0.1 when req.ip is falsy', async () => {
            paymentService.refund.mockResolvedValue(refundResult);
            const req = { user: { id: 'admin-1', role: 'ADMIN' }, ip: undefined } as any;
            await controller.refund('pay-1', { reason: 'test' }, req);
            expect(paymentService.refund).toHaveBeenCalledWith(expect.objectContaining({ clientIp: '127.0.0.1' }));
        });
    });

    describe('listPayments', () => {
        it('delegates to paymentService.listForAdmin', async () => {
            const payments = [] as any[];
            paymentService.listForAdmin.mockResolvedValue(payments);
            const filter: AdminPaymentFilterDto = {};
            const result = await controller.listPayments(filter);
            expect(result).toBe(payments);
            expect(paymentService.listForAdmin).toHaveBeenCalledWith(filter);
        });
    });

    describe('getTransactions', () => {
        it('delegates to paymentService.getTransactionsForAdmin', async () => {
            const txns = [] as any[];
            paymentService.getTransactionsForAdmin.mockResolvedValue(txns);
            const result = await controller.getTransactions('pay-uuid-1');
            expect(result).toBe(txns);
            expect(paymentService.getTransactionsForAdmin).toHaveBeenCalledWith('pay-uuid-1');
        });
    });

    // NB-047: hai route đọc của admin gác bằng payment:read-all; USER và SELLER (giữ payment:read) bị chặn.
    describe.each(['listPayments', 'getTransactions'] as const)('quyền %s (NB-047)', (handler) => {
        it('khai @RequirePermissions(payment:read-all)', () => {
            const perms = new Reflector().get<string[]>(REQUIRE_PERMISSIONS_KEY, RefundController.prototype[handler]);
            expect(perms).toEqual(['payment:read-all']);
        });

        it.each(['USER', 'SELLER'])('%s ⇒ 403', async (role) => {
            await expect(canActivateAs(RefundController, handler, role)).rejects.toThrow(ForbiddenException);
        });

        it('ADMIN ⇒ qua', async () => {
            await expect(canActivateAs(RefundController, handler, 'ADMIN')).resolves.toBe(true);
        });
    });
});
