import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { FLASH_SALE_ROUTING_KEYS } from '@modules/flash-sale/constants/flash-sale-events';
import { INVENTORY_ROUTING_KEYS } from '@modules/stock/constants/inventory-events';

import { FlashSaleCampaignRepository } from '../campaign/flash-sale-campaign.repository';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import { CampaignNotFoundException } from '../exceptions/flash-sale.exceptions';
import { FLASH_SALE_QUEUE, REDIS_CLEANUP_BATCH_SIZE } from '../flash-sale.constants';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';

// ============================================================================
// FlashSaleReconcileService — đối soát Redis ↔ DB cuối campaign.
//
// Redis là source of truth cho stock TRONG campaign. DB cập nhật mỗi order
// thành công nhưng có thể miss khi:
//   - Compensation INCRBY chạy nhưng DB tx đã commit
//   - Lua decrement nhưng DB transaction time-out
//
// Sau campaign kết thúc, reconcile:
//   0. Stop repeatable queue worker + snapshot stocks 1 lần (MGET)
//   1. Per-item: compute redisSold = allocated - redisRemaining từ snapshot
//   2. Fix DB FlashSaleItem.soldCount + Inventory.flashSaleSold theo Redis
//   3. Release unsold về totalStock (dùng cùng snapshot)
//   4. Cleanup Redis keys
//   5. Broadcast campaign_ended qua WS
// ============================================================================

export interface ReconciliationItemReport {
    skuId: string;
    allocatedStock: number;
    redisRemainingStock: number;
    redisSoldCount: number;
    dbSoldCount: number;
    discrepancy: number;
    action: 'MATCH' | 'CORRECTED';
}

export interface ReconciliationReport {
    campaignId: string;
    campaignName: string;
    items: ReconciliationItemReport[];
    totalDiscrepancies: number;
    reconciledAt: string;
}

@Injectable()
export class FlashSaleReconcileService {
    private readonly logger = new Logger(FlashSaleReconcileService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redisService: RedisService,
        private readonly repo: FlashSaleCampaignRepository,
        private readonly gateway: FlashSaleGateway,
        private readonly outbox: OutboxWriterService,
        @InjectQueue(FLASH_SALE_QUEUE) private readonly flashSaleQueue: Queue,
    ) {}

