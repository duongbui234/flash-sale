import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { mock, mockDeep } from 'jest-mock-extended';
import { RedisService } from 'src/core/cache/redis.service';
import { JwtAuthGuard } from './jwt-auth.guard';

function makeCtx(opts: { type?: string; authorization?: string }): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    const type = opts.type ?? 'http';
    ctx.getType.mockReturnValue(type);
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);

    const req: Record<string, unknown> = {
        headers: opts.authorization ? { authorization: opts.authorization } : {},
        user: undefined,
    };
    ctx.switchToHttp.mockReturnValue({ getRequest: () => req } as never);
    return ctx;
}

describe('JwtAuthGuard', () => {
    let jwtService: ReturnType<typeof mock<JwtService>>;
    let redisService: ReturnType<typeof mockDeep<RedisService>>;
    let reflector: Reflector;
    let guard: JwtAuthGuard;

    let redisGetMock: jest.MockedFunction<any>;

    beforeEach(() => {
        jwtService = mock<JwtService>();
        redisService = mockDeep<RedisService>();
        reflector = new Reflector();
        guard = new JwtAuthGuard(jwtService, redisService, reflector);

        redisGetMock = jest.fn<any>();

        (redisService.getClient as jest.MockedFunction<any>).mockReturnValue({ get: redisGetMock });
    });

    it('returns true for non-HTTP context (e.g. RabbitMQ)', async () => {
        const ctx = makeCtx({ type: 'rmq' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('returns true for @Public() endpoint', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);
        const ctx = makeCtx({});
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('throws Unauthorized when no token', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const ctx = makeCtx({});
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('throws Unauthorized when authorization is not Bearer', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const ctx = makeCtx({ authorization: 'Basic sometoken' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('maps payload to request.user and returns true for valid token', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const payload = { sub: 'user-1', role: 'BUYER', sid: 'sid-1', exp: 9999999999 };

        (jwtService.verifyAsync as jest.MockedFunction<any>).mockResolvedValue(payload);
        redisGetMock.mockResolvedValue(null); // not blocked

        const ctx = makeCtx({ authorization: 'Bearer valid.token.here' });
        const result = await guard.canActivate(ctx);
        expect(result).toBe(true);

        const req = ctx.switchToHttp().getRequest();
        expect(req.user).toEqual({ id: 'user-1', role: 'BUYER', sid: 'sid-1', exp: 9999999999 });
    });

    it('throws Unauthorized when SID is in Redis blocklist', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const payload = { sub: 'user-1', role: 'BUYER', sid: 'blocked-sid', exp: 9999999999 };

        (jwtService.verifyAsync as jest.MockedFunction<any>).mockResolvedValue(payload);
        redisGetMock.mockResolvedValue('1'); // blocked

        const ctx = makeCtx({ authorization: 'Bearer blocked.token' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('throws Unauthorized when JWT verification fails (expired/invalid)', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);

        (jwtService.verifyAsync as jest.MockedFunction<any>).mockRejectedValue(new Error('jwt expired'));

        const ctx = makeCtx({ authorization: 'Bearer bad.token' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('re-throws UnauthorizedException from inside the try block (blocklist check throws)', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const payload = { sub: 'user-1', role: 'BUYER', sid: 'sid-1', exp: 9999999999 };

        (jwtService.verifyAsync as jest.MockedFunction<any>).mockResolvedValue(payload);
        redisGetMock.mockRejectedValue(new UnauthorizedException('direct throw'));

        const ctx = makeCtx({ authorization: 'Bearer some.token' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('skips blocklist check when payload has no sid', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        const payload = { sub: 'user-1', role: 'BUYER', sid: '', exp: 9999999999 };

        (jwtService.verifyAsync as jest.MockedFunction<any>).mockResolvedValue(payload);

        const ctx = makeCtx({ authorization: 'Bearer no.sid.token' });
        const result = await guard.canActivate(ctx);
        expect(result).toBe(true);
        expect(redisGetMock).not.toHaveBeenCalled();
    });
});
