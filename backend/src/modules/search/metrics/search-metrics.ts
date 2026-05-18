import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

/**
 * Phase 11 Slice 6 — Prometheus metrics cho search subsystem.
 *
 * Mỗi instance giữ 1 Registry riêng (scoped tới SearchModule), tránh đụng độ
 * với module khác nếu sau này họ cũng expose `/metrics`. Counter/Histogram
 * được register vào registry này ngay tại declaration → khi `registry.metrics()`
 * sẽ thấy đầy đủ.
 *
 * Labels:
 *   - `endpoint`: 'search' | 'suggest' | 'popular' (mở rộng sau)
 *   - `backend`: 'elasticsearch' | 'postgres-fts' | 'cache' | 'error'
 *   - `status`: 'ok' | 'error'
 *   - `degraded`: 'true' | 'false' — phân biệt fallback path
 *   - `cache_type`: 'search' | 'suggest' | 'popular'
 *   - `event_type`: 'upsert' | 'delete'
 *   - `error_type`: tên class của exception (vd 'ResponseError', 'TimeoutError')
 */
@Injectable()
export class SearchMetrics {
    readonly registry = new Registry();

    readonly requestsTotal = new Counter({
        name: 'search_requests_total',
        help: 'Total search requests',
        labelNames: ['endpoint', 'status', 'degraded'] as const,
        registers: [this.registry],
    });

    readonly resultsZero = new Counter({
        name: 'search_results_zero_total',
        help: 'Search queries returning 0 results',
        registers: [this.registry],
    });

    readonly cacheHit = new Counter({
        name: 'search_cache_hit_total',
        help: 'Search cache hits',
        labelNames: ['cache_type'] as const,
        registers: [this.registry],
    });

    readonly esErrors = new Counter({
        name: 'search_es_errors_total',
        help: 'Elasticsearch errors',
        labelNames: ['error_type'] as const,
        registers: [this.registry],
    });

    readonly syncEvents = new Counter({
        name: 'search_sync_events_total',
        help: 'Search sync consumer events',
        labelNames: ['event_type', 'status'] as const,
        registers: [this.registry],
    });

    readonly dlqSize = new Counter({
        name: 'search_sync_dlq_size',
        help: 'Search sync DLQ message count',
        registers: [this.registry],
    });

    readonly latencySeconds = new Histogram({
        name: 'search_latency_seconds',
        help: 'Search request latency',
        labelNames: ['endpoint', 'backend'] as const,
        buckets: [0.01, 0.05, 0.1, 0.5, 1, 5],
        registers: [this.registry],
    });

    readonly syncLagSeconds = new Histogram({
        name: 'search_sync_lag_seconds',
        help: 'Time between DB commit and ES indexing',
        buckets: [0.5, 1, 2, 5, 10, 30],
        registers: [this.registry],
    });

    // Daily cron refresh popular searches errors — Phase 15 alert khi count > 0
    // trong 24h window (cron fail liên tục → popular searches stale → UX kém).
    readonly popularRefreshErrors = new Counter({
        name: 'search_popular_refresh_errors_total',
        help: 'Popular searches daily cron refresh errors',
        labelNames: ['error_type'] as const,
        registers: [this.registry],
    });
}
