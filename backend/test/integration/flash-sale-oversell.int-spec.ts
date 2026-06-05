/**
 * Flash Sale Zero-Oversell Integration Test — CRITICAL invariant.
 *
 * 200 concurrent purchase attempts against a campaign with STOCK=50.
 * Asserts:
 *   - Exactly 50 succeed (Redis Lua atomicity holds)
 *   - Redis stock never goes negative
 *   - DB FlashSaleItem.soldCount === 50
 *
 * Prerequisites (from globalSetup):
 *   - DB migrated + seeded with fixed fixture IDs
 *   - Redis DB=1 flushed
 */
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from 'src/app.module';
import { FlashSaleOrderService } from 'src/modules/flash-sale/order/flash-sale-order.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { FeatureFlagsService } from 'src/core/feature-flags/feature-flags.service';
import { FlashSaleRedisKeys } from 'src/modules/flash-sale/helpers/flash-sale-redis-keys';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';

// Fixed IDs from seed-test.ts
const ADMIN_ID = 'aaaaaaaa-0000-0000-0000-000000000003';
const CAMPAIGN_ID = 'dddddddd-0000-0000-0000-000000000001';
const SKU_ID = 'cccccccc-0000-0000-0000-000000000002';
const STOCK = 50;
const CONCURRENT_BUYERS = 200;

/** Generate sequential valid UUIDs for concurrent buyers.
 * Must match makeBuyerId() in seed-test.ts — these users are seeded in globalSetup.
 * Format: cccccccc-1111-0000-0000-{12 hex digits}
 */
function makeBuyerId(index: number): string {
    const hex = index.toString(16).padStart(12, '0');
    return `cccccccc-1111-0000-0000-${hex}`;
}

