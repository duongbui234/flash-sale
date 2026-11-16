import { configureTestDatabase } from '../../src/shared/testing/test-database-url';
import { execSync } from 'child_process';
import * as path from 'path';
import { Client } from 'pg';

export default async function globalSetup(): Promise<void> {
    const backendDir = path.resolve(__dirname, '../../');
    // Jest workers và migrate/seed phải dùng cùng DB đã được kiểm tra.
    const dbUrl = configureTestDatabase(process.env);
    const env = { ...process.env };

    // Ensure migrations are applied (idempotent — deploys any pending migrations)
    execSync('npx prisma migrate deploy', {
        cwd: backendDir,
        stdio: 'inherit',
        env,
    });

    // Truncate all test data in dependency order (trading before catalog/iam, etc.)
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

    // Run lean test seed (upserts fixed-UUID fixtures)
    execSync('npx tsx prisma/seed-test.ts', {
        cwd: backendDir,
        stdio: 'inherit',
        env,
    });
}
