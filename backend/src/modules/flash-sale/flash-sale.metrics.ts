import { Injectable } from '@nestjs/common';
import { Gauge, register } from 'prom-client';

/**
 * Phase 15 — Domain gauges for flash sale.
 *
 * Emitted periodically by FlashSaleMetricsScheduler (cron tick reads Redis state).
 */
@Injectable()
export class FlashSaleMetrics {
    /** Remaining flash sale stock per (campaign, sku). */
    readonly stockRemaining = new Gauge({
        name: 'flash_sale_stock_remaining',
        help: 'Remaining flash sale stock per campaign and SKU',
        labelNames: ['campaign_id', 'sku_id'] as const,
        registers: [register],
    });

    /** Virtual queue depth (users waiting) per campaign. */
    readonly queueDepth = new Gauge({
        name: 'flash_sale_queue_depth',
        help: 'Flash sale virtual queue depth per campaign',
        labelNames: ['campaign_id'] as const,
        registers: [register],
    });
}
