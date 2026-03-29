import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { RequestContext } from 'src/common/middleware/request-context';
import { Prisma } from 'src/generated/prisma/client';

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
     */
    log(entry: AuditEntry): void {
        this.prisma.auditLog
            .create({
                data: {
                    userId: entry.userId,
                    action: entry.action,
                    entityType: entry.entityType,
                    entityId: entry.entityId,
                    oldValue: entry.oldValue ?? undefined,
                    newValue: entry.newValue ?? undefined,
                    correlationId: RequestContext.getCorrelationId(),
                    ipAddress: RequestContext.getIp(),
                    userAgent: RequestContext.getUserAgent(),
                },
            })
            .catch((err: Error) => {
                // Audit write fail → log error, KHÔNG crash request
                this.logger.error(`AuditLog write failed: ${err.message}`, err.stack);
            });
    }
}
