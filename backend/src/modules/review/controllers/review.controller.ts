import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from 'src/common/decorators/public.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { UseIdempotency } from '@modules/idempotency/decorators/use-idempotency.decorator';
import { CreateReviewDto } from '../dto/create-review.dto';
import { UpdateReviewDto } from '../dto/update-review.dto';
import { ReportReviewDto } from '../dto/report-review.dto';
import { ReviewFilterDto } from '../dto/review-filter.dto';
import { ReviewListResponseDto, ReviewResponseDto } from '../dto/review-response.dto';
import { toReviewResponse } from '../mappers/review.mapper';
import { ReviewReportService } from '../services/review-report.service';
import { ReviewService } from '../services/review.service';

interface AuthenticatedUser {
    id: string;
}

@ApiTags('Reviews')
@ApiBearerAuth()
@Controller({ path: 'reviews', version: '1' })
@UseGuards(PoliciesGuard)
export class ReviewController {
    constructor(
        private readonly reviewService: ReviewService,
        private readonly reportService: ReviewReportService,
    ) {}

    @Post()
    @RequirePermissions('review:create')
    @RateLimit({ max: 3, windowMs: 60 * 60 * 1000 }) // 3/hour/user — chống review spam
    @UseIdempotency()
    @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID/ULID — Stripe-spec' })
    @ApiOperation({ summary: 'Tạo đánh giá cho 1 order item đã COMPLETED' })
    async create(@Body() dto: CreateReviewDto, @Req() req: Request): Promise<ReviewResponseDto> {
        const user = req.user as AuthenticatedUser;
        const review = await this.reviewService.create(user.id, dto);
        return toReviewResponse(review);
    }

    @Get('me')
    @RequirePermissions('review:read:own')
    @ApiOperation({ summary: 'List reviews của chính user (cursor pagination)' })
    async listMine(@Query() filter: ReviewFilterDto, @Req() req: Request): Promise<ReviewListResponseDto> {
        const user = req.user as AuthenticatedUser;
        const result = await this.reviewService.listByUser(user.id, filter);
        return { items: result.items.map(toReviewResponse), nextCursor: result.nextCursor };
    }

    @Delete(':id')
    @RequirePermissions('review:delete:own')
    @HttpCode(204)
    @ApiOperation({ summary: 'Soft-delete review (chỉ owner)' })
    async softDelete(
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Req() req: Request,
    ): Promise<void> {
        const user = req.user as AuthenticatedUser;
        await this.reviewService.softDelete(user.id, id);
    }

    @Patch(':id')
    @ApiBearerAuth()
    @UseGuards(PoliciesGuard)
    @RequirePermissions('review:update:own')
    @UseIdempotency({ required: false })
    @ApiOperation({ summary: 'Edit own review trong window 24h (tối đa 3 lần)' })
    async update(
        @Req() req: Request,
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Body() dto: UpdateReviewDto,
    ): Promise<ReviewResponseDto> {
        const user = req.user as AuthenticatedUser;
        const row = await this.reviewService.update(user.id, id, dto);
        return toReviewResponse(row);
    }

    @Post(':id/reports')
    @RequirePermissions('review:report')
    @RateLimit({ max: 5, windowMs: 24 * 60 * 60 * 1000 }) // 5/day/user — chống mass-report harassment
    @HttpCode(204)
    @ApiOperation({ summary: 'Báo cáo 1 review — auto-FLAG nếu >=3 reports trong 24h' })
    async report(
        @Req() req: Request,
        @Param('id', new ParseUUIDPipe({ version: undefined })) reviewId: string,
        @Body() dto: ReportReviewDto,
    ): Promise<void> {
        const user = req.user as AuthenticatedUser;
        await this.reportService.submit(user.id, reviewId, dto);
    }
}

/**
 * Public read controller — list PUBLISHED reviews của 1 product.
 * @Public() để bypass JwtAuthGuard (global APP_GUARD trong AppModule).
 */
@ApiTags('Products')
@Controller({ path: 'products', version: '1' })
export class ProductReviewListController {
    constructor(private readonly reviewService: ReviewService) {}

    @Get(':productId/reviews')
    @Public()
    @ApiOperation({ summary: 'Public — list PUBLISHED reviews cho 1 product' })
    async listByProduct(
        @Param('productId', new ParseUUIDPipe({ version: undefined })) productId: string,
        @Query() filter: ReviewFilterDto,
    ): Promise<ReviewListResponseDto> {
        const result = await this.reviewService.listByProduct(productId, filter);
        return { items: result.items.map(toReviewResponse), nextCursor: result.nextCursor };
    }
}
