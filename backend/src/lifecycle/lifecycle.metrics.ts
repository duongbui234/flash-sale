import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';

@Injectable()
export class LifecycleMetrics {
    readonly registry = new Registry();

    readonly phaseDuration = new Histogram({
        name: 'shutdown_phase_duration_seconds',
        help: 'Shutdown phase duration',
        labelNames: ['phase'] as const,
        buckets: [0.1, 0.5, 1, 2, 5, 10, 20, 30],
        registers: [this.registry],
    });

    readonly hookDuration = new Histogram({
        name: 'shutdown_hook_duration_seconds',
        help: 'Shutdown hook duration',
        labelNames: ['phase', 'name', 'outcome'] as const,
        buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 20],
        registers: [this.registry],
    });

    readonly drainPending = new Gauge({
        name: 'shutdown_drain_pending',
        help: 'In-flight work pending drain',
        labelNames: ['scope'] as const,
        registers: [this.registry],
    });

    readonly shutdownTotal = new Counter({
        name: 'shutdown_total',
        help: 'Shutdown runs',
        labelNames: ['signal', 'outcome'] as const,
        registers: [this.registry],
    });
}
