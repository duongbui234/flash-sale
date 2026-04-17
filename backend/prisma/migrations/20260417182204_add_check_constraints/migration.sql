-- ============================================================================
-- Migration 2: CHECK Constraints + Partial Unique Index
-- Purpose: Enforce business invariants at DB layer (monetary, quantity, stock)
-- Tables referenced WITHOUT schema prefix (still in 'public' before Migration 3)
-- ============================================================================

-- ---------- Product SKUs: giá phải dương ----------
ALTER TABLE "product_skus" ADD CONSTRAINT "chk_sku_price_positive"
    CHECK ("price" > 0);
ALTER TABLE "product_skus" ADD CONSTRAINT "chk_sku_original_price_positive"
    CHECK ("original_price" > 0);

-- ---------- Inventories: stock non-negative + reserved <= total ----------
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_total_non_neg"
    CHECK ("total_stock" >= 0);
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_reserved_non_neg"
    CHECK ("reserved_stock" >= 0);
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_reserved_lte_total"
    CHECK ("reserved_stock" <= "total_stock");
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_fs_stock_non_neg"
    CHECK ("flash_sale_stock" >= 0);
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_fs_reserved_non_neg"
    CHECK ("flash_sale_reserved" >= 0);
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_fs_sold_non_neg"
    CHECK ("flash_sale_sold" >= 0);
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_fs_reserved_lte_stock"
    CHECK ("flash_sale_reserved" <= "flash_sale_stock");
ALTER TABLE "inventories" ADD CONSTRAINT "chk_inv_fs_sold_lte_stock"
    CHECK ("flash_sale_sold" <= "flash_sale_stock");

-- ---------- Orders: monetary non-negative ----------
-- (sub_total = 0 allowed: free sample, full-discount order)
ALTER TABLE "orders" ADD CONSTRAINT "chk_order_sub_total_non_neg"
    CHECK ("sub_total" >= 0);
ALTER TABLE "orders" ADD CONSTRAINT "chk_order_shipping_non_neg"
    CHECK ("shipping_fee" >= 0);
ALTER TABLE "orders" ADD CONSTRAINT "chk_order_discount_non_neg"
    CHECK ("discount" >= 0);
ALTER TABLE "orders" ADD CONSTRAINT "chk_order_total_non_neg"
    CHECK ("total_price" >= 0);

-- ---------- Order items + Cart items: giá dương, số lượng dương ----------
ALTER TABLE "order_items" ADD CONSTRAINT "chk_oi_price_positive"
    CHECK ("price" > 0);
ALTER TABLE "order_items" ADD CONSTRAINT "chk_oi_quantity_positive"
    CHECK ("quantity" > 0);
ALTER TABLE "cart_items" ADD CONSTRAINT "chk_ci_price_positive"
    CHECK ("price" > 0);
ALTER TABLE "cart_items" ADD CONSTRAINT "chk_ci_quantity_positive"
    CHECK ("quantity" > 0);

-- ---------- Coupons ----------
-- discount_value NOT NULL -> strict > 0
ALTER TABLE "coupons" ADD CONSTRAINT "chk_coupon_discount_positive"
    CHECK ("discount_value" > 0);
-- usage_count & usage_limit non-negative (0 = not-yet-used / unlimited)
ALTER TABLE "coupons" ADD CONSTRAINT "chk_coupon_usage_count_non_neg"
    CHECK ("usage_count" >= 0);
ALTER TABLE "coupons" ADD CONSTRAINT "chk_coupon_usage_limit_non_neg"
    CHECK ("usage_limit" >= 0);
-- Nullable columns: NULL = "no limit" (canonical). If set, must be > 0
ALTER TABLE "coupons" ADD CONSTRAINT "chk_coupon_min_order_positive"
    CHECK ("min_order_value" IS NULL OR "min_order_value" > 0);
ALTER TABLE "coupons" ADD CONSTRAINT "chk_coupon_max_discount_positive"
    CHECK ("max_discount" IS NULL OR "max_discount" > 0);

-- ---------- File objects: metadata non-negative ----------
-- width/height = 0 valid for non-image files (PDF, txt)
-- size = 0 valid for empty file
-- ref_count = 0 valid when file is not yet referenced
ALTER TABLE "file_objects" ADD CONSTRAINT "chk_file_size_non_neg"
    CHECK ("size" >= 0);
ALTER TABLE "file_objects" ADD CONSTRAINT "chk_file_width_non_neg"
    CHECK ("width" >= 0);
ALTER TABLE "file_objects" ADD CONSTRAINT "chk_file_height_non_neg"
    CHECK ("height" >= 0);
ALTER TABLE "file_objects" ADD CONSTRAINT "chk_file_ref_count_non_neg"
    CHECK ("ref_count" >= 0);

-- ---------- Partial Unique Index ----------
-- Rule: a user can have at most 1 cart with status = 'ACTIVE'
-- Carts in CHECKOUT/CONVERTED/ABANDONED are not limited
CREATE UNIQUE INDEX "uq_one_active_cart_per_user"
    ON "carts" ("user_id")
    WHERE "status" = 'ACTIVE';

-- NOTE: seller_applications already has @unique(userId) at schema level -> no partial index needed
