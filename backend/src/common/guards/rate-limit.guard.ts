import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { RedisService } from 'src/core/cache/redis.service';

interface JwtUser {
    id?: string;
}

@Injectable()
export class RateLimitGuard implements CanActivate {
    constructor(
        private readonly redisService: RedisService,
        private readonly configService: ConfigService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();
        const userId = (request.user as JwtUser | undefined)?.id;
        const ip = request.ip ?? 'unknown';
        const path = request.path;

        const limit = this.configService.get<number>('RATE_LIMIT_MAX') ?? 100;
        const windowMs = this.configService.get<number>('RATE_LIMIT_WINDOW_MS') ?? 60_000;
        const windowSec = Math.ceil(windowMs / 1000);

        // H-01: Key per-user (hoặc per-IP nếu chưa đăng nhập) + per-path
        const key = `rate_limit:${userId ?? ip}:${path}`;
        const now = Date.now();
        const windowStart = now - windowMs;
        // Member phải unique trong mỗi request để tránh ZADD ghi đè
        const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

        // H-02: Sliding window bằng Redis Sorted Set — atomic qua pipeline
        const pipeline = this.redisService.getClient().pipeline();
        pipeline.zremrangebyscore(key, 0, windowStart); // xóa entries cũ ngoài window
        pipeline.zcard(key); // đếm số request trong window
        pipeline.zadd(key, now, member); // thêm request hiện tại
        pipeline.expire(key, windowSec + 1); // TTL cleanup

        const results = await pipeline.exec();
        // results[1] = [error, count] của ZCARD (trước khi add request này)
        const currentCount = (results?.[1]?.[1] as number) ?? 0;

        if (currentCount >= limit) {
            throw new HttpException(
                `Quá nhiều request. Vui lòng thử lại sau ${windowSec} giây.`,
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }

        return true;
    }
}
