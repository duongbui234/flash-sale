import { execSync } from 'child_process';
import * as path from 'path';
import { Client } from 'pg';
import Redis from 'ioredis';

export default async function globalSetup(): Promise<void> {
    const backendDir = path.resolve(__dirname, '../../');
    const dbUrl = 'postgresql://root:password@localhost:5432/flash_sale_test';
    const env = {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: `${dbUrl}?schema=public`,
        DIRECT_URL: `${dbUrl}?schema=public`,
    };

    // Apply any pending migrations idempotently
    execSync('npx prisma migrate deploy', {
        cwd: backendDir,
        stdio: 'inherit',
        env: { ...env, DIRECT_URL: `${dbUrl}?schema=public` },
    });

    // Truncate all test data in dependency order
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
        await client.query(`
            TRUNCATE TABLE
                trading.order_status_histories,
                trading.order_items,
                trading.orders,
                trading.cart_items,
                trading.carts,
                trading.saga_states,
                trading.payments,
                trading.payment_transactions,
                trading.refund_requests,
                marketing.flash_sale_items,
                marketing.flash_sale_campaigns,
                marketing.voucher_wallets,
                marketing.coupons,
                marketing.campaigns,
                marketing.payment_discounts,
                catalog.inventories,
                catalog.product_skus,
                catalog.product_attributes,
                catalog.product_images,
                catalog.product_reviews,
                catalog.products,
                catalog.shops,
                catalog.categories,
                catalog.category_closures,
                platform.outbox_events,
                platform.idempotency_keys,
                platform.feature_flags,
                platform.audit_logs,
                iam.users
            CASCADE
        `);
    } finally {
        await client.end();
    }

    // Flush Redis test DB (DB index 1) — clears rate-limit counters, blocklist, caches
    const redis = new Redis({ host: 'localhost', port: 6379, password: '', db: 1 });
    await redis.flushdb();
    await redis.quit();

    // Run lean test seed (upserts fixed-UUID fixtures)
    execSync('npx tsx prisma/seed-test.ts', {
        cwd: backendDir,
        stdio: 'inherit',
        env,
    });
}
