-- CreateEnum
CREATE TYPE "trading"."RefundReasonCode" AS ENUM ('WRONG_ITEM', 'DAMAGED', 'NOT_AS_DESCRIBED', 'QUALITY_ISSUE', 'OTHER');

-- CreateEnum
CREATE TYPE "trading"."RefundRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "trading"."refund_requests" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reason_code" "trading"."RefundReasonCode" NOT NULL,
    "reason_text" TEXT NOT NULL,
    "evidence_urls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "trading"."RefundRequestStatus" NOT NULL DEFAULT 'PENDING',
    "admin_note" TEXT,
    "admin_user_id" UUID,
    "payment_id" UUID,
    "refunded_amount" DECIMAL(19,4),
    "provider_refund_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "refund_requests_user_id_created_at_idx" ON "trading"."refund_requests"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "refund_requests_status_created_at_idx" ON "trading"."refund_requests"("status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "uniq_refund_request_active" ON "trading"."refund_requests"("order_id", "status");

-- AddForeignKey
ALTER TABLE "trading"."refund_requests" ADD CONSTRAINT "refund_requests_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "trading"."orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading"."refund_requests" ADD CONSTRAINT "refund_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "iam"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
