-- Phase 5.7 — ProductImage: tách media của Product ra bảng riêng.
--
-- Tại sao hand-crafted (không dùng `prisma migrate dev`):
--   Phase 11 migrations (product_view tsvector + search_log partitioned) đã
--   inject raw SQL không reflect được vào Prisma model → `migrate dev` sẽ
--   propose drop search_vector / alter search_log PK kèm theo. Hand-craft
--   migration giữ scope chỉ tạo bảng mới.
--
-- Partial unique index (ux_product_images_main) đảm bảo invariant:
--   "1 product có tối đa 1 image với is_main = true".
--   Prisma DSL không hỗ trợ partial unique → phải khai báo raw SQL ở đây.

-- CreateTable
CREATE TABLE "catalog"."product_images" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "product_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "alt" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_images_product_id_position_idx"
    ON "catalog"."product_images" ("product_id", "position");

-- Phase 5.7 — invariant "1 main per product" (partial unique).
-- Insert/UPDATE thứ 2 với is_main=true sẽ bị Postgres reject → service
-- buộc phải clear main cũ trong cùng tx trước khi set main mới.
CREATE UNIQUE INDEX IF NOT EXISTS "ux_product_images_main"
    ON "catalog"."product_images" ("product_id")
    WHERE "is_main" = true;

-- AddForeignKey
ALTER TABLE "catalog"."product_images"
    ADD CONSTRAINT "product_images_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
