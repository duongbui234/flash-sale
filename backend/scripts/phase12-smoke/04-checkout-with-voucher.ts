/**
 * Phase 12 Smoke 04 — Full checkout with voucher → verify DB.
 * Pre-req: smoke 01 ran + user has cart with selected items totalling >= 300k from 1 shop.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/04-checkout-with-voucher.ts
 */
import 'dotenv/config';
import axios from 'axios';
import { randomUUID } from 'crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';
const CODE = 'PHASE12_PLATFORM_50K';

const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });

async function main() {
    const { data: login } = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    const token = login?.data?.accessToken;
    const userId = login?.data?.user?.id;
    const auth = { headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() } };

    // Try claim (ignore 409 if already claimed)
    try {
        await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth);
    } catch (e: any) {
        if (e?.response?.status !== 409) throw e;
    }

    const before = await prisma.coupon.findUnique({ where: { code: CODE } });
    if (!before) { console.error('FAIL: voucher not seeded'); process.exit(1); }
    const beforeUsage = before.usageCount;

    const res = await axios.post(`${API}/checkout`, {
        shippingAddress: {
            recipientName: 'Test', recipientPhone: '0901234567',
            provinceCode: '79', districtCode: '760', wardCode: '26734',
            addressLine: '123 Test Street',
        },
        couponCodes: [CODE],
    }, auth);

    const groupId = res.data?.data?.groupId;
    if (!groupId) { console.error('FAIL: no groupId', res.data); process.exit(1); }

    const after = await prisma.coupon.findUnique({ where: { code: CODE } });
    if ((after?.usageCount ?? 0) !== beforeUsage + 1) {
        console.error(`FAIL: usageCount ${beforeUsage} → ${after?.usageCount}, expected +1`);
        process.exit(1);
    }

    const wallet = await prisma.voucherWallet.findUnique({
        where: { userId_couponId: { userId, couponId: before.id } },
    });
    if (!wallet?.usedAt) { console.error('FAIL: wallet.usedAt should be set'); process.exit(1); }

    const pds = await prisma.paymentDiscount.findMany({ where: { groupId } });
    if (pds.length === 0) { console.error('FAIL: no PaymentDiscount rows'); process.exit(1); }

    console.log(`PASS — usageCount +1, wallet.usedAt set, ${pds.length} PaymentDiscount rows`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.response?.data ?? e?.message ?? e); process.exit(1); }).finally(() => prisma.$disconnect());
