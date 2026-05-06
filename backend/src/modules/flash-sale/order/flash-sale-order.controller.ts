import { Body, Controller, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { UseIdempotency } from '@modules/idempotency/decorators/use-idempotency.decorator';

import { FlashSaleOrderService } from './flash-sale-order.service';
import { PlaceFlashSaleOrderDto } from '../dto/place-flash-sale-order.dto';

interface AuthenticatedUser {
    id: string;
}

@ApiTags('Flash Sale - Order')
@Controller('flash-sale/campaigns/:id')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class FlashSaleOrderController {
    constructor(private readonly orderService: FlashSaleOrderService) {}

    /**
     * Đặt hàng Flash Sale — endpoint duy nhất buyer dùng để mua trong campaign ACTIVE.
     *
     * Decorator chain (thứ tự matter — Nest áp từ trên xuống):
     *   - {@link RequirePermissions} `flash-sale:purchase` — block USER không có quyền
     *   - {@link UseIdempotency} — dedupe theo header `Idempotency-Key` ở DB
     *   - {@link RateLimit} `5 req / 10s` per IP+user (sliding window Redis)
     *
     * @param campaignId - UUID campaign (parse + validate qua ParseUUIDPipe)
     * @param dto - { skuId: UUID, quantity: 1..100 } — quantity capped để chống abuse
     * @param req - Express Request — `req.user` đã được JwtAuthGuard inject (id, role)
     * @returns Order PENDING với items inline; FE redirect tới `/orders/{order.id}`
     */
    @Post('purchase')
    @RequirePermissions('flash-sale:purchase')
    @UseIdempotency()
    @RateLimit({ max: 5, windowMs: 10_000 })
    @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID/ULID — Stripe-spec' })
    @ApiOperation({ summary: 'Place flash sale order — atomic Lua + DB tx + compensation' })
    purchase(@Param('id', ParseUUIDPipe) campaignId: string, @Body() dto: PlaceFlashSaleOrderDto, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.orderService.placeOrder(user.id, campaignId, dto);
    }
}
