/**
 * Phase 13 Smoke 12 — PrismaClient connects via DATABASE_URL (PgBouncer).
 * Verifies: no "prepared statement does not exist" when DATABASE_URL has ?pgbouncer=true.
 *
 * Requires: PgBouncer running + DATABASE_URL pointed at port 6432.
 */
import 'dotenv/config';
import { PrismaClient } from '../../../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

async function main() {
    const url = process.env.DATABASE_URL ?? '';
    if (!url.includes(':6432') || !url.includes('pgbouncer=true')) {
        console.error(`FAIL: DATABASE_URL must point at PgBouncer (port 6432) with ?pgbouncer=true. Got: ${url}`);
        process.exit(1);
    }

    // Prisma 7 driver adapter pattern (same as backend/src/core/database/prisma.service.ts).
    // ?pgbouncer=true in URL is a no-op when using adapter — pg.Pool sends each query
    // independently (simple protocol for unnamed queries), already compat with bouncer tx mode.
    const adapter = new PrismaPg({ connectionString: url });
    const prisma = new PrismaClient({ adapter });
    try {
        const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1::int AS one`;
        if (rows[0]?.one !== 1) {
            console.error(`FAIL: $queryRaw returned ${JSON.stringify(rows)}`);
            process.exit(1);
        }

        // Repeat parametrized query 5× to exercise prepared-statement cache path.
        // If pgbouncer=true compat is broken, this throws "prepared statement does not exist".
        for (let i = 0; i < 5; i++) {
            await prisma.$queryRaw<{ one: number }[]>`SELECT ${i}::int AS one`;
        }

        console.log('PASS: Prisma via PgBouncer — SELECT 1 + 5 parametrized queries succeeded');
        await prisma.$disconnect();
        process.exit(0);
    } catch (err) {
        const msg = (err as Error).message;
        if (msg.includes('prepared statement') && msg.includes('does not exist')) {
            console.error('FAIL: prepared statement leaked across bouncer pool — pgbouncer=true not applied or pool_mode wrong');
        } else {
            console.error(`FAIL: ${msg}`);
        }
        await prisma.$disconnect().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
