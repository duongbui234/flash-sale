import { Injectable } from '@nestjs/common';
import { Counter, Histogram, register } from 'prom-client';

/**
 * Phase 11 Slice 6 — Prometheus metrics cho search subsystem.
 *
 * Phase 15 migration: dùng default prom-client `register` (thay vì Registry
 * riêng) để Phase 15 ObservabilityModule.MetricsController expose tất cả
 * metrics qua một endpoint `/api/v1/metrics`.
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
    readonly requestsTotal = new Counter({
        name: 'search_requests_total',
        help: 'Total search requests',
        labelNames: ['endpoint', 'status', 'degraded'] as const,
        registers: [register],
    });

    readonly resultsZero = new Counter({
        name: 'search_results_zero_total',
        help: 'Search queries returning 0 results',
        registers: [register],
    });

    readonly cacheHit = new Counter({
        name: 'search_cache_hit_total',
        help: 'Search cache hits',
        labelNames: ['cache_type'] as const,
        registers: [register],
    });

    readonly esErrors = new Counter({
        name: 'search_es_errors_total',
        help: 'Elasticsearch errors',
        labelNames: ['error_type'] as const,
        registers: [register],
    });

    readonly syncEvents = new Counter({
        name: 'search_sync_events_total',
        help: 'Search sync consumer events',
        labelNames: ['event_type', 'status'] as const,
        registers: [register],
    });

    readonly dlqSize = new Counter({
        name: 'search_sync_dlq_size',
        help: 'Search sync DLQ message count',
        registers: [register],
    });

    readonly latencySeconds = new Histogram({
        name: 'search_latency_seconds',
        help: 'Search request latency',
        labelNames: ['endpoint', 'backend'] as const,
        buckets: [0.01, 0.05, 0.1, 0.5, 1, 5],
        registers: [register],
    });

    readonly syncLagSeconds = new Histogram({
        name: 'search_sync_lag_seconds',
        help: 'Time between DB commit and ES indexing',
        buckets: [0.5, 1, 2, 5, 10, 30],
        registers: [register],
    });

    // Daily cron refresh popular searches errors — Phase 15 alert khi count > 0
    // trong 24h window (cron fail liên tục → popular searches stale → UX kém).
    readonly popularRefreshErrors = new Counter({
        name: 'search_popular_refresh_errors_total',
        help: 'Popular searches daily cron refresh errors',
        labelNames: ['error_type'] as const,
        registers: [register],
    });
}
