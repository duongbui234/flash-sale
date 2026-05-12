import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ReviewStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { encodeCursor, decodeCursor } from 'src/shared/utils/cursor';
import { ReviewEventDispatcher } from '../dispatchers/review-event.dispatcher';
import { ReviewFilterDto } from '../dto/review-filter.dto';

/**
 * ReviewAdminService — Slice 3 moderation queue + status transitions.
 *
 * `listFlagged` powers the admin queue (status=FLAGGED, deletedAt=null, cursor-paginated).
 *
 * `moderate(reviewId, nextStatus)`:
 *   - Validates the row exists and isn't already at nextStatus.
 *   - Updates status atomically and emits `review.status_changed` with prev+next status.
 *   - The aggregator consumer listens to this event and applies the delta:
 *       * PUBLISHED → HIDDEN  → remove rating from aggregate
 *       * HIDDEN    → PUBLISHED → add rating to aggregate
 *       * FLAGGED   → HIDDEN  → no-op (FLAGGED wasn't aggregated)
 *       * FLAGGED   → PUBLISHED → add rating to aggregate
 */
@Injectable()
export class ReviewAdminService {
    private readonly log = new Logger(ReviewAdminService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly dispatcher: ReviewEventDispatcher,
    ) {}

    async listFlagged(filter: ReviewFilterDto) {
        const where: Prisma.ProductReviewWhereInput = {
            status: ReviewStatus.FLAGGED,
            deletedAt: null,
        };
        const cursor = filter.cursor ? decodeCursor(filter.cursor) : null;
        const limit = filter.limit ?? 20;

        const rows = await this.prisma.productReview.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
        });

        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const last = items[items.length - 1];
        const nextCursor = hasMore && last ? encodeCursor({ id: last.id, createdAt: last.createdAt }) : null;
        return { items, nextCursor };
    }

    async moderate(reviewId: string, nextStatus: typeof ReviewStatus.PUBLISHED | typeof ReviewStatus.HIDDEN) {
        const row = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: {
                id: true,
                status: true,
                productId: true,
                rating: true,
                deletedAt: true,
            },
        });
        if (!row || row.deletedAt) throw new NotFoundException('Không tìm thấy đánh giá');
        if (row.status === nextStatus) {
            throw new BadRequestException(`Đánh giá đã ở trạng thái ${nextStatus}`);
        }

        return this.prisma.$transaction(async (tx) => {
            const updated = await tx.productReview.update({
                where: { id: reviewId },
                data: { status: nextStatus },
            });
            await this.dispatcher.emitStatusChanged(tx, {
                reviewId,
                productId: row.productId,
                rating: row.rating,
                prevStatus: row.status,
                nextStatus,
            });
            return updated;
        });
    }
}
