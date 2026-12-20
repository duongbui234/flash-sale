import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { context, propagation, ROOT_CONTEXT } from '@opentelemetry/api';
import { PrismaService } from 'src/core/database/prisma.service';
import { ResilientCallService } from '../../resilience/resilient-call.service';
import { DrainTracker } from '../../lifecycle/drain-tracker.service';
import { isWorkerOff } from '../../common/workers-off';
import { FLASH_SALE_EVENTS_EXCHANGE } from '../flash-sale/constants/flash-sale-events';
import { ORDERS_EVENTS_EXCHANGE } from '../order/constants/order-events';
import { PRODUCT_EVENTS_EXCHANGE } from '../product/constants/product-events';
import { PRODUCT_VIEW_EXCHANGE } from '../product-view/constants/product-view-events';
import { REVIEW_EVENTS_EXCHANGE } from '../review/constants/review-events';
import { SEARCH_EXCHANGE } from '../search/constants/search-events';
import { INVENTORY_EVENTS_EXCHANGE } from '../stock/constants/inventory-events';
import { OUTBOX_AGGREGATE_TYPES, type OutboxAggregateType } from './constants/outbox-aggregate-types';

// ============================================================================
// OutboxPublisher — background service publish PENDING events lên RabbitMQ.
//
// Pattern: Postgres "queue without queue" qua SELECT FOR UPDATE SKIP LOCKED.
// - Multi-pod natively safe: mỗi pod lock disjoint rows, không cần leader election.
// - Throughput scale linear theo số pod (N pod xử lý ~N×100 event/giây).
// - Tx ngắn (~100ms cho batch 100): không block DB lâu.
//
// At-least-once delivery: AMQP có thể fail giữa publish và UPDATE → retry sẽ
// republish event đã publish lần đầu → consumer phải dedup qua ProcessedEvent
// (Step 6).
//
// Tham khảo: https://medium.com/@the_atomic_architect/postgresql-replaced-my-message-queue-and-taught-me-skip-locked-along-the-way-87d59e5b9525
// ============================================================================

const BATCH_SIZE = 100;

// ============================================================================
// Exchange routing per aggregateType.
//
// Mỗi domain (orders, reviews) có 1 exchange riêng để cô lập failure + dễ scaling.
// Mapping này là source-of-truth — Writer chỉ ghi aggregateType từ vocabulary
// chung, Publisher mới decide đích publish khi đọc lên.
//
// Default fallback ORDERS_EVENTS_EXCHANGE cho legacy aggregateType chưa có entry
// (vd Order, Payment, Shop). Khi thêm domain mới chỉ cần thêm 1 entry ở đây.
// ============================================================================
const AGGREGATE_EXCHANGE_MAP: Record<OutboxAggregateType, string> = {
    // Phase 5.5 Product Reviews
    [OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW]: REVIEW_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.PRODUCT]: REVIEW_EVENTS_EXCHANGE, // review → rating.aggregated → Product aggregateType
    // Phase 7+ Orders (default fallback nhưng list explicit cho dễ đọc)
    [OUTBOX_AGGREGATE_TYPES.ORDER]: ORDERS_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.PAYMENT]: ORDERS_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.SHOP]: ORDERS_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.REFUND_REQUEST]: ORDERS_EVENTS_EXCHANGE,
    // Phase 5.6 Product View — write-side events for read-model rebuild.
    // 'ProductWrite' tách khỏi 'Product' (review domain) để 2 stream không chồng
    // exchange. Inventory + FlashSale campaign/item có exchange riêng theo domain.
    [OUTBOX_AGGREGATE_TYPES.PRODUCT_WRITE]: PRODUCT_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.INVENTORY]: INVENTORY_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ITEM]: FLASH_SALE_EVENTS_EXCHANGE,
    [OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN]: FLASH_SALE_EVENTS_EXCHANGE,
    // Giữ behavior cũ: FlashSaleOrder trước đây rơi vào fallback orders.events.
    [OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ORDER]: ORDERS_EVENTS_EXCHANGE,
    // Phase 11: Search sync — KEEP mapping (defer Phase 12+ có thể dùng cho manual
    // reindex events). Sau Phase 11.5, ProductService KHÔNG còn emit aggregateType
    // 'SearchSync' nữa — luồng giờ là Product mutation → ProductView rebuild →
    // ProductView emits 'product-view.updated' → SearchSyncConsumer index ES.
    [OUTBOX_AGGREGATE_TYPES.SEARCH_SYNC]: SEARCH_EXCHANGE,
    // Phase 11.5: ProductView read-model emit `product-view.updated` SAU rebuild
    // commit thành công. SearchSyncConsumer subscribe stream này để fix race
    // (Gap 2) — guarantee view đã sẵn sàng trước khi index ES.
    [OUTBOX_AGGREGATE_TYPES.PRODUCT_VIEW]: PRODUCT_VIEW_EXCHANGE,
};

