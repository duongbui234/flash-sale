import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import { IdempotencyInterceptor } from '../idempotency.interceptor';
import { USE_IDEMPOTENCY_KEY, type UseIdempotencyOptions } from '../idempotency.constants';

export { USE_IDEMPOTENCY_KEY, UseIdempotencyOptions };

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
