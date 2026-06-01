import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { FeatureFlagsService } from './feature-flags.service';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsCache } from './feature-flags.cache';
import { FeatureFlagsPubSub } from './feature-flags.pubsub';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { FeatureFlagGuard } from './feature-flag.guard';
import { featureFlagsConfig } from './feature-flags.config';

@Global()
@Module({
    imports: [ConfigModule.forFeature(featureFlagsConfig)],
    providers: [
        FeatureFlagsRepository,
        FeatureFlagsPubSub,
        FeatureFlagsMetrics,
        FeatureFlagsCache,
        FeatureFlagsService,
        { provide: APP_GUARD, useClass: FeatureFlagGuard },
    ],
    exports: [FeatureFlagsService, FeatureFlagsMetrics],
})
export class FeatureFlagsModule {}
