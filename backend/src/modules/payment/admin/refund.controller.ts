import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { AuditService } from 'src/core/audit/audit.service';

import { PaymentService } from '../payment.service';
import { RefundPaymentDto, RefundResponseDto } from '../dto/refund-payment.dto';
import { AdminPaymentFilterDto } from '../dto/admin-payment-filter.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Payment Admin')
@ApiBearerAuth()
@Controller('admin/payments')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class RefundController {
    constructor(
        private readonly paymentService: PaymentService,
        private readonly auditService: AuditService,
    ) {}

    @Post(':id/refund')
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('payment:refund')
    @RateLimit({ max: 5, windowMs: 60_000 })
    @ApiOperation({ summary: 'Full refund payment — Phase 8 không support partial' })
    async refund(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: RefundPaymentDto,
        @Req() req: Request,
    ): Promise<RefundResponseDto> {
        const admin = req.user as AuthenticatedUser;
        const result = await this.paymentService.refund({
            paymentId: id,
            adminUserId: admin.id,
            reason: dto.reason,
            clientIp: req.ip ?? '127.0.0.1',
        });

        // Audit log
        this.auditService.log({
            userId: admin.id,
            action: 'payment.refund',
            entityType: 'Payment',
            entityId: id,
            newValue: {
                amount: result.amount,
                reason: dto.reason,
                providerRefundId: result.providerRefundId,
            },
        });

        return result;
    }

    @Get()
    @RequirePermissions('payment:read-all')
    @RateLimit({ max: 30, windowMs: 60_000 })
    @ApiOperation({ summary: 'List payments với filters (admin only)' })
    async listPayments(@Query() filter: AdminPaymentFilterDto) {
        return this.paymentService.listForAdmin(filter);
    }

    @Get(':id/transactions')
    @RequirePermissions('payment:read-all')
    @ApiOperation({ summary: 'Audit trail — tất cả PaymentTransaction của 1 Payment' })
    async getTransactions(@Param('id', ParseUUIDPipe) id: string) {
        return this.paymentService.getTransactionsForAdmin(id);
    }
}
