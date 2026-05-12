import { Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { ReviewVoteService } from '../services/review-vote.service';

interface AuthenticatedUser {
    id: string;
}

/**
 * ReviewVoteController — Slice 4 helpful votes.
 *
 * Endpoints:
 *   - POST   /v1/reviews/:id/votes  → toggle (idempotent flip)
 *   - DELETE /v1/reviews/:id/votes  → explicit unvote (idempotent)
 *
 * Lý do tách thành controller riêng (thay vì gộp vào ReviewController):
 *   - SRP: ReviewController = CRUD reviews; ReviewVoteController = vote toggle
 *   - Tránh DI cycle nếu sau này VoteService cần ReviewService và ngược lại
 */
@ApiTags('Reviews')
@Controller({ path: 'reviews', version: '1' })
@UseGuards(PoliciesGuard)
export class ReviewVoteController {
    constructor(private readonly votes: ReviewVoteService) {}

    @Post(':id/votes')
    @ApiBearerAuth()
    @RequirePermissions('review:vote')
    @RateLimit({ max: 30, windowMs: 60 * 1000 }) // 30/min/user — chống auto-vote bot
    @ApiOperation({ summary: 'Toggle helpful vote (vote/unvote)' })
    async toggle(
        @Req() req: Request,
        @Param('id', new ParseUUIDPipe({ version: undefined })) reviewId: string,
    ): Promise<{ voted: boolean; helpfulCount: number }> {
        const user = req.user as AuthenticatedUser;
        return this.votes.toggle(user.id, reviewId);
    }

    @Delete(':id/votes')
    @ApiBearerAuth()
    @RequirePermissions('review:vote')
    @HttpCode(200)
    @ApiOperation({ summary: 'Explicit unvote — idempotent no-op nếu chưa vote' })
    async unvote(
        @Req() req: Request,
        @Param('id', new ParseUUIDPipe({ version: undefined })) reviewId: string,
    ): Promise<{ helpfulCount: number }> {
        const user = req.user as AuthenticatedUser;
        return this.votes.unvote(user.id, reviewId);
    }
}
