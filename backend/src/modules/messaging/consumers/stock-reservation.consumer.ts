import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { StockService } from 'src/modules/stock/stock.service';
import { BaseConsumer } from './base-consumer';
import { ProcessedEventService } from './processed-event.service';
import { ORDER_ROUTING_KEYS, ORDERS_DLX_EXCHANGE, ORDERS_EVENTS_EXCHANGE } from '../../order/constants/order-events';

// ============================================================================
// Payload schema cho event "order.cancelled" — bắt buộc match với OrderService
// publish ở Step 12. Nếu schema lệch, BaseConsumer vẫn pass nhưng releaseStock
// sẽ fail validation → Nack → DLX → log warning.
// ============================================================================

interface OrderCancelledPayload {
    orderId: string; // UUID v7 — Order.id
    actorId: string; // userId UUID hoặc literal "SYSTEM"
    reason?: string;
    items: Array<{
        skuId: string; // UUID v7 — ProductSku.id
        qty: number;
    }>;
}

// ============================================================================
// StockReservationConsumer — release reserved_stock khi order.cancelled.
//
// Subscribe routing key "order.cancelled" từ exchange "orders.events".
// Queue "orders.stock-reservation.q" durable + DLX route khi consumer fail.
//
// Idempotent qua 2 layer:
//   1. ProcessedEvent dedup (BaseConsumer.dispatch) — message-level
//   2. InventoryLedger.idempotencyKey unique (StockService.releaseStock) — operation-level
// ============================================================================

const QUEUE_NAME = 'orders.stock-reservation.q';

@Injectable()
export class StockReservationConsumer extends BaseConsumer {
    protected readonly consumerName = 'stock-reservation';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly stockService: StockService,
    ) {
        super(prisma, processedEvents);
    }

    /**
     * Handler cho event order.cancelled.
     *
     * Golevelup auto-deserialize JSON payload từ AMQP message body.
     * `raw` chứa properties (headers, messageId) cho BaseConsumer dispatch xử lý
     * dedup + trace context.
     */
    @RabbitSubscribe({
        exchange: ORDERS_EVENTS_EXCHANGE,
        routingKey: ORDER_ROUTING_KEYS.CANCELLED,
        queue: QUEUE_NAME,
        queueOptions: {
            durable: true,
            // Khi consumer Nack(false) → message route đến exchange này.
            // Phase 14 sẽ wire alerting khi DLX có message backlog.
            deadLetterExchange: ORDERS_DLX_EXCHANGE,
            // Tùy chọn: route key cho DLX message — copy original routing key.
            // Nếu bỏ trống, DLX nhận với routing key gốc của message.
        },
    })
    async handleOrderCancelled(payload: OrderCancelledPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (event, tx) => {
            // Validate payload structure — defensive (publisher có thể gửi sai schema).
            if (!event.orderId || !Array.isArray(event.items) || event.items.length === 0) {
                throw new Error(`Invalid order.cancelled payload: missing orderId or items (orderId=${event.orderId})`);
            }

            // Sort skuIds ASC trước khi loop release — dù release không bị deadlock như reserve
            // (RELEASE chỉ cộng vào reserved_stock, không cần check available),
            // nhưng giữ pattern nhất quán với reserveStock để dễ predict behavior.
            const sortedItems = [...event.items].sort((a, b) => a.skuId.localeCompare(b.skuId)); // very important

            for (const item of sortedItems) {
                if (!item.skuId || item.qty <= 0) {
                    this.logger.warn(`Skip invalid item in order.cancelled: skuId=${item.skuId} qty=${item.qty}`);
                    continue;
                }

                const result = await this.stockService.releaseStock(tx, {
                    skuId: item.skuId,
                    qty: item.qty,
                    orderId: event.orderId,
                    actorId: event.actorId ?? 'SYSTEM',
                    reason: event.reason ?? 'order.cancelled',
                });

                this.logger.debug(
                    `Released stock: order=${event.orderId} sku=${item.skuId} qty=${item.qty} ` +
                        `balanceAfter=${result.balanceAfter} ledgerInserted=${result.ledgerInserted}`,
                );
            }

            this.logger.log(`Order ${event.orderId} cancelled — released ${sortedItems.length} item(s)`);
        });
    }
}
