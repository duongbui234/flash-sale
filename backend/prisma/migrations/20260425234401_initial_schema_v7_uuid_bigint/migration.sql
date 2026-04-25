-- ============================================================================
-- Phase 7 ID Strategy Refactor — UUID v7 generator function
-- ============================================================================
-- UUID v7 (RFC 9562, 2024) — time-ordered UUID giúp index B-tree không bị page
-- split (insert luôn append vào cuối index → throughput cao + storage tối ưu).
--
-- Format 16 byte:
--   bytes 0-5  : 48-bit Unix timestamp millisecond (big-endian)
--   bytes 6-7  : 4-bit version (0111 = 7) + 12-bit random
--   bytes 8-15 : 2-bit variant (10) + 62-bit random
--
-- Lý do dùng plpgsql function thay vì pg_uuidv7 extension hay app-side generation:
--   - Postgres 16 chưa có built-in uuidv7() (đợi PG 18 GA)
--   - Extension pg_uuidv7 cần CREATE EXTENSION superuser → khó portable cross managed DB
--   - DB-side function: làm việc với DEFAULT clause, raw SQL, createMany, restore backup — tất cả
--   - Khi Postgres upgrade lên 18+ chỉ cần DROP FUNCTION này, đổi DEFAULT về uuidv7() built-in
--
-- Tham khảo implementation từ Daniel Vérité (Postgres committer):
--   https://www.postgresql.org/message-id/flat/CAGECzQRFFHkdc6tBUYx%2BCsgkx5MV4mPQ8DqUOPzG-TprAcbe6w%40mail.gmail.com
-- ============================================================================
CREATE OR REPLACE FUNCTION public.uuid_generate_v7()
RETURNS uuid
AS $$
DECLARE
  uuid_bytes bytea;
BEGIN
  -- Bắt đầu với 16 byte ngẫu nhiên (Postgres 13+ built-in, không cần pgcrypto)
  uuid_bytes = uuid_send(gen_random_uuid());

  -- Overlay 6 byte đầu bằng Unix timestamp millisecond (48-bit big-endian).
  -- int8send() trả về 8 byte, lấy 6 byte cuối (FROM 3) → 48-bit timestamp.
  uuid_bytes = overlay(
    uuid_bytes
    placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) FROM 3)
    from 1 for 6
  );

  -- Set version bits = 7 (0111) trong upper 4 bits của byte 6 (0-indexed).
  -- Mask & 15 (0x0F) giữ lower 4 bits, OR | 112 (0x70 = 01110000) set version.
  uuid_bytes = set_byte(uuid_bytes, 6, ((get_byte(uuid_bytes, 6) & 15) | 112));

  -- Set variant bits = 10xx trong upper 2 bits của byte 8 (0-indexed).
  -- Mask & 63 (0x3F) giữ lower 6 bits, OR | 128 (0x80 = 10000000) set variant.
  uuid_bytes = set_byte(uuid_bytes, 8, ((get_byte(uuid_bytes, 8) & 63) | 128));

  RETURN encode(uuid_bytes, 'hex')::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE PARALLEL SAFE;

COMMENT ON FUNCTION public.uuid_generate_v7() IS
  'UUID v7 (RFC 9562) generator — time-ordered, 48-bit Unix timestamp millisecond + 74-bit random. Replace với uuidv7() built-in khi nâng Postgres 18+.';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "catalog";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "iam";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "marketing";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "platform";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "trading";

-- CreateEnum
CREATE TYPE "catalog"."LedgerChangeType" AS ENUM ('RESERVE', 'RELEASE', 'COMMIT', 'ADJUST', 'RESTOCK');

-- CreateEnum
CREATE TYPE "iam"."ApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "iam"."Role" AS ENUM ('ADMIN', 'SELLER', 'USER');

-- CreateEnum
CREATE TYPE "marketing"."DiscountType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT');

-- CreateEnum
CREATE TYPE "platform"."FileStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "platform"."IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "platform"."OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "trading"."CartStatus" AS ENUM ('ACTIVE', 'CONVERTED', 'CHECKOUT', 'ABANDONED');

