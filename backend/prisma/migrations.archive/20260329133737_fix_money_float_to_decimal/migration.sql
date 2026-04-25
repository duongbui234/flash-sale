/*
  Warnings:

  - You are about to drop the column `product_id` on the `cart_items` table. All the data in the column will be lost.
  - You are about to drop the column `product_name` on the `cart_items` table. All the data in the column will be lost.
  - You are about to drop the column `product_sku` on the `cart_items` table. All the data in the column will be lost.
  - You are about to drop the column `product_id` on the `inventories` table. All the data in the column will be lost.
  - You are about to drop the column `product_id` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `product_name` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `image_url` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `original_price` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `price` on the `products` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[sku_id]` on the table `inventories` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `sku_id` to the `cart_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `sku_id` to the `inventories` table without a default value. This is not possible if the table is not empty.
  - Added the required column `sku_id` to the `order_items` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'SELLER';

-- DropIndex
DROP INDEX "cart_items_product_id_idx";

-- DropIndex
DROP INDEX "inventories_product_id_key";

-- AlterTable
ALTER TABLE "cart_items" DROP COLUMN "product_id",
DROP COLUMN "product_name",
DROP COLUMN "product_sku",
ADD COLUMN     "sku_id" TEXT NOT NULL,
ADD COLUMN     "sku_info" JSONB;

-- AlterTable
ALTER TABLE "inventories" DROP COLUMN "product_id",
ADD COLUMN     "sku_id" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "order_items" DROP COLUMN "product_id",
DROP COLUMN "product_name",
ADD COLUMN     "sku_id" TEXT NOT NULL,
ADD COLUMN     "sku_info" JSONB;

-- AlterTable
ALTER TABLE "products" DROP COLUMN "image_url",
DROP COLUMN "original_price",
DROP COLUMN "price";

-- CreateTable
CREATE TABLE "file_objects" (
    "id" TEXT NOT NULL,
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
    "status" "FileStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_references" (
    "id" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "entity_type" INTEGER NOT NULL,
    "entity_id" TEXT NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "deleted_by" TEXT,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "file_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_attributes" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attribute_values" (
    "id" TEXT NOT NULL,
    "attribute_id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "attribute_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_skus" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "price" DECIMAL(19,4) NOT NULL,
    "original_price" DECIMAL(19,4) NOT NULL,
    "currency_code" TEXT NOT NULL DEFAULT 'VND',
    "attributes" JSONB NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "product_skus_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_objects_checksum_key" ON "file_objects"("checksum");

-- CreateIndex
CREATE UNIQUE INDEX "file_objects_object_key_key" ON "file_objects"("object_key");

-- CreateIndex
CREATE INDEX "file_objects_checksum_idx" ON "file_objects"("checksum");

-- CreateIndex
CREATE INDEX "file_objects_status_idx" ON "file_objects"("status");

-- CreateIndex
CREATE INDEX "file_references_file_id_idx" ON "file_references"("file_id");

-- CreateIndex
CREATE INDEX "file_references_entity_type_entity_id_idx" ON "file_references"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "file_references_uploaded_by_idx" ON "file_references"("uploaded_by");

-- CreateIndex
CREATE INDEX "file_references_deleted_created_at_idx" ON "file_references"("deleted", "created_at");

-- CreateIndex
CREATE INDEX "product_attributes_product_id_idx" ON "product_attributes"("product_id");

-- CreateIndex
CREATE INDEX "attribute_values_attribute_id_idx" ON "attribute_values"("attribute_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_skus_sku_key" ON "product_skus"("sku");

-- CreateIndex
CREATE INDEX "product_skus_product_id_idx" ON "product_skus"("product_id");

-- CreateIndex
CREATE INDEX "product_skus_product_id_status_idx" ON "product_skus"("product_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventories_sku_id_key" ON "inventories"("sku_id");
