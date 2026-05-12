-- CreateTable
CREATE TABLE "catalog"."product_view" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "shop_id" UUID NOT NULL,
    "shop_name" TEXT NOT NULL,
    "category_id" UUID,
    "min_price" DECIMAL(19,4),
    "max_price" DECIMAL(19,4),
    "total_stock" INTEGER NOT NULL DEFAULT 0,
    "sku_count" INTEGER NOT NULL DEFAULT 0,
    "avg_rating" DECIMAL(3,2),
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "is_flash_sale" BOOLEAN NOT NULL DEFAULT false,
    "flash_sale_price" DECIMAL(19,4),
    "flash_sale_stock" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "viewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_view_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_pv_listing" ON "catalog"."product_view"("status", "deleted", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_category" ON "catalog"."product_view"("category_id", "status", "deleted", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_shop" ON "catalog"."product_view"("shop_id", "status", "deleted", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_flash" ON "catalog"."product_view"("is_flash_sale", "status", "deleted", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_popular" ON "catalog"."product_view"("avg_rating" DESC, "review_count" DESC);

-- CreateIndex
CREATE INDEX "idx_pv_price" ON "catalog"."product_view"("min_price");

-- Phase 5.6 backfill — atomic INSERT FROM SELECT JOIN
INSERT INTO catalog.product_view (
    id, name, status, deleted, shop_id, shop_name, category_id,
    min_price, max_price, total_stock, sku_count,
    avg_rating, review_count,
    is_flash_sale, flash_sale_price, flash_sale_stock,
    created_at, updated_at, viewed_at
)
SELECT
    p.id,
    p.name,
    p.status,
    p.deleted,
    p.shop_id,
    s.name AS shop_name,
    p.category_id,
    sku_agg.min_price,
    sku_agg.max_price,
    COALESCE(inv_agg.total_stock, 0) AS total_stock,
    COALESCE(sku_agg.sku_count, 0)    AS sku_count,
    p.avg_rating,
    p.review_count,
    COALESCE(fs.is_flash_sale, false) AS is_flash_sale,
    fs.flash_sale_price,
    fs.flash_sale_stock,
    p.created_at,
    p.updated_at,
    NOW()
FROM catalog.products p
JOIN catalog.shops s ON s.id = p.shop_id
LEFT JOIN LATERAL (
    SELECT MIN(ps.price)::numeric(19,4) AS min_price,
           MAX(ps.price)::numeric(19,4) AS max_price,
           COUNT(*)::int                 AS sku_count
    FROM catalog.product_skus ps
    WHERE ps.product_id = p.id AND ps.status = 1
) sku_agg ON true
LEFT JOIN LATERAL (
    SELECT SUM(GREATEST(i.total_stock - i.reserved_stock, 0))::int AS total_stock
    FROM catalog.product_skus ps
    JOIN catalog.inventories i ON i.sku_id = ps.id
    WHERE ps.product_id = p.id AND ps.status = 1
) inv_agg ON true
LEFT JOIN LATERAL (
    SELECT (COUNT(*) > 0)                                       AS is_flash_sale,
           MIN(fsi.flash_sale_price)::numeric(19,4)            AS flash_sale_price,
           SUM(fsi.allocated_stock - fsi.sold_count)::int       AS flash_sale_stock
    FROM marketing.flash_sale_items fsi
    JOIN marketing.flash_sale_campaigns c ON c.id = fsi.campaign_id
    JOIN catalog.product_skus ps ON ps.id = fsi.sku_id
    WHERE ps.product_id = p.id
      AND c.status = 'ACTIVE'
      AND NOW() BETWEEN c.start_time AND c.end_time
) fs ON true
WHERE p.deleted = 0
ON CONFLICT (id) DO NOTHING;

