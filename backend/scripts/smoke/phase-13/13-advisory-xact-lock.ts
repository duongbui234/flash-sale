/**
 * Phase 13 Smoke 13 — pg_try_advisory_xact_lock works through PgBouncer transaction mode.
 *
 * Spawns 2 concurrent transactions racing for the same lock key. Expected:
 * exactly one acquires (true), the other returns false. Lock auto-released
 * at COMMIT — verified by re-acquiring in a 3rd transaction.
 */
import 'dotenv/config';
import { PrismaClient } from '../../../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const LOCK_KEY = 999_999_001n; // bigint literal, namespaced for this smoke

async function tryLock(prisma: PrismaClient, holdMs: number): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${LOCK_KEY}::bigint) AS locked
        `;
        const acquired = rows[0]?.locked === true;
        if (acquired) {
            await new Promise((r) => setTimeout(r, holdMs));
        }
        return acquired;
    });
}

async function main() {
    const url = process.env.DATABASE_URL ?? '';
    const adapter = new PrismaPg({ connectionString: url });
    const prisma = new PrismaClient({ adapter });

    try {
        // Round 1: race two concurrent tx for same lock. Hold 200ms so they overlap.
        const [a, b] = await Promise.all([tryLock(prisma, 200), tryLock(prisma, 200)]);
        const acquiredCount = [a, b].filter(Boolean).length;
        if (acquiredCount !== 1) {
            console.error(`FAIL: expected exactly 1 acquired, got ${acquiredCount} (a=${a}, b=${b})`);
            await prisma.$disconnect();
            process.exit(1);
        }

        // Round 2: lock should be released now — single tx must succeed.
        const released = await tryLock(prisma, 50);
        if (!released) {
            console.error('FAIL: lock not released after first tx commit');
            await prisma.$disconnect();
            process.exit(1);
        }

        console.log(`PASS: advisory_xact_lock through PgBouncer — round 1 acquired=${a}/${b}, round 2 acquired=${released}`);
        await prisma.$disconnect();
        process.exit(0);
    } catch (err) {
        console.error(`FAIL: ${(err as Error).message}`);
        await prisma.$disconnect().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
