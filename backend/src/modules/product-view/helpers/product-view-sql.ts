/**
 * Same SELECT logic dùng cho cả backfill migration và rebuild(productId).
 * Single source of truth — drift detected khi mismatch giữa rebuild và backfill.
 *
 * forProductId=true → thêm "AND p.id = $1::uuid" filter.
 * forProductId=false → backfill mode toàn bộ products.
 *
 * Note: dùng (COUNT(*) > 0) AS is_flash_sale thay vì literal true để aggregate
 * không return false-positive khi không có flash sale items match.
 */
export function buildProductViewSelectSQL(forProductId: boolean): string {
    return `
        SELECT
            p.id, p.name, p.status, p.deleted, p.shop_id,
            s.name AS shop_name, p.category_id,
            sku_agg.min_price, sku_agg.max_price,
            COALESCE(inv_agg.total_stock, 0) AS total_stock,
            COALESCE(sku_agg.sku_count, 0)    AS sku_count,
            p.avg_rating, p.review_count,
            COALESCE(fs.is_flash_sale, false) AS is_flash_sale,
            fs.flash_sale_price, fs.flash_sale_stock,
            p.created_at, p.updated_at, NOW() AS viewed_at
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
            SELECT (COUNT(*) > 0) AS is_flash_sale,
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
          ${forProductId ? 'AND p.id = $1::uuid' : ''}
    `;
}
