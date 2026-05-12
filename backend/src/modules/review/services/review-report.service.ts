import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ReviewStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { ReviewEventDispatcher } from '../dispatchers/review-event.dispatcher';
import { ReportReviewDto } from '../dto/report-review.dto';

const AUTO_FLAG_THRESHOLD = 3;
const AUTO_FLAG_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * ReviewReportService — Slice 3 user-report flow.
 *
 * Submit flow (atomic per transaction):
 *   1. Insert ReviewReport row (unique [reviewId, reporterId] → P2002 = duplicate report → 409)
 *   2. If review is currently PUBLISHED, count reports in the last 24h
 *   3. If count >= 3 → transition PUBLISHED → FLAGGED + emit `review.flagged`
 *
 * Aggregator policy:
 *   PUBLISHED → FLAGGED is intentionally NOT a `review.status_changed` event because
 *   the aggregator only tracks PUBLISHED rows. FLAGGED counts as "not aggregated" same
 *   as PUBLISHED isn't... wait, PUBLISHED IS aggregated. PUBLISHED → FLAGGED therefore
 *   SHOULD remove from aggregate, but here we emit `review.flagged` (separate channel)
 *   and rely on the FLAGGED handler to NOT touch the aggregate — the moderator's later
 *   PUBLISHED↔HIDDEN decision is where status_changed kicks in.
 *
 *   Slice 3 design choice: auto-flag is non-destructive for analytics. The review stays
 *   counted until a human moderator HIDES it via /admin/reviews/:id/status.
 */
@Injectable()
export class ReviewReportService {
    private readonly log = new Logger(ReviewReportService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly dispatcher: ReviewEventDispatcher,
    ) {}

    async submit(reporterId: string, reviewId: string, dto: ReportReviewDto): Promise<void> {
        const review = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: {
                id: true,
                status: true,
                userId: true,
                productId: true,
                rating: true,
                deletedAt: true,
            },
        });
        if (!review || review.deletedAt) throw new NotFoundException('Không tìm thấy đánh giá');
        if (review.userId === reporterId) {
            throw new BadRequestException('Không thể tự báo cáo đánh giá của mình');
        }

        try {
            await this.prisma.$transaction(async (tx) => {
                await tx.reviewReport.create({
                    data: {
                        reviewId,
                        reporterId,
                        reason: dto.reason,
                        detail: dto.detail ?? null,
                    },
                });

                // Only auto-flag fresh PUBLISHED reviews; anything else (FLAGGED, HIDDEN,
                // REMOVED) is already in a non-public state.
                if (review.status !== ReviewStatus.PUBLISHED) return;

                const recentCount = await tx.reviewReport.count({
                    where: {
                        reviewId,
                        createdAt: { gte: new Date(Date.now() - AUTO_FLAG_WINDOW_MS) },
                    },
                });
                if (recentCount < AUTO_FLAG_THRESHOLD) return;

                await tx.productReview.update({
                    where: { id: reviewId },
                    data: { status: ReviewStatus.FLAGGED },
                });
                await this.dispatcher.emitFlagged(tx, {
                    reviewId,
                    productId: review.productId,
                    reason: 'auto-threshold',
                });
                // PUBLISHED ↔ FLAGGED is a no-op for aggregator — don't emit status_changed.
            });
        } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                throw new ConflictException('Bạn đã báo cáo đánh giá này');
            }
            throw e;
        }
    }
}
