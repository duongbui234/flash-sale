// Hằng số + type dùng chéo decorator/interceptor — đặt ở file "lá" để tránh circular import.
// Trước đây decorator export const + type, interceptor import ngược lại → cycle.
export const USE_IDEMPOTENCY_KEY = 'use-idempotency';

export interface UseIdempotencyOptions {
    /** True (default) → header bắt buộc, thiếu → 400. False → optional, thiếu thì pass-through. */
    required?: boolean;
}
