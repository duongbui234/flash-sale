import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { OUTBOX_AGGREGATE_TYPES } from 'src/modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from 'src/modules/outbox/outbox-writer.service';
import {
    SEARCH_CATEGORY_MOVED_QUEUE,
    SEARCH_DLX_EXCHANGE,
    SEARCH_EXCHANGE,
    SEARCH_ROUTING_KEYS,
    type CategoryMovedPayload,
} from '../constants/search-events';
import { SearchBackfillService } from '../services/search-backfill.service';

// ============================================================================
// SearchCategoryMovedConsumer — reindex ES cho cây con sau CategoryService.move.
//
// move() đã sửa product_view.category_path trong cùng tx với closure, rồi ghi
// đúng MỘT event `category.moved { categoryId, cursor: null }`. Cây có thể có
// hàng chục nghìn sản phẩm, mà handler của BaseConsumer chạy trong tx dedup
// (Prisma mặc định timeout 5s) → không reindex cả cây trong một message.
//
// Thay vào đó mỗi message xử lý một lô (bulkUpsert), rồi trong cùng tx ghi
// outbox event cho lô kế tiếp kèm cursor. Hệ quả:
//   - mỗi bước ngắn và có giới hạn;
//   - lô lỗi → Nack → DLX, các lô trước đã xong không phải làm lại;
//   - outbox event mới có id riêng → dedup theo x-event-id vẫn đúng;
//   - chạy lại một lô là vô hại (index theo _id từ dữ liệu view hiện tại).
// ============================================================================

@Injectable()
export class SearchCategoryMovedConsumer extends BaseConsumer {
    protected readonly consumerName = 'search-category-moved';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly backfill: SearchBackfillService,
        private readonly outbox: OutboxWriterService,
    ) {
        super(prisma, processedEvents);
    }

    @RabbitSubscribe({
        exchange: SEARCH_EXCHANGE,
        routingKey: SEARCH_ROUTING_KEYS.CATEGORY_MOVED,
        queue: SEARCH_CATEGORY_MOVED_QUEUE,
        queueOptions: {
            durable: true,
            deadLetterExchange: SEARCH_DLX_EXCHANGE,
        },
        createQueueIfNotExists: true,
    })
    async onCategoryMoved(payload: CategoryMovedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            const result = await this.backfill.reindexCategoryBatch(p.categoryId, p.cursor);
            this.logger.log(
                `category.moved ${p.categoryId}: lô ${result.count} sản phẩm, indexed=${result.indexed} errors=${result.errors}` +
                    (result.nextCursor ? ' → còn lô tiếp' : ' → xong'),
            );

            if (result.nextCursor) {
                await this.outbox.writeEvent(tx, {
                    aggregateType: OUTBOX_AGGREGATE_TYPES.SEARCH_SYNC,
                    aggregateId: p.categoryId,
                    eventType: SEARCH_ROUTING_KEYS.CATEGORY_MOVED,
                    payload: { categoryId: p.categoryId, cursor: result.nextCursor } satisfies CategoryMovedPayload,
                });
            }
        });
    }
}