-- CreateEnum
CREATE TYPE "trading"."OrderStatus" AS ENUM ('PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "trading"."SagaStatus" AS ENUM ('RUNNING', 'COMPLETED', 'COMPENSATING', 'COMPENSATED', 'FAILED');

-- CreateTable
CREATE TABLE "catalog"."categories" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "icon_url" TEXT,
    "level" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL DEFAULT 0,
    "parent_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."category_closures" (
    "ancestor_id" UUID NOT NULL,
    "descendant_id" UUID NOT NULL,
    "depth" INTEGER NOT NULL,

    CONSTRAINT "category_closures_pkey" PRIMARY KEY ("ancestor_id","descendant_id")
);

-- CreateTable
CREATE TABLE "catalog"."inventory_ledger" (
    "id" BIGSERIAL NOT NULL,
    "sku_id" UUID NOT NULL,
    "warehouse_id" UUID,
    "change_type" "catalog"."LedgerChangeType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "order_id" UUID,
    "actor_id" TEXT NOT NULL,
    "reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."inventories" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "sku_id" UUID NOT NULL,
    "total_stock" INTEGER NOT NULL DEFAULT 0,
    "reserved_stock" INTEGER NOT NULL DEFAULT 0,
    "is_flash_sale" BOOLEAN NOT NULL DEFAULT false,
    "flash_sale_stock" INTEGER NOT NULL DEFAULT 0,
    "flash_sale_reserved" INTEGER NOT NULL DEFAULT 0,
    "flash_sale_sold" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."products" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "shop_id" UUID NOT NULL,
    "category_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."product_attributes" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."attribute_values" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "attribute_id" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "attribute_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."product_skus" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "product_id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "price" DECIMAL(19,4) NOT NULL,
    "original_price" DECIMAL(19,4) NOT NULL,
    "currency_code" TEXT NOT NULL DEFAULT 'VND',
    "attributes" JSONB NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "product_skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."shops" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "logo_url" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iam"."permissions" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iam"."role_permissions" (
    "id" SERIAL NOT NULL,
    "role" "iam"."Role" NOT NULL,
    "permission_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iam"."seller_applications" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "user_id" UUID NOT NULL,
    "shop_name" TEXT NOT NULL,
    "description" TEXT,
    "tax_code" TEXT,
    "status" "iam"."ApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reject_reason" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seller_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iam"."users" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "avatar" TEXT,
    "role" "iam"."Role" NOT NULL DEFAULT 'USER',
    "status" INTEGER NOT NULL DEFAULT 1,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."campaigns" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."coupons" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "campaign_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "type" "marketing"."DiscountType" NOT NULL,
    "discount_value" DECIMAL(19,4) NOT NULL,
    "min_order_value" DECIMAL(19,4),
    "max_discount" DECIMAL(19,4),
    "usage_limit" INTEGER NOT NULL DEFAULT 0,
    "usage_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."audit_logs" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."file_objects" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "checksum" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 0,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "ref_count" INTEGER NOT NULL DEFAULT 0,
    "status" "platform"."FileStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."file_references" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "file_id" UUID NOT NULL,
    "entity_type" INTEGER NOT NULL,
    "entity_id" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "deleted_by" UUID,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "file_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."idempotency_keys" (
    "key" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'POST',
    "request_hash" BYTEA NOT NULL,
    "status" "platform"."IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "status_code" INTEGER,
    "response_body" JSONB,
    "locked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("user_id","endpoint","key")
);

-- CreateTable
CREATE TABLE "platform"."outbox_events" (
    "id" BIGSERIAL NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "trace_context" JSONB,
    "status" "platform"."OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "last_error" TEXT,
    "next_retry_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."processed_events" (
    "event_id" TEXT NOT NULL,
    "consumer" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id","consumer")
);

