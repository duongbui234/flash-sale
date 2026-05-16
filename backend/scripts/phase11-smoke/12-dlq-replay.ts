/**
 * Phase 11 Smoke 12 — DLQ Replay
 *
 * GET /admin/search/dlq/size, POST /admin/search/dlq/replay, GET dlq/size lại.
 * PASS nếu size sau replay = 0.
 *
 * Requires: ADMIN_TOKEN env var.
 *
 * Run: pnpm smoke:phase11:12
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const adminToken = process.env.ADMIN_TOKEN;
    if (!adminToken) {
        console.error('FAIL: ADMIN_TOKEN env var missing');
        process.exit(1);
    }
    const auth = { headers: { Authorization: `Bearer ${adminToken}` } };

    const sizeBefore = await axios.get(`${API}/admin/search/dlq/size`, auth);
    const before = sizeBefore.data?.data?.size ?? 0;
    console.log(`DLQ size before: ${before}`);

    const replay = await axios.post(`${API}/admin/search/dlq/replay`, {}, auth);
    const replayPayload = replay.data?.data ?? {};
    console.log(`Replayed: ${replayPayload.replayed ?? 0}, failed: ${replayPayload.failed ?? 0}`);

    const sizeAfter = await axios.get(`${API}/admin/search/dlq/size`, auth);
    const after = sizeAfter.data?.data?.size ?? 0;
    if (after > 0) {
        console.error(`FAIL: DLQ size after replay = ${after}`);
        process.exit(1);
    }
    console.log(`PASS — replayed ${replayPayload.replayed ?? 0}, DLQ empty`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
