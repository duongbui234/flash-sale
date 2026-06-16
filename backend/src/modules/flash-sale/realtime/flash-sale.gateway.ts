import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
    ConnectedSocket,
    MessageBody,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    SubscribeMessage,
    WebSocketGateway,
    WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';

// ============================================================================
// FlashSaleGateway — Socket.IO namespace `/flash-sale`.
//
// Trách nhiệm:
//   - Auth qua JWT trong handshake.auth.token (verify → set client.userId)
//   - Track userSockets cho multi-tab fanout
//   - Subscribe campaign room cho buyer
//   - Server-side push: checkout_ready, stock_update, queue_position, campaign_ended,
//     order_result
//
// Multi-instance scaling: RedisIoAdapter đã wire ở main.ts → mọi emit() tự
// động propagate qua Redis Pub/Sub tới các pod khác.
// ============================================================================

interface AuthenticatedSocket extends Socket {
    userId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface JwtPayload {
    sub?: string;
    id?: string;
    userId?: string;
    tokenType?: string;
    [k: string]: unknown;
}

@WebSocketGateway({
    namespace: '/flash-sale',
    // CORS được cấu hình trong RedisIoAdapter.createIOServer
})
export class FlashSaleGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    server!: Server;

    private readonly logger = new Logger(FlashSaleGateway.name);

    /** Map<userId, Set<socketId>> — fanout xuống tất cả tab user đang mở. */
    private readonly userSockets = new Map<string, Set<string>>();

    constructor(
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
    ) {}

    /**
     * NestJS WebSocket lifecycle — gọi 1 lần khi gateway init xong.
     * Chỉ log để xác nhận server đã bind namespace.
     */
    afterInit(): void {
        this.logger.log('FlashSale Socket.IO gateway initialized (/flash-sale)');
    }

    /**
     * Hook chạy mỗi khi client mới connect tới namespace `/flash-sale`.
     *
     * Auth flow:
     *   1. Đọc JWT từ `client.handshake.auth.token` (FE truyền lúc `io(url, { auth: { token }})`).
     *      Fallback `Authorization: Bearer <token>` header nếu auth field không có.
     *   2. `jwtService.verifyAsync()` decode + validate signature.
     *   3. Set `client.userId` để server-side push targeted về sau dùng được.
     *   4. Track `userSockets` Map (1 user có thể mở nhiều tab → nhiều socketId).
     *
     * Fail bất kỳ bước nào → `client.disconnect()` ngay.
     *
     * @param client - Socket instance, augmented với optional `userId` field
     */
    async handleConnection(client: AuthenticatedSocket): Promise<void> {
        try {
            const headerAuth = client.handshake.headers?.authorization;
            const token =
                (client.handshake.auth as { token?: string } | undefined)?.token ??
                (typeof headerAuth === 'string' ? headerAuth.replace(/^Bearer\s+/i, '') : undefined);

            if (!token) {
                this.logger.debug(`Reject socket ${client.id}: missing token`);
                client.disconnect();
                return;
            }

            const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
                secret: this.configService.getOrThrow<string>('JWT_SECRET'),
            });
            if (payload.tokenType !== 'access') {
                client.disconnect();
                return;
            }

            const userId = payload.sub ?? payload.userId ?? payload.id;
            if (!userId) {
                client.disconnect();
                return;
            }

            client.userId = userId;
            const set = this.userSockets.get(userId) ?? new Set<string>();
            set.add(client.id);
            this.userSockets.set(userId, set);

