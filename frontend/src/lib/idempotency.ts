/**
 * Sinh UUID v4 cho header Idempotency-Key.
 * 1 lần submit click = 1 key. Network retry giữ nguyên key (idempotent replay).
 * Khi user retry sau lỗi business → sinh KEY MỚI.
 */
export function generateIdempotencyKey(): string {
    return crypto.randomUUID();
}
