-- Phase 11 Slice 7: search_log analytics, partitioned BY RANGE (created_at) per month.
--
-- Prisma không native-support PARTITION BY → migration handcrafted (không sinh
-- bằng `migrate dev`). Schema "search" được đăng ký trong schema.prisma để
-- Prisma multi-schema gen typed client (prisma.searchLog).
--
-- Initial partitions cover current + next month (2026-05, 2026-06). Cron
-- SearchLogPartitionService (slice 7.4) sẽ tự tạo partition tháng kế tiếp
-- và drop partition > 90 ngày.

CREATE SCHEMA IF NOT EXISTS "search";

-- Partitioned parent table. PRIMARY KEY phải include partition key
-- (created_at) — Postgres yêu cầu PK trên partitioned table phải chứa
-- partition column.
CREATE TABLE "search"."search_log" (
    "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id"             UUID,
    "session_id"          VARCHAR(64),
    "query"               VARCHAR(200) NOT NULL,
    "filters_hash"        VARCHAR(64),
    "result_count"        INTEGER NOT NULL,
    "clicked_product_id"  UUID,
    "source"              VARCHAR(20),
    "created_at"          TIMESTAMP(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "search_log_pkey" PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");

-- Initial partitions: current + next month.
CREATE TABLE "search"."search_log_2026_05"
    PARTITION OF "search"."search_log"
    FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE TABLE "search"."search_log_2026_06"
    PARTITION OF "search"."search_log"
    FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

-- Index serves SearchPopularService aggregation (GROUP BY query, filter created_at).
CREATE INDEX "search_log_query_created_at_idx"
    ON "search"."search_log" ("query", "created_at");

-- Zero-result tracking (Slice 6 metric / future analytics dashboards).
CREATE INDEX "idx_search_log_zero"
    ON "search"."search_log" ("created_at")
    WHERE "result_count" = 0;
