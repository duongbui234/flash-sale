import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import { RedisService } from '../cache/redis.service';

// ============================================================================
// SocketAuthService — xác thực một lần lúc bắt tay Socket.IO, dùng chung cho mọi gateway.
//
// Kiểm đúng như JwtAuthGuard của HTTP: chữ ký + hạn JWT, tokenType 'access',
// phiên `session:{sid}` còn sống và `sid` chưa bị blocklist. Nếu chỉ kiểm chữ ký,
// access token của phiên đã logout vẫn mở được kết nối realtime trong 15 phút.
// ============================================================================

interface JwtPayload {
    sub?: string;
    id?: string;
    userId?: string;
    sid?: string;
    exp?: number;
    tokenType?: string;
}

export interface SocketClaims {
    userId: string;
    sid: string;
    /** Unix seconds — hạn của access token. */
    exp: number;
}

@Injectable()
export class SocketAuthService {
    private readonly logger = new Logger(SocketAuthService.name);

    constructor(
        private readonly jwtService: JwtService,
        private readonly redisService: RedisService,
    ) {}

    /**
     * Trả claims nếu token hợp lệ và phiên còn sống, ngược lại trả null.
     *
     * Token đọc từ `handshake.auth.token` (trình duyệt), fallback header
     * `Authorization: Bearer` (client Node, app di động).
     */
    async authenticate(socket: Socket): Promise<SocketClaims | null> {
        const headerAuth = socket.handshake.headers?.authorization;
        const token =
            (socket.handshake.auth as { token?: string } | undefined)?.token ??
            (typeof headerAuth === 'string' ? headerAuth.replace(/^Bearer\s+/i, '') : undefined);
        if (!token) return null;

        try {
            const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
            const userId = payload.sub ?? payload.userId ?? payload.id;
            if (payload.tokenType !== 'access' || !userId || !payload.sid || !payload.exp) return null;

            const redis = this.redisService.getClient();
            const [session, blocked] = await Promise.all([
                redis.get(`session:${payload.sid}`),
                redis.get(`blocklist:sid:${payload.sid}`),
            ]);
            if (!session || blocked) return null;

            return { userId, sid: payload.sid, exp: payload.exp };
        } catch (err) {
            this.logger.debug(`Reject socket ${socket.id}: ${(err as Error).message}`);
            return null;
        }
    }

    /**
     * Ngắt socket đúng lúc access token hết hạn. Kết nối sống hàng giờ nhưng token
     * chỉ được kiểm lúc bắt tay — không hẹn giờ thì token hết hạn vẫn nhận tin.
     * Client thấy `io server disconnect`, làm mới token rồi nối lại.
     */
    disconnectAtExpiry(socket: Socket, exp: number): void {
        const remainingMs = exp * 1000 - Date.now();
        if (remainingMs <= 0) {
            socket.disconnect(true);
            return;
        }
        const timer = setTimeout(() => socket.disconnect(true), remainingMs);
        timer.unref(); // hẹn giờ không được giữ tiến trình sống lúc shutdown
        socket.once('disconnect', () => clearTimeout(timer));
    }
}
