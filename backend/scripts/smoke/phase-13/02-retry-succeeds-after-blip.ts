/**
 * Phase 13 Smoke 02 — Retry succeeds after transient failures.
 *
 * Standalone direct instantiation (no AppModule bootstrap).
 */
import { RetryService } from '../../../src/resilience/retry.service';
import { ResilienceMetrics } from '../../../src/resilience/resilience.metrics';

async function main() {
    const retry = new RetryService(new ResilienceMetrics());

    let attempts = 0;
    const flaky = async () => {
        attempts++;
        if (attempts < 3) {
            const e = new Error('transient 503') as Error & { status?: number };
            e.status = 503;
            throw e;
        }
        return 'ok';
    };

    const t0 = Date.now();
    const result = await retry.execute(flaky, {
        maxAttempts: 5,
        baseDelayMs: 100,
        maxDelayMs: 1000,
    });
    const elapsed = Date.now() - t0;

    if (result !== 'ok') {
        console.error(`FAIL: result=${result}`);
        process.exit(1);
    }
    if (attempts !== 3) {
        console.error(`FAIL: attempts=${attempts}`);
        process.exit(1);
    }
    // Full jitter (AWS default) samples delay from [0, baseDelay*2^attempt).
    // Lower bound is ~0; only the upper bound is meaningful — caps total wait.
    if (elapsed > 3000) {
        console.error(`FAIL: elapsed=${elapsed}ms exceeds upper bound 3000ms`);
        process.exit(1);
    }

    console.log(`PASS: attempts=${attempts}, elapsed=${elapsed}ms`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
