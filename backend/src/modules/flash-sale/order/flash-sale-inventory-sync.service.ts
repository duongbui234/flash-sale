import { Injectable, Logger } from '@nestjs/common';
import { FlashSaleCampaignStatus, Prisma } from 'src/generated/prisma/client';
import { RedisService } from '@core/cache/redis.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { INVENTORY_ROUTING_KEYS } from '@modules/stock/constants/inventory-events';

import { FLASH_SALE_ORDER_SOURCE } from '../helpers/flash-sale-order-source';
import { FlashSaleLuaLoader } from '../helpers/flash-sale-lua-loader';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';

// ============================================================================
// FlashSaleInventorySyncService — giữ kệ kho flash sale khớp với ĐƠN THẬT trong DB.
//
// Nguồn sự thật cho "đã bán" là bảng orders (đơn flash sale chưa hủy), không phải
// bộ đếm Redis hay FlashSaleItem.soldCount. Hai nơi gọi:
//   - Consumer order.cancelled: đơn flash sale bị hủy → trả suất về kệ flash sale.
//   - Reconcile cuối đợt: sửa bộ đếm theo đơn thật rồi nhả phần chưa bán.
//
// Tại sao ĐẾM LẠI thay vì cộng/trừ theo từng đơn: đối soát có thể loại một đơn đã hủy
// trước khi event hủy tới consumer. Nếu consumer trừ thêm theo delta thì suất bị trả 2 lần.
// Đếm lại từ orders thì gọi bao nhiêu lần cũng ra cùng kết quả (idempotent).
//
// Tại sao khóa dòng campaign: consumer đọc status (ACTIVE → trả về flashSaleReserved,
// ENDED → trả về ngân sách flashSaleStock) phải tuần tự với đối soát (đổi status + nhả
// phần chưa bán trong cùng 1 transaction). Không khóa thì suất có thể kẹt ở reserved.
// ============================================================================

/** Kết quả đồng bộ 1 item: số đã bán theo bộ đếm trước và sau khi khớp với đơn thật. */
export interface FlashItemSyncResult {
    soldBefore: number;
    soldAfter: number;
}

@Injectable()
export class FlashSaleInventorySyncService {
    private readonly logger = new Logger(FlashSaleInventorySyncService.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly luaLoader: FlashSaleLuaLoader,
        private readonly outboxWriter: OutboxWriterService,
    ) {}

    /**
     * Khóa dòng campaign trong tx hiện tại và trả status.
     *
     * Consumer dùng `FOR SHARE` (nhiều consumer đọc song song được), đối soát dùng
     * `FOR UPDATE` (chặn consumer cho tới khi đổi status + nhả kho xong).
     *
     * @returns status hiện tại, hoặc `null` nếu campaign không tồn tại
     */
    async lockCampaignStatus(
        tx: Prisma.TransactionClient,
        campaignId: string,
        mode: 'share' | 'update',
    ): Promise<FlashSaleCampaignStatus | null> {
        const rows =
            mode === 'update'
                ? await tx.$queryRaw<Array<{ status: FlashSaleCampaignStatus }>>`
                      SELECT status FROM marketing.flash_sale_campaigns WHERE id = ${campaignId}::uuid FOR UPDATE`
                : await tx.$queryRaw<Array<{ status: FlashSaleCampaignStatus }>>`
                      SELECT status FROM marketing.flash_sale_campaigns WHERE id = ${campaignId}::uuid FOR SHARE`;
        return rows[0]?.status ?? null;
    }

    /** Tổng số lượng của các đơn flash sale CHƯA HỦY cho 1 SKU trong 1 campaign. */
    async countSoldFromOrders(tx: Prisma.TransactionClient, campaignId: string, skuId: string): Promise<number> {
        const rows = await tx.$queryRaw<Array<{ sold: number }>>`
            SELECT COALESCE(SUM(oi.quantity), 0)::int AS sold
            FROM trading.order_items oi
            JOIN trading.orders o ON o.id = oi.order_id
            WHERE oi.sku_id = ${skuId}::uuid
              AND oi.sku_info->>'source' = ${FLASH_SALE_ORDER_SOURCE}
              AND oi.sku_info->>'campaignId' = ${campaignId}
              AND o.status <> 'CANCELLED'
        `;
        return rows[0]?.sold ?? 0;
    }

