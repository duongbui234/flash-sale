/**
 * Phase 12 Smoke 02 — POST /vouchers/claim happy path + duplicate 409.
 * Run after Task 14 seed (01-seed-vouchers.ts) provides PHASE12_PLATFORM_50K.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/02-claim-voucher.ts
 */
import 'dotenv/config';
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';
const CODE = process.env.SMOKE_CODE ?? 'PHASE12_PLATFORM_50K';
console.log(EMAIL)
async function login() {
    const res = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    return res.data?.data?.accessToken as string;
}

async function main() {
    const token = await login();
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    // First claim — expect 201/200
    const r1 = await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth);
    if (r1.status >= 300) {
        console.error('FAIL first claim', r1.data);
        process.exit(1);
    }
    console.log('OK first claim → id', r1.data?.data?.id);

    // Duplicate — expect 409
    try {
        await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth);
        console.error('FAIL duplicate should have 409');
        process.exit(1);
    } catch (e: any) {
        if (e?.response?.status !== 409) {
            console.error('FAIL expected 409, got', e?.response?.status, e?.response?.data);
            process.exit(1);
        }
        console.log('OK duplicate → 409');
    }

    console.log('PASS');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message);
    process.exit(1);
});
