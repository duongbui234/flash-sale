/**
 * Phase 11 Smoke 02 — Bulk Backfill
 *
 * Trigger admin reindex `fullBackfill: true`, đợi 5s, assert
 * ES doc count >= Postgres product_view count (where deleted=0).
 *
 * Requires: ADMIN_TOKEN env var.
 *
 * Run: pnpm smoke:phase11:02
 */
import 'dotenv/config';
import axios from 'axios';
import { Client } from '@elastic/elasticsearch';
import { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const ES_NODE = process.env.ELASTICSEARCH_NODE ?? 'http://localhost:9200';
const ALIAS = 'products';

async function main() {
    const adminToken = process.env.ADMIN_TOKEN;
    if (!adminToken) {
        console.error('FAIL: ADMIN_TOKEN env var missing');
        process.exit(1);
    }

    console.log('Triggering full backfill reindex...');
    const reindexRes = await axios.post(
        `${API}/admin/search/reindex`,
        { fullBackfill: true },
        { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 60_000 },
    );
    console.log('Reindex result:', JSON.stringify(reindexRes.data));

    console.log('Waiting 5s for ES refresh...');
    await new Promise((r) => setTimeout(r, 5_000));

    const es = new Client({ node: ES_NODE });
    const esCount = await es.count({ index: ALIAS });

    const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
    const prisma = new PrismaClient({ adapter });
    const pgCount = await prisma.productView.count({ where: { deleted: 0 } });
    await prisma.$disconnect();

    if (esCount.count < pgCount) {
        console.error(`FAIL: ES ${esCount.count} < PG ${pgCount}`);
        process.exit(1);
    }
    console.log(`PASS — ES ${esCount.count} >= PG ${pgCount}`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
