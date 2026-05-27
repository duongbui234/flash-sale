/**
 * Phase 13 Smoke 01 — CB trips after threshold failures.
 *
 * Standalone: instantiates services directly (no AppModule bootstrap)
 * to sidestep DI dependencies unrelated to CB behavior.
 */
import { CircuitBreakerService } from '../../../src/resilience/circuit-breaker.service';
import { ResilienceMetrics } from '../../../src/resilience/resilience.metrics';
import type { ResilienceConfig } from '../../../src/resilience/resilience.config';

async function main() {
    const metrics = new ResilienceMetrics();
    const cfg: ResilienceConfig = {
        targets: {
            'smoke-test': {
                timeout: 3000,
                errorThresholdPercentage: 50,
                volumeThreshold: 5,
                rollingCountTimeout: 10_000,
                resetTimeout: 60_000,
            },
        },
    };
    const cb = new CircuitBreakerService(cfg, metrics);

    const failingAction = async () => {
        throw new Error('boom');
    };

    let openedAt = -1;
    for (let i = 1; i <= 10; i++) {
        try {
            await cb.fire('smoke-test', failingAction);
        } catch (e) {
            if ((e as Error).message?.includes('Breaker is open') && openedAt === -1) {
                openedAt = i;
            }
        }
    }

    if (openedAt < 0) {
        console.error('FAIL: CB never tripped after 10 failures');
        process.exit(1);
    }
    if (openedAt > 7) {
        console.error(`FAIL: CB tripped too late at call ${openedAt}`);
        process.exit(1);
    }

    console.log(`PASS: CB tripped at call ${openedAt}, state=${cb.getState('smoke-test')}`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
