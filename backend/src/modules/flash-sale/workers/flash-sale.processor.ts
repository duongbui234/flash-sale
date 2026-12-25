import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { FLASH_SALE_ROUTING_KEYS } from '@modules/flash-sale/constants/flash-sale-events';

import { FlashSaleCampaignRepository } from '../campaign/flash-sale-campaign.repository';
import { FlashSaleQueueService } from '../queue/flash-sale-queue.service';
import { FlashSaleReconcileService } from './flash-sale-reconcile.service';
import { FLASH_SALE_JOB, FLASH_SALE_QUEUE, REDIS_KEY_BUFFER_SECONDS } from '../flash-sale.constants';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';
import { isFlashSaleCampaignTerminal } from '../helpers/flash-sale-state-machine';

// ============================================================================
// FlashSaleProcessor — single BullMQ worker cho mọi job thuộc FLASH_SALE_QUEUE.
//
// Job names:
//   - prewarm-campaign     (delayed)        T-5min trước startTime
//   - activate-campaign    (delayed)        đúng startTime
//   - end-campaign         (delayed)        đúng endTime
//   - process-queue-batch  (repeatable)     mỗi queueIntervalMs
//
// Mỗi handler PHẢI idempotent: status check trước khi action — tránh sự cố BullMQ
// retry hoặc admin re-schedule.
// ============================================================================

interface JobData {
    campaignId: string;
}

@Processor(FLASH_SALE_QUEUE)
export class FlashSaleProcessor extends WorkerHost {
    private readonly logger = new Logger(FlashSaleProcessor.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redisService: RedisService,
        private readonly repo: FlashSaleCampaignRepository,
        private readonly queueService: FlashSaleQueueService,
        private readonly reconcileService: FlashSaleReconcileService,
        private readonly outbox: OutboxWriterService,
        @InjectQueue(FLASH_SALE_QUEUE) private readonly flashSaleQueue: Queue,
    ) {
        super();
    }

    /**
     * BullMQ entry point — gọi mỗi khi worker pick được 1 job từ queue `flash-sale`.
     *
     * Switch theo `job.name` để dispatch tới handler tương ứng. NestJS BullMQ pattern
     * dùng 1 class WorkerHost cho 1 queue, switch logic ở đây.
     *
     * @param job - BullMQ Job với `data.campaignId` (UUID)
     * @returns Tuỳ handler — `{ ok }`, `{ skipped, reason }`, hoặc ReconciliationReport
     */
    async process(job: Job<JobData>): Promise<unknown> {
        switch (job.name) {
            case FLASH_SALE_JOB.PRE_WARM:
                return this.handlePreWarm(job);
            case FLASH_SALE_JOB.ACTIVATE:
                return this.handleActivate(job);
            case FLASH_SALE_JOB.END:
                return this.handleEnd(job);
            case FLASH_SALE_JOB.PROCESS_QUEUE:
                return this.handleProcessQueueBatch(job);
            default:
                this.logger.warn(`Unknown job name: ${job.name}`);
                return { skipped: true, reason: 'unknown_job_name' };
        }
    }

    // ── PRE-WARM ──────────────────────────────────────────────────────

