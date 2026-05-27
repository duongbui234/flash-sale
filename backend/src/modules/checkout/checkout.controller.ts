import { BadRequestException, Body, Controller, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { VoucherService } from '@modules/voucher/voucher.service';
import { PreviewDiscountDto } from '@modules/voucher/dto/preview-discount.dto';
import { PrismaService } from 'src/core/database/prisma.service';
import { Prisma } from 'src/generated/prisma/client';
import { PERMISSIONS } from '@flash-sale/shared-types';

import { CheckoutService } from './checkout.service';
import { CheckoutDto } from './dto/checkout.dto';
import { CHECKOUT_ERROR_CODE, SHIPPING_FEE_FLAT } from './checkout.constants';
import { groupItemsByShop } from './checkout.utils';
import { TokenBucket } from 'src/throttler/token-bucket.decorator';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Checkout')
@Controller('checkout')
@ApiBearerAuth()
export class CheckoutController {
    constructor(
        private readonly checkoutService: CheckoutService,
        private readonly voucher: VoucherService,
        private readonly prisma: PrismaService,
    ) {}

    @Post()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('order:create')
    @TokenBucket({ name: 'checkout' })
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

    @Post('preview-discount')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.CART.READ)
    @ApiOperation({
        summary: 'Preview discount cho cart hiện tại — KHÔNG mutate (autoClaim=false).',
    })
    @ApiResponse({
        status: 200,
        description: '{ perOrder[], breakdown, totalDiscount, finalAmount, warnings, blocking }',
    })
    async previewDiscount(@Req() req: Request, @Body() dto: PreviewDiscountDto) {
        const userId = (req.user as AuthenticatedUser).id;

        // Read active cart's selected items directly — không gọi qua CartService để tránh
        // side-effect getOrCreate. Empty cart → trả về shape rỗng với blocking message.
        const cart = await this.prisma.cart.findFirst({
            where: { userId, status: 'ACTIVE' },
        });
        if (!cart) {
            return {
                perOrder: [],
                breakdown: { platform: '0', shop: {}, shipping: '0' },
                totalDiscount: '0',
                finalAmount: '0',
                warnings: [],
                blocking: ['Cart trống'],
            };
        }
        const items = await this.prisma.cartItem.findMany({
            where: { cartId: cart.id, isSelected: true },
        });
        if (items.length === 0) {
            return {
                perOrder: [],
                breakdown: { platform: '0', shop: {}, shipping: '0' },
                totalDiscount: '0',
                finalAmount: '0',
                warnings: [],
                blocking: ['Cart trống'],
            };
        }

        const groups = groupItemsByShop(items);
        const orders = groups.map((g) => ({
            shopId: g.shopId,
            subTotal: g.items.reduce(
                (acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)),
                new Prisma.Decimal(0),
            ),
            shippingFee: SHIPPING_FEE_FLAT,
        }));

        const result = await this.voucher.validateAndCompute({
            userId,
            orders,
            couponCodes: dto.couponCodes ?? [],
            autoClaim: false,
        });

        // Serialize Decimal → string for HTTP transport (JSON không có Decimal type)
        return {
            perOrder: result.perOrder.map((o) => ({
                shopId: o.shopId,
                discount: o.discount.toString(),
                shippingFee: o.shippingFee.toString(),
            })),
            breakdown: {
                platform: result.breakdown.platform.toString(),
                shop: Object.fromEntries(
                    Array.from(result.breakdown.shop.entries()).map(([k, v]) => [k, v.toString()]),
                ),
                shipping: result.breakdown.shipping.toString(),
            },
            totalDiscount: result.totalDiscount.toString(),
            finalAmount: result.finalAmount.toString(),
            warnings: result.warnings,
            blocking: result.blocking,
        };
    }
}
