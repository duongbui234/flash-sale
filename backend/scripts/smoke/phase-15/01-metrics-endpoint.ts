/**
 * Phase 15 Smoke 01 — GET /api/v1/metrics returns text/plain with expected counter names.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

async function main() {
    const res = await fetch(`${BASE}/api/v1/metrics`);
    if (res.status !== 200) {
        console.error(`FAIL: /api/v1/metrics returned ${res.status}`);
        process.exit(1);
    }

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('text/plain')) {
        console.error(`FAIL: wrong content-type ${ct}`);
        process.exit(1);
    }

    const body = await res.text();
    const expected = [
        'flash_sale_process_cpu_user_seconds_total',
        'flash_sale_nodejs_heap_size_total_bytes',
        'feature_flag_evaluations_total',
        'cb_calls_total',
        'http_request_duration_seconds_bucket',
        'flash_sale_stock_remaining',
        'flash_sale_queue_depth',
    ];

    const missing = expected.filter((m) => !body.includes(m));
    if (missing.length > 0) {
        console.error(`FAIL: missing metrics: ${missing.join(', ')}`);
        process.exit(1);
    }

    console.log(`PASS: /api/v1/metrics exposes ${expected.length} expected metric series`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