    /**
     * Đối soát Redis ↔ DB cho 1 campaign vừa kết thúc và đóng vòng đời nó.
     *
     * Được gọi từ 2 chỗ:
     *   1. {@link FlashSaleProcessor.handleEnd} — BullMQ delayed job fire tại endTime
     *   2. Admin manual trigger qua endpoint reconcile (debug case)
     *
     * Quy trình 6 bước:
     *   1. Per-item: so `redisSold = allocated - redisRemaining` với `dbSold = item.soldCount`.
     *      Discrepancy ≠ 0 → fix DB theo Redis (Redis là source-of-truth lúc campaign chạy).
     *   2. UPDATE `FlashSaleCampaign.status` → ENDED (nếu chưa).
     *   3. Hoàn `unsold = redisRemaining` về `Inventory.flashSaleStock`, clear `flashSaleReserved`
     *      → giữ invariant `flashSaleStock + flashSaleReserved + flashSaleSold = const`.
     *   4. Cleanup mọi Redis key thuộc campaign (SCAN + batch DEL 100 keys/lần).
     *   5. Remove repeatable BullMQ job xử lý queue.
     *   6. Broadcast `campaign_ended` qua Socket.IO room `campaign:{id}`.
     *
     * @param campaignId - UUID v7 của campaign cần đối soát
     * @returns ReconciliationReport — chi tiết per-item discrepancy + tổng kết
     * @throws {CampaignNotFoundException} nếu campaignId không tồn tại trong DB
     */
    async reconcile(campaignId: string): Promise<ReconciliationReport> {
        const campaign = await this.repo.findById(campaignId);
        if (!campaign) throw new CampaignNotFoundException(campaignId);

        this.logger.log(`Reconcile start campaign=${campaignId} (${campaign.items.length} items)`);

        const redis = this.redisService.getClient();
        const items: ReconciliationItemReport[] = [];
        let totalDiscrepancies = 0;

        // 0. Stop repeatable queue worker TRƯỚC khi snapshot.
        // Why: nếu worker còn chạy, có thể cấp checkout token cho user mới giữa
        // các bước đối soát → stock thay đổi → discrepancy/unsold tính sai.
        await this.stopQueueProcessing(campaignId).catch((err) =>
            this.logger.warn(`Stop queue worker failed: ${(err as Error).message}`),
        );

        // 0a. Snapshot stocks 1 lần qua MGET — dùng cho cả discrepancy check (step 1)
        // lẫn unsold release (step 3). Đảm bảo cả 2 bước đọc cùng 1 giá trị.
        const stockKeys = campaign.items.map((it) => FlashSaleRedisKeys.stock(campaignId, it.skuId));
        const stockSnapshot = stockKeys.length > 0 ? await redis.mget(...stockKeys) : ([] as (string | null)[]);
        const remainingBySkuId = new Map<string, number>();
        campaign.items.forEach((it, idx) => {
            const raw = stockSnapshot[idx];
            remainingBySkuId.set(it.skuId, raw !== null ? Number(raw) : 0);
        });

        // 0b. Phase 5.6 — load productId map cho mọi SKU. Dùng để emit
        // inventory.changed (step 1, 3) + flash_sale.campaign.ended (step 2).
        const allSkuIds = campaign.items.map((i) => i.skuId);
        const skus =
            allSkuIds.length > 0
                ? await this.prisma.productSku.findMany({
                      where: { id: { in: allSkuIds } },
                      select: { id: true, productId: true },
                  })
                : [];
        const productIdBySku = new Map(skus.map((s) => [s.id, s.productId]));
        const affectedProductIds = [...new Set(skus.map((s) => s.productId))];

        // 1. Per-item compare + correct DB (dùng snapshot).
        for (const item of campaign.items) {
            const remaining = remainingBySkuId.get(item.skuId) ?? 0;
            const redisSold = Math.max(0, item.allocatedStock - remaining);
            const dbSold = item.soldCount;
            const discrepancy = redisSold - dbSold;

            const report: ReconciliationItemReport = {
                skuId: item.skuId,
                allocatedStock: item.allocatedStock,
                redisRemainingStock: remaining,
                redisSoldCount: redisSold,
                dbSoldCount: dbSold,
                discrepancy,
                action: discrepancy === 0 ? 'MATCH' : 'CORRECTED',
            };

            if (discrepancy !== 0) {
                totalDiscrepancies++;
                this.logger.warn(
                    `Discrepancy SKU=${item.skuId} redisSold=${redisSold} dbSold=${dbSold} delta=${discrepancy}`,
                );
                await this.prisma.$transaction(async (tx) => {
                    await tx.flashSaleItem.update({
                        where: { id: item.id },
                        data: { soldCount: redisSold },
                    });
                    await tx.inventory.update({
                        where: { skuId: item.skuId },
                        data: { flashSaleSold: { increment: discrepancy } },
                    });
                    // Phase 5.6 — emit inventory.changed cho product-view (snapshot
                    // flashSaleSold thay đổi → totalAvailable cần refresh).
                    const productId = productIdBySku.get(item.skuId);
                    if (productId) {
                        await this.outbox.writeEvent(tx, {
                            aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                            aggregateId: item.skuId,
                            eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                            payload: { skuId: item.skuId, productId },
                        });
                    }
                });
            }

            items.push(report);
        }

        // 2. Update campaign status nếu chưa ENDED + emit flash_sale.campaign.ended.
        // Phase 5.6 — wrap tx để outbox event atomic với status flip. Nếu đã ENDED
        // sẵn (idempotent retry) thì vẫn emit để consumer biết — at-least-once OK
        // vì product-view consumer dedup qua ProcessedEvent.
        if (campaign.status !== FlashSaleCampaignStatus.ENDED) {
            await this.prisma.$transaction(async (tx) => {
                await tx.flashSaleCampaign.update({
                    where: { id: campaignId },
                    data: { status: FlashSaleCampaignStatus.ENDED },
                });
                await this.outbox.writeEvent(tx, {
                    aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN,
                    aggregateId: campaignId,
                    eventType: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ENDED,
                    payload: { campaignId, affectedProductIds },
                });
            });
        }

        // 3. Release unsold — clear flashSaleReserved + hoàn về flashSaleStock budget.
        // Dùng snapshot từ step 0a (đã stop worker) để đảm bảo cùng giá trị với step 1.
        //
        // Invariant per SKU: flashSaleStock + flashSaleReserved + flashSaleSold = const.
        //   addItems:    stock -= A, reserved += A
        //   each sale:   reserved -= q, sold += q
        //   end state:   reserved = unsold, stock = budget - allocated
        //   reconcile:   stock += unsold, reserved -= unsold (= 0)
        //
        // Phase 5.6 — wrap mỗi update trong tx để outbox emit atomic. Failure case:
        // crash giữa update + emit → row stuck, không có event publish. tx này
        // đảm bảo cả 2 cùng commit hoặc cùng rollback.
        for (const item of campaign.items) {
            const unsold = remainingBySkuId.get(item.skuId) ?? 0;
            if (unsold <= 0) continue;

            await this.prisma.$transaction(async (tx) => {
                await tx.inventory.update({
                    where: { skuId: item.skuId },
                    data: {
                        flashSaleStock: { increment: unsold },
                        flashSaleReserved: { decrement: unsold },
                    },
                });
                const productId = productIdBySku.get(item.skuId);
                if (productId) {
                    await this.outbox.writeEvent(tx, {
                        aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                        aggregateId: item.skuId,
                        eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                        payload: { skuId: item.skuId, productId },
                    });
                }
            });
        }

        // 4. Cleanup Redis keys (batch DEL).
        await this.archiveRedisKeys(
            campaignId,
            campaign.items.map((i) => i.skuId),
        );

        // 5. Broadcast (worker đã stop ở step 0).
        this.gateway.broadcastCampaignEnded(campaignId);

        const report: ReconciliationReport = {
            campaignId,
            campaignName: campaign.name,
            items,
            totalDiscrepancies,
            reconciledAt: new Date().toISOString(),
        };

        this.logger.log(`Reconcile done campaign=${campaignId} discrepancies=${totalDiscrepancies}/${items.length}`);

        return report;
    }

