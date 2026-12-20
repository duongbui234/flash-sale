import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RedisService } from '@core/cache/redis.service';
import { PrismaService } from '@core/database/prisma.service';
import { SearchMetrics } from '../metrics/search-metrics';
import { isWorkerOff } from 'src/common/workers-off';

export interface PopularQuery {
    query: string;
    searchCount: number;
}

/**
 * Phase 11 Slice 4 — popular search aggregator.
 *
 * Cron 02:00 ICT mỗi ngày — low traffic window. Cache key versioned (`v1`) để dễ rotate.
 *
 * Phase 11.5 (2026-05-19): upgrade error handling.
 *   - Trước: silent swallow + warn "Slice 7 chưa migrate" → cron fail mãi mãi không ai biết.
 *   - Sau: emit metric `search_popular_refresh_errors_total` để Phase 15 alert + log
 *     error level. Search_log table đã tồn tại (Phase 11.5 Slice 7) → mọi error
 *     đều là vấn đề thực (DB down, query error, permission denied).
 *   - KHÔNG throw — cron sẽ retry sáng mai. Popular searches stale 1 ngày
 *     chấp nhận được (vs đánh sập app khi DB transient down).
 *
 * Public API:
 *   - getCachedPopular(): cache-only read, KHÔNG trigger refresh. Dùng cho
 *     SearchSuggestService (autocomplete keystroke — phải fast, không gọi DB).
 *   - getPopular(): cache-first, refresh on miss. Dùng cho /search/popular endpoint.
 */
@Injectable()
export class SearchPopularService {
    private readonly logger = new Logger(SearchPopularService.name);
    private readonly CACHE_KEY = 'search:popular:v1:top20';
    private readonly CACHE_TTL_SECONDS = 3600;

    constructor(
        private readonly redis: RedisService,
        private readonly prisma: PrismaService,
        private readonly metrics: SearchMetrics,
    ) {}

    /**
     * Nhịp cron. Tách khỏi refreshPopular() vì getPopular() (route /search/popular)
     * cũng gọi refreshPopular() khi cache trống — NEST_WORKERS_OFF=search-popular chỉ
     * tắt nhịp cron, không đổi hành vi route.
     */
    @Cron('0 2 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
    async refreshPopularTick(): Promise<void> {
        if (isWorkerOff('search-popular')) return;
        await this.refreshPopular();
    }

    async refreshPopular(): Promise<void> {
        const client = this.redis.getClient();
        try {
            // Slice 7: search_log lives in dedicated "search" schema (partitioned).
            // Phải schema-qualify vì Prisma multi-schema không add search_path tự động
            // cho $queryRaw — unqualified `search_log` sẽ ENOENT.
            const rows = await this.prisma.$queryRaw<PopularQuery[]>`
                SELECT query, COUNT(*)::int AS "searchCount"
                FROM search.search_log
                WHERE created_at > NOW() - INTERVAL '7 days'
                  AND result_count > 0
                GROUP BY query
                ORDER BY COUNT(*) DESC
                LIMIT 20
            `;
            await client.set(this.CACHE_KEY, JSON.stringify(rows), 'EX', this.CACHE_TTL_SECONDS);
            this.logger.log(`Refreshed ${rows.length} popular searches`);
        } catch (err) {
            // Phase 11.5: search_log table đã exist. Mọi error ở đây là vấn đề
            // thực → log error level + metric cho Grafana alert.
            const errorType = (err as Error).name || 'unknown';
            this.metrics.popularRefreshErrors.inc({ error_type: errorType });
            this.logger.error({
                event: 'search.popular.refresh_failed',
                errorType,
                error: (err as Error).message,
            });
            // KHÔNG throw — chấp nhận stale 1 ngày thay vì kill app khi DB transient down.
        }
    }

    /**
     * Cache-only read. KHÔNG trigger refresh — dùng cho autocomplete (high QPS).
     * Trả `[]` nếu cache empty / corrupt — caller tự quyết fallback.
     */
    async getCachedPopular(): Promise<PopularQuery[]> {
        const client = this.redis.getClient();
        const cached = await client.get(this.CACHE_KEY);
        if (!cached) return [];
        try {
            return JSON.parse(cached) as PopularQuery[];
        } catch {
            this.logger.warn(`Corrupt popular cache at ${this.CACHE_KEY}, treating as empty`);
            return [];
        }
    }

    /**
     * Cache-first read. Refresh on miss — dùng cho /search/popular endpoint.
     * Lazy warm-up: lần đầu hit endpoint sau deploy / cold start sẽ trigger DB query.
     */
    async getPopular(): Promise<PopularQuery[]> {
        const cached = await this.getCachedPopular();
        if (cached.length > 0) return cached;

        await this.refreshPopular();
        return this.getCachedPopular();
    }
}