    /**
     * Handle job `prewarm-campaign` — fire tại `startTime - 5min`.
     *
     * Mục đích: nạp toàn bộ stock + meta vào Redis TRƯỚC khi user đổ vào lúc T0.
     * Sau bước này, mọi read về stock không đụng DB nữa — Redis serve toàn bộ traffic.
     *
     * Idempotent guard: chỉ chạy nếu DB status = SCHEDULED. Nếu BullMQ retry sau khi đã
     * pre-warm xong → status đã PRE_WARMING → skip, tránh ghi đè data đã có.
     *
     * Đổi status có điều kiện rồi mới ghi Redis, cùng 1 tx: admin huỷ xen giữa lúc đọc và lúc ghi
     * thì 0 dòng → skip, không để lại key nào; Redis lỗi thì status rollback, BullMQ retry được.
     *
     * Pipeline 1 round-trip: SET tất cả stock keys + EXPIRE + SET meta + EXPIRE.
     * Với 50 items = 102 lệnh trong 1 RTT (~0.5ms).
     *
     * @param job - BullMQ Job, data = { campaignId }
     * @returns `{ ok: true }` thành công, `{ skipped: true }` nếu guard fail
     */
    private async handlePreWarm(job: Job<JobData>) {
        const { campaignId } = job.data;
        const campaign = await this.repo.findById(campaignId);
        if (!campaign) {
            this.logger.error(`Pre-warm: campaign ${campaignId} not found`);
            return { skipped: true };
        }
        if (campaign.status !== FlashSaleCampaignStatus.SCHEDULED) {
            this.logger.warn(`Pre-warm: campaign ${campaignId} status=${campaign.status} (expected SCHEDULED) → skip`);
            return { skipped: true };
        }

        const ttlSeconds = Math.ceil((campaign.endTime.getTime() - Date.now()) / 1000 + REDIS_KEY_BUFFER_SECONDS);

        const meta = {
            id: campaign.id,
            name: campaign.name,
            slug: campaign.slug,
            startTime: campaign.startTime.toISOString(),
            endTime: campaign.endTime.toISOString(),
            status: FlashSaleCampaignStatus.PRE_WARMING,
            maxUserPerSku: campaign.maxUserPerSku,
            queueBatchSize: campaign.queueBatchSize,
            queueIntervalMs: campaign.queueIntervalMs,
            items: campaign.items.map((it) => ({
                skuId: it.skuId,
                flashSalePrice: it.flashSalePrice.toString(),
                allocatedStock: it.allocatedStock,
            })),
        };
        const preWarmed = await this.prisma.$transaction(async (tx) => {
            const { count } = await tx.flashSaleCampaign.updateMany({
                where: { id: campaignId, status: FlashSaleCampaignStatus.SCHEDULED },
                data: { status: FlashSaleCampaignStatus.PRE_WARMING },
            });
            if (count === 0) return false;

            // Pipeline SET stock cho mỗi item + SET metadata.
            const pipeline = this.redisService.getClient().pipeline();
            for (const item of campaign.items) {
                const key = FlashSaleRedisKeys.stock(campaignId, item.skuId);
                pipeline.set(key, item.allocatedStock);
                pipeline.expire(key, ttlSeconds);
            }
            const metaKey = FlashSaleRedisKeys.campaign(campaignId);
            pipeline.set(metaKey, JSON.stringify(meta));
            pipeline.expire(metaKey, ttlSeconds);
            // exec() không ném khi từng lệnh lỗi, phải tự soát: thiếu key thì campaign mở mà không bán được.
            const results = await pipeline.exec();
            const failed = results?.find(([err]) => err);
            if (failed) throw failed[0]!;
            return true;
        });
        if (!preWarmed) {
            this.logger.warn(`Pre-warm: campaign ${campaignId} đổi trạng thái giữa chừng → skip`);
            return { skipped: true };
        }

        this.logger.log(`Pre-warmed campaign ${campaignId} (${campaign.items.length} items, ttl=${ttlSeconds}s)`);
        return { ok: true };
    }

    // ── ACTIVATE ──────────────────────────────────────────────────────

