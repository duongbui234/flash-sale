import { Injectable, Logger } from '@nestjs/common';
import { Prisma, ReviewStatus } from 'src/generated/prisma/client';

// ============================================================================
// ReviewAggregationService — pure aggregation math, KHÔNG mở $transaction.
//
// Mọi method nhận `tx: Prisma.TransactionClient` từ caller (consumer) → đảm bảo
// SELECT FOR UPDATE + UPDATE Product hot fields chạy chung tx với dedup row +
// processed_events row. Tx này được mở bởi BaseConsumer.dispatch.
//
// Tại sao "FOR UPDATE" ở consumer thay vì service?
//   FOR UPDATE phải execute TRƯỚC khi service tính avg/distribution. Consumer
//   chịu trách nhiệm acquire row lock (xem review-aggregation.consumer.ts) →
//   service tính toán + UPDATE trong tx đã lock → no lost-update với concurrent
//   consumers cùng product.
// ============================================================================

type Distribution = Record<'1' | '2' | '3' | '4' | '5', number>;
const ZERO_DIST: Distribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };

/**
 * Convert JSONB column → typed Distribution.
 *
 * `Product.starDistribution` default trong schema là `{"1":0,...,"5":0}` nên
 * thực tế luôn có shape đúng. Defensive parse vẫn cần phòng trường hợp:
 *   - Backfill SQL chưa chạy → null
 *   - Drift schema do migration sai → key thiếu/ghi sai
 * Coerce mọi key về Number → tránh string concat khi inc.
 */
function distFrom(json: unknown): Distribution {
    if (!json || typeof json !== 'object') return { ...ZERO_DIST };
    const d = json as Record<string, unknown>;
    return {
        '1': Number(d['1'] ?? 0),
        '2': Number(d['2'] ?? 0),
        '3': Number(d['3'] ?? 0),
        '4': Number(d['4'] ?? 0),
        '5': Number(d['5'] ?? 0),
    };
}

@Injectable()
export class ReviewAggregationService {
    private readonly logger = new Logger(ReviewAggregationService.name);

    /**
     * Apply review CREATE: avg += (rating - prevAvg)/(prevCount+1), count++.
     *
     * Decimal arithmetic: prev avg ép về Number để dễ math, kết quả về lại
     * Prisma.Decimal qua toFixed(2) để khớp @db.Decimal(3,2). 2 chữ số sau dấu
     * phẩy đủ chính xác cho "4.50 stars" hiển thị UI.
     */
    async applyCreate(
        tx: Prisma.TransactionClient,
        productId: string,
        rating: number,
    ): Promise<{ avg: number; count: number }> {
        const product = await tx.product.findUniqueOrThrow({
            where: { id: productId },
            select: { avgRating: true, reviewCount: true, starDistribution: true },
        });
        const prevAvg = product.avgRating ? Number(product.avgRating) : 0;
        const prevCount = product.reviewCount;
        const newCount = prevCount + 1;
        const newAvg = (prevAvg * prevCount + rating) / newCount;

        const dist = distFrom(product.starDistribution);
        dist[String(rating) as keyof Distribution] += 1;

        await tx.product.update({
            where: { id: productId },
            data: {
                avgRating: new Prisma.Decimal(newAvg.toFixed(2)),
                reviewCount: newCount,
                starDistribution: dist,
                ratingUpdatedAt: new Date(),
            },
        });
        return { avg: newAvg, count: newCount };
    }

    /**
     * Apply review REMOVE/HIDDEN: count--, recompute avg, decrement bucket.
     * Khi count==0 → avg=null (không có data) thay vì 0 → UI render "Chưa có đánh giá".
     */
    async applyRemove(
        tx: Prisma.TransactionClient,
        productId: string,
        rating: number,
    ): Promise<{ avg: number | null; count: number }> {
        const product = await tx.product.findUniqueOrThrow({
            where: { id: productId },
            select: { avgRating: true, reviewCount: true, starDistribution: true },
        });
        const prevAvg = product.avgRating ? Number(product.avgRating) : 0;
        const prevCount = product.reviewCount;
        const newCount = Math.max(prevCount - 1, 0);

        const dist = distFrom(product.starDistribution);
        const key = String(rating) as keyof Distribution;
        dist[key] = Math.max(dist[key] - 1, 0);

        const newAvg = newCount === 0 ? null : (prevAvg * prevCount - rating) / newCount;

        await tx.product.update({
            where: { id: productId },
            data: {
                avgRating: newAvg === null ? null : new Prisma.Decimal(newAvg.toFixed(2)),
                reviewCount: newCount,
                starDistribution: dist,
                ratingUpdatedAt: new Date(),
            },
        });
        return { avg: newAvg, count: newCount };
    }

