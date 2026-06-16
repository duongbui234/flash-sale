import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { RedisService } from 'src/core/cache/redis.service';

const RECENT_AUTH_WINDOW_MS = 15 * 60 * 1000;

interface SessionMetadata {
    lastAuthAt?: number;
    createdAt?: number;
}

@Injectable()
export class RequireRecentAuthGuard implements CanActivate {
    constructor(private readonly redisServ: RedisService) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        if (context.getType() !== 'http') return true;

        const request = context.switchToHttp().getRequest<Request>();
        const sid = request.user?.sid;
        if (!sid) {
            throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
        }

        const sessionRaw = await this.redisServ.getClient().get(`session:${sid}`);
        if (!sessionRaw) {
            throw new UnauthorizedException('Phiên đăng nhập đã bị thu hồi');
        }

        const session = this.parseSession(sessionRaw);
        const lastAuthAt = session.lastAuthAt ?? session.createdAt;
        if (!lastAuthAt || Date.now() - lastAuthAt > RECENT_AUTH_WINDOW_MS) {
            throw new UnauthorizedException('Vui lòng đăng nhập lại để thực hiện thao tác nhạy cảm');
        }

        return true;
    }

    private parseSession(value: string): SessionMetadata {
        try {
            return JSON.parse(value) as SessionMetadata;
        } catch {
            return {};
        }
    }
}
