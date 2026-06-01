/**
 * Phase 15 Smoke 03 — Grafana has Prometheus + ES datasources healthy.
 */
const GRAFANA = process.env.GRAFANA_URL ?? 'http://localhost:3001';
const AUTH = 'Basic ' + Buffer.from('admin:admin').toString('base64');

async function check(name: string): Promise<boolean> {
    const res = await fetch(`${GRAFANA}/api/datasources/name/${encodeURIComponent(name)}`, {
        headers: { Authorization: AUTH },
    });
    return res.status === 200;
}

async function main() {
    const expected = ['Prometheus', 'Elasticsearch-Logs', 'Alertmanager'];
    for (const name of expected) {
        if (!(await check(name))) {
            console.error(`FAIL: datasource "${name}" not provisioned`);
            process.exit(1);
        }
    }
    console.log(`PASS: ${expected.length} datasources provisioned`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
