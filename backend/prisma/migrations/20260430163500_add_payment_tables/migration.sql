-- CreateEnum
CREATE TYPE "trading"."PaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "trading"."PaymentProvider" AS ENUM ('VNPAY', 'MOCK');

-- CreateEnum
CREATE TYPE "trading"."PaymentTransactionType" AS ENUM ('CHARGE', 'WEBHOOK', 'REFUND');

-- CreateEnum
CREATE TYPE "trading"."PaymentTransactionStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "trading"."payments" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "group_id" UUID NOT NULL,
    "user_id" UUID,
    "amount" DECIMAL(19,4) NOT NULL,
    "refunded_amount" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "currency_code" TEXT NOT NULL DEFAULT 'VND',
    "provider" "trading"."PaymentProvider" NOT NULL,
    "provider_txn_id" TEXT,
    "status" "trading"."PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paid_at" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3) NOT NULL,
    "failed_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "metadata" JSONB,
    "failure_code" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."payment_transactions" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "payment_id" UUID NOT NULL,
    "type" "trading"."PaymentTransactionType" NOT NULL,
    "status" "trading"."PaymentTransactionStatus" NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "provider_ref" TEXT,
    "provider_code" TEXT,
    "error_message" TEXT,
    "raw_request" JSONB,
    "raw_response" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_txn_id_key" ON "trading"."payments"("provider_txn_id");

-- CreateIndex
CREATE INDEX "payments_group_id_idx" ON "trading"."payments"("group_id");

-- CreateIndex
CREATE INDEX "payments_user_id_created_at_idx" ON "trading"."payments"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_status_expired_at_idx" ON "trading"."payments"("status", "expired_at");

-- CreateIndex
CREATE INDEX "payment_transactions_payment_id_created_at_idx" ON "trading"."payment_transactions"("payment_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payment_transactions_provider_ref_idx" ON "trading"."payment_transactions"("provider_ref");

-- AddForeignKey
ALTER TABLE "trading"."payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "iam"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."payment_transactions" ADD CONSTRAINT "payment_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "trading"."payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
