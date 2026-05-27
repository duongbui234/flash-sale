import { Injectable } from '@nestjs/common';

import { CircuitBreakerService } from '../../../resilience/circuit-breaker.service';

/**
 * Phase 13 migration — thin delegate over z.
 * Pattern: keeps the Phase 11 wrap() API but executes through the shared
 * CB instance keyed by 'es-search' (config from resilience.config.ts:
 * timeout=1500, errorThr=50%, volTh=5, resetTimeout=30s).
 *
 * Fallback-to-Postgres logic stays in SearchService — this class only
 * provides the trip/half-open lifecycle.
 */
@Injectable()
export class SearchCircuitBreaker {
    private static readonly NAME = 'es-search';

    constructor(private readonly cb: CircuitBreakerService) {}

    wrap<TArgs extends unknown[], TResult>(
        action: (...args: TArgs) => Promise<TResult>,
    ): (...args: TArgs) => Promise<TResult> {
        return (...args: TArgs) => this.cb.fire(SearchCircuitBreaker.NAME, () => action(...args));
    }

    isOpen(): boolean {
        return this.cb.isOpen(SearchCircuitBreaker.NAME);
    }
}
