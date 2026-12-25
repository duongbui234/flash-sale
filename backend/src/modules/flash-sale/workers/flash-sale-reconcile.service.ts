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

import { FlashSaleCampaignRepository, type CampaignWithItems } from '../campaign/flash-sale-campaign.repository';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import { CampaignNotFoundException } from '../exceptions/flash-sale.exceptions';
import { FLASH_SALE_QUEUE, REDIS_CLEANUP_BATCH_SIZE } from '../flash-sale.constants';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';
import { FlashSaleInventorySyncService } from '../order/flash-sale-inventory-sync.service';

// ============================================================================
// FlashSaleReconcileService — đối soát Redis ↔ DB cuối campaign.
//
// Nguồn sự thật cho "đã bán" là ĐƠN THẬT trong DB (đơn flash sale chưa hủy).
// Redis trừ kho trước, tạo đơn sau → có thể lệch khi:
//   - Pod chết giữa Lua và DB tx (compensate không kịp chạy): Redis trừ mà không có đơn
//   - Đơn bị hủy nhưng event order.cancelled chưa tới consumer
//
// Sau campaign kết thúc, reconcile:
//   0. Stop repeatable queue worker + snapshot stocks 1 lần (MGET) — chỉ để báo lệch
//   1–3. Một tx giữ khóa campaign: khớp bộ đếm theo đơn thật, nhả phần chưa bán
//        về flashSaleStock, đổi status → ENDED
//   4. Cleanup Redis keys
//   5. Broadcast campaign_ended qua WS
// ============================================================================

export interface ReconciliationItemReport {
    skuId: string;
    allocatedStock: number;
    redisRemainingStock: number;
    redisSoldCount: number;
    /** soldCount trước khi đối soát (bộ đếm DB). */
    dbSoldCount: number;
    /** Số đã bán theo đơn thật (đơn flash sale chưa hủy) — nguồn sự thật. */
    orderSoldCount: number;
    /** redisSold - orderSold: > 0 nghĩa là Redis trừ mà không có đơn ("bán ma"). */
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
        private readonly inventorySync: FlashSaleInventorySyncService,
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
     *   1. Per-item: khớp `soldCount` + `flashSaleSold` với số đơn thật (đơn flash sale chưa hủy).
     *      Báo lệch khi `redisSold = allocated - redisRemaining` khác số đơn thật.
     *   2. Hoàn `unsold = allocated - đơn thật` về `Inventory.flashSaleStock`, trừ `flashSaleReserved`
     *      → giữ invariant `flashSaleStock + flashSaleReserved + flashSaleSold = const`.
     *   3. UPDATE `FlashSaleCampaign.status` → ENDED (nếu chưa).
     *   Bước 1–3 cùng 1 tx giữ khóa campaign; chạy lại khi đã ENDED thì không nhả kho lần 2.
     *   DRAFT (job kết thúc mồ côi) và CANCELLED (đã trả hết kho lúc huỷ): không làm gì, report rỗng.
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

        // Từ SCHEDULED trở đi items không đổi nữa, nên danh sách vừa đọc dùng được tới cuối. DRAFT thì
        // admin còn sửa được: nhả kho theo danh sách đọc ngoài khoá là trả hai lần.
        if (
            campaign.status === FlashSaleCampaignStatus.DRAFT ||
            campaign.status === FlashSaleCampaignStatus.CANCELLED
        ) {
            return this.skipReconcile(campaign);
        }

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

