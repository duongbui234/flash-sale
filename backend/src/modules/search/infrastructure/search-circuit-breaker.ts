import { Injectable, Logger } from '@nestjs/common';
import CircuitBreaker from 'opossum';

/**
 * Phase 11 Slice 5.3 — opossum wrapper riêng cho Elasticsearch search action.
 *
 * Tham số:
 *   - timeout: 1500ms — đủ thoáng so với ES query timeout (1s) + network jitter,
 *              nhưng vẫn fail-fast trước khi user mất kiên nhẫn.
 *   - errorThresholdPercentage: 50% — chỉ open khi > nửa request lỗi.
 *   - volumeThreshold: 5 — cần ≥ 5 request trong rolling window mới đánh giá.
 *   - rollingCountTimeout: 10s — sliding window đo stats.
 *   - resetTimeout: 30s — sau open chờ 30s rồi half-open thử 1 request.
 *
 * Lifecycle: 1 breaker / SearchService — re-use instance để stats không bị reset
 * mỗi request.
 */
@Injectable()
export class SearchCircuitBreaker {
    private readonly logger = new Logger(SearchCircuitBreaker.name);
    private breaker: CircuitBreaker | null = null;

    wrap<TArgs extends unknown[], TResult>(
        action: (...args: TArgs) => Promise<TResult>,
    ): (...args: TArgs) => Promise<TResult> {
        const breaker = new CircuitBreaker(action as (...args: unknown[]) => Promise<unknown>, {
            timeout: 1500,
            errorThresholdPercentage: 50,
            resetTimeout: 30_000,
            rollingCountTimeout: 10_000,
            volumeThreshold: 5,
            name: 'elasticsearch-search',
        });

        breaker.on('open', () =>
            this.logger.warn('Circuit breaker OPEN — Elasticsearch unhealthy, falling back to Postgres FTS'),
        );
        breaker.on('halfOpen', () => this.logger.log('Circuit breaker HALF_OPEN — probing ES'));
        breaker.on('close', () => this.logger.log('Circuit breaker CLOSED — ES recovered'));

        this.breaker = breaker;
        return (...args: TArgs) => breaker.fire(...args) as Promise<TResult>;
    }

    isOpen(): boolean {
        return this.breaker?.opened ?? false;
    }
}
