import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { lifecycleConfig } from './lifecycle.config';
import { LifecycleMetrics } from './lifecycle.metrics';
import { ReadinessState } from './readiness-state.service';
import { DrainTracker } from './drain-tracker.service';
import { ShutdownService } from './shutdown.service';
import { DrainTrackerMiddleware } from './drain-tracker.middleware';

@Global()
@Module({
    imports: [ConfigModule.forFeature(lifecycleConfig)],
    providers: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService, DrainTrackerMiddleware],
    exports: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService, DrainTrackerMiddleware],
})
export class LifecycleModule {}
