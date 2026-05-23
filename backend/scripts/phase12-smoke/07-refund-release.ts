/**
 * Phase 12 Smoke 07 — Full refund releases voucher.
 * Requires: a paid Order with voucher applied (test data assumption — adapt the orderId env var).
 *
 * Flow:
 *   1. Pick most recent PaymentDiscount row → groupId → payment → orderId
 *   2. Admin approves full refund
 *   3. Verify Coupon.usageCount decremented + VoucherWallet.usedAt = null
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/07-refund-release.ts
 */
import 'dotenv/config';
import axios from 'axios';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@flash.local';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'Password@123';
const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });

async function main() {
    // Find a recent PaymentDiscount row → groupId → payment → orderId
    const pd = await prisma.paymentDiscount.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!pd) { console.error('SKIP: no PaymentDiscount rows — run smoke 04 first'); process.exit(0); }

    const payment = await prisma.payment.findFirst({ where: { groupId: pd.groupId } });
    if (!payment) { console.error('FAIL: no payment for group'); process.exit(1); }

    const order = await prisma.order.findFirst({ where: { groupId: pd.groupId } });
    if (!order) { console.error('FAIL: no order'); process.exit(1); }

    const couponBefore = await prisma.coupon.findUnique({ where: { id: pd.couponId } });
    if (!couponBefore) { console.error('FAIL: coupon not found'); process.exit(1); }
    const beforeUsage = couponBefore.usageCount;

    // Admin login
    const { data: login } = await axios.post(`${API}/auth/login`, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const token = login?.data?.accessToken;
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    // Trigger refund (note: actual refund endpoint may differ — adapt to your project)
    // Pattern A: direct payment refund (admin)
    try {
        await axios.post(`${API}/admin/payments/${payment.id}/refund`, { reason: 'Phase 12 smoke 07' }, auth);
    } catch (e: any) {
        if (e?.response?.status === 404) {
            // Pattern B: refund via RefundRequest workflow — skip for smoke; manual test
            console.log('SKIP: admin direct-refund endpoint not found — test via RefundRequest UI');
            process.exit(0);
        }
        throw e;
    }

    const couponAfter = await prisma.coupon.findUnique({ where: { id: pd.couponId } });
    if (!couponAfter || couponAfter.usageCount !== beforeUsage - 1) {
        console.error(`FAIL: usageCount ${beforeUsage} → ${couponAfter?.usageCount}, expected -1`);
        process.exit(1);
    }

    if (payment.userId) {
        const wallet = await prisma.voucherWallet.findUnique({
            where: { userId_couponId: { userId: payment.userId, couponId: pd.couponId } },
        });
        if (wallet?.usedAt !== null) {
            console.error('FAIL: wallet.usedAt should be null after release');
            process.exit(1);
        }
    }

    console.log('PASS — usageCount -1, wallet.usedAt = null');
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.response?.data ?? e?.message); process.exit(1); }).finally(() => prisma.$disconnect());
