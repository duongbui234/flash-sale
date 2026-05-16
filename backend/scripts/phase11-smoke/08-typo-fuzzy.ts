/**
 * Phase 11 Smoke 08 — Typo Tolerance / Fuzzy Match
 *
 * GET /search?q=iphine (typo của "iphone"). PASS nếu fuzzy match trả items
 * HOẶC didYouMean === 'iphone'.
 *
 * Run: pnpm smoke:phase11:08
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const res = await axios.get(`${API}/search?q=iphine`);
    const payload = res.data?.data;
    const items: any[] = payload?.items ?? [];

    const hasResults = items.length > 0;
    const hasSuggestion = payload?.didYouMean === 'iphone';

    if (!hasResults && !hasSuggestion) {
        console.error('FAIL: no fuzzy match nor suggestion');
        console.error('didYouMean:', payload?.didYouMean, 'items:', items.length);
        process.exit(1);
    }
    console.log(`PASS — items=${items.length} didYouMean=${payload?.didYouMean ?? 'null'}`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
