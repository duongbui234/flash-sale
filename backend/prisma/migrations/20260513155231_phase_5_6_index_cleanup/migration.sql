-- DropIndex
DROP INDEX "catalog"."idx_pv_flash";

-- DropIndex
DROP INDEX "catalog"."idx_pv_popular";

-- DropIndex
DROP INDEX "catalog"."idx_pv_price";

-- DropIndex
DROP INDEX "catalog"."review_reports_review_id_idx";

-- DropIndex
DROP INDEX "catalog"."review_votes_review_id_idx";

-- CreateIndex
CREATE INDEX "idx_pv_popular" ON "catalog"."product_view"("status", "deleted", "avg_rating" DESC, "review_count" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_price" ON "catalog"."product_view"("status", "deleted", "min_price");

-- CreateIndex (Phase 5.6 cleanup — partial index trên Boolean low-cardinality column)
-- Trước: full index trên (is_flash_sale, status, deleted, created_at DESC) — 95% rows
-- không relevant (is_flash_sale=false). Sau: chỉ index những row đang flash sale → kích thước
-- ~5%, lookup nhanh hơn. Prisma không generate `WHERE` clause cho @@index nên phải raw SQL.
CREATE INDEX "idx_pv_flash" ON "catalog"."product_view" ("status", "deleted", "created_at" DESC)
WHERE "is_flash_sale" = true;
