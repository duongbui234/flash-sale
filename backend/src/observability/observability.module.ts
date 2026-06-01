import { Global, Module, OnModuleInit } from '@nestjs/common';
import { collectDefaultMetrics, register } from 'prom-client';
import { MetricsController } from './metrics.controller';
import { HttpMetricsMiddleware } from './http-metrics.middleware';

/**
 * Phase 15 — Centralizes Prometheus metrics expose + HTTP instrumentation.
 *
 * - MetricsController: GET /metrics
 * - HttpMetricsMiddleware: request duration + total counter (wired in AppModule.configure)
 * - Default Node.js metrics: process_cpu, nodejs_heap, eventloop_lag, etc.
 */
@Global()
@Module({
    controllers: [MetricsController],
    providers: [HttpMetricsMiddleware],
    exports: [HttpMetricsMiddleware],
})
export class ObservabilityModule implements OnModuleInit {
    onModuleInit(): void {
        collectDefaultMetrics({ register, prefix: 'flash_sale_' });
    }
}