    /**
     * Xoá toàn bộ Redis key thuộc 1 campaign sau khi reconcile xong.
     *
     * Tại sao chia làm 2 nguồn key:
     *   - "Known keys": campaign meta + queue + 1 stock key per SKU — biết trước, build trực tiếp.
     *   - "Dynamic keys": user_limit + checkout token chứa userId không biết trước
     *     → SCAN với pattern `flash:*:{cid}*`.
     *
     * Tại sao SCAN thay vì KEYS: KEYS blocking, có thể block Redis 100ms+ với 1M keys.
     * SCAN cursor-based, non-blocking, lấy từng batch 200 keys.
     *
     * Tại sao DEL theo batch 100 keys: 1 DEL với 1000+ keys cũng blocking.
     *
     * @param campaignId - UUID campaign
     * @param skuIds - List SKU đã add vào campaign (để build stock keys)
     */
    private async archiveRedisKeys(campaignId: string, skuIds: string[]): Promise<void> {
        const redis = this.redisService.getClient();
        const knownKeys: string[] = [
            FlashSaleRedisKeys.campaign(campaignId),
            FlashSaleRedisKeys.queue(campaignId),
            ...skuIds.map((sku) => FlashSaleRedisKeys.stock(campaignId, sku)),
        ];

        // SCAN cleanup pattern cho user_limit + checkout (chứa userId động).
        const pattern = FlashSaleRedisKeys.cleanupPattern(campaignId);
        let cursor = '0';
        do {
            const [next, found] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
            cursor = next;
            if (found.length > 0) knownKeys.push(...found);
        } while (cursor !== '0');

        // Dedup + batch DEL.
        const unique = Array.from(new Set(knownKeys));
        for (let i = 0; i < unique.length; i += REDIS_CLEANUP_BATCH_SIZE) {
            const chunk = unique.slice(i, i + REDIS_CLEANUP_BATCH_SIZE);
            if (chunk.length > 0) await redis.del(...chunk);
        }
        this.logger.log(`Redis keys archived: ${unique.length} keys cho campaign=${campaignId}`);
    }

    private async stopQueueProcessing(campaignId: string): Promise<void> {
        // removeJobScheduler() (BullMQ v5.7+) — idempotent counterpart của upsertJobScheduler.
        // Trả về `false` nếu scheduler không tồn tại — không throw.
        const schedulerId = `queue-process-${campaignId}`;
        const removed = await this.flashSaleQueue.removeJobScheduler(schedulerId);
        if (removed) {
            this.logger.debug(`Removed job scheduler ${schedulerId}`);
        }
    }
}
