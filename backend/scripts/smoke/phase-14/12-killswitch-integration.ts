/**
 * Phase 14 Smoke 12 — Kill switch disabled → flash sale placeOrder → 503.
 *
 * Flow:
 *   1. Set flash_sale_kill_switch enabled=false via admin API
 *   2. POST to /flash-sale/campaigns/:id/order → expect 503 (ServiceUnavailable)
 *   3. Restore kill switch enabled=true
 *
 * Requires: backend running + ADMIN_TOKEN + a known campaign ID via CAMPAIGN_ID env.
 * If CAMPAIGN_ID not set, we use a dummy UUID — endpoint should still 503 due to
 * kill switch BEFORE campaign lookup (STEP 0 in placeOrder).
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const TOKEN = process.env.ADMIN_TOKEN;
const CAMPAIGN_ID = process.env.CAMPAIGN_ID ?? '00000000-0000-0000-0000-000000000001';
const USER_TOKEN = process.env.USER_TOKEN ?? TOKEN;

async function getCurrentVersion(): Promise<number> {
    const res = await fetch(`${BASE}/api/v1/admin/feature-flags/flash_sale_kill_switch`, {
        headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const json = (await res.json()) as { data?: { version?: number } };
    return json.data?.version ?? 1;
}

async function setKillSwitch(enabled: boolean, expectedVersion: number) {
    const res = await fetch(`${BASE}/api/v1/admin/feature-flags/flash_sale_kill_switch`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ expectedVersion, enabled }),
    });
    if (res.status !== 200) {
        throw new Error(`PATCH kill switch returned ${res.status}: ${await res.text()}`);
    }
}

async function main() {
    if (!TOKEN) {
        console.error('FAIL: ADMIN_TOKEN env required');
        process.exit(1);
    }

    let restored = false;
    try {
        const v1 = await getCurrentVersion();

        // 1) Disarm kill switch
        await setKillSwitch(false, v1);

        // Wait briefly for cache invalidation to propagate
        await new Promise((r) => setTimeout(r, 200));

        // 2) Attempt placeOrder
        const orderRes = await fetch(
            `${BASE}/api/v1/flash-sale/campaigns/${CAMPAIGN_ID}/order`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
                body: JSON.stringify({ skuId: '00000000-0000-0000-0000-000000000002', quantity: 1 }),
            },
        );

        // 3) Restore kill switch immediately
        const v2 = await getCurrentVersion();
        await setKillSwitch(true, v2);
        restored = true;

        if (orderRes.status !== 503) {
            console.error(
                `FAIL: kill-switch-off placeOrder expected 503, got ${orderRes.status}: ${await orderRes.text()}`,
            );
            process.exit(1);
        }

        console.log(`PASS: kill switch off → placeOrder returns 503`);
        process.exit(0);
    } catch (err) {
        // Safety net: try to restore kill switch on any unexpected error
        if (!restored) {
            try {
                const v = await getCurrentVersion();
                await setKillSwitch(true, v);
            } catch {
                /* ignore */
            }
        }
        console.error('FAIL: uncaught', err);
        process.exit(1);
    }
}

main();
