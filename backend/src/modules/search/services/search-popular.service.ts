import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RedisService } from '@core/cache/redis.service';
import { PrismaService } from '@core/database/prisma.service';

interface PopularQuery {
    query: string;
    searchCount: number;
}

/**
 * Phase 11 Slice 4 — popular search aggregator.
 *
 * **Lưu ý:** `search_log` table chưa được tạo (Slice 7 sẽ migrate). Vì vậy refreshPopular()
 * sẽ throw khi Prisma raw chạy → wrap try/catch để cron không kill app + endpoint trả
 * mảng rỗng gracefully. Khi Slice 7 ra mắt, không cần đụng service này.
 *
 * Cron: 02:00 ICT mỗi ngày — low traffic window. Cache key versioned (`v1`) để dễ rotate.
 */
@Injectable()
export class SearchPopularService {
    private readonly logger = new Logger(SearchPopularService.name);
    private readonly CACHE_KEY = 'search:popular:v1:top20';

    constructor(
        private readonly redis: RedisService,
        private readonly prisma: PrismaService,
    ) {}

    @Cron('0 2 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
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
            await client.set(this.CACHE_KEY, JSON.stringify(rows), 'EX', 3600);
            this.logger.log(`Refreshed ${rows.length} popular searches`);
        } catch (err) {
            // search_log table chưa tồn tại (Slice 7) → log warning, không throw.
            this.logger.warn(
                `refreshPopular skipped: ${(err as Error).message}. (search_log table likely missing — Slice 7)`,
            );
        }
    }

    async getPopular(): Promise<PopularQuery[]> {
        const client = this.redis.getClient();
        const cached = await client.get(this.CACHE_KEY);
        if (cached) {
            try {
                return JSON.parse(cached) as PopularQuery[];
            } catch {
                // fall through and recompute
            }
        }

        await this.refreshPopular();
        const fresh = await client.get(this.CACHE_KEY);
        if (!fresh) return [];
        try {
            return JSON.parse(fresh) as PopularQuery[];
        } catch {
            return [];
        }
    }
}
