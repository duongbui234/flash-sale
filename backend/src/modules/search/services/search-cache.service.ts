import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { RedisService } from 'src/core/cache/redis.service';

/**
 * Phase 11 Slice 5.5 — Redis cache wrapper với stampede prevention.
 *
 * Pattern:
 *   1. GET key — cache hit → return.
 *   2. Cache miss → SETNX lock:<key> EX 5 NX
 *      - Acquired → fetch, SET cache, DEL lock.
 *      - Not acquired (someone else fetching) → wait 100ms, retry GET cache.
 *        Nếu vẫn miss (lock holder chết / cache fail) → fetch ngay (không deadlock).
 *   3. TTL lock 5s đủ cho ES query (~1s p99) + buffer; lock holder die → lock tự
 *      hết hạn, request kế tiếp sẽ acquire được.
 *
 * `__noCache` marker: caller có thể trả `{ ...value, __noCache: true }` để
 * báo wrapper không cache (vd degraded response). Wrapper strip marker trước
 * khi return.
 */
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

        const cached = await client.get(key);
        if (cached) {
            try {
                return JSON.parse(cached) as T;
            } catch {
                this.logger.warn(`Corrupt cache value at ${key}, refetching`);
            }
        }

        const lockKey = `lock:${key}`;
        const acquired = await client.set(lockKey, '1', 'EX', 5, 'NX');
        if (acquired !== 'OK') {
            // Một request khác đang fetch — đợi 100ms rồi probe lại cache.
            await new Promise((r) => setTimeout(r, 100));
            const second = await client.get(key);
            if (second) {
                try {
                    return JSON.parse(second) as T;
                } catch {
                    // fall through to fetch ourselves
                }
            }
            // Lock holder có thể đã die — fetch ngay, KHÔNG deadlock.
        }

        try {
            const value = await fetcher();
            // Marker `__noCache` (vd degraded response) — KHÔNG ghi cache, strip trước khi return.
            const record = value as unknown as { __noCache?: boolean };
            if (record && typeof record === 'object' && record.__noCache) {
                const rest = { ...record };
                delete rest.__noCache;
                return rest as T;
            }
            await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
            return value;
        } finally {
            await client.del(lockKey).catch(() => undefined);
        }
    }

    async invalidate(pattern: string): Promise<number> {
        const client = this.redis.getClient();
        const keys = await client.keys(pattern);
        if (keys.length === 0) return 0;
        return client.del(...keys);
    }
}
