/**
 * Phase 11 Smoke 05 — Search Facets + Price Filter
 *
 * Search with minPrice + maxPrice, assert facets bucket present và mọi item
 * minPrice nằm trong khoảng filter.
 *
 * Run: pnpm smoke:phase11:05
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const res = await axios.get(
        `${API}/search?q=iphone&minPrice=10000000&maxPrice=50000000`,
    );
    const payload = res.data?.data;
    if (!payload?.facets) {
        console.error('FAIL: facets null');
        process.exit(1);
    }
    if (!Array.isArray(payload.facets.priceRanges) || payload.facets.priceRanges.length === 0) {
        console.error('FAIL: priceRanges missing');
        process.exit(1);
    }
    for (const it of payload.items ?? []) {
        if (it.minPrice < 10_000_000 || it.minPrice > 50_000_000) {
            console.error(`FAIL: item ${it.productId} price ${it.minPrice} outside filter`);
            process.exit(1);
        }
    }
    console.log(
        `PASS — ${payload.items?.length ?? 0} items, ${payload.facets.priceRanges.length} price facets`,
    );
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
