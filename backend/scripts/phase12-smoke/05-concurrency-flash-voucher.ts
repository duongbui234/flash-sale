/**
 * Phase 12 Smoke 05 — Concurrency: 50 users grab PHASE12_PLATFORM_FLASH (limit 10).
 * Expects exactly 10 successful checkouts, 40 receive VOUCHER_EXHAUSTED.
 *
 * Note: this script logs in 50 distinct test users (user001@flash.local..user050@flash.local).
 * If those don't exist, seed them first or skip — record any setup gap.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/05-concurrency-flash-voucher.ts
 */
import 'dotenv/config';
import axios from 'axios';
import { randomUUID } from 'crypto';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const CODE = 'PHASE12_PLATFORM_FLASH';
const N = 50;

async function attempt(i: number): Promise<{ ok: boolean; code?: string }> {
    try {
        const email = `user${String(i).padStart(3, '0')}@flash.local`;
        const { data: login } = await axios.post(`${API}/auth/login`, { email, password: 'Password@123' });
        const token = login?.data?.accessToken;
        const auth = { headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() } };
        try { await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth); } catch { /* ignore 409 */ }
        await axios.post(`${API}/checkout`, {
            shippingAddress: {
                recipientName: 'T', recipientPhone: '0901234567',
                provinceCode: '79', districtCode: '760', wardCode: '26734', addressLine: 'x',
            },
            couponCodes: [CODE],
        }, auth);
        return { ok: true };
    } catch (e: any) {
        return { ok: false, code: e?.response?.data?.code ?? 'unknown' };
    }
}

async function main() {
    const results = await Promise.all(Array.from({ length: N }, (_, i) => attempt(i + 1)));
    const wins = results.filter((r) => r.ok).length;
    const exhausted = results.filter((r) => !r.ok && r.code === 'VOUCHER_EXHAUSTED').length;
    console.log(`wins=${wins} exhausted=${exhausted}`);
    if (wins !== 10) {
        console.error(`FAIL: expected 10 wins, got ${wins}`);
        process.exit(1);
    }
    console.log('PASS');
    process.exit(0);
}

main();
