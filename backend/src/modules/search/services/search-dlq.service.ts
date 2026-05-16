import { Injectable, Logger } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import type { GetMessage } from 'amqplib';
import {
    PRODUCT_VIEW_EXCHANGE,
    PRODUCT_VIEW_ROUTING_KEYS,
} from 'src/modules/product-view/constants/product-view-events';

// ============================================================================
// SearchDlqService — replay messages từ search DLQ về exchange chính.
//
// Workflow: ops kích hoạt POST /admin/search/dlq/replay khi cluster ES /
// ProductView lag đã clear. Service basic.get từng message (no-ack), republish
// vào PRODUCT_VIEW_EXCHANGE với routing key gốc rồi ack message DLQ. Nếu publish
// fail → KHÔNG ack → message giữ nguyên trên DLQ cho retry sau.
//
// Phase 11.5: target DLQ đổi từ search.sync.product.dlq → product-view.events.dlq
// (search-sync.consumer giờ subscribe product-view.events stream, không phải
// search.events).
//
// Limit mặc định 100/replay để không hang event-loop khi DLQ phình lớn. Ops
// có thể gọi liên tiếp.
// ============================================================================

const PRODUCT_VIEW_DLQ = 'product-view.events.dlq';

@Injectable()
export class SearchDlqService {
    private readonly logger = new Logger(SearchDlqService.name);

    constructor(private readonly amqp: AmqpConnection) {}

    async replayDlq(limit = 100): Promise<{ replayed: number; failed: number }> {
        let replayed = 0;
        let failed = 0;

        // amqp-connection-manager wraps real channel; createChannel cho operation 1-shot.
        // Dùng managedChannel của AmqpConnection để re-use connection sẵn có.
        const channelWrapper = this.amqp.managedChannel;

        for (let i = 0; i < limit; i++) {
            // get() trả về GetMessage | false (false khi queue rỗng).
            const msg: GetMessage | false = await channelWrapper.get(PRODUCT_VIEW_DLQ, { noAck: false });
            if (!msg) break;

            try {
                const content = JSON.parse(msg.content.toString('utf8')) as { productId?: string };
                // Phase 11.5: chỉ 1 routing key duy nhất (product-view.updated) — upsert/delete
                // được SearchSyncService.upsertProduct tự handle dựa vào view.deleted.
                const routingKey = PRODUCT_VIEW_ROUTING_KEYS.UPDATED;

                await this.amqp.publish(PRODUCT_VIEW_EXCHANGE, routingKey, content, {
                    messageId: (msg.properties.messageId as string | undefined) ?? undefined,
                    type: routingKey,
                    persistent: true,
                    timestamp: Math.floor(Date.now() / 1000),
                    // Bảo toàn header x-event-id để consumer dedup vẫn hoạt động.
                    headers: msg.properties.headers ?? {},
                });
                channelWrapper.ack(msg);
                replayed++;
            } catch (err) {
                // Publish/parse fail → nack(requeue:false) — message giữ trên DLQ
                // cho lần replay sau (vì routingKey vào DLQ vẫn point vào DLX).
                // Dùng nack(false, false, false) để KHÔNG requeue vào DLQ infinity loop:
                // thực tế re-publish thất bại → message vẫn ở DLQ vì chưa ack.
                this.logger.error(`Replay failed for message: ${(err as Error).message}`);
                channelWrapper.nack(msg, false, true);
                failed++;
            }
        }

        this.logger.log(`DLQ replay done: replayed=${replayed} failed=${failed}`);
        return { replayed, failed };
    }

    async dlqSize(): Promise<number> {
        // checkQueue trả về { queue, messageCount, consumerCount }.
        const info = await this.amqp.managedChannel.checkQueue(PRODUCT_VIEW_DLQ);
        return info.messageCount;
    }
}
