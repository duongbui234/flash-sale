import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { SocketDispatcher } from '../dispatchers/socket.dispatcher';

export interface ListOpts {
    cursor?: string;
    limit: number;
    filter?: 'all' | 'unread';
}

@Injectable()
export class NotificationService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly socket: SocketDispatcher,
    ) {}

    async list(userId: string, opts: ListOpts) {
        const where: Record<string, unknown> = { userId };
        if (opts.filter === 'unread') where.isRead = false;

        const items = await this.prisma.notification.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: opts.limit + 1,
            ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
        });
        const hasMore = items.length > opts.limit;
        const page = hasMore ? items.slice(0, -1) : items;
        const unreadCount = await this.prisma.notification.count({
            where: { userId, isRead: false },
        });
        return {
            items: page,
            nextCursor: hasMore ? page[page.length - 1].id : null,
            unreadCount,
        };
    }

    async unreadCount(userId: string): Promise<number> {
        return this.prisma.notification.count({ where: { userId, isRead: false } });
    }

    async markRead(userId: string, id: string): Promise<void> {
        const result = await this.prisma.notification.updateMany({
            where: { id, userId, isRead: false },
            data: { isRead: true, readAt: new Date() },
        });
        if (result.count === 0) {
            // either not found or already read — check existence to differentiate
            const exists = await this.prisma.notification.findFirst({
                where: { id, userId },
                select: { id: true },
            });
            if (!exists) throw new NotFoundException('Notification not found');
        }
        this.socket.sendRead(userId, id);
        const newCount = await this.unreadCount(userId);
        this.socket.sendUnreadCount(userId, newCount);
    }

    async markAllRead(userId: string): Promise<{ count: number }> {
        const result = await this.prisma.notification.updateMany({
            where: { userId, isRead: false },
            data: { isRead: true, readAt: new Date() },
        });
        this.socket.sendUnreadCount(userId, 0);
        return { count: result.count };
    }
}
