-- AlterTable
ALTER TABLE "catalog"."products" ADD COLUMN     "avg_rating" DECIMAL(3,2),
ADD COLUMN     "rating_updated_at" TIMESTAMP(3),
ADD COLUMN     "review_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "star_distribution" JSONB NOT NULL DEFAULT '{"1":0,"2":0,"3":0,"4":0,"5":0}';
