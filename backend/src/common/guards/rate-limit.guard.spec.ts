import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { mock, mockDeep } from 'jest-mock-extended';
import { RedisService } from 'src/core/cache/redis.service';
import { RateLimitGuard } from './rate-limit.guard';

function makeCtx(opts: { type?: string; userId?: string; ip?: string | null; path?: string }): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    ctx.getType.mockReturnValue(opts.type ?? 'http');
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);
    // Pass ip as-is; guard falls back to 'unknown' when ip is null/undefined
    const ip = 'ip' in opts ? opts.ip : '127.0.0.1';
    const req = {
        user: opts.userId ? { id: opts.userId } : undefined,
        ip,
        path: opts.path ?? '/test',
    };
    ctx.switchToHttp.mockReturnValue({ getRequest: () => req } as never);
    return ctx;
}

describe('RateLimitGuard', () => {
    let redisService: ReturnType<typeof mockDeep<RedisService>>;
    let configService: ReturnType<typeof mock<ConfigService>>;
    let reflector: Reflector;
    let guard: RateLimitGuard;

    let pipeline: Record<string, jest.MockedFunction<any>>;

    beforeEach(() => {
        redisService = mockDeep<RedisService>();
        configService = mock<ConfigService>();
        reflector = new Reflector();
        guard = new RateLimitGuard(redisService, configService, reflector);

        pipeline = {
            zremrangebyscore: jest.fn().mockReturnThis(),
            zcard: jest.fn().mockReturnThis(),
            zadd: jest.fn().mockReturnThis(),
            expire: jest.fn().mockReturnThis(),
            exec: jest.fn(),
        };

        (redisService.getClient as jest.MockedFunction<any>).mockReturnValue({ pipeline: () => pipeline });

        // Default config fallbacks

        (configService.get as jest.MockedFunction<any>).mockReturnValue(undefined);
    });

    function mockExecCount(count: number | null) {
        pipeline.exec.mockResolvedValue(
            count !== null
                ? [
                      [null, 0],
                      [null, count],
                      [null, 1],
                      [null, 1],
                  ]
                : null,
        );
    }

    it('returns true for non-HTTP context (e.g. RabbitMQ)', async () => {
        const ctx = makeCtx({ type: 'rmq' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('allows request when under limit', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
        mockExecCount(0);
        const ctx = makeCtx({ userId: 'user-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('throws 429 when at or over limit', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ max: 5, windowMs: 60_000 });
        mockExecCount(5); // 5 >= limit of 5 → reject
        const ctx = makeCtx({ ip: '1.2.3.4' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
        mockExecCount(5);
        await expect(guard.canActivate(ctx)).rejects.toMatchObject({
            status: HttpStatus.TOO_MANY_REQUESTS,
        });
    });

    it('uses per-endpoint @RateLimit metadata over global defaults', async () => {
        const perEndpoint = { max: 3, windowMs: 10_000 };
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(perEndpoint);
        mockExecCount(2); // 2 < 3 → allow
        const ctx = makeCtx({ userId: 'user-2', path: '/checkout' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('uses IP as key when user is unauthenticated', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ max: 10, windowMs: 60_000 });
        mockExecCount(0);
        const ctx = makeCtx({ userId: undefined, ip: '10.0.0.1', path: '/public' });
        const result = await guard.canActivate(ctx);
        expect(result).toBe(true);
        const firstCallKey = pipeline.zremrangebyscore.mock.calls[0]![0] as string;
        expect(firstCallKey).toContain('10.0.0.1');
    });

    it('uses userId as key when authenticated', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ max: 10, windowMs: 60_000 });
        mockExecCount(0);
        const ctx = makeCtx({ userId: 'u-42', path: '/orders' });
        await guard.canActivate(ctx);
        const firstCallKey = pipeline.zremrangebyscore.mock.calls[0]![0] as string;
        expect(firstCallKey).toContain('u-42');
    });

    it('falls back to global env defaults when no metadata and config returns undefined', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);

        (configService.get as jest.MockedFunction<any>).mockReturnValue(undefined);
        mockExecCount(99); // 99 < 100 (default limit) → allow
        const ctx = makeCtx({ userId: 'u-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('falls back to "unknown" key when request.ip is null', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ max: 10, windowMs: 60_000 });
        mockExecCount(0);
        // ip explicitly null → triggers `ip ?? 'unknown'` branch in guard
        const ctx = makeCtx({ userId: undefined, ip: null, path: '/anon' });
        await guard.canActivate(ctx);
        const firstCallKey = pipeline.zremrangebyscore.mock.calls[0]![0] as string;
        expect(firstCallKey).toContain('unknown');
    });

    it('treats null pipeline results as count 0 (no rate-limit entry)', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ max: 5, windowMs: 60_000 });
        // exec returns null — guard uses 0 as currentCount via `?? 0`
        mockExecCount(null);
        const ctx = makeCtx({ userId: 'u-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });
});
