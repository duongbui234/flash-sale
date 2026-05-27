import { Injectable, Logger } from '@nestjs/common';
import { LifecycleMetrics } from './lifecycle.metrics';

@Injectable()
export class DrainTracker {
    private readonly logger = new Logger(DrainTracker.name);
    private readonly counters = new Map<string, number>();

    constructor(private readonly metrics: LifecycleMetrics) {}

    enter(scope: string): void {
        const next = (this.counters.get(scope) ?? 0) + 1;
        this.counters.set(scope, next);
        this.metrics.drainPending.set({ scope }, next);
    }

    exit(scope: string): void {
        const next = Math.max(0, (this.counters.get(scope) ?? 0) - 1);
        this.counters.set(scope, next);
        this.metrics.drainPending.set({ scope }, next);
    }

    pending(scope: string): number {
        return this.counters.get(scope) ?? 0;
    }

    async awaitDrain(scope: string, timeoutMs: number): Promise<'drained' | 'timeout'> {
        if (this.pending(scope) === 0) return 'drained';

        const start = Date.now();
        const pollMs = 50;

        return new Promise<'drained' | 'timeout'>((resolve) => {
            const tick = (): void => {
                if (this.pending(scope) === 0) {
                    resolve('drained');
                    return;
                }
                if (Date.now() - start >= timeoutMs) {
                    this.logger.warn({ event: 'drain_timeout', scope, pending: this.pending(scope) });
                    resolve('timeout');
                    return;
                }
                setTimeout(tick, pollMs);
            };
            tick();
        });
    }
}
