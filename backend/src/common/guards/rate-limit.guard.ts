import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { RedisService } from 'src/core/cache/redis.service';

@Injectable()
export class RateLimitGuard implements CanActivate {
    private readonly maxRequests = 100;
    private readonly windowSeconds = 60;
    private readonly luaScript = `
        local count = redis.call('incr', KEYS[1])
        if count == 1 then
            redis.call('expire', KEYS[1], ARGV[1])
        end
        return count
    `;

    constructor(private readonly redisService: RedisService) {}

    // dùng luascript - chuẩn production
    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest();
        const ip = request.ip;
        const redisClient = this.redisService.getClient();

        const key = `rate_limit:${ip}`;

        // Tăng bộ đếm lên 1
        const curCount = (await redisClient.eval(this.luaScript, 1, key, this.windowSeconds)) as number;

        // Nếu vượt quá số request cho phép thì block
        if (curCount > this.maxRequests) {
            throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
        }

        return true;
    }

    // cách 2 pipeline - performance cao
    async canActivatePipeline(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest();
        const ip = request.ip;
        const redisClient = this.redisService.getClient();

        const key = `rate_limit:${ip}`;

        const pipeline = redisClient.pipeline();
        pipeline.incr(key);
        pipeline.expire(key, this.windowSeconds);
        const result = await pipeline.exec();
        // result = [[null, 1], [null, 60]]
        // results[0] = [error, value] của lệnh incr
        // results[1] = [error, value] của lệnh expire

        const curCount = result?.[0]?.[1] as number;

        if (curCount > this.maxRequests) {
            throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
        }

        return true;
    }

    // cách 3: đơn giản
    private async canActivateCommon(context: ExecutionContext): Promise<boolean> {
        const redisClient = this.redisService.getClient();
        const request = context.switchToHttp().getRequest();
        const ip = request.ip;
        const key = `rate_limit:${ip}`;

        // Tăng bộ đếm lên 1
        const curCount = await redisClient.incr(key);
        if (curCount === 1) {
            await redisClient.expire(key, this.windowSeconds);
        }

        // Nếu vượt quá số request cho phép thì block
        if (curCount > this.maxRequests) {
            throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
        }

        return true;
    }
}
