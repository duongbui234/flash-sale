import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { ReviewFilterDto } from '../dto/review-filter.dto';
import { SellerReplyDto } from '../dto/seller-reply.dto';
import { ReviewListResponseDto, ReviewResponseDto } from '../dto/review-response.dto';
import { toReviewResponse } from '../mappers/review.mapper';
import { ReviewService } from '../services/review.service';

interface AuthenticatedUser {
    id: string;
}

/**
 * Phase 5.5 Slice 7 — Seller-facing review controller.
 *
 * Tách khỏi `ReviewController` (buyer-facing) vì:
 *   - Permission key khác (`review:reply` vs `review:read:own`).
 *   - URL path-prefix `seller/reviews` cho dễ apply rate-limit + ownership policies riêng.
 *   - Tránh trộn buyer/seller scope trên cùng resource.
 *
 * Endpoints:
 *   - GET   /v1/seller/reviews            → list reviews thuộc shops của seller (paginated)
 *   - PATCH /v1/seller/reviews/:id/reply  → seller phản hồi 1 review (one-shot)
 */
@ApiTags('Seller Reviews')
@Controller({ path: 'seller/reviews', version: '1' })
@UseGuards(PoliciesGuard)
export class ReviewSellerController {
    constructor(private readonly reviewService: ReviewService) {}

    @Get()
    @ApiBearerAuth()
    @RequirePermissions('review:read:own')
    @ApiOperation({ summary: 'List reviews thuộc shop của seller (cursor pagination)' })
    async listMyShop(@Req() req: Request, @Query() filter: ReviewFilterDto): Promise<ReviewListResponseDto> {
        const user = req.user as AuthenticatedUser;
        const result = await this.reviewService.listByShopOwner(user.id, filter);
        return { items: result.items.map(toReviewResponse), nextCursor: result.nextCursor };
    }

    @Patch(':id/reply')
    @ApiBearerAuth()
    @RequirePermissions('review:reply')
    @ApiOperation({ summary: 'Seller phản hồi review (one-shot — 409 nếu đã reply)' })
    async reply(
        @Req() req: Request,
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Body() dto: SellerReplyDto,
    ): Promise<ReviewResponseDto> {
        const user = req.user as AuthenticatedUser;
        const row = await this.reviewService.sellerReply(user.id, id, dto);
        return toReviewResponse(row);
    }
}
