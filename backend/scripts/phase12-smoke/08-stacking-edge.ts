/**
 * Phase 12 Smoke 08 — Stacking: 1 platform + 2 shop + 1 shipping (cart has 2 shops).
 * Verifies preview shows multiple slot breakdown entries.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/08-stacking-edge.ts
 */
import 'dotenv/config';
import axios from 'axios';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';
const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });

async function main() {
    // Find 2 shop vouchers (need 2 different shops in cart for this test)
    const shopVouchers = await prisma.coupon.findMany({
        where: { code: { startsWith: 'PHASE12_SHOP_' }, isActive: true, deleted: 0 },
        take: 2,
    });
    if (shopVouchers.length < 2) {
        console.log('SKIP: need at least 2 shop vouchers seeded (only one shop seeded)');
        process.exit(0);
    }

    const { data: login } = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    const token = login?.data?.accessToken;
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    const codes = [
        'PHASE12_PLATFORM_50K',
        ...shopVouchers.map((s) => s.code).slice(0, 2),
        'PHASE12_FREESHIP_25K',
    ];

    const r = await axios.post(`${API}/checkout/preview-discount`, { couponCodes: codes }, auth);
    const out = r.data?.data;
    const breakdown = out?.breakdown;
    const slotCount = (Number(breakdown.platform) > 0 ? 1 : 0)
        + Object.keys(breakdown.shop ?? {}).length
        + (Number(breakdown.shipping) > 0 ? 1 : 0);

    if (slotCount < 2) {
        console.error('FAIL: expected ≥ 2 slot breakdown entries, got', slotCount, breakdown);
        process.exit(1);
    }
    console.log(`PASS — slot count: ${slotCount} (platform=${breakdown.platform}, shops=${Object.keys(breakdown.shop ?? {}).length}, shipping=${breakdown.shipping})`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.response?.data ?? e?.message); process.exit(1); }).finally(() => prisma.$disconnect());
