-- CreateEnum
CREATE TYPE "marketing"."FlashSaleCampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'PRE_WARMING', 'ACTIVE', 'ENDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "marketing"."flash_sale_campaigns" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "start_time" TIMESTAMP(3) NOT NULL,
    "end_time" TIMESTAMP(3) NOT NULL,
    "status" "marketing"."FlashSaleCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "max_user_per_sku" INTEGER NOT NULL DEFAULT 1,
    "queue_batch_size" INTEGER NOT NULL DEFAULT 50,
    "queue_interval_ms" INTEGER NOT NULL DEFAULT 5000,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."flash_sale_items" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "campaign_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "flash_sale_price" DECIMAL(19,4) NOT NULL,
    "allocated_stock" INTEGER NOT NULL,
    "sold_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "flash_sale_campaigns_slug_key" ON "marketing"."flash_sale_campaigns"("slug");

-- CreateIndex
CREATE INDEX "flash_sale_campaigns_status_start_time_idx" ON "marketing"."flash_sale_campaigns"("status", "start_time");

-- CreateIndex
CREATE INDEX "flash_sale_campaigns_start_time_end_time_idx" ON "marketing"."flash_sale_campaigns"("start_time", "end_time");

-- CreateIndex
CREATE INDEX "flash_sale_items_campaign_id_idx" ON "marketing"."flash_sale_items"("campaign_id");

-- CreateIndex
CREATE INDEX "flash_sale_items_sku_id_idx" ON "marketing"."flash_sale_items"("sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "flash_sale_items_campaign_id_sku_id_key" ON "marketing"."flash_sale_items"("campaign_id", "sku_id");

-- AddForeignKey
ALTER TABLE "marketing"."flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "iam"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "marketing"."flash_sale_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "catalog"."product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK constraints — đảm bảo invariant ở DB level (defence-in-depth)
ALTER TABLE "marketing"."flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_time_range_chk" CHECK ("start_time" < "end_time");
ALTER TABLE "marketing"."flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_queue_batch_size_positive_chk" CHECK ("queue_batch_size" > 0);
ALTER TABLE "marketing"."flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_queue_interval_positive_chk" CHECK ("queue_interval_ms" >= 1000);
ALTER TABLE "marketing"."flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_max_user_positive_chk" CHECK ("max_user_per_sku" >= 1);

ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_price_positive_chk" CHECK ("flash_sale_price" > 0);
ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_allocated_stock_nonneg_chk" CHECK ("allocated_stock" >= 0);
ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_sold_count_nonneg_chk" CHECK ("sold_count" >= 0);
ALTER TABLE "marketing"."flash_sale_items" ADD CONSTRAINT "flash_sale_items_sold_le_allocated_chk" CHECK ("sold_count" <= "allocated_stock");
