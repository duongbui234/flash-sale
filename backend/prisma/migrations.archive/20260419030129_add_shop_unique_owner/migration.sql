-- Gỡ index cũ (không unique) và thay bằng unique constraint
-- Mục đích: ép DB invariant "1 user = 1 shop"
-- SellerApplication.approve() đã chỉ tạo 1 shop/user, nhưng thiếu lớp bảo vệ ở DB

-- DropIndex
DROP INDEX IF EXISTS "catalog"."shops_owner_id_idx";

-- CreateIndex (unique)
CREATE UNIQUE INDEX "shops_owner_id_key" ON "catalog"."shops"("owner_id");