-- CreateTable
CREATE TABLE "trading"."carts" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "user_id" UUID,
    "session_id" TEXT,
    "status" "trading"."CartStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."cart_items" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "cart_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "shop_name" TEXT,
    "sku_id" UUID NOT NULL,
    "sku_info" JSONB,
    "product_img" TEXT,
    "price" DECIMAL(19,4) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "is_selected" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."orders" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "order_number" TEXT NOT NULL,
    "group_id" UUID,
    "user_id" UUID,
    "shop_id" UUID NOT NULL,
    "shop_name" TEXT NOT NULL,
    "sub_total" DECIMAL(19,4) NOT NULL,
    "shipping_fee" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "discount" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "total_price" DECIMAL(19,4) NOT NULL,
    "currency_code" TEXT NOT NULL DEFAULT 'VND',
    "shipping_address" JSONB NOT NULL,
    "status" "trading"."OrderStatus" NOT NULL DEFAULT 'PENDING',
    "applied_coupon" TEXT,
    "idempotency_key" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."order_items" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "order_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "sku_info" JSONB,
    "product_img" TEXT,
    "price" DECIMAL(19,4) NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."order_status_histories" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "order_id" UUID NOT NULL,
    "from_status" "trading"."OrderStatus" NOT NULL,
    "to_status" "trading"."OrderStatus" NOT NULL,
    "reason" TEXT,
    "changed_by" TEXT NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."saga_states" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "saga_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "current_step" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "trading"."SagaStatus" NOT NULL DEFAULT 'RUNNING',
    "completed_steps" TEXT[],
    "compensations_run" TEXT[],
    "last_error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "catalog"."categories"("slug");

-- CreateIndex
CREATE INDEX "categories_parent_id_position_idx" ON "catalog"."categories"("parent_id", "position");

-- CreateIndex
CREATE INDEX "category_closures_descendant_id_depth_idx" ON "catalog"."category_closures"("descendant_id", "depth");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_ledger_idempotency_key_key" ON "catalog"."inventory_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "inventory_ledger_sku_id_created_at_idx" ON "catalog"."inventory_ledger"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_ledger_order_id_idx" ON "catalog"."inventory_ledger"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventories_sku_id_key" ON "catalog"."inventories"("sku_id");

-- CreateIndex
CREATE INDEX "products_shop_id_idx" ON "catalog"."products"("shop_id");

-- CreateIndex
CREATE INDEX "products_category_id_idx" ON "catalog"."products"("category_id");

-- CreateIndex
CREATE INDEX "product_attributes_product_id_idx" ON "catalog"."product_attributes"("product_id");

