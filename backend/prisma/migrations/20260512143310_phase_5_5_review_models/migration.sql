-- CreateEnum
CREATE TYPE "catalog"."ReviewStatus" AS ENUM ('PUBLISHED', 'FLAGGED', 'HIDDEN', 'REMOVED');

-- CreateTable
CREATE TABLE "catalog"."product_reviews" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "product_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "images" JSONB NOT NULL DEFAULT '[]',
    "video_url" TEXT,
    "status" "catalog"."ReviewStatus" NOT NULL DEFAULT 'PUBLISHED',
    "is_verified" BOOLEAN NOT NULL DEFAULT true,
    "profanity_hits" JSONB,
    "seller_reply" TEXT,
    "seller_reply_at" TIMESTAMP(3),
    "helpful_count" INTEGER NOT NULL DEFAULT 0,
    "edited_at" TIMESTAMP(3),
    "edit_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."review_votes" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "review_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."review_reports" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "review_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_reviews_order_item_id_key" ON "catalog"."product_reviews"("order_item_id");

-- CreateIndex
CREATE INDEX "product_reviews_product_id_status_created_at_idx" ON "catalog"."product_reviews"("product_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "product_reviews_user_id_created_at_idx" ON "catalog"."product_reviews"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "product_reviews_shop_id_status_created_at_idx" ON "catalog"."product_reviews"("shop_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "product_reviews_status_created_at_idx" ON "catalog"."product_reviews"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "review_votes_review_id_idx" ON "catalog"."review_votes"("review_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_review_vote" ON "catalog"."review_votes"("review_id", "user_id");

-- CreateIndex
CREATE INDEX "review_reports_review_id_idx" ON "catalog"."review_reports"("review_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_review_report" ON "catalog"."review_reports"("review_id", "reporter_id");

-- AddForeignKey
ALTER TABLE "catalog"."product_reviews" ADD CONSTRAINT "product_reviews_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE catalog.product_reviews
    ADD CONSTRAINT product_reviews_rating_check CHECK (rating BETWEEN 1 AND 5);
