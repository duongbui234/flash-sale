/**
 * Phase 12 Smoke 06 — Expired voucher claim → 410 / 404 / 409.
 * Sets a campaign's endDate to past, claims expired voucher, expects rejection.
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/06-expiry-check.ts
 */
import 'dotenv/config';
import axios from 'axios';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';
const TARGET_CODE = 'PHASE12_FREESHIP_25K';
const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });

async function main() {
    // Save original endDate, force expire
    const c = await prisma.coupon.findUnique({ where: { code: TARGET_CODE } });
    if (!c) { console.error('FAIL: voucher not seeded'); process.exit(1); }
    const camp = await prisma.campaign.findUnique({ where: { id: c.campaignId } });
    if (!camp) { console.error('FAIL: campaign not found'); process.exit(1); }
    const origEnd = camp.endDate;
    await prisma.campaign.update({ where: { id: c.campaignId }, data: { endDate: new Date(Date.now() - 86_400_000) } });

    try {
        const { data: login } = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
        const token = login?.data?.accessToken;
        const auth = { headers: { Authorization: `Bearer ${token}` } };
        try {
            await axios.post(`${API}/vouchers/claim`, { code: TARGET_CODE }, auth);
            console.error('FAIL: expired claim should have been rejected');
            process.exit(1);
        } catch (e: any) {
            const status = e?.response?.status;
            if (status !== 410 && status !== 404 && status !== 409) {
                console.error(`FAIL: unexpected status ${status}`);
                process.exit(1);
            }
            console.log(`PASS — status ${status}`);
        }
    } finally {
        // Restore endDate
        await prisma.campaign.update({ where: { id: c.campaignId }, data: { endDate: origEnd } });
    }
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.message); process.exit(1); }).finally(() => prisma.$disconnect());
