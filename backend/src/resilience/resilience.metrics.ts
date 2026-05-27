// backend/src/resilience/resilience.metrics.ts
import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';

@Injectable()
export class ResilienceMetrics {
    readonly registry = new Registry();

    readonly cbStateTransitions = new Counter({
        name: 'cb_state_transitions_total',
        help: 'Circuit breaker state transitions',
        labelNames: ['name', 'from', 'to'] as const,
        registers: [this.registry],
    });

    readonly cbCalls = new Counter({
        name: 'cb_calls_total',
        help: 'Circuit breaker call outcomes',
        labelNames: ['name', 'outcome'] as const,
        registers: [this.registry],
    });

    readonly cbState = new Gauge({
        name: 'cb_state',
        help: 'Circuit breaker current state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly retryAttempts = new Counter({
        name: 'retry_attempts_total',
        help: 'Retry attempts',
        labelNames: ['name', 'attempt'] as const,
        registers: [this.registry],
    });

    readonly retryExhausted = new Counter({
        name: 'retry_exhausted_total',
        help: 'Retry attempts exhausted',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly retrySucceededAfter = new Histogram({
        name: 'retry_succeeded_after_attempts',
        help: 'How many attempts before final success',
        labelNames: ['name'] as const,
        buckets: [1, 2, 3, 4, 5],
        registers: [this.registry],
    });
}
