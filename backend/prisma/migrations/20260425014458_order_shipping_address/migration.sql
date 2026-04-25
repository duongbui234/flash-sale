-- Option A: Thêm cột với DEFAULT '{}' để backfill 150k rows seed hiện có,
-- rồi DROP DEFAULT để Orders mới BẮT BUỘC truyền shippingAddress (enforced ở app layer).
-- Schema cuối cùng: JSONB NOT NULL, không có default → match với schema.prisma.

-- Step 1: Add column + backfill existing rows with empty JSON object
ALTER TABLE "trading"."orders" ADD COLUMN "shipping_address" JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Step 2: Drop the default — new rows must provide shipping_address explicitly
ALTER TABLE "trading"."orders" ALTER COLUMN "shipping_address" DROP DEFAULT;