    /**
     * Handle job `activate-campaign` — fire tại `startTime` đúng giây.
     *
     * 3 việc cần làm:
     *   1. UPDATE DB status PRE_WARMING → ACTIVE.
     *   2. UPDATE meta JSON trong Redis với status mới (giữ TTL hiện tại).
     *   3. ⭐ Add **repeatable BullMQ job** `process-queue-batch` chạy mỗi
     *      `queueIntervalMs` ms — đây là cơ chế "controlled release" cho virtual queue.
     *
     * Idempotent guard: status === PRE_WARMING. Nếu retry sau khi đã ACTIVE → skip,
     * tránh add 2 repeatable jobs cùng campaign.
     *
     * @param job - BullMQ Job, data = { campaignId }
     */
    private async handleActivate(job: Job<JobData>) {
        const { campaignId } = job.data;
        const campaign = await this.repo.findById(campaignId);
        if (!campaign) return { skipped: true };
        if (campaign.status !== FlashSaleCampaignStatus.PRE_WARMING) {
            this.logger.warn(`Activate: campaign ${campaignId} status=${campaign.status} → skip`);
            return { skipped: true };
        }

        // 1. DB status → ACTIVE + emit flash_sale.campaign.activated atomic.
        // Phase 5.6 — affectedProductIds dùng cho product-view consumer rebuild
        // các snapshot có SKU thuộc campaign này (flag isFlashSale + flashSalePrice).
        // Ghi có điều kiện: status đổi xen giữa lúc đọc và lúc ghi thì không mở bán, không emit.
        const activated = await this.prisma.$transaction(async (tx) => {
            const { count } = await tx.flashSaleCampaign.updateMany({
                where: { id: campaignId, status: FlashSaleCampaignStatus.PRE_WARMING },
                data: { status: FlashSaleCampaignStatus.ACTIVE },
            });
            if (count === 0) return false;

            // Lookup distinct productIds qua SKUs trong campaign.
            const skus = await tx.productSku.findMany({
                where: { id: { in: campaign.items.map((i) => i.skuId) } },
                select: { productId: true },
            });
            const productIds = [...new Set(skus.map((s) => s.productId))];

            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN,
                aggregateId: campaignId,
                eventType: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ACTIVATED,
                payload: { campaignId, affectedProductIds: productIds },
            });

            return true;
        });
        if (!activated) {
            this.logger.warn(`Activate: campaign ${campaignId} đổi trạng thái giữa chừng → skip`);
            return { skipped: true };
        }

        // 2. Update meta status trong Redis.
        // TTL phải giữ — reconcile dựa vào TTL như safety net (xem plan §2.4.2).
        // Nếu TTL hiện tại đã mất (-1) hoặc key không có (-2) → recompute từ endTime + buffer 3h.
        const redis = this.redisService.getClient();
        const metaKey = FlashSaleRedisKeys.campaign(campaignId);
        const raw = await redis.get(metaKey);
        if (raw) {
            const meta = JSON.parse(raw) as { status: string };
            meta.status = FlashSaleCampaignStatus.ACTIVE;
            const ttl = await redis.ttl(metaKey);
            const safeTtl =
                ttl > 0 ? ttl : Math.max(60, Math.ceil((campaign.endTime.getTime() - Date.now()) / 1000) + 3 * 3600);
            if (ttl <= 0) {
                this.logger.warn(
                    `handleActivate: meta TTL lost (ttl=${ttl}) for campaign ${campaignId} — re-applying ${safeTtl}s`,
                );
            }
            await redis.set(metaKey, JSON.stringify(meta), 'EX', safeTtl);
        }

        // 3. Upsert job scheduler xử lý queue batch.
        // upsertJobScheduler() (BullMQ v5.7+) idempotent — gọi lại với cùng schedulerId
        // sẽ replace, không tạo duplicate scheduler entry như API `add({jobId, repeat})` cũ.
        await this.flashSaleQueue.upsertJobScheduler(
            `queue-process-${campaignId}`,
            { every: campaign.queueIntervalMs },
            {
                name: FLASH_SALE_JOB.PROCESS_QUEUE,
                data: { campaignId },
                opts: {
                    removeOnComplete: true,
                    removeOnFail: 10,
                },
            },
        );

        this.logger.log(`Campaign ${campaignId} ACTIVE — repeatable queue worker started`);
        return { ok: true };
    }

    // ── END ───────────────────────────────────────────────────────────

    /**
     * Handle job `end-campaign` — fire tại `endTime` đúng giây.
     *
     * Delegate toàn bộ logic cho {@link FlashSaleReconcileService.reconcile}.
     * Reconcile tự lo: so Redis vs DB, fix discrepancy, hoàn unsold, cleanup keys, broadcast.
     *
     * Guard: status cuối → skip. ENDED là chạy lại do retry; CANCELLED là job còn sót sau khi huỷ
     * (gỡ job chỉ best-effort), kho đã trả lúc huỷ rồi.
     *
     * @param job - BullMQ Job, data = { campaignId }
     * @returns `ReconciliationReport` hoặc `{ skipped: true }`
     */
    private async handleEnd(job: Job<JobData>) {
        const { campaignId } = job.data;
        const campaign = await this.repo.findById(campaignId);
        if (!campaign) return { skipped: true };
        if (isFlashSaleCampaignTerminal(campaign.status)) {
            this.logger.debug(`End: campaign ${campaignId} đã ${campaign.status} → skip`);
            return { skipped: true };
        }

        // Delegate full reconciliation — status sẽ chuyển sang ENDED ở đây.
        const report = await this.reconcileService.reconcile(campaignId);
        return report;
    }

    // ── PROCESS QUEUE BATCH (repeatable) ──────────────────────────────

    /**
     * Handle repeatable job `process-queue-batch` — fire mỗi `queueIntervalMs` (default 5s).
     *
     * BullMQ tự động re-enqueue job mới sau mỗi tick. Khi campaign end, reconcile gọi
     * `removeRepeatableByKey` để dừng cycle này.
     *
     * Delegate cho {@link FlashSaleQueueService.processBatch} — đó là nơi ZPOPMIN +
     * SETEX checkout token + WS push.
     *
     * @param job - BullMQ repeatable Job
     * @returns `{ popped: số user vừa được pop }`
     */
    private async handleProcessQueueBatch(job: Job<JobData>) {
        const { campaignId } = job.data;
        const popped = await this.queueService.processBatch(campaignId);
        return { popped };
    }
}