describe('Flash Sale zero-oversell (integration)', () => {
    let app: INestApplication;
    let flashSaleOrderService: FlashSaleOrderService;
    let prisma: PrismaService;
    let redisService: RedisService;
    let featureFlags: FeatureFlagsService;

    beforeAll(async () => {
        const moduleRef: TestingModule = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        app = moduleRef.createNestApplication();
        await app.init();

        flashSaleOrderService = moduleRef.get(FlashSaleOrderService);
        prisma = moduleRef.get(PrismaService);
        redisService = moduleRef.get(RedisService);
        featureFlags = moduleRef.get(FeatureFlagsService);
    }, 90000);

    afterAll(async () => {
        await app.close();
    });

    /**
     * Pre-warm Redis for the campaign:
     *   - Campaign meta key (JSON with ACTIVE status, time bounds)
     *   - Stock key (SET to STOCK)
     *   - Checkout token for each synthetic buyer
     *
     * Also reset DB state: soldCount=0, inventory back to initial.
     */
    async function prewarmRedisAndResetDb(): Promise<void> {
        const redis = redisService.getClient();

        // Reset DB state — soldCount + inventory
        await prisma.flashSaleItem.update({
            where: { campaignId_skuId: { campaignId: CAMPAIGN_ID, skuId: SKU_ID } },
            data: { soldCount: 0 },
        });
        await prisma.inventory.update({
            where: { skuId: SKU_ID },
            data: {
                flashSaleReserved: STOCK,
                flashSaleSold: 0,
            },
        });

        // Ensure flash_sale_kill_switch is enabled (enabled=true = flash sale IS active).
        // FeatureFlagsService.onModuleInit already seeds it with enabled=true, but guard
        // against any test run that might have disabled it.
        const flag = await featureFlags.get('flash_sale_kill_switch');
        if (flag && !flag.enabled) {
            await featureFlags.update('flash_sale_kill_switch', flag.version, { enabled: true }, ADMIN_ID);
        }

        // Build campaign meta (same shape FlashSaleOrderService expects)
        const campaign = await prisma.flashSaleCampaign.findUniqueOrThrow({
            where: { id: CAMPAIGN_ID },
            include: { items: { select: { skuId: true, flashSalePrice: true, allocatedStock: true } } },
        });

        const metaKey = FlashSaleRedisKeys.campaign(CAMPAIGN_ID);
        const stockKey = FlashSaleRedisKeys.stock(CAMPAIGN_ID, SKU_ID);

        const metaPayload = {
            id: campaign.id,
            name: campaign.name,
            startTime: campaign.startTime.toISOString(),
            endTime: campaign.endTime.toISOString(),
            status: FlashSaleCampaignStatus.ACTIVE,
            maxUserPerSku: campaign.maxUserPerSku,
            queueBatchSize: campaign.queueBatchSize,
            queueIntervalMs: campaign.queueIntervalMs,
            items: campaign.items.map((i) => ({
                skuId: i.skuId,
                flashSalePrice: i.flashSalePrice.toString(),
                allocatedStock: i.allocatedStock,
            })),
        };

        // Set meta + stock + checkout tokens atomically
        const pipeline = redis.pipeline();
        pipeline.set(metaKey, JSON.stringify(metaPayload), 'EX', 3600);
        pipeline.set(stockKey, String(STOCK));

        for (let i = 0; i < CONCURRENT_BUYERS; i++) {
            const userId = makeBuyerId(i);
            const tokenKey = FlashSaleRedisKeys.checkout(CAMPAIGN_ID, userId);
            pipeline.set(tokenKey, '1', 'EX', 300);

            // Reset user limit key
            const userLimitKey = FlashSaleRedisKeys.userLimit(CAMPAIGN_ID, userId, SKU_ID);
            pipeline.del(userLimitKey);
        }

        await pipeline.exec();
    }

    it('fires 200 concurrent purchases — exactly 50 succeed, stock never negative', async () => {
        await prewarmRedisAndResetDb();

        const redis = redisService.getClient();

        // Fire 200 concurrent purchase attempts
        const promises = Array.from({ length: CONCURRENT_BUYERS }, (_, i) => {
            const userId = makeBuyerId(i);
            return flashSaleOrderService
                .placeOrder(userId, CAMPAIGN_ID, { skuId: SKU_ID, quantity: 1 })
                .then(() => ({ status: 'fulfilled' as const }))
                .catch((err: Error) => ({ status: 'rejected' as const, reason: err.message }));
        });

        const results = await Promise.all(promises);

        // Count successes
        const successCount = results.filter((r) => r.status === 'fulfilled').length;
        const failureCount = results.filter((r) => r.status === 'rejected').length;

        // Read remaining stock from Redis
        const stockKey = FlashSaleRedisKeys.stock(CAMPAIGN_ID, SKU_ID);
        const remainingRaw = await redis.get(stockKey);
        const remaining = Number(remainingRaw ?? '0');

        // Read DB sold count
        const flashItem = await prisma.flashSaleItem.findUniqueOrThrow({
            where: { campaignId_skuId: { campaignId: CAMPAIGN_ID, skuId: SKU_ID } },
        });
        const dbSoldCount = flashItem.soldCount;

        // Log failure reasons for diagnosis
        const failureReasons = results
            .filter((r): r is { status: 'rejected'; reason: string } => r.status === 'rejected')
            .map((r) => r.reason)
            .slice(0, 5);

        console.log(`Results: ${successCount} succeeded, ${failureCount} failed`);
        console.log(`Redis remaining stock: ${remaining}`);
        console.log(`DB soldCount: ${dbSoldCount}`);
        console.log(`Sample failure reasons (first 5):`, failureReasons);

        // CRITICAL invariant: exactly STOCK succeed
        expect(successCount).toBe(STOCK);

        // CRITICAL invariant: stock NEVER goes negative
        expect(remaining).toBeGreaterThanOrEqual(0);

        // Remaining should be exactly 0 (all stock consumed)
        expect(remaining).toBe(0);

        // DB must match (soldCount == STOCK)
        expect(dbSoldCount).toBe(STOCK);
    }, 90000);

    it('Redis stock key is never negative after concurrent purchases', async () => {
        // This assertion is redundant with the above but explicit about the invariant
        const redis = redisService.getClient();
        const stockKey = FlashSaleRedisKeys.stock(CAMPAIGN_ID, SKU_ID);
        const remaining = Number((await redis.get(stockKey)) ?? '0');
        expect(remaining).toBeGreaterThanOrEqual(0);
    });
});
