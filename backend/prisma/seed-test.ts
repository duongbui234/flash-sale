/**
 * Lean deterministic seed for integration tests.
 * Uses fixed UUIDs so test files can hardcode them.
 * Idempotent via upsert — safe to run multiple times.
 * Target: < 30 seconds on any machine.
 */
import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';
import {
    Role,
    FlashSaleCampaignStatus,
    DiscountType,
} from '../src/generated/prisma/client.js';

// ─── Fixed fixture IDs ────────────────────────────────────────────────────────
export const BUYER_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
export const SELLER_ID = 'aaaaaaaa-0000-0000-0000-000000000002';
export const ADMIN_ID = 'aaaaaaaa-0000-0000-0000-000000000003';
export const SHOP_ID = 'bbbbbbbb-0000-0000-0000-000000000001';
export const PRODUCT_ID = 'cccccccc-0000-0000-0000-000000000001';
export const SKU_ID = 'cccccccc-0000-0000-0000-000000000002';
export const CAMPAIGN_ID = 'dddddddd-0000-0000-0000-000000000001';
export const CATEGORY_ID = 'eeeeeeee-0000-0000-0000-000000000001';
export const STOCK = 50;
export const CONCURRENT_BUYERS = 200;

/** Generate a valid UUID for the i-th concurrent test buyer (i=0..CONCURRENT_BUYERS-1). */
export function makeBuyerId(i: number): string {
    const hex = i.toString(16).padStart(12, '0');
    return `cccccccc-1111-0000-0000-${hex}`;
}

async function main() {
    const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
    const prisma = new PrismaClient({ adapter });

    const hashedPw = await bcrypt.hash('Password123!', 10);

    await prisma.$transaction(async (tx) => {
        // 1. Users — named fixtures + 200 concurrent buyer accounts
        await tx.user.upsert({
            where: { id: BUYER_ID },
            update: {},
            create: {
                id: BUYER_ID,
                email: 'test-buyer@integration.test',
                password: hashedPw,
                name: 'Test Buyer',
                role: Role.USER,
            },
        });

        await tx.user.upsert({
            where: { id: SELLER_ID },
            update: {},
            create: {
                id: SELLER_ID,
                email: 'test-seller@integration.test',
                password: hashedPw,
                name: 'Test Seller',
                role: Role.SELLER,
            },
        });

        await tx.user.upsert({
            where: { id: ADMIN_ID },
            update: {},
            create: {
                id: ADMIN_ID,
                email: 'test-admin@integration.test',
                password: hashedPw,
                name: 'Test Admin',
                role: Role.ADMIN,
            },
        });

        // 200 synthetic buyers for the zero-oversell test
        for (let i = 0; i < CONCURRENT_BUYERS; i++) {
            const id = makeBuyerId(i);
            await tx.user.upsert({
                where: { id },
                update: {},
                create: {
                    id,
                    email: `test-concurrent-buyer-${i}@integration.test`,
                    password: hashedPw,
                    name: `Concurrent Buyer ${i}`,
                    role: Role.USER,
                },
            });
        }

        // 2. Category (needed for product FK)
        await tx.category.upsert({
            where: { id: CATEGORY_ID },
            update: {},
            create: {
                id: CATEGORY_ID,
                name: 'Test Category',
                slug: 'test-category-integration',
                level: 0,
                position: 0,
                isActive: true,
            },
        });
        // CategoryClosure self-row (depth=0)
        await tx.categoryClosure.upsert({
            where: { ancestorId_descendantId: { ancestorId: CATEGORY_ID, descendantId: CATEGORY_ID } },
            update: {},
            create: { ancestorId: CATEGORY_ID, descendantId: CATEGORY_ID, depth: 0 },
        });

        // 3. Shop (belongs to SELLER)
        await tx.shop.upsert({
            where: { id: SHOP_ID },
            update: {},
            create: {
                id: SHOP_ID,
                ownerId: SELLER_ID,
                name: 'Test Shop',
                status: 1,
            },
        });

        // 4. Product
        await tx.product.upsert({
            where: { id: PRODUCT_ID },
            update: {},
            create: {
                id: PRODUCT_ID,
                shopId: SHOP_ID,
                categoryId: CATEGORY_ID,
                name: 'Test Product',
                slug: 'test-product-integration-001',
                status: 1,
            },
        });

        // 5. SKU
        await tx.productSku.upsert({
            where: { id: SKU_ID },
            update: {},
            create: {
                id: SKU_ID,
                productId: PRODUCT_ID,
                sku: 'TEST-SKU-INT-001',
                price: 200000,
                originalPrice: 250000,
                attributes: {},
                status: 1,
            },
        });

        // 6. Inventory (flash sale stock)
        await tx.inventory.upsert({
            where: { skuId: SKU_ID },
            update: {
                flashSaleStock: STOCK,
                flashSaleReserved: STOCK,
                flashSaleSold: 0,
                isFlashSale: true,
            },
            create: {
                skuId: SKU_ID,
                totalStock: 200,
                reservedStock: 0,
                isFlashSale: true,
                flashSaleStock: STOCK,
                flashSaleReserved: STOCK,
                flashSaleSold: 0,
            },
        });

        // 7. Flash Sale Campaign
        const now = new Date();
        const startTime = new Date(now.getTime() - 60 * 60 * 1000); // 1 hour ago
        const endTime = new Date(now.getTime() + 2 * 60 * 60 * 1000); // 2 hours from now

        await tx.flashSaleCampaign.upsert({
            where: { id: CAMPAIGN_ID },
            update: { status: FlashSaleCampaignStatus.ACTIVE },
            create: {
                id: CAMPAIGN_ID,
                name: 'Integration Test Flash Sale',
                slug: 'integration-test-flash-sale-001',
                startTime,
                endTime,
                status: FlashSaleCampaignStatus.ACTIVE,
                maxUserPerSku: 2,
                queueBatchSize: 50,
                queueIntervalMs: 5000,
                createdBy: ADMIN_ID,
            },
        });

        // 8. Flash Sale Item (SKU in campaign)
        await tx.flashSaleItem.upsert({
            where: { campaignId_skuId: { campaignId: CAMPAIGN_ID, skuId: SKU_ID } },
            update: { soldCount: 0 },
            create: {
                campaignId: CAMPAIGN_ID,
                skuId: SKU_ID,
                flashSalePrice: 100000,
                allocatedStock: STOCK,
                soldCount: 0,
            },
        });
    });

    await prisma.$disconnect();
    console.log('✅ Test seed complete');
}

main().catch((e) => {
    console.error('❌ Test seed failed:', e);
    process.exit(1);
});
