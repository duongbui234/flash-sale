/**
 * Phase 13 Smoke 11 — PgBouncer reachable on port 6432 via pg client.
 * Uses DATABASE_URL (which should already point at the bouncer after Task 4).
 * Requires: docker compose up -d pgbouncer.
 */
import 'dotenv/config';
import { Client } from 'pg';

async function main() {
    const url = process.env.DATABASE_URL ?? '';
    if (!url.includes(':6432')) {
        console.error(`FAIL: DATABASE_URL must point at PgBouncer (port 6432). Got: ${url || '<empty>'}`);
        process.exit(1);
    }

    // pg.Client accepts the full connectionString — same path Prisma uses.
    const client = new Client({ connectionString: url });
    try {
        await client.connect();
        const { rows } = await client.query<{ one: number }>('SELECT 1 AS one');
        if (rows[0]?.one !== 1) {
            console.error(`FAIL: expected 1, got ${rows[0]?.one}`);
            process.exit(1);
        }
        console.log('PASS: PgBouncer reachable via DATABASE_URL — SELECT 1 returned 1');
        await client.end();
        process.exit(0);
    } catch (err) {
        console.error(`FAIL: ${(err as Error).message}`);
        await client.end().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
