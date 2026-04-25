import { BadRequestException, Body, Controller, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';

import { CheckoutService } from './checkout.service';
import { CheckoutDto } from './dto/checkout.dto';
import { CHECKOUT_ERROR_CODE } from './checkout.constants';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Checkout')
@Controller('checkout')
@ApiBearerAuth()
export class CheckoutController {
    constructor(private readonly checkoutService: CheckoutService) {}

    @Post()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('order:create')
    @ApiOperation({
        summary: 'Tạo orders từ giỏ hàng (1 order/shop). Reserve inventory atomic + idempotent retry.',
    })
    @ApiHeader({
        name: 'Idempotency-Key',
        required: true,
        description: 'Unique key (UUID hoặc nanoid) — gửi cùng key khi retry để tránh trùng đơn',
        example: '550e8400-e29b-41d4-a716-446655440000',
    })
    @ResponseMessage('Đặt hàng thành công')
    @ApiResponse({ status: 201, description: '{ groupId, orders[], totalAmount }' })
    @ApiResponse({ status: 400, description: 'Idempotency-Key missing hoặc cart trống' })
    @ApiResponse({ status: 401, description: 'Chưa login' })
    @ApiResponse({ status: 403, description: 'Không có permission order:create' })
    @ApiResponse({ status: 409, description: 'Có sản phẩm hết hàng tại bước reserve' })
    @ApiResponse({ status: 422, description: 'Cart validation fail (SKU/shop/product inactive)' })
    async checkout(
        @Body() dto: CheckoutDto,
        @Headers('idempotency-key') idempotencyKey: string | undefined,
        @Req() req: Request,
    ) {
        // Validate header sớm — fail fast trước khi vào service
        if (!idempotencyKey || idempotencyKey.trim().length === 0) {
            throw new BadRequestException({
                code: CHECKOUT_ERROR_CODE.IDEMPOTENCY_KEY_MISSING,
                message: 'Idempotency-Key header is required',
            });
        }
        if (idempotencyKey.length > 255) {
            throw new BadRequestException({
                code: CHECKOUT_ERROR_CODE.IDEMPOTENCY_KEY_MISSING,
                message: 'Idempotency-Key tối đa 255 ký tự',
            });
        }

        const userId = (req.user as AuthenticatedUser).id;
        return this.checkoutService.checkout(userId, dto, idempotencyKey.trim());
    }
}
