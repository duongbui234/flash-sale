/**
 * Phase 11 Smoke 06 — Vietnamese Analyzer
 *
 * Search "Điện Thoại" (có dấu) vs "dien thoai" (không dấu). Vi_analyzer phải
 * normalize 2 query về cùng token stream -> overlap ratio >= 80%.
 *
 * Run: pnpm smoke:phase11:06
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const r1 = await axios.get(`${API}/search?q=${encodeURIComponent('Điện Thoại')}`);
    const r2 = await axios.get(`${API}/search?q=${encodeURIComponent('dien thoai')}`);

    const items1: any[] = r1.data?.data?.items ?? [];
    const items2: any[] = r2.data?.data?.items ?? [];

    const ids1 = new Set(items1.map((i) => i.productId));
    const ids2 = new Set(items2.map((i) => i.productId));

    if (ids1.size === 0 || ids2.size === 0) {
        console.error(`FAIL: empty results (ids1=${ids1.size}, ids2=${ids2.size})`);
        process.exit(1);
    }

    const overlap = [...ids1].filter((id) => ids2.has(id)).length;
    const minSize = Math.min(ids1.size, ids2.size);
    if (overlap / minSize < 0.8) {
        console.error(`FAIL: overlap ratio ${overlap}/${minSize} < 80%`);
        process.exit(1);
    }
    console.log(`PASS — overlap ${overlap}/${minSize} (${Math.round((overlap / minSize) * 100)}%)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
