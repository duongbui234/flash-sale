-- Phase 5.9 — Product.slug (SEO URL) + sold_count tracking (sort "Bán chạy").
-- See backend/prisma/models/catalog/product.prisma for field comments.
-- Depends on catalog.immutable_unaccent (Phase 11 migration).

-- ─── A. Product.slug ──────────────────────────────────────────────────────
ALTER TABLE "catalog"."products"
    ADD COLUMN IF NOT EXISTS "slug" TEXT;

-- Backfill: lower(unaccent(name)) -> regex -> trim '-' + 12 hex tail of UUID v7.
-- WHERE slug IS NULL -> idempotent.
UPDATE "catalog"."products"
SET "slug" =
    trim(BOTH '-' FROM regexp_replace(
        lower(catalog.immutable_unaccent(coalesce("name", ''))),
        '[^a-z0-9]+', '-', 'g'
    ))
    || '-' || substring(replace("id"::text, '-', ''), 21, 12)
WHERE "slug" IS NULL;

-- SET NOT NULL — guarded để re-run không fail.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'catalog'
          AND table_name = 'products'
          AND column_name = 'slug'
          AND is_nullable = 'YES'
    ) THEN
        EXECUTE 'ALTER TABLE "catalog"."products" ALTER COLUMN "slug" SET NOT NULL';
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "products_slug_key"
    ON "catalog"."products" ("slug");

-- ─── B. sold_count ────────────────────────────────────────────────────────
ALTER TABLE "catalog"."product_skus"
    ADD COLUMN IF NOT EXISTS "sold_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "catalog"."products"
    ADD COLUMN IF NOT EXISTS "sold_count" INTEGER NOT NULL DEFAULT 0;

-- Backfill ProductSku.sold_count từ COMPLETED orders.
-- Pre-aggregate trong CTE rồi UPDATE FROM JOIN → O(N+M) thay vì O(N*M) của
-- correlated subquery (377k SKU × 400k order_items = 150B ops, không scale).
-- Chỉ update các SKU có sale → preserve DEFAULT 0 cho phần còn lại.
WITH sku_sales AS (
    SELECT oi."sku_id", SUM(oi."quantity")::int AS sold
    FROM "trading"."order_items" oi
    JOIN "trading"."orders" o ON o."id" = oi."order_id"
    WHERE o."status" = 'COMPLETED'
    GROUP BY oi."sku_id"
)
UPDATE "catalog"."product_skus" ps
SET "sold_count" = ss.sold
FROM sku_sales ss
WHERE ps."id" = ss."sku_id";

-- Aggregate Product.sold_count = SUM(ProductSku.sold_count). Same JOIN pattern.
WITH product_sales AS (
    SELECT "product_id", SUM("sold_count")::int AS total
    FROM "catalog"."product_skus"
    WHERE "sold_count" > 0
    GROUP BY "product_id"
)
UPDATE "catalog"."products" p
SET "sold_count" = pa.total
FROM product_sales pa
WHERE p."id" = pa."product_id";
