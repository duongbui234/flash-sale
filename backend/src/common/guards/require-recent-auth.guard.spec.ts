import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { mock, mockDeep } from 'jest-mock-extended';
import { RedisService } from 'src/core/cache/redis.service';
import { RequireRecentAuthGuard } from './require-recent-auth.guard';

function makeCtx(user?: { sid?: string }): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    ctx.getType.mockReturnValue('http');
    ctx.switchToHttp.mockReturnValue({ getRequest: () => ({ user }) } as never);
    return ctx;
}

describe('RequireRecentAuthGuard', () => {
    let redisService: ReturnType<typeof mockDeep<RedisService>>;
    let redisGet: jest.MockedFunction<any>;
    let guard: RequireRecentAuthGuard;

    beforeEach(() => {
        redisService = mockDeep<RedisService>();
        redisGet = jest.fn<any>();
        (redisService.getClient as jest.MockedFunction<any>).mockReturnValue({ get: redisGet });
        guard = new RequireRecentAuthGuard(redisService);
    });

    it('allows request when session has recent lastAuthAt', async () => {
        redisGet.mockResolvedValue(JSON.stringify({ lastAuthAt: Date.now() - 60_000 }));

        await expect(guard.canActivate(makeCtx({ sid: 'sid-1' }))).resolves.toBe(true);
        expect(redisGet).toHaveBeenCalledWith('session:sid-1');
    });

    it('rejects request when session is missing', async () => {
        redisGet.mockResolvedValue(null);

        await expect(guard.canActivate(makeCtx({ sid: 'sid-1' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects request when last strong auth is older than 15 minutes', async () => {
        redisGet.mockResolvedValue(JSON.stringify({ lastAuthAt: Date.now() - 16 * 60 * 1000 }));

        await expect(guard.canActivate(makeCtx({ sid: 'sid-1' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects request when request has no sid', async () => {
        await expect(guard.canActivate(makeCtx({}))).rejects.toThrow(UnauthorizedException);
        expect(redisGet).not.toHaveBeenCalled();
    });
    it('allows non-HTTP contexts without reading a session', async () => {
        const ctx = makeCtx();
        jest.mocked(ctx.getType).mockReturnValue('rpc');
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(redisGet).not.toHaveBeenCalled();
    });

    it('rejects malformed session metadata', async () => {
        redisGet.mockResolvedValue('{invalid-json');
        await expect(guard.canActivate(makeCtx({ sid: 'sid-1' }))).rejects.toThrow(UnauthorizedException);
    });

    it('allows a recent legacy session using createdAt', async () => {
        redisGet.mockResolvedValue(JSON.stringify({ createdAt: Date.now() - 60_000 }));
        await expect(guard.canActivate(makeCtx({ sid: 'sid-1' }))).resolves.toBe(true);
    });
});
