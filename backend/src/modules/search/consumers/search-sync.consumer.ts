import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import {
    PRODUCT_VIEW_DLX_EXCHANGE,
    PRODUCT_VIEW_EXCHANGE,
    PRODUCT_VIEW_ROUTING_KEYS,
} from 'src/modules/product-view/constants/product-view-events';
import { SearchSyncService } from '../services/search-sync.service';
import { SearchMetrics } from '../metrics/search-metrics';

// Phase 11.5 — queue mới (khác SEARCH_QUEUE='search.sync.product' của Phase 11).
// Lý do: queue cũ có DLX policy gán search.events.dlx; binding mới ở đây gán
// product-view.events.dlx → assertQueue trên queue cũ sẽ PRECONDITION_FAILED.
// Đổi name → broker tạo queue mới, queue cũ orphan có thể purge sau.
const SEARCH_PRODUCT_VIEW_QUEUE = 'search.sync.product-view';

// ============================================================================
// SearchSyncConsumer — Phase 11 Slice 3 + Phase 11.5 race-fix.
//
// Phase 11.5 (Gap 2 RESOLVED): chuyển sang subscribe PRODUCT_VIEW_EXCHANGE với
// routing key `product-view.updated` — event này được ProductViewConsumer phát
// SAU KHI rebuild() commit thành công (cùng tx → atomic). Trước đây subscribe
// SEARCH_EXCHANGE (search.product.upserted) phát từ ProductService trong cùng
// tx với create() → race: ProductViewConsumer chưa rebuild kịp, upsert thấy
// view null → fallback delete no-op → ES thiếu doc.
//
// Bây giờ luồng deterministic:
//   1. ProductService.create → outbox `product.created` (Product domain)
//   2. ProductViewConsumer rebuild() + outbox `product-view.updated` (cùng tx)
//   3. OutboxPublisher relay → SearchSyncConsumer receive
//   4. SearchSyncService.upsertProduct(view) → ES doc indexed
//
// Delete behaviour preserve: ProductService.softDelete → product.deleted →
// ProductViewConsumer.markDeleted (set view.deleted=1) + emit product-view.updated
// → SearchSyncService.upsertProduct detect view.deleted=1 → auto deleteProduct
// khỏi ES (idempotent 404 no-op nếu doc đã gone).
//
// Dùng chung pattern BaseConsumer (DB-based dedup qua processed_events) —
// atomic dedup + business work trong 1 tx. Mọi exception → Nack(false) → route
// PRODUCT_VIEW_DLX_EXCHANGE.
// ============================================================================

interface SearchSyncPayload {
    productId: string;
}

@Injectable()
export class SearchSyncConsumer extends BaseConsumer {
    protected readonly consumerName = 'search-sync-product';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly sync: SearchSyncService,
        private readonly metrics: SearchMetrics,
    ) {
        super(prisma, processedEvents);
    }

    /**
     * Phase 11.5 — subscribe `product-view.updated` event do ProductViewConsumer
     * emit sau rebuild commit. SearchSyncService.upsertProduct tự handle 2 case:
     *   - view exists + deleted=0 → PUT doc vào ES
     *   - view không tồn tại / deleted=1 → DELETE doc khỏi ES (idempotent)
     * → 1 routing key duy nhất xử lý cả upsert + delete (đơn giản hơn).
     */
    @RabbitSubscribe({
        exchange: PRODUCT_VIEW_EXCHANGE,
        routingKey: PRODUCT_VIEW_ROUTING_KEYS.UPDATED,
        queue: SEARCH_PRODUCT_VIEW_QUEUE,
        queueOptions: {
            durable: true,
            deadLetterExchange: PRODUCT_VIEW_DLX_EXCHANGE,
        },
        createQueueIfNotExists: true,
    })
    async onProductViewUpdated(payload: SearchSyncPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p) => {
            await this.runWithMetrics('upsert', p, raw, () => this.sync.upsertProduct(p.productId));
        });
    }

    /**
     * Phase 11 Slice 6 — Wrap business call để emit metrics + structured log.
     * Throw lại lỗi để BaseConsumer.dispatch Nack(false) → message route DLX.
     */
    private async runWithMetrics(
        eventType: 'upsert' | 'delete',
        payload: SearchSyncPayload,
        raw: ConsumeMessage,
        fn: () => Promise<void>,
    ): Promise<void> {
        try {
            await fn();
            this.metrics.syncEvents.inc({ event_type: eventType, status: 'ok' });
        } catch (err) {
            this.metrics.syncEvents.inc({ event_type: eventType, status: 'error' });
            this.logger.error({
                event: 'search.sync.failed',
                messageId: (raw.properties.messageId as string | undefined) ?? null,
                eventType,
                productId: payload.productId,
                error: (err as Error).message,
            });
            throw err;
        }
    }
}
