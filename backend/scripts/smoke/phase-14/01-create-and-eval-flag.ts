/**
 * Phase 14 Smoke 01 — HTTP: create flag → read via GET → cleanup.
 * Requires: backend running + ADMIN_TOKEN env (Bearer JWT for ADMIN user).
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const TOKEN = process.env.ADMIN_TOKEN;

async function main() {
    if (!TOKEN) {
        console.error('FAIL: ADMIN_TOKEN env required');
        process.exit(1);
    }

    const flagName = `smoke_test_${Date.now()}`;

    // Create
    const created = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
            name: flagName,
            description: 'smoke test',
            enabled: true,
            rolloutPercentage: 100,
        }),
    });
    if (created.status !== 201) {
        console.error(`FAIL: create returned ${created.status}, body: ${await created.text()}`);
        process.exit(1);
    }

    // Read
    const got = await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const gotJson = (await got.json()) as { data?: { name?: string; enabled?: boolean } };
    if (gotJson.data?.name !== flagName || gotJson.data?.enabled !== true) {
        console.error(`FAIL: GET returned wrong data: ${JSON.stringify(gotJson)}`);
        process.exit(1);
    }

    // Cleanup
    await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${TOKEN}` },
    });

    console.log(`PASS: create + read + delete round-trip works`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
