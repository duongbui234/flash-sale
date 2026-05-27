/**
 * Phase 13 Smoke 04 — SearchCircuitBreaker delegates to shared CircuitBreakerService.
 *
 * Standalone direct instantiation.
 */
import { CircuitBreakerService } from '../../../src/resilience/circuit-breaker.service';
import { ResilienceMetrics } from '../../../src/resilience/resilience.metrics';
import { SearchCircuitBreaker } from '../../../src/modules/search/infrastructure/search-circuit-breaker';
import type { ResilienceConfig } from '../../../src/resilience/resilience.config';

async function main() {
    const metrics = new ResilienceMetrics();
    const cfg: ResilienceConfig = {
        targets: {
            'es-search': {
                timeout: 1500,
                errorThresholdPercentage: 50,
                volumeThreshold: 5,
                rollingCountTimeout: 10_000,
                resetTimeout: 60_000,
            },
        },
    };
    const cb = new CircuitBreakerService(cfg, metrics);
    const search = new SearchCircuitBreaker(cb);

    const failing = async () => {
        throw new Error('es-down');
    };
    const wrapped = search.wrap(failing);

    for (let i = 0; i < 7; i++) {
        try {
            await wrapped();
        } catch {
            /* expected */
        }
    }

    const sharedState = cb.getState('es-search');
    const localOpen = search.isOpen();

    if (sharedState !== 'OPEN') {
        console.error(`FAIL: es-search state=${sharedState}, expected OPEN`);
        process.exit(1);
    }
    if (!localOpen) {
        console.error('FAIL: SearchCircuitBreaker.isOpen() returned false but shared CB is OPEN');
        process.exit(1);
    }

    console.log(`PASS: SearchCircuitBreaker delegates correctly, state=${sharedState}`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
