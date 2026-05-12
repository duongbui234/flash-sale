import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ReviewStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

/**
 * ReviewVoteService — Slice 4 helpful-votes.
 *
 * Contract:
 *   - 1 user ↔ 1 review = at most 1 vote (DB unique constraint uniq_review_vote)
 *   - toggle() flips state idempotently; helpfulCount luôn được rebuild từ COUNT(*)
 *   - Chỉ vote được trên review PUBLISHED + chưa soft-delete
 *
 * Concurrency:
 *   - Dùng `SELECT ... FOR UPDATE` trên product_reviews row làm anchor lock
 *     → tránh race khi 2 request cùng toggle/cùng update helpfulCount
 *   - Race nhỏ chen giữa pre-check `findUnique` và `create` được bắt qua P2002
 *     (unique vi phạm) → coi như no-op (đã có vote rồi)
 */
@Injectable()
export class ReviewVoteService {
    private readonly log = new Logger(ReviewVoteService.name);

    constructor(private readonly prisma: PrismaService) {}

    async toggle(userId: string, reviewId: string): Promise<{ voted: boolean; helpfulCount: number }> {
        const review = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: { id: true, status: true, deletedAt: true },
        });
        if (!review || review.deletedAt || review.status !== ReviewStatus.PUBLISHED) {
            throw new NotFoundException('Đánh giá không tồn tại hoặc đã ẩn');
        }

        return this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM catalog.product_reviews WHERE id = ${reviewId}::uuid FOR UPDATE`;

            const existing = await tx.reviewVote.findUnique({
                where: { reviewId_userId: { reviewId, userId } },
                select: { id: true },
            });

            if (existing) {
                await tx.reviewVote.delete({ where: { id: existing.id } });
            } else {
                try {
                    await tx.reviewVote.create({ data: { reviewId, userId } });
                } catch (e) {
                    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                        // Lost race trên unique(reviewId, userId); treat as no-op (đã vote rồi)
                    } else throw e;
                }
            }

            const count = await tx.reviewVote.count({ where: { reviewId } });
            await tx.productReview.update({
                where: { id: reviewId },
                data: { helpfulCount: count },
            });
            return { voted: !existing, helpfulCount: count };
        });
    }

    async unvote(userId: string, reviewId: string): Promise<{ helpfulCount: number }> {
        return this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM catalog.product_reviews WHERE id = ${reviewId}::uuid FOR UPDATE`;
            await tx.reviewVote.deleteMany({ where: { reviewId, userId } });
            const count = await tx.reviewVote.count({ where: { reviewId } });
            await tx.productReview.update({
                where: { id: reviewId },
                data: { helpfulCount: count },
            });
            return { helpfulCount: count };
        });
    }
}
