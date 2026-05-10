-- CreateEnum
CREATE TYPE "platform"."NotificationType" AS ENUM ('ORDER_PLACED', 'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_DELIVERED', 'ORDER_CANCELLED', 'PAYMENT_FAILED', 'REFUND_REQUESTED', 'REFUND_APPROVED', 'SELLER_APPLICATION_APPROVED', 'SELLER_APPLICATION_REJECTED', 'SELLER_NEW_ORDER', 'FLASH_SALE_REMINDER', 'FLASH_SALE_CHECKOUT_READY', 'REVIEW_REMINDER');

-- CreateEnum
CREATE TYPE "platform"."NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'SOCKET');

-- CreateTable
CREATE TABLE "platform"."notifications" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "user_id" UUID NOT NULL,
    "type" "platform"."NotificationType" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event_id" UUID NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."notification_preferences" (
    "user_id" UUID NOT NULL,
    "type" "platform"."NotificationType" NOT NULL,
    "channel" "platform"."NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id","type","channel")
);

-- CreateTable
CREATE TABLE "platform"."email_delivery_logs" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "notification_id" UUID,
    "to_email" VARCHAR(320) NOT NULL,
    "subject" VARCHAR(500) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "provider_id" VARCHAR(128),
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_delivery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notif_user_unread_idx" ON "platform"."notifications"("user_id", "is_read", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notif_user_created_idx" ON "platform"."notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_event_id_user_id_key" ON "platform"."notifications"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "email_log_notif_idx" ON "platform"."email_delivery_logs"("notification_id");

-- CreateIndex
CREATE INDEX "email_log_status_idx" ON "platform"."email_delivery_logs"("status", "created_at" DESC);