    /**
     * Apply review EDIT: avg += (newRating - oldRating)/count, count không đổi.
     * Distribution: bucket[old]--, bucket[new]++.
     * Nếu count<=0 → review không nằm trong aggregate (đã remove song parallel) → no-op.
     */
    async applyEdit(
        tx: Prisma.TransactionClient,
        productId: string,
        oldRating: number,
        newRating: number,
    ): Promise<void> {
        if (oldRating === newRating) return;
        const product = await tx.product.findUniqueOrThrow({
            where: { id: productId },
            select: { avgRating: true, reviewCount: true, starDistribution: true },
        });
        const prevAvg = product.avgRating ? Number(product.avgRating) : 0;
        const count = product.reviewCount;
        if (count <= 0) return;
        const newAvg = (prevAvg * count - oldRating + newRating) / count;

        const dist = distFrom(product.starDistribution);
        const oldKey = String(oldRating) as keyof Distribution;
        const newKey = String(newRating) as keyof Distribution;
        dist[oldKey] = Math.max(dist[oldKey] - 1, 0);
        dist[newKey] += 1;

        await tx.product.update({
            where: { id: productId },
            data: {
                avgRating: new Prisma.Decimal(newAvg.toFixed(2)),
                starDistribution: dist,
                ratingUpdatedAt: new Date(),
            },
        });
    }

    /**
     * Apply status change — delegate sang applyCreate/applyRemove tuỳ chiều chuyển.
     * Inclusion rule: PUBLISHED + FLAGGED nằm trong aggregate (FLAGGED = visible
     * nhưng cảnh báo). HIDDEN + REMOVED bị loại.
     */
    async applyStatusChange(
        tx: Prisma.TransactionClient,
        productId: string,
        rating: number,
        prevStatus: ReviewStatus,
        nextStatus: ReviewStatus,
    ): Promise<void> {
        const wasIncluded = prevStatus === ReviewStatus.PUBLISHED || prevStatus === ReviewStatus.FLAGGED;
        const willInclude = nextStatus === ReviewStatus.PUBLISHED || nextStatus === ReviewStatus.FLAGGED;
        if (wasIncluded === willInclude) return;
        if (!wasIncluded && willInclude) await this.applyCreate(tx, productId, rating);
        else await this.applyRemove(tx, productId, rating);
    }

    /**
     * Rebuild Product hot fields từ scratch — dùng cho admin reconcile/backfill.
     * Quét toàn bộ review PUBLISHED+FLAGGED, deletedAt IS NULL của product.
     */
    async rebuild(tx: Prisma.TransactionClient, productId: string): Promise<void> {
        const rows = await tx.productReview.findMany({
            where: {
                productId,
                deletedAt: null,
                status: { in: [ReviewStatus.PUBLISHED, ReviewStatus.FLAGGED] },
            },
            select: { rating: true },
        });
        if (rows.length === 0) {
            await tx.product.update({
                where: { id: productId },
                data: {
                    avgRating: null,
                    reviewCount: 0,
                    starDistribution: ZERO_DIST,
                    ratingUpdatedAt: new Date(),
                },
            });
            return;
        }
        const dist = { ...ZERO_DIST };
        let sum = 0;
        for (const r of rows) {
            dist[String(r.rating) as keyof Distribution] += 1;
            sum += r.rating;
        }
        const avg = sum / rows.length;
        await tx.product.update({
            where: { id: productId },
            data: {
                avgRating: new Prisma.Decimal(avg.toFixed(2)),
                reviewCount: rows.length,
                starDistribution: dist,
                ratingUpdatedAt: new Date(),
            },
        });
    }
}
