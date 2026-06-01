/**
 * Phase 15 Smoke 07 — Grafana lists provisioned dashboards.
 */
const GRAFANA = process.env.GRAFANA_URL ?? 'http://localhost:3001';
const AUTH = 'Basic ' + Buffer.from('admin:admin').toString('base64');

interface Dashboard {
    title: string;
    uid: string;
}

async function main() {
    const res = await fetch(`${GRAFANA}/api/search?type=dash-db`, {
        headers: { Authorization: AUTH },
    });
    const dashboards = (await res.json()) as Dashboard[];

    const expected = [
        'Flash Sale Overview',
        'API Golden Signals',
        'Feature Flags',
        'Resilience',
        'Infra Host',
    ];

    const missing = expected.filter(
        (e) => !dashboards.some((d) => d.title.includes(e)),
    );
    if (missing.length > 0) {
        console.error(`FAIL: missing dashboards: ${missing.join(', ')}`);
        process.exit(1);
    }
    console.log(`PASS: ${expected.length} dashboards provisioned`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