function resolveExchange(aggregateType: string): string {
    return AGGREGATE_EXCHANGE_MAP[aggregateType as OutboxAggregateType] ?? ORDERS_EVENTS_EXCHANGE;
}

interface OutboxRow {
    id: bigint;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: Record<string, unknown>;
    traceContext: Record<string, string> | null;
    retryCount: number;
    maxRetries: number;
}

@Injectable()
export class OutboxPublisherService {
    private readonly logger = new Logger(OutboxPublisherService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly amqp: AmqpConnection,
        private readonly resilient: ResilientCallService,
        private readonly drainTracker: DrainTracker,
    ) {}

    private shouldStop = false;

    /**
     * Phase 13 — signal Phase 1 shutdown to skip subsequent @Cron ticks.
     * Cron handler exits early when shouldStop=true. In-flight publishes
     * finish naturally (tracked via DrainTracker 'outbox-publish').
     */
    stopLoop(): void {
        this.shouldStop = true;
        this.logger.warn({ event: 'outbox_stop_loop' });
    }

    /**
     * Cron mỗi 1 giây — poll outbox PENDING + publish AMQP.
     * KHÔNG dùng advisory lock vì SKIP LOCKED đã shard rows giữa các pod.
     */
    @Cron(CronExpression.EVERY_SECOND, { name: 'outbox-publish' })
    async publishPending(): Promise<void> {
        if (isWorkerOff('outbox-publisher')) return;
        if (this.shouldStop) return;
        try {
            const startTime = Date.now();
            const result = await this.prisma.$transaction(
                async (tx) => {
                    // Lấy batch PENDING events ready to publish (next_retry_at đã qua hoặc null).
                    // FOR UPDATE SKIP LOCKED: mỗi pod lock disjoint rows, không block lẫn nhau.
                    const events = await tx.$queryRaw<OutboxRow[]>`
                        SELECT id, aggregate_type AS "aggregateType", aggregate_id AS "aggregateId",
                            event_type AS "eventType", payload, trace_context AS "traceContext",
                            retry_count AS "retryCount", max_retries AS "maxRetries"
                        FROM platform.outbox_events
                        WHERE status = 'PENDING'
                        AND (next_retry_at IS NULL OR next_retry_at <= NOW())
                        ORDER BY created_at
                        FOR UPDATE SKIP LOCKED
                        LIMIT ${BATCH_SIZE}
                    `;

                    if (events.length === 0) return { published: 0, failed: 0 };

                    let published = 0;
                    let failed = 0;

                    for (const event of events) {
                        const ok = await this.publishOne(event);
                        if (ok) {
                            // Mark PUBLISHED — tx vẫn hold lock tới khi commit, an toàn.
                            await tx.$executeRaw`
                                UPDATE platform.outbox_events
                                SET status = 'PUBLISHED', published_at = NOW()
                                WHERE id = ${event.id}
                            `;
                            published++;
                        } else {
                            // Retry với exponential backoff retryCount² giây.
                            const newRetryCount = event.retryCount + 1;
                            const nextStatus = newRetryCount >= event.maxRetries ? 'FAILED' : 'PENDING';
                            const delaySec = newRetryCount * newRetryCount;

                            await tx.$executeRaw`
                                UPDATE platform.outbox_events
                                SET retry_count = ${newRetryCount},
                                    status = ${nextStatus}::"platform"."OutboxStatus",
                                    next_retry_at = NOW() + (${delaySec} || ' seconds')::interval,
                                    last_error = 'AMQP publish returned false'
                                WHERE id = ${event.id}
                            `;
                            failed++;

                            if (nextStatus === 'FAILED') {
                                this.logger.error(
                                    `Outbox event ${event.id} reached max retries (${event.maxRetries}) — marked FAILED. Manual intervention needed.`,
                                );
                            }
                        }
                    }

                    return { published, failed };
                },
                // Pass options per-call: Prisma 7 + driver adapter pattern khi extends PrismaClient
                // có thể không propagate instance-level transactionOptions → fallback default
                // maxWait 2s gây P2028 transient. Explicit options ở đây fix P2028 spam.
                { timeout: 30_000, maxWait: 10_000 },
            );

            const duration = Date.now() - startTime;
            if (result.published > 0 || result.failed > 0) {
                this.logger.log(
                    `Outbox tick: published=${result.published} failed=${result.failed} duration=${duration}ms`,
                );
            }
        } catch (err) {
            // Đừng để cron crash → log + tiếp tục tick sau.
            this.logger.error('Outbox publish tick failed', err);
        }
    }

