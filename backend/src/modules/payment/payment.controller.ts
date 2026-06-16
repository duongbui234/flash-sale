import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Headers,
    Param,
    ParseUUIDPipe,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { UseIdempotency } from '@modules/idempotency/decorators/use-idempotency.decorator';

import { PaymentService } from './payment.service';
import { CreatePaymentDto, CreatePaymentResponseDto } from './dto/create-payment.dto';
import { PaymentProviderInfoDto } from './dto/payment-provider-info.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Payment')
@ApiBearerAuth()
@Controller('payments')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class PaymentController {
    constructor(private readonly paymentService: PaymentService) {}

    @Post()
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('payment:create')
    @RateLimit({ max: 10, windowMs: 60_000 })
    @UseIdempotency()
    @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID v4 (min 10 chars)' })
    @ApiOperation({ summary: 'Tạo payment cho groupId — idempotent qua Idempotency-Key header' })
    async createPayment(
        @Body() dto: CreatePaymentDto,
        @Req() req: Request,
        @Headers('idempotency-key') idempotencyKey: string,
    ): Promise<CreatePaymentResponseDto> {
        if (!idempotencyKey || idempotencyKey.length < 10) {
            throw new BadRequestException({
                code: 'MISSING_IDEMPOTENCY_KEY',
                message: 'Header Idempotency-Key required (min 10 chars)',
            });
        }

        const user = req.user as AuthenticatedUser;
        const result = await this.paymentService.createPayment({
            userId: user.id,
            dto,
            idempotencyKey,
            clientIp: req.ip ?? '127.0.0.1',
            userAgent: req.headers['user-agent'],
        });

        return {
            paymentId: result.paymentId,
            paymentUrl: result.paymentUrl,
            amount: result.amount.toString(),
            currencyCode: result.currencyCode,
            provider: result.provider,
            expiredAt: result.expiredAt.toISOString(),
        };
    }

    // QUAN TRỌNG: route '/providers' phải đặt TRƯỚC '/:id' để NestJS không
    // match 'providers' thành UUID param (sẽ fail ParseUUIDPipe).
    @Get('providers')
    @RequirePermissions('payment:read')
    @RateLimit({ max: 60, windowMs: 60_000 })
    @ApiOperation({ summary: 'List payment providers khả dụng' })
    listProviders(): PaymentProviderInfoDto[] {
        return this.paymentService.listProviders();
    }

    @Get(':id')
    @RequirePermissions('payment:read')
    @RateLimit({ max: 60, windowMs: 60_000 })
    @ApiOperation({ summary: 'Get payment status — FE poll mỗi 1-2s' })
    async getPayment(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const payment = await this.paymentService.getPaymentForUser(id, user.id);
        return {
            id: payment.id,
            groupId: payment.groupId,
            status: payment.status,
            provider: payment.provider,
            amount: payment.amount.toString(),
            refundedAmount: payment.refundedAmount.toString(),
            currencyCode: payment.currencyCode,
            paidAt: payment.paidAt?.toISOString() ?? null,
            failedAt: payment.failedAt?.toISOString() ?? null,
            refundedAt: payment.refundedAt?.toISOString() ?? null,
            expiredAt: payment.expiredAt.toISOString(),
            failureCode: payment.failureCode,
            createdAt: payment.createdAt.toISOString(),
        };
    }
}
