// ============================================================================
// FlashSale constants — gom tên queue, job, TTL, retry policy vào 1 chỗ duy nhất
// để tránh circular import giữa producer (campaign service) và consumer (worker).
// ============================================================================

/** Tên BullMQ queue cho mọi job thuộc Flash Sale (delayed + repeatable). */
export const FLASH_SALE_QUEUE = 'flash-sale';

/** Tên job — dùng làm `name` cho add() + switch trong processor. */
export const FLASH_SALE_JOB = {
    PRE_WARM: 'prewarm-campaign',
    ACTIVATE: 'activate-campaign',
    END: 'end-campaign',
    PROCESS_QUEUE: 'process-queue-batch',
} as const;

/** Pre-warm offset — pre-warm job chạy trước startTime bao nhiêu ms. */
export const PRE_WARM_OFFSET_MS = 5 * 60 * 1000; // 5 phút

/** TTL cho checkout token (Redis SETEX). User có 5 phút để xác nhận mua. */
export const CHECKOUT_TOKEN_TTL_SECONDS = 300;

/** TTL buffer thêm sau endTime cho mọi key Flash Sale — đủ thời gian cho reconcile chạy. */
export const REDIS_KEY_BUFFER_SECONDS = 3 * 60 * 60; // 3 giờ

/** Khoảng cách tối thiểu giữa now và startTime khi schedule (>= PRE_WARM_OFFSET_MS). */
export const MIN_SCHEDULE_LEAD_MS = PRE_WARM_OFFSET_MS;

/** Số keys xoá mỗi batch khi cleanup Redis (tránh block Redis với DEL lớn). */
export const REDIS_CLEANUP_BATCH_SIZE = 100;
