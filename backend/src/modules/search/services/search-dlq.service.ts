import { Injectable, Logger } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import type { GetMessage } from 'amqplib';
import { SEARCH_DLQ, SEARCH_EXCHANGE, SEARCH_ROUTING_KEYS } from '../constants/search-events';

// ============================================================================
// SearchDlqService — replay messages từ search DLQ về exchange chính.
//
// Workflow: ops kích hoạt POST /admin/search/dlq/replay khi cluster ES /
// ProductView lag đã clear. Service basic.get từng message (no-ack), republish
// vào SEARCH_EXCHANGE với routing key gốc rồi ack message DLQ. Nếu publish
// fail → KHÔNG ack → message giữ nguyên trên DLQ cho retry sau.
//
// Limit mặc định 100/replay để không hang event-loop khi DLQ phình lớn. Ops
// có thể gọi liên tiếp.
// ============================================================================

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
            const msg: GetMessage | false = await channelWrapper.get(SEARCH_DLQ, { noAck: false });
            if (!msg) break;

            try {
                const content = JSON.parse(msg.content.toString('utf8')) as { productId?: string };
                // Routing key gốc lưu trong fields.routingKey lúc message vào DLQ.
                // Nếu null/missing → fallback theo eventType/routingKey trong header.
                const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
                const rawOriginal = headers['x-original-routing-key'];
                const originalRoutingKey = typeof rawOriginal === 'string' ? rawOriginal : msg.fields.routingKey;
                // Nếu routing key DLQ không match search.product.* (do binding `#`), fallback upserted.
                const routingKey =
                    originalRoutingKey === SEARCH_ROUTING_KEYS.PRODUCT_DELETED
                        ? SEARCH_ROUTING_KEYS.PRODUCT_DELETED
                        : SEARCH_ROUTING_KEYS.PRODUCT_UPSERTED;

                await this.amqp.publish(SEARCH_EXCHANGE, routingKey, content, {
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
        const info = await this.amqp.managedChannel.checkQueue(SEARCH_DLQ);
        return info.messageCount;
    }
}
