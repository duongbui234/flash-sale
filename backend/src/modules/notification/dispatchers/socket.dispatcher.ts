import { Injectable } from '@nestjs/common';
import { NotificationGateway } from '../realtime/notification.gateway';

export interface SocketPayload {
    id: string;
    type: string;
    title: string;
    body: string;
    metadata: Record<string, unknown>;
    createdAt: Date;
}

@Injectable()
export class SocketDispatcher {
    constructor(private readonly gateway: NotificationGateway) {}

    sendNew(userId: string, payload: SocketPayload): void {
        this.gateway.emitToUser(userId, 'notification:new', payload);
    }

    sendUnreadCount(userId: string, count: number): void {
        this.gateway.emitToUser(userId, 'notification:unread-count', { count });
    }

    sendRead(userId: string, id: string): void {
        this.gateway.emitToUser(userId, 'notification:read', { id });
    }
}
