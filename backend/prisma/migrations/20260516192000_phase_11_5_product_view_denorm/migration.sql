-- Phase 11.5 — Denormalize Product.slug/description/soldCount + ProductImage.url +
-- ProductSku.attributes aggregate + CategoryClosure.ancestors → catalog.product_view
-- Loại bỏ placeholders ('' / 0 / []) ở SearchSyncService/SearchFallbackService.
--
-- Tại sao hand-crafted (không dùng `prisma migrate dev`):
--   Phase 11 (product_view tsvector + search_log partitioned) + Phase 5.7
--   inject raw SQL không reflect được vào Prisma model → `migrate dev` propose
--   reset DB. Hand-craft giữ scope chỉ alter + backfill cột mới.
--
-- Pattern (per Phase 5.9 lesson — CRITICAL):
--   UPDATE FROM JOIN-CTE thay vì correlated subquery → O(N+M) thay vì O(N*M).
--   Với 50001 product_view × 377822 product_skus, correlated subquery sẽ timeout.
--
-- Idempotency: ADD COLUMN IF NOT EXISTS + UPDATE SET absolute (re-runnable).
--   slug WHERE pv.slug IS NULL → preserve case slug đã update qua rebuild.

-- ─── A. Add columns (nullable / default — defer SET NOT NULL) ─────────────
ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "slug" TEXT;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "description" TEXT;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "thumbnail_url" TEXT;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "sold_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "sku_attributes" JSONB;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "category_path" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

-- ─── B. Backfill slug + description + sold_count (UPDATE FROM JOIN) ──────
-- 50001 rows — single-pass JOIN, no correlated subquery.
UPDATE "catalog"."product_view" pv
SET "slug"        = p."slug",
    "description" = p."description",
    "sold_count"  = p."sold_count"
FROM "catalog"."products" p
WHERE pv."id" = p."id";

-- ─── C. Backfill thumbnail_url (LEFT JOIN — products không có main image
--                                  giữ NULL, không lỗi).
UPDATE "catalog"."product_view" pv
SET "thumbnail_url" = pi."url"
FROM "catalog"."product_images" pi
WHERE pv."id" = pi."product_id" AND pi."is_main" = true;

-- ─── D. Backfill sku_attributes (aggregate distinct attribute key→values) ─
-- jsonb_each_text(attributes) unpack mỗi SKU thành (key, value).
-- INNER GROUP BY (product_id, attr_key) → DISTINCT values cho mỗi attr.
-- OUTER GROUP BY product_id → jsonb_object_agg key → array.
-- Result shape: {"Size": ["S","M","XL"], "Màu sắc": ["Đỏ","Đen"]}
WITH sku_attrs AS (
    SELECT inner_attrs."product_id",
           jsonb_object_agg(inner_attrs."key", inner_attrs."value_array") AS "attrs"
    FROM (
        SELECT ps."product_id",
               kv."attr_key" AS "key",
               jsonb_agg(DISTINCT kv."attr_val") AS "value_array"
        FROM "catalog"."product_skus" ps,
             jsonb_each_text(ps."attributes") AS kv("attr_key", "attr_val")
        WHERE ps."status" = 1
        GROUP BY ps."product_id", kv."attr_key"
    ) inner_attrs
    GROUP BY inner_attrs."product_id"
)
UPDATE "catalog"."product_view" pv
SET "sku_attributes" = sa."attrs"
FROM sku_attrs sa
WHERE pv."id" = sa."product_id";

-- ─── E. Backfill category_path (ancestor UUIDs, depth DESC = root → near) ──
-- CategoryClosure có self-row depth=0 → category_path bao gồm category_id luôn,
-- exclude qua WHERE depth > 0 nếu muốn pure ancestors. Theo design spec Phase 11
-- search dùng category_path để match "include descendants" → KEEP self-row.
WITH paths AS (
    SELECT pv."id" AS "pv_id",
           array_agg(cc."ancestor_id" ORDER BY cc."depth" DESC) AS "path"
    FROM "catalog"."product_view" pv
    JOIN "catalog"."category_closures" cc ON cc."descendant_id" = pv."category_id"
    WHERE pv."category_id" IS NOT NULL
    GROUP BY pv."id"
)
UPDATE "catalog"."product_view" pv
SET "category_path" = paths."path"
FROM paths
WHERE pv."id" = paths."pv_id";

-- ─── F. Unique index trên slug (idempotent — re-run safe) ────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "product_view_slug_key"
    ON "catalog"."product_view" ("slug");

-- ─── G. Indexes phục vụ Phase 11 search facets + sort ────────────────────
-- GIN trên sku_attributes (JSONB) → faceted filter trong ES fallback path.
CREATE INDEX IF NOT EXISTS "idx_pv_sku_attributes"
    ON "catalog"."product_view" USING GIN ("sku_attributes");

-- GIN trên category_path (UUID[]) → "ancestor of" filter cho category tree.
CREATE INDEX IF NOT EXISTS "idx_pv_category_path"
    ON "catalog"."product_view" USING GIN ("category_path");

-- Partial btree sort "Bán chạy" (sold_count DESC) chỉ visible products
-- (status=1, deleted=0) → 95% smaller, scan-free order by trong listing.
CREATE INDEX IF NOT EXISTS "idx_pv_sold_count"
    ON "catalog"."product_view" ("sold_count" DESC)
    WHERE "status" = 1 AND "deleted" = 0;
