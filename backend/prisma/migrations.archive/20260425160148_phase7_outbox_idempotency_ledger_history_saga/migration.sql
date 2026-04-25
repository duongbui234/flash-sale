-- CreateEnum
CREATE TYPE "catalog"."LedgerChangeType" AS ENUM ('RESERVE', 'RELEASE', 'COMMIT', 'ADJUST', 'RESTOCK');

-- CreateEnum
CREATE TYPE "platform"."IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "platform"."OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "trading"."SagaStatus" AS ENUM ('RUNNING', 'COMPLETED', 'COMPENSATING', 'COMPENSATED', 'FAILED');

-- AlterTable
ALTER TABLE "trading"."orders" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "catalog"."inventory_ledger" (
    "id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "warehouse_id" TEXT,
    "change_type" "catalog"."LedgerChangeType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "order_id" TEXT,
    "actor_id" TEXT NOT NULL,
    "reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."idempotency_keys" (
    "key" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'POST',
    "request_hash" BYTEA NOT NULL,
    "status" "platform"."IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "status_code" INTEGER,
    "response_body" JSONB,
    "locked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("user_id","endpoint","key")
);

-- CreateTable
CREATE TABLE "platform"."outbox_events" (
    "id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "trace_context" JSONB,
    "status" "platform"."OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "last_error" TEXT,
    "next_retry_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."processed_events" (
    "event_id" TEXT NOT NULL,
    "consumer" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id","consumer")
);

-- CreateTable
CREATE TABLE "trading"."order_status_histories" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "from_status" "trading"."OrderStatus" NOT NULL,
    "to_status" "trading"."OrderStatus" NOT NULL,
    "reason" TEXT,
    "changed_by" TEXT NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading"."saga_states" (
    "id" TEXT NOT NULL,
    "saga_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "current_step" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "trading"."SagaStatus" NOT NULL DEFAULT 'RUNNING',
    "completed_steps" TEXT[],
    "compensations_run" TEXT[],
    "last_error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_ledger_idempotency_key_key" ON "catalog"."inventory_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "inventory_ledger_sku_id_created_at_idx" ON "catalog"."inventory_ledger"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_ledger_order_id_idx" ON "catalog"."inventory_ledger"("order_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "platform"."idempotency_keys"("expires_at");

-- CreateIndex
CREATE INDEX "idempotency_keys_status_locked_at_idx" ON "platform"."idempotency_keys"("status", "locked_at");

-- CreateIndex
CREATE INDEX "outbox_events_status_next_retry_at_idx" ON "platform"."outbox_events"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_type_aggregate_id_idx" ON "platform"."outbox_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE INDEX "order_status_histories_order_id_created_at_idx" ON "trading"."order_status_histories"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "saga_states_status_updated_at_idx" ON "trading"."saga_states"("status", "updated_at");

-- CreateIndex
CREATE INDEX "saga_states_aggregate_id_idx" ON "trading"."saga_states"("aggregate_id");

-- AddForeignKey
ALTER TABLE "trading"."order_status_histories" ADD CONSTRAINT "order_status_histories_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "trading"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ============================================================================
-- Phase 7 — Tối ưu hoá vận hành (không có DSL Prisma tương ứng)
-- ============================================================================

-- Partial index cho Outbox publisher hot path:
-- query "SELECT ... WHERE status = 'PENDING' ORDER BY created_at FOR UPDATE SKIP LOCKED"
-- chạy mỗi 1 giây. Index đầy đủ sẽ phình theo bảng (triệu row PUBLISHED).
-- Partial index chỉ giữ row PENDING → kích thước tối ưu (~vài KB), scan <1ms.
CREATE INDEX IF NOT EXISTS outbox_pending_idx
  ON platform.outbox_events (created_at)
  WHERE status = 'PENDING';

-- Enforce append-only cho inventory_ledger ở DB level (defense-in-depth):
-- nếu có bug app gọi UPDATE/DELETE → Postgres reject trực tiếp.
-- Compliance + finance reconciliation phụ thuộc invariant này — không tin app code.
REVOKE UPDATE, DELETE ON catalog.inventory_ledger FROM PUBLIC;
