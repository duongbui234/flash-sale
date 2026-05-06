import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';

import {
    CampaignNotActiveException,
    CampaignNotFoundException,
    CampaignTimeBoundException,
} from '../exceptions/flash-sale.exceptions';
import { CHECKOUT_TOKEN_TTL_SECONDS } from '../flash-sale.constants';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';

// ============================================================================
// FlashSaleQueueService — virtual queue: join + position + processBatch.
//
// Tất cả ops đọc/ghi đều qua Redis — campaign metadata + queue (ZSET) cùng nằm
// trong Redis sau pre-warm. DB chỉ là backup cho reconciliation.
//
// processBatch() được gọi bởi BullMQ repeatable worker (mỗi queueIntervalMs).
// Pop atomic ZPOPMIN, SETEX checkout token, push WS notification.
// ============================================================================

interface CampaignMeta {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    status: FlashSaleCampaignStatus;
    maxUserPerSku: number;
    queueBatchSize: number;
    queueIntervalMs: number;
    items: Array<{ skuId: string; flashSalePrice: string; allocatedStock: number }>;
}

@Injectable()
export class FlashSaleQueueService {
    private readonly logger = new Logger(FlashSaleQueueService.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly gateway: FlashSaleGateway,
    ) {}

    /**
     * Đọc + parse campaign metadata từ Redis key `flash:campaign:{cid}`.
     *
     * Chỉ hoạt động sau khi pre-warm chạy (status PRE_WARMING/ACTIVE/ENDED).
     * Nếu campaign chưa pre-warm hoặc đã cleanup → throw {@link CampaignNotFoundException}.
     *
     * @param campaignId - UUID campaign
     * @returns CampaignMeta đã parse (status, startTime/endTime ISO string, items)
     * @throws {CampaignNotFoundException} nếu key không tồn tại
     */
    private async readMeta(campaignId: string): Promise<CampaignMeta> {
        const raw = await this.redisService.getClient().get(FlashSaleRedisKeys.campaign(campaignId));
        if (!raw) throw new CampaignNotFoundException(campaignId);
        return JSON.parse(raw) as CampaignMeta;
    }

    /**
     * Buyer join virtual queue cho 1 campaign — idempotent.
     *
     * Cốt lõi: `ZADD NX timestamp userId` vào Redis Sorted Set:
     *   - `NX` = chỉ thêm nếu member chưa tồn tại → 1 user = 1 vị trí (anti-bot căn bản).
     *   - `score = Date.now()` → FIFO ordering tự nhiên (ai vào trước, score nhỏ hơn).
     *
     * Sau ZADD, dùng `ZRANK` để biết user đang đứng thứ mấy (0-indexed → +1).
     * Edge case: giữa ZADD và ZRANK, worker có thể vừa pop user này ra (khả năng cực thấp,
     * chỉ xảy ra khi user đứng top batch và worker tick đúng lúc) → throw lỗi rõ ràng để
     * FE retry hoặc kiểm WS notification.
     *
     * @param campaignId - UUID campaign (phải ACTIVE và trong khung giờ)
     * @param userId - User join queue (extract từ JWT)
     * @returns `{ position: 1-indexed rank, estimatedWaitSeconds: ước lượng theo batchSize/intervalMs }`
     * @throws {CampaignNotFoundException} campaign chưa pre-warm
     * @throws {CampaignNotActiveException} status ≠ ACTIVE
     * @throws {CampaignTimeBoundException} ngoài [startTime, endTime)
     * @throws {BadRequestException} edge case race ZADD/ZRANK
     */
    async joinQueue(campaignId: string, userId: string): Promise<{ position: number; estimatedWaitSeconds: number }> {
        const meta = await this.readMeta(campaignId);

        if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
            throw new CampaignNotActiveException(meta.status);
        }
        const now = Date.now();
        if (now < new Date(meta.startTime).getTime()) {
            throw new CampaignTimeBoundException('BEFORE_START');
        }
        if (now >= new Date(meta.endTime).getTime()) {
            throw new CampaignTimeBoundException('AFTER_END');
        }

        const redis = this.redisService.getClient();
        const queueKey = FlashSaleRedisKeys.queue(campaignId);

        // ZADD NX — chỉ thêm nếu chưa có. Trả 1 nếu insert, 0 nếu đã tồn tại.
        await redis.zadd(queueKey, 'NX', now, userId);

