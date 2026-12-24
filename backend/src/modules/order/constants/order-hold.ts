// Hạn giữ đơn PENDING chờ thanh toán.
//
// Cron `order-expiry` huỷ đơn PENDING tạo trước `now - ORDER_PENDING_HOLD_MS`
// (15 phút + 30 giây ân hạn cho webhook về sát hạn). Thanh toán kẹp
// `payments.expired_at` không vượt `order.createdAt + ORDER_PENDING_HOLD_MS`
// (spec SP4b §5.2) ⇒ hai nơi phải dùng chung hằng này.

export const PENDING_TIMEOUT_MINUTES = 15;
export const GRACE_PERIOD_SECONDS = 30;
export const ORDER_PENDING_HOLD_MS = (PENDING_TIMEOUT_MINUTES * 60 + GRACE_PERIOD_SECONDS) * 1000;