    /**
     * Khớp FlashSaleItem.soldCount + Inventory.flashSaleSold với số đơn thật.
     *
     * Phần chênh lệch (`soldBefore - soldAfter`) chuyển từ flashSaleSold sang:
     *   - `campaign`: flashSaleReserved (campaign còn chạy — suất bán lại được)
     *   - `budget`:   flashSaleStock (campaign đã kết thúc — về ngân sách SKU)
     *
     * Chênh lệch âm (đơn thật nhiều hơn bộ đếm) cũng được xử lý đối xứng.
     * Caller phải giữ khóa campaign ({@link lockCampaignStatus}) trong cùng tx.
     */
    async syncItemWithOrders(
        tx: Prisma.TransactionClient,
        params: { campaignId: string; skuId: string; returnTo: 'campaign' | 'budget' },
    ): Promise<FlashItemSyncResult> {
        const { campaignId, skuId, returnTo } = params;

        const rows = await tx.$queryRaw<Array<{ sold_count: number }>>`
            SELECT sold_count FROM marketing.flash_sale_items
            WHERE campaign_id = ${campaignId}::uuid AND sku_id = ${skuId}::uuid
            FOR UPDATE
        `;
        if (rows.length === 0) {
            this.logger.warn(`syncItemWithOrders: không có FlashSaleItem campaign=${campaignId} sku=${skuId}`);
            return { soldBefore: 0, soldAfter: 0 };
        }
        const soldBefore = rows[0].sold_count;
        const soldAfter = await this.countSoldFromOrders(tx, campaignId, skuId);
        const returned = soldBefore - soldAfter;
        if (returned === 0) return { soldBefore, soldAfter };

        await tx.flashSaleItem.update({
            where: { campaignId_skuId: { campaignId, skuId } },
            data: { soldCount: soldAfter },
        });
        await tx.inventory.update({
            where: { skuId },
            data:
                returnTo === 'campaign'
                    ? { flashSaleSold: { decrement: returned }, flashSaleReserved: { increment: returned } }
                    : { flashSaleSold: { decrement: returned }, flashSaleStock: { increment: returned } },
        });

        // product-view đọc allocated - soldCount → cần refresh snapshot tồn kho.
        const sku = await tx.productSku.findUnique({ where: { id: skuId }, select: { productId: true } });
        if (sku) {
            await this.outboxWriter.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                aggregateId: skuId,
                eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                payload: { skuId, productId: sku.productId },
            });
        }

        this.logger.log(
            `Flash item synced campaign=${campaignId} sku=${skuId} sold ${soldBefore}→${soldAfter} (${returnTo})`,
        );
        return { soldBefore, soldAfter };
    }

    /**
     * Cộng lại suất của 1 đơn bị hủy vào Redis (stock + hạn mức của user) nếu campaign
     * vẫn ACTIVE trong Redis. Gọi SAU khi transaction DB đã commit: nếu tx rollback mà
     * Redis đã cộng thì Redis sẽ cho bán nhiều hơn DB.
     *
     * Lỗi Redis chỉ log: Redis thiếu suất thì chỉ bán hụt (không bán quá), và đối soát
     * cuối đợt tính theo đơn thật nên DB vẫn đúng.
     */
    async returnCancelledToRedis(params: {
        campaignId: string;
        skuId: string;
        userId: string;
        quantity: number;
    }): Promise<void> {
        const { campaignId, skuId, userId, quantity } = params;
        try {
            const metaRaw = await this.redisService.getClient().get(FlashSaleRedisKeys.campaign(campaignId));
            const status = metaRaw ? (JSON.parse(metaRaw) as { status?: string }).status : undefined;
            if (status !== FlashSaleCampaignStatus.ACTIVE) return;

            await this.luaLoader.executeFlashCompensate({
                stockKey: FlashSaleRedisKeys.stock(campaignId, skuId),
                userLimitKey: FlashSaleRedisKeys.userLimit(campaignId, userId, skuId),
                quantity,
            });
        } catch (err) {
            this.logger.error(
                `Không cộng lại được Redis cho đơn flash sale bị hủy campaign=${campaignId} sku=${skuId} qty=${quantity}`,
                (err as Error).stack,
            );
        }
    }
}
