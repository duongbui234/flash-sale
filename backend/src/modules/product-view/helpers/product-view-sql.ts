/**
 * Same SELECT logic dùng cho cả backfill migration và rebuild(productId).
 * Single source of truth — drift detected khi mismatch giữa rebuild và backfill.
 *
 * forProductId=true → thêm "AND p.id = $1::uuid" filter.
 * forProductId=false → backfill mode toàn bộ products.
 *
 * Note: dùng (COUNT(*) > 0) AS is_flash_sale thay vì literal true để aggregate
 * không return false-positive khi không có flash sale items match.
 *
 * Phase 11.5 denormalized fields (4 LATERAL aggregations):
 *   - thumbnail_url: main ProductImage (partial unique idx ux_product_images_main)
 *   - sku_attributes: jsonb_object_agg distinct values per attr key
 *   - category_path: ancestor UUIDs ORDER BY depth DESC (closure self-row included)
 *   - slug / description / sold_count: trực tiếp từ Product (denorm 1:1)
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
            p.slug, p.description, p.sold_count,
            img.thumbnail_url,
            attrs.sku_attributes,
            COALESCE(paths.category_path, ARRAY[]::uuid[]) AS category_path,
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
        LEFT JOIN LATERAL (
            SELECT pi.url AS thumbnail_url
            FROM catalog.product_images pi
            WHERE pi.product_id = p.id AND pi.is_main = true
            LIMIT 1
        ) img ON true
        LEFT JOIN LATERAL (
            SELECT jsonb_object_agg(inner_attrs.key, inner_attrs.value_array) AS sku_attributes
            FROM (
                SELECT kv.attr_key AS key,
                       jsonb_agg(DISTINCT kv.attr_val) AS value_array
                FROM catalog.product_skus ps2,
                     jsonb_each_text(ps2.attributes) AS kv(attr_key, attr_val)
                WHERE ps2.product_id = p.id AND ps2.status = 1
                GROUP BY kv.attr_key
            ) inner_attrs
        ) attrs ON true
        LEFT JOIN LATERAL (
            SELECT array_agg(cc.ancestor_id ORDER BY cc.depth DESC) AS category_path
            FROM catalog.category_closures cc
            WHERE cc.descendant_id = p.category_id
        ) paths ON true
        WHERE p.deleted = 0
          ${forProductId ? 'AND p.id = $1::uuid' : ''}
    `;
}
