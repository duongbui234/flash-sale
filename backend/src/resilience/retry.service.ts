// backend/src/resilience/retry.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ResilienceMetrics } from './resilience.metrics';
import { isRetryable as defaultIsRetryable } from './error-classifier';

export type RetryOptions = {
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    jitterStrategy: 'full' | 'equal';
    retryOn: (err: unknown) => boolean;
    metricsName?: string;
};

const DEFAULT_OPTS: RetryOptions = {
    maxAttempts: 3,
    baseDelayMs: 200,
    maxDelayMs: 5000,
    jitterStrategy: 'full',
    retryOn: defaultIsRetryable,
};

@Injectable()
export class RetryService {
    private readonly logger = new Logger(RetryService.name);

    constructor(private readonly metrics: ResilienceMetrics) {}

    async execute<T>(action: () => Promise<T>, opts?: Partial<RetryOptions>): Promise<T> {
        const cfg = { ...DEFAULT_OPTS, ...opts };
        const name = cfg.metricsName ?? 'unknown';
        let lastErr: unknown;
        for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
            this.metrics.retryAttempts.inc({ name, attempt: String(attempt) });
            try {
                const result = await action();
                if (attempt > 1) {
                    this.metrics.retrySucceededAfter.observe({ name }, attempt);
                    this.logger.log({ event: 'retry_succeeded', name, attempt });
                }
                return result;
            } catch (err) {
                lastErr = err;
                if (attempt === cfg.maxAttempts) break;
                if (!cfg.retryOn(err)) break;
                const delay = this.computeDelay(attempt, cfg);
                this.logger.warn({ event: 'retry_attempt', name, attempt, delayMs: delay });
                await this.sleep(delay);
            }
        }
        this.metrics.retryExhausted.inc({ name });
        throw lastErr;
    }

    private computeDelay(attempt: number, cfg: RetryOptions): number {
        const exp = Math.min(cfg.maxDelayMs, cfg.baseDelayMs * Math.pow(2, attempt - 1));
        if (cfg.jitterStrategy === 'equal') {
            const half = exp / 2;
            return half + Math.random() * half;
        }
        return Math.random() * exp;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((r) => setTimeout(r, ms));
    }
}
