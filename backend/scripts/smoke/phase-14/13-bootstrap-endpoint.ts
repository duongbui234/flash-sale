/**
 * Phase 14 Smoke 13 — Bootstrap endpoint:
 *   - Anonymous call succeeds
 *   - Only `clientVisible: true` flags returned
 *   - `flash_sale_kill_switch` (clientVisible=false) NEVER leaked
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

async function main() {
    const res = await fetch(`${BASE}/api/v1/feature-flags/bootstrap`);
    if (res.status !== 200) {
        console.error(`FAIL: bootstrap returned ${res.status}`);
        process.exit(1);
    }

    const json = (await res.json()) as { flags?: Record<string, boolean>; evaluatedAt?: string };
    if (!json.flags || typeof json.flags !== 'object') {
        console.error(`FAIL: missing flags object: ${JSON.stringify(json)}`);
        process.exit(1);
    }

    // Non-clientVisible flags MUST NOT be in response
    if ('flash_sale_kill_switch' in json.flags) {
        console.error(`FAIL: non-client-visible flag flash_sale_kill_switch leaked`);
        process.exit(1);
    }
    if ('new_search_algorithm' in json.flags) {
        console.error(`FAIL: non-client-visible flag new_search_algorithm leaked`);
        process.exit(1);
    }

    // Expected client-visible flags
    for (const name of ['loyalty_program', 'enable_review_images', 'new_checkout_flow']) {
        if (!(name in json.flags)) {
            console.error(`FAIL: client-visible flag "${name}" missing from bootstrap`);
            process.exit(1);
        }
    }

    console.log(
        `PASS: bootstrap returned ${Object.keys(json.flags).length} client-visible flags, no leak`,
    );
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
