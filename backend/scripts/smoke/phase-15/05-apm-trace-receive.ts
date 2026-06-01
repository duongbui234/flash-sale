/**
 * Phase 15 Smoke 05 — Manual operational test for APM trace pipeline.
 *
 * Requires: backend running with OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
 *           APM integration installed in Kibana (first-time setup).
 *
 * Flow:
 *   1. Trigger backend request (any endpoint)
 *   2. Wait 6s for trace to flush via BatchSpanProcessor
 *   3. Query Kibana APM index for service flash-sale-backend
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const ES = process.env.ES_URL ?? 'http://localhost:9200';

interface ESResponse {
    hits: { total: { value: number } };
}

async function main() {
    const marker = `smoke-05-${Date.now()}`;
    await fetch(`${BASE}/health/live`, {
        headers: { 'x-correlation-id': marker },
    });

    await new Promise((r) => setTimeout(r, 6000));

    const res = await fetch(
        `${ES}/traces-apm-*/_search?q=service.name:flash-sale-backend&size=1&sort=@timestamp:desc`,
    );
    if (res.status === 404) {
        console.error('SKIP: traces-apm-* index not found — install APM integration via Kibana first');
        process.exit(0);
    }
    const json = (await res.json()) as ESResponse;
    if (json.hits.total.value === 0) {
        console.error(`FAIL: no APM trace found for service flash-sale-backend`);
        process.exit(1);
    }
    console.log(`PASS: APM received ${json.hits.total.value}+ traces`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
