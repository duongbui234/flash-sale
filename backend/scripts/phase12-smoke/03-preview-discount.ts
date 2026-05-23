/**
 * Phase 12 Smoke 03 — POST /checkout/preview-discount stacking 1 platform + 1 shipping.
 * Pre-req: smoke 01 (seed) ran; cart has selected items totalling >= 300k.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/03-preview-discount.ts
 */
import 'dotenv/config';
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';

async function main() {
    const { data: login } = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    const token = login?.data?.accessToken;
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    const r = await axios.post(
        `${API}/checkout/preview-discount`,
        { couponCodes: ['PHASE12_PLATFORM_50K', 'PHASE12_FREESHIP_25K'] },
        auth,
    );
    const out = r.data?.data;
    if (!out || out.totalDiscount === '0') {
        console.error('FAIL: expected non-zero discount', out);
        process.exit(1);
    }
    console.log('PASS — totalDiscount=', out.totalDiscount, 'blocking=', out.blocking);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.response?.data ?? e?.message); process.exit(1); });
