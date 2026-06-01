/**
 * Phase 15 Smoke 02 — Prometheus discovers + scrapes flash-sale-api target.
 */
const PROM = process.env.PROM_URL ?? 'http://localhost:9090';

interface TargetsResponse {
    data: { activeTargets: Array<{ labels: { job: string }; health: string }> };
}

async function main() {
    const res = await fetch(`${PROM}/api/v1/targets`);
    if (res.status !== 200) {
        console.error(`FAIL: prometheus API returned ${res.status}`);
        process.exit(1);
    }

    const json = (await res.json()) as TargetsResponse;
    const target = json.data.activeTargets.find((t) => t.labels.job === 'flash-sale-api');
    if (!target) {
        console.error('FAIL: flash-sale-api target not discovered');
        process.exit(1);
    }
    if (target.health !== 'up') {
        console.error(`FAIL: flash-sale-api health=${target.health}`);
        process.exit(1);
    }
    console.log(`PASS: prometheus scraping flash-sale-api (health=up)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
