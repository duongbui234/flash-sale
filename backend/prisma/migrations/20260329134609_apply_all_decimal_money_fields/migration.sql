/*
  Warnings:

  - You are about to alter the column `price` on the `cart_items` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `discount_value` on the `coupons` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `min_order_value` on the `coupons` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `max_discount` on the `coupons` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `price` on the `order_items` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `sub_total` on the `orders` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `shipping_fee` on the `orders` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `discount` on the `orders` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.
  - You are about to alter the column `total_price` on the `orders` table. The data in that column could be lost. The data in that column will be cast from `DoublePrecision` to `Decimal(19,4)`.

*/
-- AlterTable
ALTER TABLE "cart_items" ALTER COLUMN "price" SET DATA TYPE DECIMAL(19,4);

-- AlterTable
ALTER TABLE "coupons" ALTER COLUMN "discount_value" SET DATA TYPE DECIMAL(19,4),
ALTER COLUMN "min_order_value" SET DATA TYPE DECIMAL(19,4),
ALTER COLUMN "max_discount" SET DATA TYPE DECIMAL(19,4);

-- AlterTable
ALTER TABLE "order_items" ALTER COLUMN "price" SET DATA TYPE DECIMAL(19,4);

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "currency_code" TEXT NOT NULL DEFAULT 'VND',
ALTER COLUMN "sub_total" SET DATA TYPE DECIMAL(19,4),
ALTER COLUMN "shipping_fee" SET DATA TYPE DECIMAL(19,4),
ALTER COLUMN "discount" SET DATA TYPE DECIMAL(19,4),
ALTER COLUMN "total_price" SET DATA TYPE DECIMAL(19,4);
