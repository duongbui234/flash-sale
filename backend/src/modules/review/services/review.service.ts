import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, ProductReview, RefundRequestStatus, ReviewStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { encodeCursor, decodeCursor } from 'src/shared/utils/cursor';
import { CreateReviewDto } from '../dto/create-review.dto';
import { UpdateReviewDto } from '../dto/update-review.dto';
import { SellerReplyDto } from '../dto/seller-reply.dto';
import { ReviewFilterDto, ReviewSort } from '../dto/review-filter.dto';
import { assertReviewable, assertEditable, OrderItemContext } from '../helpers/review-window';
import { ReviewEventDispatcher } from '../dispatchers/review-event.dispatcher';
import { ProfanityService } from './profanity.service';
import { MinioService } from 'src/core/storage/minio.service';
import { FILE_TYPE } from 'src/core/storage/minio.constants';

// ───────────────── Phase 5.5 Slice 5 — media URL host/bucket guard ─────────────────
//
// Server-side validator chống smuggling URL ngoại lai vào `images` / `videoUrl`.
// Project dùng MỘT shared bucket (`flashsale`) với date-prefix folder, không phải
// bucket riêng `review-images` / `review-videos` — nên validator chỉ check:
//   1. URL parse hợp lệ
//   2. host khớp MINIO_ENDPOINT:MINIO_PORT (chặn URL trỏ host khác)
//   3. pathname bắt đầu bằng `/<MINIO_BUCKET>/` (chặn URL trỏ bucket khác)
//
// Phân biệt image vs video TRONG cùng bucket là không khả thi ở URL-level
// (key chỉ là `YYYY/MM/DD/<uuid>.ext`, không có prefix `review-images/`).
// Cách enforce strict: yêu cầu client gọi `/upload/confirm` để gắn entityType=
// REVIEW_IMAGE / REVIEW_VIDEO vào FileReference → DB-level check (sẽ làm ở
// slice sau khi gắn review vào FileReference flow). Hiện tại host+bucket
// check đủ để chặn URL ngoại lai (SSRF/typo-squat).
const MINIO_HOST = `${process.env.MINIO_ENDPOINT ?? 'localhost'}:${process.env.MINIO_PORT ?? '9000'}`;
const MINIO_BUCKET_PREFIX = `/${process.env.MINIO_BUCKET ?? 'flashsale'}/`;

function assertMediaUrl(url: string, kind: 'image' | 'video'): void {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        throw new BadRequestException(`URL ${kind} không hợp lệ`);
    }
    if (u.host !== MINIO_HOST) {
        throw new BadRequestException(`Host ${kind} không được phép`);
    }
    if (!u.pathname.startsWith(MINIO_BUCKET_PREFIX)) {
        throw new BadRequestException(`Bucket ${kind} không được phép`);
    }
}

/**
 * Extract `<folder>/<uuid>.<ext>` (FileObject.objectKey) from full MinIO URL
 * `http://<host>:<port>/<bucket>/<folder>/<uuid>.<ext>`.
 *
 * Trả về `null` nếu URL malformed hoặc pathname không có ít nhất 2 segments
 * (bucket + key) — caller decide warn/skip.
 */
function extractObjectKey(url: string): string | null {
    try {
        const u = new URL(url);
        // Path: /<bucket>/<folder>/<uuid>.<ext> → bỏ leading slash + bucket
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length < 2) return null;
        return parts.slice(1).join('/'); // <folder>/<uuid>.<ext>
    } catch {
        return null;
    }
}

/**
 * ReviewService — Slice 1 (CRUD + soft-delete) cho phase 5.5.
 *
 * Cross-schema soft FK:
 *   - `ProductReview` (catalog) gắn vào `OrderItem` (trading) qua `order_item_id`
 *   - KHÔNG có @relation Prisma vì khác schema → resolve qua raw SQL JOIN trong `loadOrderItemContext`
 *   - Source-of-truth: `trading.order_items` (sku_id) → `catalog.product_skus` (product_id) → `catalog.products` (shop_id)
 *
 * Eligibility anchor (`completedAt` field name trong context):
 *   - DB không có `orders.completed_at` — review window được tính từ `orders.delivered_at`
 *   - Đặt vào `ctx.completedAt` cho consistent với contract của `review-window.ts` helper
 *   - 30 ngày từ `deliveredAt` (xem REVIEW_WINDOW_DAYS trong helper)
 */
