/**
 * Phase 11 Smoke 10 — Rate Limit
 *
 * Bắn 70 requests song song lên /search. Expect ≥ 5 × HTTP 429 (rate-limited).
 *
 * NOTE: Endpoint /search hiện chưa gắn @nestjs/throttler (TODO Phase 13 trong
 * SearchController). Smoke này sẽ FAIL trong dev env hiện tại — vẫn giữ để
 * khi rate-limit được implement có sẵn assertion.
 *
 * Run: pnpm smoke:phase11:10
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const results = await Promise.all(
        Array.from({ length: 70 }).map((_, i) =>
            axios
                .get(`${API}/search?q=test${i}`, { validateStatus: () => true })
                .then((r) => r.status)
                .catch(() => 0),
        ),
    );

    const ok = results.filter((s) => s === 200).length;
    const tooMany = results.filter((s) => s === 429).length;
    if (tooMany < 5) {
        console.error(`FAIL: only ${tooMany} got 429; rate-limit not engaging (ok=${ok})`);
        console.error(
            'Note: search rate-limit chưa implement (TODO Phase 13 trong SearchController).',
        );
        process.exit(1);
    }
    console.log(`PASS — ${ok} OK + ${tooMany} 429`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
