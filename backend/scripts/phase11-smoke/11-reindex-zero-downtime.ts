/**
 * Phase 11 Smoke 11 — Zero-Downtime Reindex
 *
 * !!! MANUAL ONLY — long-running. !!!
 * Trong khi monitor poll /search?q=iphone mỗi 250ms, trigger admin reindex.
 * Trong toàn bộ thời gian reindex (alias swap), KHÔNG được có read trả 0
 * results — chứng minh alias swap atomic.
 *
 * Requires: ADMIN_TOKEN env var.
 *
 * KHÔNG chạy trong `run-all` vì reindex toàn bộ catalog có thể tốn nhiều phút
 * và occupy ES resources.
 *
 * Run: pnpm smoke:phase11:11
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const adminToken = process.env.ADMIN_TOKEN;
    if (!adminToken) {
        console.error('FAIL: ADMIN_TOKEN env var missing');
        process.exit(1);
    }

    let zeroResultCount = 0;
    let totalChecks = 0;
    let done = false;

    const monitor = (async () => {
        while (!done) {
            totalChecks++;
            try {
                const r = await axios.get(`${API}/search?q=iphone`, { validateStatus: () => true });
                const items: any[] = r.data?.data?.items ?? [];
                if (items.length === 0) zeroResultCount++;
            } catch {
                zeroResultCount++;
            }
            await new Promise((res) => setTimeout(res, 250));
        }
    })();

    console.log('Triggering reindex...');
    const reindexRes = await axios.post(
        `${API}/admin/search/reindex`,
        {},
        { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 300_000 },
    );
    console.log('Reindex finished:', JSON.stringify(reindexRes.data));

    // Continue polling 2s sau khi reindex done để catch lag cuối.
    await new Promise((r) => setTimeout(r, 2_000));
    done = true;
    await monitor;

    if (zeroResultCount > 0) {
        console.error(
            `FAIL: ${zeroResultCount}/${totalChecks} reads returned 0 results during reindex`,
        );
        process.exit(1);
    }
    console.log(`PASS — 0 zero-result reads across ${totalChecks} checks`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
