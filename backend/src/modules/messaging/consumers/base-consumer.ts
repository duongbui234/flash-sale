import { Logger } from '@nestjs/common';
import { Nack } from '@golevelup/nestjs-rabbitmq';
import { context, propagation, ROOT_CONTEXT } from '@opentelemetry/api';
import type { ConsumeMessage } from 'amqplib';
import type { Prisma } from 'src/generated/prisma/client';
import type { PrismaService } from 'src/core/database/prisma.service';
import type { DrainTracker } from 'src/lifecycle/drain-tracker.service';
import type { ProcessedEventService } from './processed-event.service';

// ============================================================================
// BaseConsumer — abstract class wrap @RabbitSubscribe handler theo Template Method.
//
// Subclass implement business handler thuần, BaseConsumer xử lý cross-cutting:
//   1. Extract eventId từ AMQP header → dedup
//   2. Extract W3C traceparent từ AMQP header → bridge trace context
//   3. Wrap business handler trong prisma.$transaction (dedup + business atomic)
//   4. Catch error → Nack(false) → message route to DLX
//
// Subclass usage:
//   class XxxConsumer extends BaseConsumer {
//     consumerName = 'xxx';
//     @RabbitSubscribe({ exchange, routingKey, queue, queueOptions: { deadLetterExchange: 'orders.dlx' } })
//     async handle(payload, raw) {
//       return this.dispatch(payload, raw, async (p, tx) => {
//         await this.businessLogic(p, tx);
//       });
//     }
//   }
// ============================================================================

export abstract class BaseConsumer {
    /** Tên consumer — dùng cho dedup scope + logging. Subclass override. */
    protected abstract readonly consumerName: string;

    protected readonly logger: Logger;

    constructor(
        protected readonly prisma: PrismaService,
        protected readonly processedEvents: ProcessedEventService,
        // Phase 13 — optional drain tracker. Subclasses can pass via DI to enable
        // graceful-shutdown drain tracking; backward-compatible (undefined = no-op).
        protected readonly drainTracker?: DrainTracker,
    ) {
        // Logger context lấy tên class subclass (vd "StockReservationConsumer").
        this.logger = new Logger(this.constructor.name);
    }

    /**
     * Template method — wrap business handler trong dedup + tx + trace context.
     *
     * @param payload - JSON message body từ AMQP (auto-deserialized bởi Golevelup)
     * @param raw - Raw ConsumeMessage để truy cập headers, properties
     * @param handler - Business logic, nhận payload + tx (đã thuộc dedup tx, dùng chung)
     * @returns undefined → ack message; Nack(false) → reject + route DLX
     */
    protected async dispatch<T>(
        payload: T,
        raw: ConsumeMessage,
        handler: (payload: T, tx: Prisma.TransactionClient) => Promise<void>,
    ): Promise<Nack | undefined> {
        // ─── Trace context bridge ────────────────────────────────────────
        // Extract traceparent + tracestate từ AMQP message header → restore active context.
        // amqplib auto-instrument cũng làm việc này, nhưng manual extract đảm bảo
        // BaseConsumer.dispatch chạy trong context dù instrumentation timing có gotcha.
        const headers = raw.properties.headers ?? {};
        const carrier: Record<string, string> = {};
        if (typeof headers['traceparent'] === 'string') carrier['traceparent'] = headers['traceparent'];
        if (typeof headers['tracestate'] === 'string') carrier['tracestate'] = headers['tracestate'];
        const extractedCtx = propagation.extract(ROOT_CONTEXT, carrier);

        return await context.with(extractedCtx, async () => {
            // Phase 13 — drain tracking (opt-in via constructor).
            this.drainTracker?.enter('mq-handler');
            try {
                // ─── Extract eventId cho dedup ────────────────────────────────
                // Publisher (Step 5) đã set messageId = outbox.id.toString() và header x-event-id.
                // Ưu tiên header (semantic explicit), fallback messageId (AMQP standard property).
                const headerEventId = typeof headers['x-event-id'] === 'string' ? headers['x-event-id'] : undefined;
                const messageId = typeof raw.properties.messageId === 'string' ? raw.properties.messageId : undefined;
                const eventId: string | undefined = headerEventId ?? messageId;

                if (!eventId) {
                    // Message không có eventId → không dedup được. Log warning + xử lý anyway.
                    // Edge case: external producer publish event không qua Outbox → không có id.
                    this.logger.warn(
                        `Message missing eventId on consumer "${this.consumerName}" — proceeding without dedup`,
                    );
                }

                // ─── Atomic dedup + business work trong cùng tx ──────────────
                try {
                    await this.prisma.$transaction(async (tx) => {
                        if (eventId) {
                            const isFirstTime = await this.processedEvents.markProcessed(
                                tx,
                                eventId,
                                this.consumerName,
                            );
                            if (!isFirstTime) {
                                // Đã xử lý rồi → skip business + ack message (success — nothing to do).
                                return;
                            }
                        }

                        // First time hoặc no-eventId → run business handler trong tx.
                        // Handler có thể dùng tx để compose nested writes (vd InventoryLedger insert).
                        await handler(payload, tx);
                    });

                    // Tx commit thành công → ack message (return undefined).
                    return undefined;
                } catch (err) {
                    // Bất kỳ exception nào (business throw, DB constraint, network) → Nack(false).
                    // Queue config phải có x-dead-letter-exchange='orders.dlx' để message route DLX.
                    // Nếu không có DLX → message bị drop. Subclass tự đảm bảo @RabbitSubscribe options.
                    const errMsg = (err as Error).message;
                    this.logger.error(
                        `Consumer "${this.consumerName}" handler failed for event ${eventId ?? 'unknown'}: ${errMsg}`,
                        (err as Error).stack,
                    );
                    return new Nack(false);
                }
            } finally {
                this.drainTracker?.exit('mq-handler');
            }
        });
    }
}
