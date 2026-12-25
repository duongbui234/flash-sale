import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RedisService } from '@core/cache/redis.service';
import { isWorkerOff } from 'src/common/workers-off';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { FlashSaleRedisKeys } from './helpers/flash-sale-redis-keys';
import { FlashSaleMetrics } from './flash-sale.metrics';

interface CampaignMeta {
    id: string;
    status: FlashSaleCampaignStatus;
    items: Array<{ skuId: string }>;
}

/**
 * Phase 15 — Periodically emit flash sale gauges (stock + queue depth).
 *
 * Runs every 30s. Scans Redis for active campaign metadata, reads remaining
 * stock + queue length, emits Prometheus gauges.
 *
 * Safe to fail silently — gauges are best-effort observability, not business
 * logic. Stale gauge values are acceptable (next tick refreshes).
 */
@Injectable()
export class FlashSaleMetricsScheduler {
    private readonly logger = new Logger(FlashSaleMetricsScheduler.name);

    constructor(
        private readonly redis: RedisService,
        private readonly metrics: FlashSaleMetrics,
    ) {}

    @Cron(CronExpression.EVERY_30_SECONDS)
    async emit(): Promise<void> {
        if (isWorkerOff('flash-sale-metrics')) return;

        const client = this.redis.getClient();
        try {
            // SCAN for all active campaign keys: flash:campaign:{uuid}
            const campaignKeys: string[] = [];
            let cursor = '0';
            do {
                const [nextCursor, batch] = await client.scan(cursor, 'MATCH', 'flash:campaign:*', 'COUNT', 100);
                cursor = nextCursor;
                campaignKeys.push(...batch);
            } while (cursor !== '0');

            for (const key of campaignKeys) {
                const raw = await client.get(key);
                if (!raw) continue;
                const meta = JSON.parse(raw) as CampaignMeta;
                if (meta.status !== FlashSaleCampaignStatus.ACTIVE) continue;

                // Queue depth — ZCARD on virtual queue
                const queueLen = await client.zcard(FlashSaleRedisKeys.queue(meta.id));
                this.metrics.queueDepth.set({ campaign_id: meta.id }, queueLen);

                // Stock per SKU — GET each stock key
                for (const item of meta.items) {
                    const stockRaw = await client.get(FlashSaleRedisKeys.stock(meta.id, item.skuId));
                    if (stockRaw !== null) {
                        this.metrics.stockRemaining.set({ campaign_id: meta.id, sku_id: item.skuId }, Number(stockRaw));
                    }
                }
            }
        } catch (err) {
            // Best-effort — log + skip this tick
            this.logger.warn(`Failed to emit flash sale metrics: ${String(err)}`);
        }
    }
}
