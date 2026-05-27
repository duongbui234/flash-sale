// backend/src/resilience/resilience.module.ts
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resilienceConfig } from './resilience.config';
import { ResilienceMetrics } from './resilience.metrics';
import { CircuitBreakerService } from './circuit-breaker.service';
import { RetryService } from './retry.service';
import { ResilientCallService } from './resilient-call.service';

@Global()
@Module({
    imports: [ConfigModule.forFeature(resilienceConfig)],
    providers: [ResilienceMetrics, CircuitBreakerService, RetryService, ResilientCallService],
    exports: [ResilienceMetrics, CircuitBreakerService, RetryService, ResilientCallService],
})
export class ResilienceModule {}
