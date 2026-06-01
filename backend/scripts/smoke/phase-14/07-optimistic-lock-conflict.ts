/**
 * Phase 14 Smoke 07 — PATCH with stale expectedVersion → 409 Conflict.
 * Requires: backend running + ADMIN_TOKEN.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const TOKEN = process.env.ADMIN_TOKEN;

async function main() {
    if (!TOKEN) {
        console.error('FAIL: ADMIN_TOKEN env required');
        process.exit(1);
    }

    const flagName = `smoke_07_${Date.now()}`;

    await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ name: flagName, enabled: true, rolloutPercentage: 50 }),
    });

    // First update — version 1 → 2
    const r1 = await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ expectedVersion: 1, rolloutPercentage: 75 }),
    });
    if (r1.status !== 200) {
        console.error(`FAIL: first update returned ${r1.status}`);
        process.exit(1);
    }

    // Second update with STALE version 1 (real is 2 now) → expect 409
    const r2 = await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ expectedVersion: 1, rolloutPercentage: 100 }),
    });

    // Cleanup
    await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${TOKEN}` },
    });

    if (r2.status !== 409) {
        console.error(`FAIL: stale update expected 409, got ${r2.status}`);
        process.exit(1);
    }

    console.log(`PASS: optimistic lock conflict → 409`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
