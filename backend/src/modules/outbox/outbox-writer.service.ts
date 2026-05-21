import { Injectable, Logger } from '@nestjs/common';
import { context, propagation } from '@opentelemetry/api';
import type { Prisma } from 'src/generated/prisma/client';
import type { OutboxAggregateType } from './constants/outbox-aggregate-types';

// ============================================================================
// OutboxWriter — helper ghi event vào outbox_events trong cùng tx với caller.
//
// Bắt buộc nhận `tx: Prisma.TransactionClient` (không phải PrismaClient gốc) để
// chạy inside tx của caller. Nếu caller fail → tx rollback → outbox row biến
// mất → đảm bảo atomicity giữa business write và event publish (giải quyết
// dual-write problem).
//
// Trace context capture: tại thời điểm ghi outbox, có thể đang ở trong active
// span (vd HTTP handler đang xử lý). Inject traceparent + tracestate vào JSONB
// column → khi publisher đọc lên publish AMQP, re-establish context → consumer
// bên kia thấy 1 trace tree liên tục.
// ============================================================================

export interface OutboxEventPayload {
    /** Loại aggregate phát event: "Order" | "Payment" | "Shop" | ... */
    aggregateType: OutboxAggregateType;
    /** ID của aggregate (UUID v7 dạng string). */
    aggregateId: string;
    /** Routing key + event type — vd "order.placed", "order.paid". */
    eventType: string;
    /** Body event JSON-serializable. Sẽ thành AMQP message body. */
    payload: Record<string, unknown>;
    /** Tuỳ chọn: override max retries (mặc định 5 từ schema). */
    maxRetries?: number;
}

@Injectable()
export class OutboxWriterService {
    private readonly logger = new Logger(OutboxWriterService.name);

    /**
     * Ghi 1 event vào outbox trong cùng tx với caller. Phải gọi inside
     * prisma.$transaction(async (tx) => { await writer.writeEvent(tx, ...) }).
     */
    async writeEvent(tx: Prisma.TransactionClient, event: OutboxEventPayload): Promise<void> {
        // Capture W3C trace context hiện tại (nếu đang trong span). Nếu không có
        // active span thì carrier rỗng — vẫn lưu được (consumer fallback root span).
        const carrier: Record<string, string> = {};
        propagation.inject(context.active(), carrier);
        const traceContext = Object.keys(carrier).length > 0 ? carrier : null;

        await tx.outboxEvent.create({
            data: {
                aggregateType: event.aggregateType,
                aggregateId: event.aggregateId,
                eventType: event.eventType,
                payload: event.payload as Prisma.InputJsonValue,
                traceContext: traceContext as Prisma.InputJsonValue | undefined,
                maxRetries: event.maxRetries ?? 5,
                // id, status, retryCount, createdAt → DB defaults
            },
        });

        this.logger.debug(
            `Outbox event written: type=${event.eventType} aggregate=${event.aggregateType}/${event.aggregateId}`,
        );
    }
}
