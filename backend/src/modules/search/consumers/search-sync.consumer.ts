import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { SEARCH_DLX_EXCHANGE, SEARCH_EXCHANGE, SEARCH_QUEUE, SEARCH_ROUTING_KEYS } from '../constants/search-events';
import { SearchSyncService } from '../services/search-sync.service';
import { SearchMetrics } from '../metrics/search-metrics';

// ============================================================================
// SearchSyncConsumer — Phase 11 Slice 3.
//
// Subscribe SEARCH_EXCHANGE (topic) với 2 routing keys:
//   search.product.upserted → SearchSyncService.upsertProduct
//   search.product.deleted  → SearchSyncService.deleteProduct
//
// Dùng chung pattern BaseConsumer của project (DB-based dedup qua
// processed_events thay vì Redis SETNX) — atomic dedup + business work trong
// 1 tx Postgres. Mọi exception → Nack(false) → route SEARCH_DLX_EXCHANGE.
//
// Lưu ý race ProductView: outbox cron ~1s + AMQP delivery sub-second. Nếu
// ProductView consumer chưa rebuild kịp (xem ProductViewConsumer), upsert sẽ
// thấy view null → deleteProduct (404 no-op) — doc tạm thời thiếu. Mitigation:
// admin POST /admin/search/reindex { fullBackfill: true } sau backlog flush
// → bulkUpsert toàn bộ ProductView vào ES (idempotent).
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

    @RabbitSubscribe({
        exchange: SEARCH_EXCHANGE,
        routingKey: SEARCH_ROUTING_KEYS.PRODUCT_UPSERTED,
        queue: SEARCH_QUEUE,
        queueOptions: {
            durable: true,
            deadLetterExchange: SEARCH_DLX_EXCHANGE,
        },
        createQueueIfNotExists: true,
    })
    async onUpserted(payload: SearchSyncPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p) => {
            await this.runWithMetrics('upsert', p, raw, () => this.sync.upsertProduct(p.productId));
        });
    }

    @RabbitSubscribe({
        exchange: SEARCH_EXCHANGE,
        routingKey: SEARCH_ROUTING_KEYS.PRODUCT_DELETED,
        // Tách queue cho delete để có thể scale prefetch riêng + monitor lag riêng.
        queue: `${SEARCH_QUEUE}.deleted`,
        queueOptions: {
            durable: true,
            deadLetterExchange: SEARCH_DLX_EXCHANGE,
        },
        createQueueIfNotExists: true,
    })
    async onDeleted(payload: SearchSyncPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p) => {
            await this.runWithMetrics('delete', p, raw, () => this.sync.deleteProduct(p.productId));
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
