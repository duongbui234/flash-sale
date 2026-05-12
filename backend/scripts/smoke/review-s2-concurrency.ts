/**
 * Concurrency / drift smoke test for Slice 2 aggregation pipeline.
 *
 * Pre-req: N buyers each holding 1 COMPLETED order item on the SAME product.
 *
 * Usage:
 *   node --import tsx backend/scripts/smoke/review-s2-concurrency.ts \
 *     --product <productId> \
 *     --orderItems <comma-separated UUIDs> \
 *     --tokens <comma-separated JWTs>
 *
 * The script fires all POST /reviews in parallel, waits 5s for the consumer
 * to drain, then compares the denormalised Product.avg_rating against the
 * source-of-truth `AVG(rating)` from product_reviews. Any drift > 0.011 fails.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { execSync } from 'node:child_process';

const API = process.env.API ?? 'http://localhost:3000/api/v1';
const PG_USER = process.env.PG_USER ?? 'root';
const args = parseArgs(process.argv.slice(2));

async function main() {
    const product = required(args, 'product');
    const orderItems = required(args, 'orderItems').split(',');
    const tokens     = required(args, 'tokens').split(',');
    if (orderItems.length !== tokens.length) {
        throw new Error(`mismatched lengths: orderItems=${orderItems.length} tokens=${tokens.length}`);
    }

    console.log(`→ firing ${orderItems.length} POST /reviews in parallel`);
    const start = Date.now();
    const results = await Promise.allSettled(
        orderItems.map((id, i) => post(id, tokens[i], 1 + (i % 5))),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const fail = results.length - ok;
    console.log(`  ✓ ${ok}/${results.length} accepted in ${Date.now() - start}ms (${fail} rejections — typically idempotency/dup)`);

    console.log('→ waiting 5s for consumer drain');
    await sleep(5_000);

    const truth = await psqlScalar(
        `SELECT COALESCE(AVG(rating)::numeric(10,4), 0) FROM catalog.product_reviews ` +
        `WHERE product_id='${product}'::uuid AND deleted_at IS NULL AND status IN ('PUBLISHED','FLAGGED')`,
    );
    const cache = await psqlScalar(
        `SELECT COALESCE(avg_rating::numeric(10,4), 0) FROM catalog.products WHERE id='${product}'::uuid`,
    );
    const truthCount = await psqlScalar(
        `SELECT COUNT(*) FROM catalog.product_reviews ` +
        `WHERE product_id='${product}'::uuid AND deleted_at IS NULL AND status IN ('PUBLISHED','FLAGGED')`,
    );
    const cacheCount = await psqlScalar(
        `SELECT review_count FROM catalog.products WHERE id='${product}'::uuid`,
    );

    console.log(`  truth: avg=${truth}  count=${truthCount}`);
    console.log(`  cache: avg=${cache}  count=${cacheCount}`);

    if (Math.abs(Number(truth) - Number(cache)) > 0.011) {
        throw new Error(`drift detected — avg cache ${cache} ≠ truth ${truth}`);
    }
    if (Number(truthCount) !== Number(cacheCount)) {
        throw new Error(`drift detected — count cache ${cacheCount} ≠ truth ${truthCount}`);
    }
    console.log('✅ Concurrency smoke: PASS (no drift)');
}

async function post(orderItemId: string, token: string, rating: number) {
    const res = await fetch(`${API}/reviews`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'idempotency-key': crypto.randomUUID(),
            'content-type': 'application/json',
        },
        body: JSON.stringify({ orderItemId, rating }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return res.json();
}

async function psqlScalar(sql: string): Promise<string> {
    return execSync(
        `docker compose exec -T postgres psql -U ${PG_USER} -d flashsale -tA -c "${sql.replace(/"/g, '\\"')}"`,
        { encoding: 'utf8' },
    ).trim();
}

function parseArgs(a: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < a.length; i += 2) {
        const key = a[i]?.replace(/^--/, '');
        const val = a[i + 1];
        if (key && val) out[key] = val;
    }
    return out;
}

function required(args: Record<string, string>, key: string): string {
    const v = args[key];
    if (!v) throw new Error(`missing --${key}`);
    return v;
}

main().catch((e) => { console.error(e); process.exit(1); });
