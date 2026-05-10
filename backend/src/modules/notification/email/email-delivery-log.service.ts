import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class EmailDeliveryLogService {
    constructor(private readonly prisma: PrismaService) {}

    async createQueued(input: { notificationId?: string; toEmail: string; subject: string }): Promise<string> {
        const row = await this.prisma.emailDeliveryLog.create({
            data: { ...input, status: 'QUEUED', attempts: 0 },
            select: { id: true },
        });
        return row.id;
    }

    async markSent(logId: string, providerId: string): Promise<void> {
        await this.prisma.emailDeliveryLog.update({
            where: { id: logId },
            data: { status: 'SENT', providerId, attempts: { increment: 1 } },
        });
    }

    async markFailed(logId: string, error: string, willRetry: boolean): Promise<void> {
        await this.prisma.emailDeliveryLog.update({
            where: { id: logId },
            data: {
                status: willRetry ? 'QUEUED' : 'FAILED',
                errorMessage: error.slice(0, 5000),
                attempts: { increment: 1 },
            },
        });
    }

    async existsSent(notificationId: string): Promise<boolean> {
        const r = await this.prisma.emailDeliveryLog.findFirst({
            where: { notificationId, status: 'SENT' },
            select: { id: true },
        });
        return !!r;
    }
}
