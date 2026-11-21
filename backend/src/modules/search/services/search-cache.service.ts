import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { RedisService } from 'src/core/cache/redis.service';

/**
 * Phase 11 Slice 5.5 — Redis cache wrapper với stampede prevention.
 *
 * Pattern (sửa lại 2026-05-19 — fix lock-stealing race + stampede ES P99):
 *   1. GET key — cache hit → return.
 *   2. Cache miss → SETNX lock:<key> <token> EX 5 NX
 *      - Acquired → fetch, SET cache, atomic-release lock (Lua compare-and-delete).
 *      - Not acquired → poll cache mỗi 250ms × 3 lần (tổng 750ms, cover ES P95).
 *        Nếu vẫn miss sau cap → fetch own (CircuitBreaker + Postgres fallback đã
 *        có ở SearchService, không deadlock).
 *   3. TTL lock 5s đủ cho ES query (~1s p99) + buffer.
 *
 * Lock correctness (fenced lock pattern):
 *   - Lock value là `randomUUID()` thay vì literal '1' → mỗi acquire có token riêng.
 *   - Release qua Lua script atomic GET-COMPARE-DEL — chỉ xóa nếu value còn match
 *     token. Không thì có race nguy hiểm: A acquire → A slow → lock TTL expire →
 *     B acquire (token mới) → A finally chạy DEL → xóa nhầm lock của B.
 *   - Chỉ release khi `acquired === true` — non-holder KHÔNG touch lock.
 *
 * `__noCache` marker: caller có thể trả `{ ...value, __noCache: true }` để
 * báo wrapper không cache (vd degraded response). Wrapper strip marker trước
 * khi return.
 */

// Lua atomic compare-and-delete. Chạy single-threaded trong Redis → không interleave.
const LOCK_RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
else
    return 0
end
`;

// Poll cap = 750ms cover ES P95 ~300-500ms. Sau cap → fetch own (CB sẽ bảo vệ ES).
const POLL_INTERVAL_MS = 250;
const MAX_POLL_RETRIES = 3;
// Số key gợi ý mỗi lần SCAN khi invalidate theo pattern.
const INVALIDATE_SCAN_COUNT = 500;

@Injectable()
export class SearchCacheService {
    private readonly logger = new Logger(SearchCacheService.name);

    constructor(private readonly redis: RedisService) {}

    /**
     * Build deterministic cache key từ object — sort key alphabetically + hash.
     * Trả về 32 hex char (≈ 128-bit) — đủ unique cho rate cache hit thực tế.
     */
    hashKey(parts: Record<string, unknown>): string {
        const sorted = Object.keys(parts)
            .sort()
            .map((k) => `${k}=${JSON.stringify(parts[k] ?? '')}`)
            .join('&');
        return createHash('sha256').update(sorted).digest('hex').slice(0, 32);
    }

    async getOrFetch<T>(key: string, ttlSeconds: number, fetcher: () => Promise<T>): Promise<T> {
        const client = this.redis.getClient();

        // Bước 1: cache hit?
        const cached = await client.get(key);
        if (cached) {
            const parsed = this.tryParse<T>(cached, key);
            if (parsed !== undefined) return parsed;
        }

        // Bước 2: try acquire lock với unique token (fenced lock).
        const lockKey = `lock:${key}`;
        const token = randomUUID();
        const acquired = (await client.set(lockKey, token, 'EX', 5, 'NX')) === 'OK';

        // Bước 3: nếu không acquire → poll cache (cover ES P95) trước khi fetch own.
        if (!acquired) {
            for (let i = 0; i < MAX_POLL_RETRIES; i++) {
                await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
                const polled = await client.get(key);
                if (polled) {
                    const parsed = this.tryParse<T>(polled, key);
                    if (parsed !== undefined) return parsed;
                }
            }
            // Fall through: lock holder slow (>750ms) hoặc đã die → fetch own.
            // CircuitBreaker ở SearchService sẽ trigger fallback Postgres nếu ES sick.
        }

        // Bước 4: fetch + cache + atomic release lock.
        try {
            const value = await fetcher();
            const record = value as unknown as { __noCache?: boolean };
            if (record && typeof record === 'object' && record.__noCache) {
                const rest = { ...record };
                delete rest.__noCache;
                return rest as T;
            }
            await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
            return value;
        } finally {
            // CHỈ release nếu chính mình acquire, và atomic check token.
            // Non-holder KHÔNG touch lock → không cascade lock-stealing.
            if (acquired) {
                await client.eval(LOCK_RELEASE_LUA, 1, lockKey, token).catch((err: unknown) => {
                    this.logger.warn(`Lock release failed for ${lockKey}: ${(err as Error).message}`);
                });
            }
        }
    }

    /**
     * Xóa mọi key khớp pattern. Dùng SCAN theo từng mẻ (không chặn Redis như KEYS,
     * vốn duyệt toàn bộ keyspace trong một lệnh) và UNLINK (giải phóng bộ nhớ ở
     * thread nền, không chặn như DEL với value lớn). SCAN có thể trả trùng key giữa
     * các mẻ nên gom vào Set; key tạo ra trong lúc quét có thể lọt, chấp nhận được
     * vì TTL vẫn dọn nó.
     */
    async invalidate(pattern: string, batchSize = INVALIDATE_SCAN_COUNT): Promise<number> {
        const client = this.redis.getClient();
        const seen = new Set<string>();
        let removed = 0;
        let cursor = '0';
        do {
            const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', batchSize);
            cursor = next;
            const fresh = keys.filter((k) => !seen.has(k));
            fresh.forEach((k) => seen.add(k));
            if (fresh.length > 0) removed += await client.unlink(...fresh);
        } while (cursor !== '0');
        return removed;
    }

    /** Safe JSON parse — corrupt cache value → warn + treat as miss. */
    private tryParse<T>(raw: string, key: string): T | undefined {
        try {
            return JSON.parse(raw) as T;
        } catch {
            this.logger.warn(`Corrupt cache value at ${key}, treating as miss`);
            return undefined;
        }
    }
}