            this.logger.debug(`Socket connected: ${client.id} (user ${userId})`);
        } catch (err) {
            this.logger.debug(`Reject socket ${client.id}: ${(err as Error).message}`);
            client.disconnect();
        }
    }

    /**
     * Hook chạy khi client disconnect (đóng tab, mất mạng, server kick...).
     *
     * Cleanup `userSockets` Map — tránh memory leak. Nếu user đó hết socket nào → xoá entry.
     *
     * @param client - Socket vừa disconnect
     */
    handleDisconnect(client: AuthenticatedSocket): void {
        if (!client.userId) return;
        const sockets = this.userSockets.get(client.userId);
        if (!sockets) return;
        sockets.delete(client.id);
        if (sockets.size === 0) this.userSockets.delete(client.userId);
    }

    // ── Client → Server events ────────────────────────────────────────

    /**
     * Client emit `subscribe_campaign` → join Socket.IO room `campaign:{cid}`.
     *
     * Sau khi join, mọi `server.to('campaign:{cid}').emit(...)` ở services khác sẽ tự
     * push về client này (broadcasts: stock_update, queue_position, campaign_ended).
     *
     * @param client - Socket connected
     * @param body - `{ campaignId: UUID }`
     * @returns Ack `{ event: 'subscribed', data: { campaignId } }` — Socket.IO callback pattern
     */
    @SubscribeMessage('subscribe_campaign')
    async onSubscribeCampaign(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() body: { campaignId: string },
    ) {
        const cid = body?.campaignId;
        if (typeof cid !== 'string' || !UUID_RE.test(cid)) {
            return { event: 'error', data: { reason: 'INVALID_CAMPAIGN_ID' } };
        }
        await client.join(`campaign:${cid}`);
        return { event: 'subscribed', data: { campaignId: cid } };
    }

    /**
     * Client emit `unsubscribe_campaign` → rời room (vd user navigate sang page khác).
     *
     * @param client - Socket
     * @param body - `{ campaignId }`
     */
    @SubscribeMessage('unsubscribe_campaign')
    async onUnsubscribeCampaign(
        @ConnectedSocket() client: AuthenticatedSocket,
        @MessageBody() body: { campaignId: string },
    ) {
        const cid = body?.campaignId;
        if (typeof cid !== 'string' || !UUID_RE.test(cid)) {
            return { event: 'error', data: { reason: 'INVALID_CAMPAIGN_ID' } };
        }
        await client.leave(`campaign:${cid}`);
        return { event: 'unsubscribed', data: { campaignId: cid } };
    }

    // ── Server → Client push (gọi từ services) ────────────────────────

    /**
     * Push event `checkout_ready` tới 1 user cụ thể (mọi tab user đó đang mở).
     *
     * Gọi từ {@link FlashSaleQueueService.processBatch} sau khi pop user khỏi queue
     * và cấp checkout token. FE nhận event → mở CheckoutReadyDialog.
     *
     * @param userId - User ID nhận event
     * @param payload - `{ campaignId, expiresInSeconds: 300, message }`
     */
    notifyCheckoutReady(
        userId: string,
        payload: { campaignId: string; expiresInSeconds: number; message: string },
    ): void {
        this.emitToUser(userId, 'checkout_ready', payload);
    }

    /**
     * Broadcast `stock_update` tới room `campaign:{cid}` — mọi user đang xem.
     *
     * Gọi từ queue worker mỗi tick + sau mỗi purchase thành công.
     *
     * @param campaignId - UUID campaign
     * @param stocks - Map `{ skuId: remainingStock }`
     */
    broadcastStockUpdate(campaignId: string, stocks: Record<string, number>): void {
        this.server.to(`campaign:${campaignId}`).emit('stock_update', {
            campaignId,
            stocks,
            updatedAt: new Date().toISOString(),
        });
    }

    /**
     * Broadcast `queue_position` tới room — cập nhật tổng số người trong queue.
     *
     * FE dùng để render progress bar "còn N người trước bạn".
     *
     * @param campaignId - UUID campaign
     * @param data - `{ totalInQueue, lastBatchSize: số user vừa được pop }`
     */
    broadcastQueueUpdate(campaignId: string, data: { totalInQueue: number; lastBatchSize: number }): void {
        this.server.to(`campaign:${campaignId}`).emit('queue_position', data);
    }

    /**
     * Broadcast `campaign_ended` — báo cho mọi user đang xem rằng campaign đã kết thúc.
     *
     * Gọi từ {@link FlashSaleReconcileService.reconcile} sau khi cleanup xong.
     *
     * @param campaignId - UUID campaign
     */
    broadcastCampaignEnded(campaignId: string): void {
        this.server.to(`campaign:${campaignId}`).emit('campaign_ended', {
            campaignId,
            endedAt: new Date().toISOString(),
        });
    }

    /**
     * Push `order_result` (success/failed) tới 1 user.
     *
     * Gọi từ {@link FlashSaleOrderService.placeOrder} sau khi DB tx commit/fail.
     * FE dùng để toast + redirect (nếu success) hoặc retry (nếu fail).
     *
     * @param userId - User mua hàng
     * @param payload - `{ campaignId, status: 'success' | 'failed', orderId?, message }`
     */
    notifyOrderResult(
        userId: string,
        payload: { campaignId: string; status: 'success' | 'failed'; orderId?: string; message: string },
    ): void {
        this.emitToUser(userId, 'order_result', payload);
    }

    /**
     * Helper internal — fanout 1 event tới tất cả socketId của 1 userId.
     *
     * Tại sao không dùng room `user:{userId}`? Vì cần emit đến socket cụ thể (không broadcast),
     * Map lookup O(1) nhanh hơn Redis adapter pubsub round-trip.
     *
     * @param userId - Target user
     * @param event - Tên event Socket.IO
     * @param payload - Bất kỳ JSON-serializable payload nào
     */
    private emitToUser(userId: string, event: string, payload: unknown): void {
        const sockets = this.userSockets.get(userId);
        if (!sockets || sockets.size === 0) return;
        for (const socketId of sockets) {
            this.server.to(socketId).emit(event, payload);
        }
    }
}
