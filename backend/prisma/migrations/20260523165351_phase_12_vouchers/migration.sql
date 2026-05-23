-- Phase 12 — Promotions & Vouchers
-- Adds voucher hub support (shop vouchers, shipping vouchers, wallet, payment-discount audit).
--
-- Notes on hand-crafted SQL:
-- * `updated_at` on coupons gets DEFAULT CURRENT_TIMESTAMP so the ADD COLUMN succeeds against the
--   2500 existing seed rows. Prisma's `@updatedAt` keeps it fresh on update going forward.
-- * We intentionally DO NOT include the drift entries Prisma flagged for
--   catalog.product_view.search_vector / idx_pv_search_vector / idx_pv_category_path /
--   idx_pv_sku_attributes — those are SQL-only objects from past hand-crafted phases
--   (see 20260513184238_phase_11_product_view_tsvector). Dropping them would break search.

-- CreateEnum
CREATE TYPE "marketing"."CouponKind" AS ENUM ('DISCOUNT', 'SHIPPING');

-- AlterTable: Coupons (extend for shop/shipping vouchers)
ALTER TABLE "marketing"."coupons"
    ADD COLUMN "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "deleted"        INTEGER      NOT NULL DEFAULT 0,
    ADD COLUMN "is_active"      BOOLEAN      NOT NULL DEFAULT true,
    ADD COLUMN "kind"           "marketing"."CouponKind" NOT NULL DEFAULT 'DISCOUNT',
    ADD COLUMN "per_user_limit" INTEGER      NOT NULL DEFAULT 1,
    ADD COLUMN "shop_id"        UUID,
    ADD COLUMN "updated_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "version"        INTEGER      NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "marketing"."payment_discounts" (
    "id"              UUID         NOT NULL DEFAULT uuid_generate_v7(),
    "group_id"        UUID         NOT NULL,
    "coupon_id"       UUID         NOT NULL,
    "coupon_code"     TEXT         NOT NULL,
    "coupon_kind"     "marketing"."CouponKind" NOT NULL,
    "shop_id"         UUID,
    "discount_amount" DECIMAL(19,4) NOT NULL,
    "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_discounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."voucher_wallets" (
    "id"             UUID         NOT NULL DEFAULT uuid_generate_v7(),
    "user_id"        UUID         NOT NULL,
    "coupon_id"      UUID         NOT NULL,
    "claimed_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at"        TIMESTAMP(3),
    "order_group_id" UUID,
    "expires_at"     TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voucher_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_discounts_group_id_idx"  ON "marketing"."payment_discounts"("group_id");
CREATE INDEX "payment_discounts_coupon_id_idx" ON "marketing"."payment_discounts"("coupon_id");

-- CreateIndex
CREATE INDEX        "voucher_wallets_user_id_used_at_expires_at_idx" ON "marketing"."voucher_wallets"("user_id", "used_at", "expires_at");
CREATE UNIQUE INDEX "voucher_wallets_user_id_coupon_id_key"          ON "marketing"."voucher_wallets"("user_id", "coupon_id");

-- CreateIndex (coupons composite indexes — partial variants are created in the manual block below)
CREATE INDEX "coupons_shop_id_kind_idx"     ON "marketing"."coupons"("shop_id", "kind");
CREATE INDEX "coupons_kind_campaign_id_idx" ON "marketing"."coupons"("kind", "campaign_id");

-- AddForeignKey
ALTER TABLE "marketing"."coupons"
    ADD CONSTRAINT "coupons_shop_id_fkey" FOREIGN KEY ("shop_id")
    REFERENCES "catalog"."shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "marketing"."voucher_wallets"
    ADD CONSTRAINT "voucher_wallets_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "iam"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "marketing"."voucher_wallets"
    ADD CONSTRAINT "voucher_wallets_coupon_id_fkey" FOREIGN KEY ("coupon_id")
    REFERENCES "marketing"."coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ════════════════════════════════════════════════
-- Phase 12 — additional constraints not expressible in Prisma DSL
-- ════════════════════════════════════════════════

-- 1. CHECK: shipping voucher must be platform-issued (Shopee-style)
ALTER TABLE "marketing"."coupons"
  ADD CONSTRAINT "chk_shipping_no_shop"
  CHECK (NOT (kind = 'SHIPPING' AND shop_id IS NOT NULL));

-- 2. CHECK: usage_count never exceeds usage_limit (defense-in-depth)
ALTER TABLE "marketing"."coupons"
  ADD CONSTRAINT "chk_usage_count_lte_limit"
  CHECK (usage_limit = 0 OR usage_count <= usage_limit);

-- 3. CHECK: discount_amount on payment_discounts must be >= 0
ALTER TABLE "marketing"."payment_discounts"
  ADD CONSTRAINT "chk_payment_discount_nonneg"
  CHECK (discount_amount >= 0);

-- 4. Partial index: platform vouchers (shopId IS NULL) — speeds up Voucher Hub query
DROP INDEX IF EXISTS "marketing"."coupons_kind_campaign_id_idx";
CREATE INDEX "idx_coupons_platform_kind"
  ON "marketing"."coupons"(kind, campaign_id)
  WHERE shop_id IS NULL;

-- 5. Partial index: shop vouchers (shopId IS NOT NULL) — speeds up shop-page list
DROP INDEX IF EXISTS "marketing"."coupons_shop_id_kind_idx";
CREATE INDEX "idx_coupons_shop_kind"
  ON "marketing"."coupons"(shop_id, kind)
  WHERE shop_id IS NOT NULL;