@Injectable()
export class ReviewService {
    private readonly logger = new Logger(ReviewService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly dispatcher: ReviewEventDispatcher,
        private readonly profanity: ProfanityService,
        private readonly minio: MinioService,
    ) {}

    /**
     * Tạo review + emit `review.created` outbox event.
     *
     * Toàn bộ atomic trong `$transaction`:
     *   1. Insert ProductReview row (PUBLISHED, isVerified=true)
     *   2. Ghi outbox row event="review.created" với payload {reviewId, productId, rating, ...}
     *
     * Nếu (2) fail → tx rollback → review row biến mất → consumer aggregation
     * không bao giờ thấy ghost event. Nếu publisher cron fail sau commit → row PENDING
     * tồn tại, tick sau republish (at-least-once + consumer dedup).
     */
    async create(userId: string, dto: CreateReviewDto): Promise<ProductReview> {
        const ctx = await this.loadOrderItemContext(dto.orderItemId);
        assertReviewable(ctx, userId);
        if (!ctx) throw new NotFoundException();

        // Pre-check unique để trả về 409 trước khi vào tx (tránh phải rollback insert).
        // Đây chỉ là fast path UX — nếu race giữa 2 request → bắt bằng P2002 catch ở dưới.
        const existing = await this.prisma.productReview.findUnique({
            where: { orderItemId: dto.orderItemId },
            select: { id: true },
        });
        if (existing) throw new ConflictException('Bạn đã đánh giá mục đơn hàng này');

        // Profanity scan (slice 3): heavy >=1 OR mild >=3 → FLAGGED instead of PUBLISHED.
        // FLAGGED status keeps the row out of public listings and the aggregator skips it
        // (PUBLISHED-only filter trong listByProduct + applyCreate); admin can later
        // restore via PATCH /admin/reviews/:id/status.
        const scan = this.profanity.scan(dto.comment);
        const status = scan.shouldFlag ? ReviewStatus.FLAGGED : ReviewStatus.PUBLISHED;

        // Phase 5.5 Slice 5 — chặn URL media ngoại lai trước khi commit insert.
        // Validator này chạy ngoài tx để fail fast (400) thay vì rollback inserted row.
        for (const url of dto.images ?? []) assertMediaUrl(url, 'image');
        if (dto.videoUrl) assertMediaUrl(dto.videoUrl, 'video');

        try {
            const review = await this.prisma.$transaction(async (tx) => {
                const inserted = await tx.productReview.create({
                    data: {
                        productId: ctx.productId,
                        orderId: ctx.orderId,
                        orderItemId: dto.orderItemId,
                        userId,
                        shopId: ctx.shopId,
                        rating: dto.rating,
                        comment: dto.comment ?? null,
                        images: dto.images ?? [],
                        videoUrl: dto.videoUrl ?? null,
                        status,
                        isVerified: true,
                        profanityHits: scan.hits.length ? { hits: scan.hits, score: scan.score } : Prisma.JsonNull,
                    },
                });

                await this.dispatcher.emitCreated(tx, {
                    reviewId: inserted.id,
                    productId: inserted.productId,
                    userId: inserted.userId,
                    shopId: inserted.shopId,
                    orderId: inserted.orderId,
                    orderItemId: inserted.orderItemId,
                    rating: inserted.rating,
                    status: inserted.status,
                    isAutoFlag: scan.shouldFlag,
                });

                return inserted;
            });

            // Phase 5.5 — link media to FileReference (best-effort, sau commit).
            // confirmUpload là cross-aggregate op (FileObject/FileReference), không thuộc
            // review TX. Nếu fail: log warn, KHÔNG rollback review (đã commit).
            await this.attachMediaReferences(review.id, userId, dto.images ?? [], dto.videoUrl ?? null);

            return review;
        } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                throw new ConflictException('Bạn đã đánh giá mục đơn hàng này');
            }
            throw e;
        }
    }

    async listByProduct(productId: string, filter: ReviewFilterDto) {
        const where: Prisma.ProductReviewWhereInput = {
            productId,
            status: ReviewStatus.PUBLISHED,
            deletedAt: null,
            ...(filter.rating ? { rating: filter.rating } : {}),
            ...(filter.hasMedia ? { OR: [{ videoUrl: { not: null } }, { NOT: { images: { equals: [] } } }] } : {}),
            ...(filter.hasReply ? { sellerReply: { not: null } } : {}),
        };
        return this.runCursorQuery(where, filter);
    }

    async listByUser(userId: string, filter: ReviewFilterDto) {
        return this.runCursorQuery({ userId, deletedAt: null }, filter);
    }

    /**
     * Edit own review trong window 24h, tối đa 3 lần (xem assertEditable).
     *
     * Status flip rules (consumer applies aggregation delta):
     *   - PUBLISHED/FLAGGED → status quay về PUBLISHED/FLAGGED tuỳ profanity scan kết quả
     *   - HIDDEN/REMOVED    → 400, user không edit được nếu mod đã ẩn/xoá
     *
     * Outbox emit `review.edited` chỉ khi rating khác cũ HOẶC status khác cũ — tránh
     * spam aggregation tx cho edit comment/media thuần (không ảnh hưởng avg/distribution).
     */
    async update(userId: string, reviewId: string, dto: UpdateReviewDto): Promise<ProductReview> {
        const row = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: {
                id: true,
                userId: true,
                productId: true,
                rating: true,
                comment: true,
                images: true,
                videoUrl: true,
                status: true,
                editCount: true,
                createdAt: true,
                deletedAt: true,
            },
        });
        if (!row || row.deletedAt) throw new NotFoundException('Không tìm thấy đánh giá');
        if (row.userId !== userId) throw new ForbiddenException('Không có quyền sửa đánh giá này');
        if (row.status === ReviewStatus.HIDDEN || row.status === ReviewStatus.REMOVED) {
            throw new BadRequestException('Đánh giá không cho phép chỉnh sửa');
        }
        assertEditable(row.createdAt, row.editCount);

        // Validate media URLs if changed (helper là module-scope, cùng file từ Slice 5)
        if (dto.images) for (const u of dto.images) assertMediaUrl(u, 'image');
        if (dto.videoUrl) assertMediaUrl(dto.videoUrl, 'video');

        const newRating = dto.rating ?? row.rating;
        const newComment = dto.comment !== undefined ? dto.comment : row.comment;
        const scan = this.profanity.scan(newComment);
        const nextStatus = scan.shouldFlag ? ReviewStatus.FLAGGED : ReviewStatus.PUBLISHED;

        const updated = await this.prisma.$transaction(async (tx) => {
            const written = await tx.productReview.update({
                where: { id: reviewId },
                data: {
                    rating: newRating,
                    comment: newComment,
                    images: dto.images ?? (row.images as Prisma.InputJsonValue),
                    videoUrl: dto.videoUrl ?? row.videoUrl,
                    status: nextStatus,
                    profanityHits: scan.hits.length ? { hits: scan.hits, score: scan.score } : Prisma.JsonNull,
                    editCount: { increment: 1 },
                    editedAt: new Date(),
                },
            });
            if (newRating !== row.rating || nextStatus !== row.status) {
                await this.dispatcher.emitEdited(tx, {
                    reviewId,
                    productId: row.productId,
                    oldRating: row.rating,
                    newRating,
                    prevStatus: row.status,
                    nextStatus,
                });
            }
            return written;
        });

        // Phase 5.5 — attach FileReference cho media MỚI thêm trong edit (best-effort, sau commit).
        // Removed media: KHÔNG xóa reference ở slice này (để janitor cleanup, tránh phức tạp).
        const oldImages = (row.images as string[]) ?? [];
        const newImages = dto.images ?? oldImages;
        const addedImages = newImages.filter((u) => !oldImages.includes(u));
        const oldVideo = row.videoUrl;
        const newVideo = dto.videoUrl !== undefined ? dto.videoUrl : oldVideo;
        const addedVideo = newVideo && newVideo !== oldVideo ? newVideo : null;

        if (addedImages.length > 0 || addedVideo) {
            await this.attachMediaReferences(updated.id, userId, addedImages, addedVideo);
        }

        return updated;
    }

    async softDelete(userId: string, reviewId: string): Promise<void> {
        const row = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: { id: true, userId: true, deletedAt: true },
        });
        if (!row || row.deletedAt) throw new NotFoundException('Không tìm thấy đánh giá');
        if (row.userId !== userId) throw new ForbiddenException('Không có quyền xoá đánh giá này');

        await this.prisma.productReview.update({
            where: { id: reviewId },
            data: { status: ReviewStatus.REMOVED, deletedAt: new Date() },
        });
    }

    /**
     * Phase 5.5 Slice 7 — Seller phản hồi 1 review.
     *
     * Single-shot reply: nếu `sellerReply` đã có → 409. Edit/delete reply chưa support v1.
     *
     * Ownership: query `catalog.shops.owner_id` qua raw SQL vì model Shop nằm khác schema
     * với ProductReview → không có Prisma @relation. `shops.owner_id` unique trong DB
     * (1 user = 1 shop, xem `shops_owner_id_key`).
     *
     * Emit `review.replied` outbox event TRONG SAME TX với UPDATE — Phase 10 notification
     * consumer sẽ insert in-app notification cho buyer (review.userId).
     */
    async sellerReply(sellerUserId: string, reviewId: string, dto: SellerReplyDto): Promise<ProductReview> {
        const review = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: {
                id: true,
                shopId: true,
                productId: true,
                userId: true,
                sellerReply: true,
                deletedAt: true,
                status: true,
            },
        });
        if (!review || review.deletedAt) throw new NotFoundException('Không tìm thấy đánh giá');
        if (review.sellerReply) throw new ConflictException('Đã có phản hồi trước đó');
        if (review.status === ReviewStatus.HIDDEN || review.status === ReviewStatus.REMOVED) {
            throw new BadRequestException('Đánh giá đã ẩn, không thể phản hồi');
        }

        // Ownership check qua raw SQL — Shop ở `catalog` schema, owner_id = User.id.
        // `shops.deleted=0` filter để chặn seller đã bị soft-delete shop vẫn reply được.
        const shop = await this.prisma.$queryRaw<Array<{ owner_id: string }>>`
            SELECT owner_id
              FROM catalog.shops
             WHERE id = ${review.shopId}::uuid
               AND deleted = 0
             LIMIT 1
        `;
        if (!shop[0] || shop[0].owner_id !== sellerUserId) {
            throw new ForbiddenException('Bạn không sở hữu shop của đánh giá này');
        }

        return this.prisma.$transaction(async (tx) => {
            const written = await tx.productReview.update({
                where: { id: reviewId },
                data: { sellerReply: dto.reply, sellerReplyAt: new Date() },
            });
            await this.dispatcher.emitReplied(tx, {
                reviewId,
                productId: review.productId,
                userId: review.userId,
                sellerId: sellerUserId,
                shopId: review.shopId,
            });
            return written;
        });
    }

    /**
     * Phase 5.5 Slice 7 — List reviews thuộc về shop(s) mà user là owner.
     *
     * Lý do dùng raw query thay vì Prisma `findMany`:
     *   - `Shop` ở `catalog` schema, không có @relation với ProductReview.shopId → cross-schema soft FK.
     *
     * Owner-multi-shop case: shops.owner_id unique → 1 user 1 shop, nhưng raw query
     * vẫn trả `string[]` để forward-compat nếu sau này 1 user owns nhiều shop.
     */
    async listByShopOwner(ownerUserId: string, filter: ReviewFilterDto) {
        const shopIds = await this.prisma.$queryRaw<Array<{ id: string }>>`
            SELECT id
              FROM catalog.shops
             WHERE owner_id = ${ownerUserId}::uuid
               AND deleted = 0
        `;
        if (shopIds.length === 0) return { items: [], nextCursor: null };
        return this.runCursorQuery({ shopId: { in: shopIds.map((s) => s.id) }, deletedAt: null }, filter);
    }

    // -------------------- private --------------------

    /**
     * Sau khi review được insert/update, link tất cả media URLs với FileReference
     * qua `MinioService.confirmUpload`. Bump refCount → file thoát khỏi diện
     * dọn dẹp của `FileGarbageCollectorService` (PENDING/refCount=0 sau 1-24h).
     *
     * - Best-effort: nếu 1 file fail (objectKey không tồn tại trong FileObject, vd manual
     *   seed hoặc URL spoofed bypass `assertMediaUrl`), log warning rồi tiếp tục.
     *   KHÔNG rollback review vì review đã commit ở caller.
     * - Idempotency: chỉ chạy 1 lần trên create/update — không lo dup reference.
     */
    private async attachMediaReferences(
        reviewId: string,
        userId: string,
        images: string[],
        videoUrl: string | null,
    ): Promise<void> {
        const allMedia: Array<{
            url: string;
            type: typeof FILE_TYPE.REVIEW_IMAGE | typeof FILE_TYPE.REVIEW_VIDEO;
        }> = [
            ...images.map((url) => ({ url, type: FILE_TYPE.REVIEW_IMAGE })),
            ...(videoUrl ? [{ url: videoUrl, type: FILE_TYPE.REVIEW_VIDEO }] : []),
        ];
        if (allMedia.length === 0) return;

        for (const { url, type } of allMedia) {
            const objectKey = extractObjectKey(url);
            if (!objectKey) {
                this.logger.warn(`Cannot extract objectKey from URL ${url}`);
                continue;
            }
            const fileObject = await this.prisma.fileObject.findUnique({
                where: { objectKey },
                select: { id: true },
            });
            if (!fileObject) {
                this.logger.warn(`FileObject not found for objectKey ${objectKey} on review ${reviewId}`);
                continue;
            }
            try {
                await this.minio.confirmUpload({
                    fileObjectId: fileObject.id,
                    entityType: type,
                    entityId: reviewId,
                    userId,
                });
            } catch (e) {
                this.logger.warn(`confirmUpload failed for objectKey ${objectKey} on review ${reviewId}: ${String(e)}`);
            }
        }
    }

    private async runCursorQuery(where: Prisma.ProductReviewWhereInput, filter: ReviewFilterDto) {
        const limit = filter.limit ?? 20;
        const cursor = filter.cursor ? decodeCursor(filter.cursor) : null;

        const orderBy: Prisma.ProductReviewOrderByWithRelationInput[] = (() => {
            switch (filter.sort) {
                case ReviewSort.HELPFUL:
                    return [{ helpfulCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
                case ReviewSort.HIGHEST:
                    return [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
                case ReviewSort.LOWEST:
                    return [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }];
                default:
                    return [{ createdAt: 'desc' }, { id: 'desc' }];
            }
        })();

        const rows = await this.prisma.productReview.findMany({
            where,
            orderBy,
            take: limit + 1,
            ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
        });

        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const last = items[items.length - 1];
        const nextCursor = hasMore && last ? encodeCursor({ id: last.id, createdAt: last.createdAt }) : null;
        return { items, nextCursor };
    }

    /**
     * Resolve order item context qua raw SQL (cross-schema soft FK).
     *
     * Schema notes:
     *   - `trading.order_items` chỉ có `sku_id` (KHÔNG có product_id/shop_id)
     *   - `product_id` resolve qua join `catalog.product_skus`
     *   - `shop_id` lấy từ `trading.orders.shop_id` (orders 1-shop-only invariant)
     *   - `completed_at` không tồn tại — dùng `orders.delivered_at` làm review window anchor
     *   - `refund_status` = status của refund_request mới nhất cho order này (nullable)
     */
    private async loadOrderItemContext(orderItemId: string): Promise<OrderItemContext | null> {
        const result = await this.prisma.$queryRaw<
            Array<{
                order_item_id: string;
                order_id: string;
                product_id: string;
                shop_id: string;
                order_user_id: string | null;
                order_status: string;
                delivered_at: Date | null;
                refund_status: string | null;
            }>
        >`
            SELECT
                oi.id            AS order_item_id,
                oi.order_id      AS order_id,
                ps.product_id    AS product_id,
                o.shop_id        AS shop_id,
                o.user_id        AS order_user_id,
                o.status::text   AS order_status,
                o.delivered_at   AS delivered_at,
                (SELECT rr.status::text
                   FROM trading.refund_requests rr
                  WHERE rr.order_id = o.id
                  ORDER BY rr.created_at DESC
                  LIMIT 1)        AS refund_status
            FROM trading.order_items oi
            JOIN trading.orders o ON o.id = oi.order_id
            JOIN catalog.product_skus ps ON ps.id = oi.sku_id
            WHERE oi.id = ${orderItemId}::uuid
            LIMIT 1
        `;
        const row = result[0];
        if (!row) return null;
        return {
            orderItemId: row.order_item_id,
            orderId: row.order_id,
            productId: row.product_id,
            shopId: row.shop_id,
            // user_id của order nullable trong DB (SetNull khi user bị xoá) — ép '' để
            // assertReviewable fail ngay ở ownership check thay vì throw downstream
            orderUserId: row.order_user_id ?? '',
            orderStatus: row.order_status as OrderStatus,
            completedAt: row.delivered_at,
            refundStatus: row.refund_status as RefundRequestStatus | null,
        };
    }
}
