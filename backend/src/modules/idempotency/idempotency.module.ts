import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyCleanupService } from './idempotency-cleanup.service';

// ============================================================================
// IdempotencyModule — generic HTTP idempotency cho mọi mutation endpoint.
//
// @Global() vì IdempotencyInterceptor được sử dụng qua @UseIdempotency()
// ở bất kỳ controller nào (không phải module-scoped). Service + Interceptor
// đều cần available toàn project mà không phải import IdempotencyModule mọi nơi.
//
// Cleanup chạy cron 1h tự động — không cần wire endpoint.
// ============================================================================

@Global()
@Module({
    providers: [IdempotencyService, IdempotencyInterceptor, IdempotencyCleanupService],
    exports: [IdempotencyService, IdempotencyInterceptor],
})
export class IdempotencyModule {}
