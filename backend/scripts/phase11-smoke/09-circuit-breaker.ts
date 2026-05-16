/**
 * Phase 11 Smoke 09 — Circuit Breaker / Degraded Fallback
 *
 * !!! MANUAL ONLY — destructive. !!!
 * Script này:
 *   1. docker compose stop elasticsearch
 *   2. Đợi 30s cho circuit breaker open + cache miss
 *   3. GET /search?q=iphone, expect 200 + degraded:true + backend:'postgres-fts'
 *   4. docker compose start elasticsearch  (always — finally block)
 *
 * KHÔNG chạy trong `run-all` vì nó tạm dừng ES (làm gãy smoke khác đang chạy
 * song song / dev environment). Chạy thủ công khi muốn verify circuit breaker.
 *
 * Run: pnpm smoke:phase11:09
 */
import axios from 'axios';
import { execSync } from 'child_process';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    let esRestored = false;
    const restore = () => {
        if (esRestored) return;
        try {
            console.log('Starting ES back...');
            execSync('docker compose start elasticsearch', { stdio: 'inherit' });
            esRestored = true;
        } catch (e) {
            console.error('WARNING: failed to restart ES — restart manually!', e);
        }
    };

    try {
        console.log('Stopping ES...');
        execSync('docker compose stop elasticsearch', { stdio: 'inherit' });

        console.log('Waiting 30s for circuit breaker to open...');
        await new Promise((r) => setTimeout(r, 30_000));

        const res = await axios.get(`${API}/search?q=iphone`, {
            validateStatus: () => true,
        });

        restore();

        if (res.status !== 200) {
            console.error('FAIL: status', res.status, res.data);
            process.exit(1);
        }
        const payload = res.data?.data;
        if (!payload?.degraded || payload?.backend !== 'postgres-fts') {
            console.error('FAIL: not degraded fallback', JSON.stringify(payload));
            process.exit(1);
        }
        console.log(`PASS — degraded fallback returned ${payload.items?.length ?? 0} items`);
        process.exit(0);
    } catch (e: any) {
        restore();
        console.error('FAIL', e?.response?.data ?? e?.message ?? e);
        process.exit(1);
    }
}

main();
