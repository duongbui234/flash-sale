import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { RedisService } from 'src/core/cache/redis.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

interface JwtPayload {
    sub: string;
    role: string;
    sid: string;
    exp: number;
    tokenType: 'access' | 'refresh';
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
    constructor(
        private readonly jwtServ: JwtService,
        private readonly redisServ: RedisService,
        private readonly reflector: Reflector,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        // Skip non-HTTP context (vd RabbitMQ message từ @RabbitSubscribe consumer,
        // WebSocket gateway, gRPC). Global APP_GUARD áp lên mọi context, nhưng
        // JWT chỉ có nghĩa với HTTP request — context khác trả true (no-op).
        if (context.getType() !== 'http') return true;

        // H-13: skip JWT check cho các endpoint được đánh dấu @Public()
        const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (isPublic) return true;

        const request = context.switchToHttp().getRequest<Request>();

        // Trich xuat token tu header
        const token = this.extractTokenFromHeader(request);
        if (!token) {
            throw new UnauthorizedException('Token không tồn tại');
        }
        try {
            const payload = await this.jwtServ.verifyAsync<JwtPayload>(token);
            if (payload.tokenType !== 'access') {
                throw new UnauthorizedException('Token không hợp lệ');
            }

            if (!payload.sid) {
                throw new UnauthorizedException('Token không hợp lệ');
            }

            const redisClient = this.redisServ.getClient();
            // Allowlist phiên active: logout/reuse detection chỉ cần DEL session:{sid}.
            const session = await redisClient.get(`session:${payload.sid}`);
            if (!session) {
                throw new UnauthorizedException('Phiên đăng nhập đã bị thu hồi');
            }

            // Giữ blocklist ngắn hạn để tương thích access token cũ đang trong 15 phút cuối.
            const isBlocked = await redisClient.get(`blocklist:sid:${payload.sid}`);
            if (isBlocked) {
                throw new UnauthorizedException('Token / Phiên đăng nhập đã bị thu hồi');
            }

            // 2. Map payload info to Request
            request.user = {
                id: payload.sub,
                role: payload.role,
                sid: payload.sid,
                exp: payload.exp,
            };
        } catch (error) {
            if (error instanceof UnauthorizedException) {
                throw error;
            }
            throw new UnauthorizedException('Token không hợp lệ');
        }

        return true;
    }

    private extractTokenFromHeader(request: Request): string | undefined {
        const [type, token] = request.headers.authorization?.split(' ') ?? [];
        return type === 'Bearer' ? token : undefined;
    }
}
