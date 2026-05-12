import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { ModerateReviewDto } from '../dto/moderate-review.dto';
import { ReviewFilterDto } from '../dto/review-filter.dto';
import { ReviewListResponseDto, ReviewResponseDto } from '../dto/review-response.dto';
import { toReviewResponse } from '../mappers/review.mapper';
import { ReviewAdminService } from '../services/review-admin.service';

/**
 * ReviewAdminController — Slice 3 admin moderation surface.
 *
 *   GET   /admin/reviews/queue     — list FLAGGED reviews (cursor-paginated)
 *   PATCH /admin/reviews/:id/status — transition PUBLISHED ↔ HIDDEN
 *
 * Permission: `review:moderate` (DB-seed in Slice 7).
 */
@ApiTags('Admin Reviews')
@ApiBearerAuth()
@Controller({ path: 'admin/reviews', version: '1' })
@UseGuards(PoliciesGuard)
export class ReviewAdminController {
    constructor(private readonly admin: ReviewAdminService) {}

    @Get('queue')
    @RequirePermissions('review:moderate')
    @ApiOperation({ summary: 'Moderation queue — list FLAGGED reviews' })
    async queue(@Query() filter: ReviewFilterDto): Promise<ReviewListResponseDto> {
        const r = await this.admin.listFlagged(filter);
        return { items: r.items.map(toReviewResponse), nextCursor: r.nextCursor };
    }

    @Patch(':id/status')
    @RequirePermissions('review:moderate')
    @ApiOperation({ summary: 'Force PUBLISHED hoặc HIDDEN — emits review.status_changed' })
    async moderate(
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Body() dto: ModerateReviewDto,
    ): Promise<ReviewResponseDto> {
        const row = await this.admin.moderate(id, dto.status);
        return toReviewResponse(row);
    }
}