    /**
     * Publish 1 event lên RabbitMQ với trace context bridging.
     *
     * Re-establish context từ traceContext column → wrap publish trong
     * context.with(...) → amqplib auto-instrument tự inject traceparent
     * vào AMQP message header → consumer bên kia extract được → 1 trace tree.
     */
    private async publishOne(event: OutboxRow): Promise<boolean> {
        // BẮT BUỘC check connected trước khi publish: amqp-connection-manager khi broker
        // disconnect sẽ buffer publish vào internal queue + Promise NEVER RESOLVES tới khi
        // reconnect. Option `timeout` chỉ apply cho wait-ACK trên connected channel, không
        // áp dụng cho buffered publish → publishOne sẽ hang infinity → tx hold infinity.
        // Skip publish + return false để cron mark retry, đợi tick sau khi broker on lại.
        if (!this.amqp.connected) {
            this.logger.debug(`AMQP disconnected — skip publish event ${event.id}, will retry next tick`);
            return false;
        }

        // Phase 13 — track in-flight publish for graceful drain (Phase 2 awaitDrain).
        this.drainTracker.enter('outbox-publish');
        try {
            // Phase 13 — wrap broker call with ResilientCallService:
            // CB(Retry(action)) Pattern A. CB key 'rabbitmq-publish' uses
            // per-target config from resilience.config.ts (timeout 2s,
            // errorThr 30%, volTh 10). Retry: 3 attempts with full jitter.
            // On CB OPEN or retry exhaust → throw caught below → return false
            // → cron marks for next-tick retry (existing semantics preserved).
            return await this.resilient.execute(
                'rabbitmq-publish',
                async () => {
                    const carrier: Record<string, string> = event.traceContext ?? {};
                    const extractedCtx = propagation.extract(ROOT_CONTEXT, carrier);
                    const exchange = resolveExchange(event.aggregateType);

                    return await context.with(extractedCtx, async () => {
                        return this.amqp.publish(exchange, event.eventType, event.payload, {
                            messageId: event.id.toString(),
                            type: event.eventType,
                            persistent: true,
                            timestamp: Math.floor(Date.now() / 1000),
                            headers: {
                                'x-aggregate-type': event.aggregateType,
                                'x-aggregate-id': event.aggregateId,
                                'x-event-id': event.id.toString(),
                            },
                        });
                    });
                },
                {
                    retry: { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2000 },
                },
            );
        } catch (err) {
            const errMsg = (err as Error).message;
            this.logger.warn(`AMQP publish failed for event ${event.id} (${event.eventType}): ${errMsg}`);
            return false;
        } finally {
            this.drainTracker.exit('outbox-publish');
        }
    }
}
