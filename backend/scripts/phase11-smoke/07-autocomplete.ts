/**
 * Phase 11 Smoke 07 — Autocomplete / Suggest
 *
 * GET /search/suggest?q=iph — assert có cả `products` + `suggestions` array,
 * và ít nhất 1 trong 2 không rỗng.
 *
 * Run: pnpm smoke:phase11:07
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const res = await axios.get(`${API}/search/suggest?q=iph`);
    const payload = res.data?.data;

    if (!Array.isArray(payload?.products) || !Array.isArray(payload?.suggestions)) {
        console.error('FAIL: response shape — expected { products: [], suggestions: [] }');
        console.error('Got:', JSON.stringify(payload));
        process.exit(1);
    }
    if (payload.products.length === 0 && payload.suggestions.length === 0) {
        console.error('FAIL: both products + suggestions empty');
        process.exit(1);
    }
    console.log(
        `PASS — ${payload.products.length} products + ${payload.suggestions.length} suggestions`,
    );
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
