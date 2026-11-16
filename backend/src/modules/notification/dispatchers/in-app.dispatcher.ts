import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationType, Prisma } from 'src/generated/prisma/client';
import { SocketDispatcher } from './socket.dispatcher';
import { NotificationPreferenceService } from '../services/notification-preference.service';

export interface DispatchContext {
    eventId: string;
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    metadata: Record<string, unknown>;
}

@Injectable()
export class InAppDispatcher {
    private readonly logger = new Logger(InAppDispatcher.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly socket: SocketDispatcher,
        private readonly prefs: NotificationPreferenceService,
    ) {}

    /**
     * Insert in-app notification + socket fanout. Trả `notificationId` để caller (consumer)
     * thread vào EmailDispatcher → bật được layer idempotency thứ 2 (`EmailDeliveryLog.existsSent`).
     */
    async send(ctx: DispatchContext): Promise<{ notificationId: string }> {
        // Idempotent insert: unique (eventId, userId) — duplicate retry returns existing row.
        const created = await this.prisma.notification.upsert({
            where: { notif_event_user_unique: { eventId: ctx.eventId, userId: ctx.userId } },
            create: {
                userId: ctx.userId,
                eventId: ctx.eventId,
                type: ctx.type,
                title: ctx.title,
                body: ctx.body,
                metadata: ctx.metadata as Prisma.InputJsonObject,
            },
            update: {},
        });

        // Socket fan-out only when user enables (type, SOCKET).
        if (await this.prefs.isEnabled(ctx.userId, ctx.type, 'SOCKET')) {
            this.socket.sendNew(ctx.userId, {
                id: created.id,
                type: created.type,
                title: created.title,
                body: created.body,
                metadata: created.metadata as Record<string, unknown>,
                createdAt: created.createdAt,
            });
            const count = await this.prisma.notification.count({
                where: { userId: ctx.userId, isRead: false },
            });
            this.socket.sendUnreadCount(ctx.userId, count);
        }

        return { notificationId: created.id };
    }
}
