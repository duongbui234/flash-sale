import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import { IdempotencyInterceptor } from '../idempotency.interceptor';

export const USE_IDEMPOTENCY_KEY = 'use-idempotency';

export interface UseIdempotencyOptions {
    /** True (default) → header bắt buộc, thiếu → 400. False → optional, thiếu thì pass-through. */
    required?: boolean;
}

/**
 * Áp dụng cho HTTP mutation endpoint (POST/PATCH/DELETE) cần idempotency.
 *
 * Usage:
 *   @Post('cancel')
 *   @UseIdempotency()
 *   async cancel(@Body() dto: CancelDto) { ... }
 *
 * Behavior:
 *   - Client gửi header `Idempotency-Key: <UUID>`
 *   - Lần 1: handler chạy, response cache 24h
 *   - Lần 2 cùng key + body → trả cached response (byte-for-byte)
 *   - Cùng key + body khác → 422 idempotency_key_reuse
 *   - Concurrent (lock < 30s) → 409 in_flight
 *
 * Tham khảo: https://docs.stripe.com/api/idempotent_requests
 */
export const UseIdempotency = (options: UseIdempotencyOptions = {}): MethodDecorator =>
    applyDecorators(
        SetMetadata(USE_IDEMPOTENCY_KEY, { required: options.required ?? true }),
        UseInterceptors(IdempotencyInterceptor),
    );
