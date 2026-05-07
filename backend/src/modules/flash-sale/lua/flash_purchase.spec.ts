import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import Redis from 'ioredis';

// ============================================================================
// Integration test cho 2 Lua script:
//   - flash_purchase.lua  : atomic stock decrement + user limit + status guard
//   - flash_compensate.lua: atomic rollback (stock + user_limit) khi DB tx fail
//
// Yêu cầu Redis sống ở localhost:6379 (mặc định docker-compose).
// Dùng prefix `test:flash:` để không đụng dev/prod data.
// ============================================================================

const TEST_PREFIX = 'test:flash:';

const redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    lazyConnect: true,
});

const PURCHASE_SCRIPT = fs.readFileSync(path.resolve(__dirname, 'flash_purchase.lua'), 'utf-8');
const COMPENSATE_SCRIPT_PATH = path.resolve(__dirname, 'flash_compensate.lua');

// Helper — chạy EVAL trực tiếp, không cache SHA (đơn giản cho test).
async function runPurchase(opts: {
    stockKey: string;
    userLimitKey: string;
    metaKey: string;
    quantity: number;
    maxUserPerSku: number;
}): Promise<number> {
    const result = await redis.eval(
        PURCHASE_SCRIPT,
        3,
        opts.stockKey,
        opts.userLimitKey,
        opts.metaKey,
        String(opts.quantity),
        String(opts.maxUserPerSku),
    );
    return Number(result);
}

async function runCompensate(opts: { stockKey: string; userLimitKey: string; quantity: number }): Promise<number> {
    const script = fs.readFileSync(COMPENSATE_SCRIPT_PATH, 'utf-8');
    const result = await redis.eval(script, 2, opts.stockKey, opts.userLimitKey, String(opts.quantity));
    return Number(result);
}

async function cleanupTestKeys(): Promise<void> {
    const keys = await redis.keys(`${TEST_PREFIX}*`);
    if (keys.length > 0) await redis.del(...keys);
}

describe('flash_purchase.lua + flash_compensate.lua (integration)', () => {
    beforeAll(async () => {
        await redis.connect();
    });

    afterAll(async () => {
        await cleanupTestKeys();
        await redis.quit();
    });

    beforeEach(async () => {
        await cleanupTestKeys();
    });

    // ── flash_purchase.lua ────────────────────────────────────────────────

    it('returns 1 (SUCCESS) when status=ACTIVE, stock available, under user limit', async () => {
        const stockKey = `${TEST_PREFIX}stock:c1:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c1:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c1`;

        await redis.set(stockKey, '10');
        await redis.set(metaKey, JSON.stringify({ status: 'ACTIVE' }));

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(1);
        expect(await redis.get(stockKey)).toBe('9');
        expect(await redis.get(userLimitKey)).toBe('1');
    });

    it('returns -3 (CAMPAIGN_NOT_ACTIVE) when status=ENDED — does NOT touch stock', async () => {
        const stockKey = `${TEST_PREFIX}stock:c2:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c2:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c2`;

        await redis.set(stockKey, '10');
        await redis.set(metaKey, JSON.stringify({ status: 'ENDED' }));

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(-3);
        // Stock không thay đổi.
        expect(await redis.get(stockKey)).toBe('10');
        expect(await redis.get(userLimitKey)).toBeNull();
    });

    it('returns -3 (CAMPAIGN_NOT_ACTIVE) when status=PRE_WARMING', async () => {
        const stockKey = `${TEST_PREFIX}stock:c3:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c3:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c3`;

        await redis.set(stockKey, '10');
        await redis.set(metaKey, JSON.stringify({ status: 'PRE_WARMING' }));

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(-3);
        expect(await redis.get(stockKey)).toBe('10');
    });

    it('returns -3 (CAMPAIGN_NOT_ACTIVE) when meta key is missing', async () => {
        const stockKey = `${TEST_PREFIX}stock:c4:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c4:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c4_missing`;

        await redis.set(stockKey, '10');

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(-3);
        expect(await redis.get(stockKey)).toBe('10');
    });

    it('returns -1 (OUT_OF_STOCK) when stock=0 — keeps stock non-negative', async () => {
        const stockKey = `${TEST_PREFIX}stock:c5:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c5:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c5`;

        await redis.set(stockKey, '0');
        await redis.set(metaKey, JSON.stringify({ status: 'ACTIVE' }));

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(-1);
        expect(await redis.get(stockKey)).toBe('0');
    });

    it('returns -2 (USER_LIMIT_EXCEEDED) when user already at limit — does NOT touch stock', async () => {
        const stockKey = `${TEST_PREFIX}stock:c6:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:c6:u1:sku1`;
        const metaKey = `${TEST_PREFIX}meta:c6`;

        await redis.set(stockKey, '10');
        await redis.set(userLimitKey, '1'); // đã mua 1
        await redis.set(metaKey, JSON.stringify({ status: 'ACTIVE' }));

        const result = await runPurchase({
            stockKey,
            userLimitKey,
            metaKey,
            quantity: 1,
            maxUserPerSku: 1,
        });

        expect(result).toBe(-2);
        expect(await redis.get(stockKey)).toBe('10');
    });

    it('survives 100 concurrent purchases on stock=10 with maxUserPerSku=1 — exactly 10 succeed', async () => {
        const stockKey = `${TEST_PREFIX}stock:cR:sku1`;
        const metaKey = `${TEST_PREFIX}meta:cR`;
        await redis.set(stockKey, '10');
        await redis.set(metaKey, JSON.stringify({ status: 'ACTIVE' }));

        const calls = Array.from({ length: 100 }, (_, i) =>
            runPurchase({
                stockKey,
                userLimitKey: `${TEST_PREFIX}ul:cR:u${i}:sku1`,
                metaKey,
                quantity: 1,
                maxUserPerSku: 1,
            }),
        );
        const results = await Promise.all(calls);

        const success = results.filter((r) => r === 1).length;
        const outOfStock = results.filter((r) => r === -1).length;

        expect(success).toBe(10);
        expect(outOfStock).toBe(90);
        expect(await redis.get(stockKey)).toBe('0');
    });

    // ── flash_compensate.lua ──────────────────────────────────────────────

    it('atomically restores stock and user_limit on compensation', async () => {
        const stockKey = `${TEST_PREFIX}stock:cmp:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:cmp:u1:sku1`;

        await redis.set(stockKey, '5'); // sau khi đã DECRBY 2 từ 7
        await redis.set(userLimitKey, '3'); // sau khi đã INCRBY 2 từ 1

        const result = await runCompensate({ stockKey, userLimitKey, quantity: 2 });

        expect(result).toBe(1);
        expect(await redis.get(stockKey)).toBe('7');
        expect(await redis.get(userLimitKey)).toBe('1');
    });

    it('compensation sets user_limit to 0 if it would otherwise go negative', async () => {
        // Edge case: nếu user_limit không tồn tại (purchase fail trước khi INCRBY).
        // Compensation không nên tạo giá trị âm.
        const stockKey = `${TEST_PREFIX}stock:cmp2:sku1`;
        const userLimitKey = `${TEST_PREFIX}ul:cmp2:u1:sku1`;

        await redis.set(stockKey, '5');
        // userLimitKey không tồn tại

        const result = await runCompensate({ stockKey, userLimitKey, quantity: 2 });

        expect(result).toBe(1);
        expect(await redis.get(stockKey)).toBe('7');
        const userLimit = await redis.get(userLimitKey);
        // Hoặc null (chưa được tạo) hoặc 0 (clamp). Cả 2 đều OK semantically.
        expect(userLimit === null || userLimit === '0').toBe(true);
    });
});