        // 1–3 trong MỘT transaction, giữ khóa dòng campaign (FOR UPDATE):
        //   1. Khớp soldCount/flashSaleSold với ĐƠN THẬT trong DB (đơn flash sale chưa hủy).
        //      Redis chỉ dùng để báo lệch: Redis trừ mà không có đơn (pod chết giữa Lua và
        //      tx DB) là "bán ma" — không được ghi thành đã bán.
        //   2. Nhả phần chưa bán (allocated - đơn thật) về ngân sách flashSaleStock.
        //   3. Đổi status → ENDED + emit flash_sale.campaign.ended.
        // Consumer order.cancelled khóa cùng dòng (FOR SHARE) nên chạy trước hẳn (trả về
        // flashSaleReserved, bước 2 nhả tiếp) hoặc sau hẳn (thấy ENDED, trả thẳng về ngân sách).
        //
        // Invariant per SKU: flashSaleStock + flashSaleReserved + flashSaleSold = const.
        //   addItems:    stock -= A, reserved += A
        //   each sale:   reserved -= q, sold += q
        //   reconcile:   sold = đơn thật, stock += (A - đơn thật), reserved -= (A - đơn thật)
        const reconciled = await this.prisma.$transaction(
            async (tx) => {
                const lockedStatus = await this.inventorySync.lockCampaignStatus(tx, campaignId, 'update');
                if (lockedStatus === FlashSaleCampaignStatus.CANCELLED) return false; // huỷ xen giữa
                // Đối soát chạy lại (admin trigger) sau khi đã ENDED: chỉ sửa bộ đếm, không nhả kho lần 2.
                const alreadyEnded = lockedStatus === FlashSaleCampaignStatus.ENDED;

                for (const item of campaign.items) {
                    const remaining = remainingBySkuId.get(item.skuId) ?? 0;
                    const redisSold = Math.max(0, item.allocatedStock - remaining);
                    const { soldBefore, soldAfter } = await this.inventorySync.syncItemWithOrders(tx, {
                        campaignId,
                        skuId: item.skuId,
                        returnTo: alreadyEnded ? 'budget' : 'campaign',
                    });
                    const discrepancy = redisSold - soldAfter;
                    const corrected = discrepancy !== 0 || soldBefore !== soldAfter;

                    items.push({
                        skuId: item.skuId,
                        allocatedStock: item.allocatedStock,
                        redisRemainingStock: remaining,
                        redisSoldCount: redisSold,
                        dbSoldCount: soldBefore,
                        orderSoldCount: soldAfter,
                        discrepancy,
                        action: corrected ? 'CORRECTED' : 'MATCH',
                    });
                    if (corrected) {
                        totalDiscrepancies++;
                        this.logger.warn(
                            `Discrepancy SKU=${item.skuId} redisSold=${redisSold} counterSold=${soldBefore} orderSold=${soldAfter}`,
                        );
                    }

                    const unsold = item.allocatedStock - soldAfter;
                    if (alreadyEnded || unsold <= 0) continue;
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
                }

                // Nếu đã ENDED sẵn (retry) thì vẫn emit để consumer biết — at-least-once OK
                // vì product-view consumer dedup qua ProcessedEvent.
                if (!alreadyEnded) {
                    await tx.flashSaleCampaign.update({
                        where: { id: campaignId },
                        data: { status: FlashSaleCampaignStatus.ENDED },
                    });
                }
                await this.outbox.writeEvent(tx, {
                    aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN,
                    aggregateId: campaignId,
                    eventType: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ENDED,
                    payload: { campaignId, affectedProductIds },
                });
                return true;
            },
            { timeout: 30_000 },
        );

        if (!reconciled) return this.skipReconcile(campaign);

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

    /** Campaign không có gì để đối soát: không ghi DB, không chạm Redis, không broadcast. */
    private skipReconcile(campaign: CampaignWithItems): ReconciliationReport {
        this.logger.warn(`Reconcile skip: campaign ${campaign.id} chưa bán hoặc đã huỷ`);
        return {
            campaignId: campaign.id,
            campaignName: campaign.name,
            items: [],
            totalDiscrepancies: 0,
            reconciledAt: new Date().toISOString(),
        };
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
     * Meta xoá TRƯỚC khi SCAN: Lua mua hàng thấy meta mất là từ chối, nên không lượt mua nào tạo
     * thêm user_limit (key không có TTL) sau khi SCAN đã đi qua.
     *
     * @param campaignId - UUID campaign
     * @param skuIds - List SKU đã add vào campaign (để build stock keys)
     */
    private async archiveRedisKeys(campaignId: string, skuIds: string[]): Promise<void> {
        const redis = this.redisService.getClient();
        await redis.del(FlashSaleRedisKeys.campaign(campaignId));
        const knownKeys: string[] = [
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
