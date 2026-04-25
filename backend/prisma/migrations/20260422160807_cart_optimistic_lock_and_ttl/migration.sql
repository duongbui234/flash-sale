-- AlterTable
ALTER TABLE "trading"."cart_items" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "trading"."carts" ADD COLUMN     "expires_at" TIMESTAMP(3),
ALTER COLUMN "user_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "cart_items_cart_id_sku_id_idx" ON "trading"."cart_items"("cart_id", "sku_id");

-- CreateIndex
CREATE INDEX "carts_session_id_status_idx" ON "trading"."carts"("session_id", "status");

-- CreateIndex
CREATE INDEX "carts_status_expires_at_idx" ON "trading"."carts"("status", "expires_at");
