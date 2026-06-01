import { Injectable } from '@nestjs/common';
import { Counter, register } from 'prom-client';

@Injectable()
export class FeatureFlagsMetrics {
    /** Evaluations broken down by flag + decision (allow|deny). */
    readonly evaluations = new Counter({
        name: 'feature_flag_evaluations_total',
        help: 'Total feature flag evaluations',
        labelNames: ['flag', 'decision'] as const,
        registers: [register],
    });

    /** Cache hits by layer (l1 = memory, l2 = redis, pg = repo fallback). */
    readonly cacheHits = new Counter({
        name: 'feature_flag_cache_hits_total',
        help: 'Feature flag cache hits by layer',
        labelNames: ['layer'] as const,
        registers: [register],
    });

    /** Invalidations broadcast via Pub/Sub. */
    readonly invalidations = new Counter({
        name: 'feature_flag_invalidations_total',
        help: 'Feature flag cache invalidations broadcast',
        labelNames: ['flag', 'reason'] as const,
        registers: [register],
    });

    /** Errors during evaluation (Redis/PG unavailable). */
    readonly evalErrors = new Counter({
        name: 'feature_flag_eval_errors_total',
        help: 'Feature flag evaluation errors',
        labelNames: ['source'] as const,
        registers: [register],
    });

    /** Kill switch toggles — critical audit signal. */
    readonly killSwitchToggles = new Counter({
        name: 'feature_flag_kill_switch_toggles_total',
        help: 'Kill switch flag toggle events',
        labelNames: ['flag', 'new_state'] as const,
        registers: [register],
    });
}