-- CreateIndex
CREATE INDEX "attribute_values_attribute_id_idx" ON "catalog"."attribute_values"("attribute_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_skus_sku_key" ON "catalog"."product_skus"("sku");

-- CreateIndex
CREATE INDEX "product_skus_product_id_idx" ON "catalog"."product_skus"("product_id");

-- CreateIndex
CREATE INDEX "product_skus_product_id_status_idx" ON "catalog"."product_skus"("product_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "shops_owner_id_key" ON "catalog"."shops"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "iam"."permissions"("key");

-- CreateIndex
CREATE INDEX "role_permissions_permission_id_idx" ON "iam"."role_permissions"("permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_role_permission_id_key" ON "iam"."role_permissions"("role", "permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_applications_user_id_key" ON "iam"."seller_applications"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "iam"."users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "coupons_code_key" ON "marketing"."coupons"("code");

-- CreateIndex
CREATE INDEX "coupons_campaign_id_idx" ON "marketing"."coupons"("campaign_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "platform"."audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_created_at_idx" ON "platform"."audit_logs"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_objects_checksum_key" ON "platform"."file_objects"("checksum");

-- CreateIndex
CREATE UNIQUE INDEX "file_objects_object_key_key" ON "platform"."file_objects"("object_key");

-- CreateIndex
CREATE INDEX "file_objects_checksum_idx" ON "platform"."file_objects"("checksum");

-- CreateIndex
CREATE INDEX "file_objects_status_idx" ON "platform"."file_objects"("status");

-- CreateIndex
CREATE INDEX "file_references_file_id_idx" ON "platform"."file_references"("file_id");

-- CreateIndex
CREATE INDEX "file_references_entity_type_entity_id_idx" ON "platform"."file_references"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "file_references_uploaded_by_idx" ON "platform"."file_references"("uploaded_by");

-- CreateIndex
CREATE INDEX "file_references_deleted_created_at_idx" ON "platform"."file_references"("deleted", "created_at");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "platform"."idempotency_keys"("expires_at");

-- CreateIndex
CREATE INDEX "idempotency_keys_status_locked_at_idx" ON "platform"."idempotency_keys"("status", "locked_at");

-- CreateIndex
CREATE INDEX "outbox_events_status_next_retry_at_idx" ON "platform"."outbox_events"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_type_aggregate_id_idx" ON "platform"."outbox_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE INDEX "carts_user_id_status_idx" ON "trading"."carts"("user_id", "status");

-- CreateIndex
CREATE INDEX "carts_session_id_status_idx" ON "trading"."carts"("session_id", "status");

-- CreateIndex
CREATE INDEX "carts_status_expires_at_idx" ON "trading"."carts"("status", "expires_at");

-- CreateIndex
CREATE INDEX "cart_items_cart_id_idx" ON "trading"."cart_items"("cart_id");

-- CreateIndex
CREATE INDEX "cart_items_shop_id_idx" ON "trading"."cart_items"("shop_id");

-- CreateIndex
CREATE INDEX "cart_items_cart_id_sku_id_idx" ON "trading"."cart_items"("cart_id", "sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_order_number_key" ON "trading"."orders"("order_number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_idempotency_key_key" ON "trading"."orders"("idempotency_key");

-- CreateIndex
CREATE INDEX "orders_user_id_created_at_idx" ON "trading"."orders"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_shop_id_idx" ON "trading"."orders"("shop_id");

-- CreateIndex
CREATE INDEX "orders_group_id_idx" ON "trading"."orders"("group_id");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "trading"."order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_status_histories_order_id_created_at_idx" ON "trading"."order_status_histories"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "saga_states_status_updated_at_idx" ON "trading"."saga_states"("status", "updated_at");

-- CreateIndex
CREATE INDEX "saga_states_aggregate_id_idx" ON "trading"."saga_states"("aggregate_id");

-- AddForeignKey
ALTER TABLE "catalog"."categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "catalog"."categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."category_closures" ADD CONSTRAINT "category_closures_ancestor_id_fkey" FOREIGN KEY ("ancestor_id") REFERENCES "catalog"."categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."category_closures" ADD CONSTRAINT "category_closures_descendant_id_fkey" FOREIGN KEY ("descendant_id") REFERENCES "catalog"."categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."inventories" ADD CONSTRAINT "inventories_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "catalog"."product_skus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."products" ADD CONSTRAINT "products_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "catalog"."shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "catalog"."categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."product_attributes" ADD CONSTRAINT "product_attributes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."attribute_values" ADD CONSTRAINT "attribute_values_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "catalog"."product_attributes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."product_skus" ADD CONSTRAINT "product_skus_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."shops" ADD CONSTRAINT "shops_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "iam"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "iam"."role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "iam"."permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "iam"."seller_applications" ADD CONSTRAINT "seller_applications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "iam"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing"."coupons" ADD CONSTRAINT "coupons_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "marketing"."campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."file_references" ADD CONSTRAINT "file_references_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "platform"."file_objects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "iam"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "trading"."carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "iam"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."orders" ADD CONSTRAINT "orders_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "catalog"."shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "trading"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."order_status_histories" ADD CONSTRAINT "order_status_histories_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "trading"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- Phase 7 — Tối ưu hoá vận hành (không có DSL Prisma tương ứng)
-- ============================================================================

-- Partial index cho Outbox publisher hot path:
-- query "SELECT ... WHERE status = 'PENDING' ORDER BY created_at FOR UPDATE SKIP LOCKED"
-- chạy mỗi 1 giây. Index đầy đủ sẽ phình theo bảng (triệu row PUBLISHED).
-- Partial index chỉ giữ row PENDING → kích thước tối ưu (~vài KB), scan <1ms.
CREATE INDEX IF NOT EXISTS outbox_pending_idx
  ON platform.outbox_events (created_at)
  WHERE status = 'PENDING';

-- Enforce append-only cho inventory_ledger ở DB level (defense-in-depth):
-- nếu có bug app gọi UPDATE/DELETE → Postgres reject trực tiếp.
-- Compliance + finance reconciliation phụ thuộc invariant này — không tin app code.
REVOKE UPDATE, DELETE ON catalog.inventory_ledger FROM PUBLIC;
