/**
 * Phase 13 Smoke 10 — runs all standalone smoke scripts in sequence.
 *
 * Requires (started by user):
 *   - PgBouncer container (for 11/12/13)        — `docker compose up -d pgbouncer`
 *
 * Excluded (require running services not started here):
 *   - 03 (rabbitmq)     — needs broker live
 *   - 05/06 (shutdown)  — spawn full server; run manually
 *   - 07/08 (throttler) — need Redis live
 *   - 09 (trust proxy)  — needs in-process HTTP harness
 */
import { execSync } from 'node:child_process';

const smokes = [
    // Phase 13 Spec 1 — app-layer resilience
    '01-cb-trips-after-failures.ts',
    '01b-cb-concurrent-no-action-mixing.ts',
    '02-retry-succeeds-after-blip.ts',
    '04-search-cb-migration.ts',
    // Phase 13 Spec 2 — infra-layer resilience
    '11-pgbouncer-conn.ts',
    '12-prisma-via-bouncer.ts',
    '13-advisory-xact-lock.ts',
    '14-health-live.ts',
    '15-health-ready-flip.ts',
    '16-rabbitmq-indicator.ts',
];

let failed = 0;
for (const s of smokes) {
    console.log(`\n=== ${s} ===`);
    try {
        execSync(`pnpm --filter backend exec tsx scripts/smoke/phase-13/${s}`, { stdio: 'inherit' });
    } catch {
        console.error(`FAIL: ${s} exited non-zero`);
        failed++;
    }
}

if (failed > 0) {
    console.error(`\n=== ${failed} smoke(s) FAILED ===`);
    process.exit(1);
}

console.log('\n=== ALL STANDALONE SMOKES PASS ===');
console.log('Manual tests still required:');
console.log('  - 03-resilient-call-rabbitmq.ts  (needs broker)');
console.log('  - 05-shutdown-clean-exit.ts     (spawns full server)');
console.log('  - 06-shutdown-drain-mid-flight.ts (spawns full server)');
console.log('  - 07-token-bucket-burst.ts      (needs Redis live)');
console.log('  - 08-token-bucket-lua-atomic.ts (needs Redis live)');
console.log('  - curl http://localhost:3000/api/v1/health/live   → 200 + memory_heap up');
console.log('  - curl http://localhost:3000/api/v1/health/ready  → 200 + 4 indicators up');
console.log('  - kill -SIGTERM <backend-pid> + curl /health/ready → 503 within ~50ms');
console.log('  - autocannon -c 70 -d 60 http://localhost:3000/api/v1/search?q=test → ~60 OK + ~10 × 429');
