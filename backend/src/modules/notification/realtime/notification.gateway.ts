import { Logger } from '@nestjs/common';
import {
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    WebSocketGateway,
    WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { RealtimeSessionRegistry, sessionRoom } from '../../../core/realtime/realtime-session.registry';
import { SocketAuthService } from '../../../core/realtime/socket-auth.service';

@WebSocketGateway({ namespace: '/notifications', cors: { origin: true, credentials: true } })
export class NotificationGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server!: Server;
    private readonly logger = new Logger(NotificationGateway.name);

    constructor(
        private readonly socketAuth: SocketAuthService,
        private readonly sessions: RealtimeSessionRegistry,
    ) {}

    afterInit(): void {
        this.sessions.register(this.server);
    }

    async handleConnection(socket: Socket): Promise<void> {
        // Cùng luật xác thực với /flash-sale và JwtAuthGuard: JWT + phiên còn sống
        const claims = await this.socketAuth.authenticate(socket);
        if (!claims) {
            socket.disconnect(true);
            return;
        }
        (socket.data as { userId?: string }).userId = claims.userId;
        await socket.join([`user:${claims.userId}`, sessionRoom(claims.sid)]);
        this.socketAuth.disconnectAtExpiry(socket, claims.exp);
        this.logger.debug(`socket connected user=${claims.userId} sid=${socket.id}`);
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
