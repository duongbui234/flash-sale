import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from 'src/generated/prisma/client';

// ============================================================================
// ProcessedEventService — Inbox Pattern dedup for consumer-side at-least-once.
//
// RabbitMQ delivery at-least-once: handler có thể chạy 2 lần (mất ack do network).
// Bảng processed_events(event_id, consumer) composite PK — INSERT ON CONFLICT DO
// NOTHING. Insert thành công → first time. Conflict → đã xử lý → skip.
//
// Bắt buộc gọi INSIDE same tx với business handler để atomic. Nếu business fail,
// dedup row cũng rollback → re-delivery retry an toàn.
// ============================================================================

@Injectable()
export class ProcessedEventService {
    private readonly logger = new Logger(ProcessedEventService.name);

    /**
     * Atomic dedup check + claim.
     * @returns true nếu first time (handler nên chạy); false nếu duplicate (skip).
     */
    async markProcessed(tx: Prisma.TransactionClient, eventId: string, consumer: string): Promise<boolean> {
        // INSERT ON CONFLICT DO NOTHING RETURNING — Postgres atomic dedup.
        // Composite PK (event_id, consumer): cùng event N consumer xử lý độc lập,
        // chỉ dedup trong scope của consumer hiện tại.
        const result = await tx.$queryRaw<Array<{ event_id: string }>>`
            INSERT INTO platform.processed_events (event_id, consumer)
            VALUES (${eventId}, ${consumer})
            ON CONFLICT DO NOTHING
            RETURNING event_id
        `;

        const isFirstTime = result.length > 0;
        if (!isFirstTime) {
            this.logger.debug(`Event ${eventId} already processed by consumer "${consumer}" — skip`);
        }
        return isFirstTime;
    }
}
