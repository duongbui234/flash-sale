/**
 * Phase 11 Smoke 04 — Search Basic
 *
 * GET /search?q=iphone — assert >= 1 result + latency < 500ms.
 *
 * Run: pnpm smoke:phase11:04
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const t0 = Date.now();
    const res = await axios.get(`${API}/search?q=iphone`);
    const dur = Date.now() - t0;

    const items: any[] = res.data?.data?.items ?? [];
    if (items.length === 0) {
        console.error('FAIL: no items returned for q=iphone');
        process.exit(1);
    }
    if (dur > 500) {
        console.error(`FAIL: latency ${dur}ms > 500ms`);
        process.exit(1);
    }
    console.log(`PASS — ${items.length} items in ${dur}ms (backend=${res.data?.data?.backend})`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
