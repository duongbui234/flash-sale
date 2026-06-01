/**
 * Phase 14 Smoke 08 — Redis down → eval works from L1 + PG fallback.
 *
 * Manual flow (cannot automate stopping Redis from inside Node):
 *   1. Start backend, hit /api/v1/feature-flags/bootstrap once (warms L1)
 *   2. `docker stop flashsale_redis`
 *   3. Run this script — fetches bootstrap, expects 200 + non-empty flags
 *   4. `docker start flashsale_redis`
 *
 * Verifies graceful degradation: L1 still serves cached flags after Redis loss.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

async function main() {
    const res = await fetch(`${BASE}/api/v1/feature-flags/bootstrap`);
    if (res.status !== 200) {
        console.error(`FAIL: bootstrap returned ${res.status} with Redis down`);
        process.exit(1);
    }
    const json = (await res.json()) as { flags?: Record<string, boolean> };
    const count = Object.keys(json.flags ?? {}).length;
    if (count === 0) {
        console.error(`FAIL: 0 flags returned — L1 likely empty before Redis went down`);
        process.exit(1);
    }
    console.log(`PASS: ${count} flags served despite Redis being down (L1 fallback)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