        const rank = await redis.zrank(queueKey, userId);
        if (rank === null) {
            // Edge case: user vừa bị pop xen giữa ZADD và ZRANK.
            throw new BadRequestException({
                code: 'FLASH_SALE_QUEUE_RACE',
                message: 'Bạn đã được gọi vào checkout. Vui lòng kiểm tra thông báo.',
            });
        }

        const position = rank + 1;
        const estimatedWaitSeconds = this.estimateWait(position, meta.queueBatchSize, meta.queueIntervalMs);

        return { position, estimatedWaitSeconds };
    }

    /**
     * Trả trạng thái hiện tại của user trong queue — dùng cho FE polling fallback.
     *
     * Phục vụ 2 case:
     *   1. WS chưa connect (network chậm) — FE polling endpoint này mỗi 2s.
     *   2. User refresh page — không nhớ vị trí cũ, hỏi lại server.
     *
     * Logic 3-way:
     *   - `ZRANK` ≠ null → user vẫn trong queue → trả `IN_QUEUE` + position.
     *   - ZRANK null + checkout token tồn tại → user đã được pop, đang được phép checkout.
     *   - Cả 2 đều không → user chưa join hoặc đã hết lượt (token expired).
     *
     * @param campaignId - UUID campaign
     * @param userId - User check vị trí
     * @returns Discriminated union 3 status — FE pattern match để render UI tương ứng
     */
    async getPosition(
        campaignId: string,
        userId: string,
    ): Promise<
        | { status: 'IN_QUEUE'; position: number; estimatedWaitSeconds: number }
        | { status: 'CHECKOUT_READY' }
        | { status: 'NOT_IN_QUEUE' }
    > {
        const redis = this.redisService.getClient();
        const queueKey = FlashSaleRedisKeys.queue(campaignId);
        const rank = await redis.zrank(queueKey, userId);

        if (rank !== null) {
            // Try to read meta; nếu thiếu vẫn trả position fallback.
            const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
            const meta = metaRaw ? (JSON.parse(metaRaw) as CampaignMeta) : null;
            const position = rank + 1;
            const estimatedWaitSeconds = meta
                ? this.estimateWait(position, meta.queueBatchSize, meta.queueIntervalMs)
                : position * 5;
            return { status: 'IN_QUEUE', position, estimatedWaitSeconds };
        }

        const tokenExists = await redis.exists(FlashSaleRedisKeys.checkout(campaignId, userId));
        if (tokenExists === 1) return { status: 'CHECKOUT_READY' };
        return { status: 'NOT_IN_QUEUE' };
    }

    /**
     * Xử lý 1 batch users từ queue — gọi mỗi `queueIntervalMs` ms bởi BullMQ repeatable worker.
     *
     * Đây là cơ chế **controlled release** — không cho 10k user cùng đập vào Lua script và DB.
     * Chỉ N user (default 50) được "phát vé" mỗi 5s → DB chỉ phải xử lý ~10 INSERT/s thoải mái.
     *
     * Flow 4 bước:
     *   1. Read campaign meta → guard `status === ACTIVE` (nếu campaign vừa end → return 0, dừng).
     *   2. `ZPOPMIN N` — atomic pop N user có score thấp nhất (sớm nhất). Race-free vì
     *      ZPOPMIN là 1 lệnh atomic (khác `ZRANGE + ZREM` 2 lệnh có race window).
     *   3. Pipeline `SETEX flash:checkout:{cid}:{uid} 300 "1"` cho mỗi user — token có TTL 5min.
     *      Sau 5min không mua → token tự bay, vị trí mất.
     *   4. Push WS:
     *      - `notifyCheckoutReady` (targeted): gửi đến tất cả tab user đó đang mở.
     *      - `broadcastQueueUpdate` (room): cập nhật `totalInQueue` cho mọi người còn chờ.
     *      - `broadcastStockUpdate` (room): refresh stock per-SKU.
     *
     * @param campaignId - UUID campaign
     * @returns Số user thực sự được pop ra trong tick này (0 nếu queue rỗng hoặc campaign ≠ ACTIVE)
     */
    async processBatch(campaignId: string): Promise<number> {
        const redis = this.redisService.getClient();
        const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
        if (!metaRaw) {
            this.logger.warn(`processBatch: meta missing cho campaign ${campaignId}`);
            return 0;
        }
        const meta = JSON.parse(metaRaw) as CampaignMeta;
        if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
            this.logger.debug(`processBatch: campaign ${campaignId} status ${meta.status} → skip`);
            return 0;
        }

        const queueKey = FlashSaleRedisKeys.queue(campaignId);
        const batchSize = meta.queueBatchSize ?? 50;

        // ZPOPMIN N — atomic pop lowest-score N members. Trả [member, score, member, score, ...]
        const popped = await redis.zpopmin(queueKey, batchSize);
        if (popped.length === 0) return 0;

        const userIds: string[] = [];
        const pipeline = redis.pipeline();
        for (let i = 0; i < popped.length; i += 2) {
            const userId = popped[i];
            if (!userId) continue;
            userIds.push(userId);
            pipeline.set(FlashSaleRedisKeys.checkout(campaignId, userId), '1', 'EX', CHECKOUT_TOKEN_TTL_SECONDS);
        }
        await pipeline.exec();

        // Push WS notification — best-effort.
        for (const uid of userIds) {
            this.gateway.notifyCheckoutReady(uid, {
                campaignId,
                expiresInSeconds: CHECKOUT_TOKEN_TTL_SECONDS,
                message: 'Đến lượt bạn! Bạn có 5 phút để hoàn tất thanh toán.',
            });
        }

        // Broadcast queue + stock update tới room.
        const remaining = await redis.zcard(queueKey);
        this.gateway.broadcastQueueUpdate(campaignId, {
            totalInQueue: remaining,
            lastBatchSize: userIds.length,
        });
        await this.broadcastStock(campaignId, meta);

        return userIds.length;
    }

    /**
     * Đọc remaining stock của tất cả items qua Redis pipeline + emit event `stock_update`
     * tới Socket.IO room `campaign:{id}`.
     *
     * Pipeline: gom N lệnh `GET` thành 1 round-trip — với 50 items chỉ tốn 1 RTT (~0.5ms)
     * thay vì 50 RTT (25ms).
     *
     * Sai cách: dùng `redis.mget(...)` — không dùng được vì keys là dynamic, có thể bị
     * truncate ở giới hạn argument size (1MB). Pipeline an toàn hơn.
     *
     * @param campaignId - UUID campaign
     * @param meta - Snapshot meta (đã có items list — không phải re-fetch)
     */
    private async broadcastStock(campaignId: string, meta: CampaignMeta): Promise<void> {
        if (!meta.items || meta.items.length === 0) return;
        const redis = this.redisService.getClient();
        const pipeline = redis.pipeline();
        for (const item of meta.items) {
            pipeline.get(FlashSaleRedisKeys.stock(campaignId, item.skuId));
        }
        const results = await pipeline.exec();
        const stocks: Record<string, number> = {};
        meta.items.forEach((item, idx) => {
            const raw = results?.[idx]?.[1];
            stocks[item.skuId] = raw !== null && raw !== undefined ? Number(raw) : 0;
        });
        this.gateway.broadcastStockUpdate(campaignId, stocks);
    }

    /**
     * Ước lượng số giây user phải chờ tới lượt — pure function, no side effect.
     *
     * Công thức: `ceil(position / batchSize) * intervalMs / 1000`.
     *
     * Ví dụ: position=120, batchSize=50, intervalMs=5000:
     *   - batchesAhead = ceil(120/50) = 3 (user cần 3 batches mới tới lượt).
     *   - waitMs = 3 * 5000 = 15000ms.
     *   - return 15 (giây).
     *
     * Hiển thị "Còn ~15 giây" — đủ chính xác cho UX, không cần realtime tuyệt đối.
     *
     * @param position - 1-indexed position trong queue
     * @param batchSize - `queueBatchSize` của campaign (số user pop mỗi tick)
     * @param intervalMs - `queueIntervalMs` của campaign (khoảng cách giữa các tick)
     * @returns Số giây ước lượng (đã ceil lên integer)
     */
    private estimateWait(position: number, batchSize: number, intervalMs: number): number {
        const batchesAhead = Math.ceil(position / Math.max(1, batchSize));
        return Math.ceil((batchesAhead * intervalMs) / 1000);
    }
}
