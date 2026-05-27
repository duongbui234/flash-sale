/**
 * Phase 13 Smoke 01b — concurrent fire() on same breaker name does NOT mix actions.
 *
 * Regression guard for the holder-pattern race (previously: per-fire mutation of
 * a shared `holder.action` slot could cause request A's deferred execution to
 * pick up request B's action). The fixed implementation passes the per-call
 * action as a `breaker.fire(action)` argument, so each call is isolated.
 *
 * Test: 50 concurrent fires, each tagged with its index. Every action returns
 * its own tag. If any result mismatches its expected tag → race-condition bug.
 */
import { CircuitBreakerService } from '../../../src/resilience/circuit-breaker.service';
import { ResilienceMetrics } from '../../../src/resilience/resilience.metrics';
import type { ResilienceConfig } from '../../../src/resilience/resilience.config';

async function main() {
    const metrics = new ResilienceMetrics();
    const cfg: ResilienceConfig = {
        targets: {
            'concurrent-test': {
                timeout: 5000,
                errorThresholdPercentage: 99,
                volumeThreshold: 100,
                rollingCountTimeout: 60_000,
                resetTimeout: 60_000,
            },
        },
    };
    const cb = new CircuitBreakerService(cfg, metrics);

    const N = 50;
    const results = await Promise.all(
        Array.from({ length: N }, (_, i) =>
            cb.fire('concurrent-test', async () => {
                // Tiny random delay to interleave executions.
                await new Promise((r) => setTimeout(r, Math.random() * 20));
                return i;
            }),
        ),
    );

    const mismatches: number[] = [];
    results.forEach((got, i) => {
        if (got !== i) mismatches.push(i);
    });

    if (mismatches.length > 0) {
        console.error(`FAIL: ${mismatches.length}/${N} actions mismatched expected tag — race condition`);
        console.error(`  expected indices: ${mismatches.slice(0, 5).join(', ')}...`);
        process.exit(1);
    }

    console.log(`PASS: ${N} concurrent fires returned exactly their own tag — no race`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
