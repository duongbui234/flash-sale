import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({ namespace: '/notifications', cors: { origin: true, credentials: true } })
export class NotificationGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server!: Server;
    private readonly logger = new Logger(NotificationGateway.name);

    constructor(private readonly jwt: JwtService) {}

    async handleConnection(socket: Socket): Promise<void> {
        const headerAuth = socket.handshake.headers?.authorization;
        const token =
            (socket.handshake.auth as { token?: string } | undefined)?.token ??
            (typeof headerAuth === 'string' ? headerAuth.replace(/^Bearer\s+/i, '') : undefined);

        if (!token) {
            this.logger.debug(`Reject socket ${socket.id}: missing token`);
            socket.disconnect(true);
            return;
        }
        try {
            const payload = this.jwt.verify<{ sub?: string; userId?: string; id?: string; tokenType?: string }>(token);
            if (payload.tokenType !== 'access') {
                socket.disconnect(true);
                return;
            }
            const userId = payload.sub ?? payload.userId ?? payload.id;
            if (!userId) {
                socket.disconnect(true);
                return;
            }
            (socket.data as { userId?: string }).userId = userId;
            await socket.join(`user:${userId}`);
            this.logger.debug(`socket connected user=${userId} sid=${socket.id}`);
        } catch (err) {
            this.logger.warn(`socket auth failed sid=${socket.id}: ${(err as Error).message}`);
            socket.disconnect(true);
        }
    }

    handleDisconnect(socket: Socket): void {
        const userId = (socket.data as { userId?: string }).userId ?? 'unknown';
        this.logger.debug(`socket disconnected user=${userId} sid=${socket.id}`);
    }

    emitToUser(userId: string, event: string, payload: unknown): void {
        // `this.server` đã là Namespace `/notifications` (NestJS inject Namespace cho gateway có namespace).
        // KHÔNG gọi `.of()` — Namespace không có method này, sẽ throw runtime.
        this.server.to(`user:${userId}`).emit(event, payload);
    }
}
