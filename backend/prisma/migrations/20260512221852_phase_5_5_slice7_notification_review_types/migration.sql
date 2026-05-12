-- Phase 5.5 Slice 7 — extend NotificationType enum cho review lifecycle.
--
-- Background:
--   Phase 10 đã tạo NotificationType bao gồm REVIEW_REMINDER (review-reminder cron).
--   Slice 7 cần 3 type mới cho EVENT_NOTIFICATION_MAP:
--     * REVIEW_CREATED_SELLER  → fanout sang shop owner khi buyer review mới
--     * REVIEW_REPLIED_BUYER   → notify buyer khi seller reply
--     * REVIEW_FLAGGED_ADMIN   → notify admin queue khi auto-flag
--
-- Postgres `ALTER TYPE ... ADD VALUE` an toàn additive (không break existing rows).
-- Tuy nhiên `ALTER TYPE ADD VALUE` không chạy được trong transaction block — nên
-- KHÔNG wrap BEGIN/COMMIT thủ công, Prisma migrate engine auto-split.

ALTER TYPE "platform"."NotificationType" ADD VALUE IF NOT EXISTS 'REVIEW_CREATED_SELLER';
ALTER TYPE "platform"."NotificationType" ADD VALUE IF NOT EXISTS 'REVIEW_REPLIED_BUYER';
ALTER TYPE "platform"."NotificationType" ADD VALUE IF NOT EXISTS 'REVIEW_FLAGGED_ADMIN';
