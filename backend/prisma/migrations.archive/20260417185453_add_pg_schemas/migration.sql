-- ============================================================================
-- Migration 3: PostgreSQL Schemas (bounded context isolation)
-- Strategy: ALTER ... SET SCHEMA to move existing tables + enums (preserves data,
--          FK constraints, CHECK constraints, indexes automatically follow).
-- ============================================================================

-- ---------- Step 1: Create target schemas ----------
CREATE SCHEMA IF NOT EXISTS "iam";
CREATE SCHEMA IF NOT EXISTS "catalog";
CREATE SCHEMA IF NOT EXISTS "trading";
CREATE SCHEMA IF NOT EXISTS "marketing";
CREATE SCHEMA IF NOT EXISTS "platform";

-- ---------- Step 2: Move enum types ----------
ALTER TYPE "public"."Role" SET SCHEMA "iam";
ALTER TYPE "public"."ApplicationStatus" SET SCHEMA "iam";
ALTER TYPE "public"."CartStatus" SET SCHEMA "trading";
ALTER TYPE "public"."OrderStatus" SET SCHEMA "trading";
ALTER TYPE "public"."DiscountType" SET SCHEMA "marketing";
ALTER TYPE "public"."FileStatus" SET SCHEMA "platform";

-- ---------- Step 3: Move tables ----------
-- Foreign keys, CHECK constraints, and indexes follow their tables automatically.
-- Cross-schema FK references remain valid (e.g. trading.orders -> iam.users).

-- iam
ALTER TABLE "public"."users" SET SCHEMA "iam";
ALTER TABLE "public"."permissions" SET SCHEMA "iam";
ALTER TABLE "public"."role_permissions" SET SCHEMA "iam";
ALTER TABLE "public"."seller_applications" SET SCHEMA "iam";

-- catalog
ALTER TABLE "public"."shops" SET SCHEMA "catalog";
ALTER TABLE "public"."products" SET SCHEMA "catalog";
ALTER TABLE "public"."product_attributes" SET SCHEMA "catalog";
ALTER TABLE "public"."attribute_values" SET SCHEMA "catalog";
ALTER TABLE "public"."product_skus" SET SCHEMA "catalog";
ALTER TABLE "public"."inventories" SET SCHEMA "catalog";

-- trading
ALTER TABLE "public"."carts" SET SCHEMA "trading";
ALTER TABLE "public"."cart_items" SET SCHEMA "trading";
ALTER TABLE "public"."orders" SET SCHEMA "trading";
ALTER TABLE "public"."order_items" SET SCHEMA "trading";

-- marketing
ALTER TABLE "public"."campaigns" SET SCHEMA "marketing";
ALTER TABLE "public"."coupons" SET SCHEMA "marketing";

-- platform
ALTER TABLE "public"."audit_logs" SET SCHEMA "platform";
ALTER TABLE "public"."file_objects" SET SCHEMA "platform";
ALTER TABLE "public"."file_references" SET SCHEMA "platform";

-- NOTE: table _prisma_migrations stays in "public" — Prisma internal metadata.
