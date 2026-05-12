import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { REVIEW_DLX_EXCHANGE, REVIEW_EVENTS_EXCHANGE, REVIEW_ROUTING_KEYS } from '../constants/review-events';
import { ReviewEventDispatcher } from '../dispatchers/review-event.dispatcher';
// Payload interfaces là pure types — phải `import type` để không bị tsc emit
// metadata vào @RabbitSubscribe decorator (isolatedModules + emitDecoratorMetadata).
import type {
    ReviewCreatedPayload,
    ReviewEditedPayload,
    ReviewRemovedPayload,
    ReviewStatusChangedPayload,
} from '../dispatchers/review-event.dispatcher';
import { ReviewAggregationService } from '../services/review-aggregation.service';
import type { ReviewStatus } from 'src/generated/prisma/client';

// ============================================================================
// ReviewAggregationConsumer — đồng bộ Product hot fields (avg/count/distribution)
// theo các review.* event.
//
// 4 handler ứng với 4 routing key:
//   review.created        → applyCreate + emit rating.aggregated
//   review.edited         → applyEdit (only nếu rating khác)
//   review.removed        → applyRemove
//   review.status_changed → applyStatusChange (delegate create/remove)
//
// FOR UPDATE row lock:
//   Mỗi handler SELECT ... FOR UPDATE Product row trước khi tính toán. Block
//   concurrent consumer/worker cùng product cho tới khi tx commit. Postgres
//   giải release lock tự động khi tx commit/rollback. Giải quyết lost-update
//   race khi 2 review cùng product được consume song song trên 2 pod khác nhau.
//
// Dedup + DLX:
//   - BaseConsumer.dispatch wrap handler trong $transaction + processed_events
//     INSERT ON CONFLICT (event_id, consumer) → re-delivery skip.
//   - Nack(false) trong dispatch route message → REVIEW_DLX_EXCHANGE. Queue
//     `review.events.dlq` bind vào DLX (xem topology.ts) để không silent-drop.
// ============================================================================

@Injectable()
export class ReviewAggregationConsumer extends BaseConsumer {
    protected readonly consumerName = 'review.aggregation';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly aggregation: ReviewAggregationService,
        private readonly dispatcher: ReviewEventDispatcher,
    ) {
        super(prisma, processedEvents);
    }

    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS.CREATED,
        queue: 'review.aggregation.created.q',
        queueOptions: {
            durable: true,
            deadLetterExchange: REVIEW_DLX_EXCHANGE,
        },
    })
    async onCreated(payload: ReviewCreatedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            // FOR UPDATE: lock Product row đến khi tx commit. Concurrent consumer
            // cùng product sẽ block ở SELECT này → chạy tuần tự → no lost update.
            await tx.$queryRaw`SELECT id FROM catalog.products WHERE id = ${p.productId}::uuid FOR UPDATE`;

            const out = await this.aggregation.applyCreate(tx, p.productId, p.rating);

            // Emit rating.aggregated trong cùng tx → projection/cache invalidator (Phase 5.5
            // sau hoặc downstream) consume event này thay vì polling Product.
            await this.dispatcher.emitAggregated(tx, {
                productId: p.productId,
                avgRating: out.avg,
                reviewCount: out.count,
            });
        });
    }

    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS.EDITED,
        queue: 'review.aggregation.edited.q',
        queueOptions: {
            durable: true,
            deadLetterExchange: REVIEW_DLX_EXCHANGE,
        },
    })
    async onEdited(payload: ReviewEditedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await tx.$queryRaw`SELECT id FROM catalog.products WHERE id = ${p.productId}::uuid FOR UPDATE`;
            // Inclusion rule khớp với applyStatusChange: PUBLISHED + FLAGGED count vào avg/distribution;
            // HIDDEN + REMOVED bị loại. 4 case dưới phủ kín ma trận prev × next:
            //   in→in:  applyEdit nếu rating đổi (rating không đổi → no-op)
            //   out→in: review (re-)nhập aggregate ở rating mới → applyCreate
            //   in→out: review rời aggregate ở rating cũ → applyRemove
            //   out→out: no-op (review chưa từng ảnh hưởng aggregate)
            const wasIncluded = p.prevStatus === 'PUBLISHED' || p.prevStatus === 'FLAGGED';
            const willInclude = p.nextStatus === 'PUBLISHED' || p.nextStatus === 'FLAGGED';

            if (wasIncluded && willInclude) {
                if (p.oldRating !== p.newRating) {
                    await this.aggregation.applyEdit(tx, p.productId, p.oldRating, p.newRating);
                }
            } else if (!wasIncluded && willInclude) {
                await this.aggregation.applyCreate(tx, p.productId, p.newRating);
            } else if (wasIncluded && !willInclude) {
                await this.aggregation.applyRemove(tx, p.productId, p.oldRating);
            }
        });
    }

    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS.REMOVED,
        queue: 'review.aggregation.removed.q',
        queueOptions: {
            durable: true,
            deadLetterExchange: REVIEW_DLX_EXCHANGE,
        },
    })
    async onRemoved(payload: ReviewRemovedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await tx.$queryRaw`SELECT id FROM catalog.products WHERE id = ${p.productId}::uuid FOR UPDATE`;
            await this.aggregation.applyRemove(tx, p.productId, p.rating);
        });
    }

    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS.STATUS_CHANGED,
        queue: 'review.aggregation.status.q',
        queueOptions: {
            durable: true,
            deadLetterExchange: REVIEW_DLX_EXCHANGE,
        },
    })
    async onStatusChanged(payload: ReviewStatusChangedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await tx.$queryRaw`SELECT id FROM catalog.products WHERE id = ${p.productId}::uuid FOR UPDATE`;
            await this.aggregation.applyStatusChange(
                tx,
                p.productId,
                p.rating,
                p.prevStatus as ReviewStatus,
                p.nextStatus as ReviewStatus,
            );
        });
    }
}
