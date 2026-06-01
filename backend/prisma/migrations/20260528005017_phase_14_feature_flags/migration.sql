-- CreateTable
CREATE TABLE "platform"."feature_flags" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" VARCHAR(64) NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "rollout_percentage" INTEGER NOT NULL DEFAULT 0,
    "allowed_user_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allowed_roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "client_visible" BOOLEAN NOT NULL DEFAULT false,
    "kill_switch" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_name_key" ON "platform"."feature_flags"("name");

-- CreateIndex
CREATE INDEX "feature_flags_enabled_idx" ON "platform"."feature_flags"("enabled");

-- Phase 14: CHECK constraints + table documentation
ALTER TABLE "platform"."feature_flags"
  ADD CONSTRAINT "feature_flags_rollout_percentage_check"
  CHECK ("rollout_percentage" >= 0 AND "rollout_percentage" <= 100);

ALTER TABLE "platform"."feature_flags"
  ADD CONSTRAINT "feature_flags_name_format_check"
  CHECK ("name" ~ '^[a-z][a-z0-9_]{2,63}$');

COMMENT ON TABLE "platform"."feature_flags" IS 'Feature flag definitions — PG source of truth, Redis cache layer';
COMMENT ON COLUMN "platform"."feature_flags"."version" IS 'Optimistic lock for concurrent admin updates';
COMMENT ON COLUMN "platform"."feature_flags"."kill_switch" IS 'Critical flag tag — toggle triggers alert via metrics';
