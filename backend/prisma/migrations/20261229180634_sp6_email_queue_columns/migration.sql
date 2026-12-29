-- SP6: hàng đợi email của backend Go (thay BullMQ). Nest không đọc hai cột này.
--   html            thân email chờ gửi, Go xoá khi đã gửi xong
--   next_attempt_at giờ thử gửi kế tiếp; NULL = không nằm trong hàng đợi của Go
ALTER TABLE "platform"."email_delivery_logs"
  ADD COLUMN "html" TEXT,
  ADD COLUMN "next_attempt_at" TIMESTAMP(3);
