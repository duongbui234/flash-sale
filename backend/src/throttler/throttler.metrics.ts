import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

@Injectable()
export class ThrottlerMetrics {
    readonly registry = new Registry();

    readonly decisions = new Counter({
        name: 'throttler_decisions_total',
        help: 'Throttler decisions',
        labelNames: ['name', 'outcome'] as const,
        registers: [this.registry],
    });

    readonly redisFailures = new Counter({
        name: 'throttler_redis_failures_total',
        help: 'Throttler redis failures (fail-open path)',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly redisLatency = new Histogram({
        name: 'throttler_redis_latency_seconds',
        help: 'Lua call duration',
        labelNames: ['name'] as const,
        buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
        registers: [this.registry],
    });
}
