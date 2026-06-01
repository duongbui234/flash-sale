import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { RequestContext } from 'src/common/middleware/request-context';
import { Prisma } from 'src/generated/prisma/client';
import { maskPiiDeep } from 'src/common/pii/pii.masker';

export interface AuditEntry {
    userId?: string;
    action: string; // "product.price.updated", "order.cancelled"
    entityType: string; // "Product", "Order", "User"
    entityId: string;
    oldValue?: Prisma.InputJsonValue;
    newValue?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
    private readonly logger = new Logger(AuditService.name);

    constructor(private readonly prisma: PrismaService) {}

    /**
     * Ghi audit log — fire-and-forget, không block response.
     * Tự động lấy correlationId, IP, userAgent từ RequestContext.
     *
     * Phase 16 — PII trong oldValue/newValue masked qua maskPiiDeep trước khi store.
     * ipAddress KEEP raw (audit forensic needs real IP).
     */
    log(entry: AuditEntry): void {
        // Capture ĐỒNG BỘ ngay khi được gọi — tránh mất AsyncLocalStorage context
        // nếu caller đã qua một await boundary trước đó
        const correlationId = RequestContext.getCorrelationId();
        const ipAddress = RequestContext.getIp();
        const userAgent = RequestContext.getUserAgent();

        // Phase 16 — Mask PII trong JSONB fields. ipAddress giữ raw cho forensic.
        const cleanedOld = entry.oldValue !== undefined ? maskPiiDeep(entry.oldValue) : undefined;
        const cleanedNew = entry.newValue !== undefined ? maskPiiDeep(entry.newValue) : undefined;

        this.prisma.auditLog
            .create({
                data: {
                    userId: entry.userId,
                    action: entry.action,
                    entityType: entry.entityType,
                    entityId: entry.entityId,
                    oldValue: cleanedOld ?? undefined,
                    newValue: cleanedNew ?? undefined,
                    correlationId,
                    ipAddress,
                    userAgent,
                },
            })
            .catch((err: Error) => {
                // Audit write fail → log error, KHÔNG crash request
                this.logger.error(`AuditLog write failed: ${err.message}`, err.stack);
            });
    }
}
