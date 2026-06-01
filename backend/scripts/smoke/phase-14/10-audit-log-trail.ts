/**
 * Phase 14 Smoke 10 — Create/update/delete writes 3 AuditLog rows.
 * Requires: backend running + ADMIN_TOKEN. Reads PG directly via Prisma.
 */
import { PrismaClient } from '../../../src/generated/prisma/client';

const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const TOKEN = process.env.ADMIN_TOKEN;

async function main() {
    if (!TOKEN) {
        console.error('FAIL: ADMIN_TOKEN env required');
        process.exit(1);
    }

    const prisma = new PrismaClient();
    const flagName = `smoke_10_${Date.now()}`;

    await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ name: flagName, enabled: false }),
    });

    await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ expectedVersion: 1, enabled: true }),
    });

    await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${TOKEN}` },
    });

    // Verify audit trail
    await new Promise((r) => setTimeout(r, 300)); // give fire-and-forget audit time to land
    const audits = await prisma.auditLog.findMany({
        where: { entityType: 'FeatureFlag', action: { startsWith: 'feature_flag.' } },
        orderBy: { createdAt: 'desc' },
        take: 10,
    });

    await prisma.$disconnect();

    const actions = audits.slice(0, 3).map((a) => a.action);
    const expected = ['feature_flag.deleted', 'feature_flag.updated', 'feature_flag.created'];
    const matches = expected.every((a) => actions.includes(a));

    if (!matches) {
        console.error(`FAIL: expected ${expected.join(',')}, got top-3: ${actions.join(',')}`);
        process.exit(1);
    }

    console.log(`PASS: audit trail captured 3 events (created/updated/deleted)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
