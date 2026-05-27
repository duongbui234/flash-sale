import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { throttlerConfig } from './throttler.config';
import { ThrottlerMetrics } from './throttler.metrics';
import { TokenBucketRedisStore } from './token-bucket-redis.store';
import { TokenBucketGuard } from './token-bucket.guard';

@Global()
@Module({
    imports: [ConfigModule.forFeature(throttlerConfig)],
    providers: [
        ThrottlerMetrics,
        TokenBucketRedisStore,
        TokenBucketGuard,
        { provide: APP_GUARD, useClass: TokenBucketGuard },
    ],
    exports: [ThrottlerMetrics, TokenBucketRedisStore],
})
export class ThrottlerModule {}
