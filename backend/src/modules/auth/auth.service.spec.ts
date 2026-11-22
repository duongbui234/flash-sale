import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { AuthzService } from 'src/modules/authz/authz.service';
import { AuditService } from 'src/core/audit/audit.service';
import { RealtimeSessionRegistry } from 'src/core/realtime/realtime-session.registry';
import { AuthService } from './auth.service';

// Helper: typed jest.fn that avoids 'never' inference with @jest/globals
const fn = <T = any>() => jest.fn<(...args: any[]) => Promise<T>>();
type MockRedis = Record<string, ReturnType<typeof jest.fn<(...args: any[]) => any>>>;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// ── bcrypt mock ───────────────────────────────────────────────────────────────
jest.mock('bcrypt', () => ({
    hash: jest.fn<() => Promise<string>>().mockResolvedValue('hashed-password'),
    compare: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
}));

import * as bcrypt from 'bcrypt';
const mockHash = bcrypt.hash as jest.MockedFunction<(...args: any[]) => Promise<any>>;
const mockCompare = bcrypt.compare as jest.MockedFunction<(...args: any[]) => Promise<any>>;

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeUser(overrides: Record<string, unknown> = {}) {
    return {
        id: 'user-1',
        email: 'test@example.com',
        password: 'hashed-password',
        name: 'Test User',
        role: 'USER',
        deleted: 0,
        ...overrides,
    };
}

function makeRedisClient(): MockRedis {
    return {
        get: fn<string | null>().mockResolvedValue(null),
        del: fn<number>().mockResolvedValue(1),
        incr: fn<number>().mockResolvedValue(1),
        expire: fn<number>().mockResolvedValue(1),
        zadd: fn<number>().mockResolvedValue(1),
        zrem: fn<number>().mockResolvedValue(1),
        zrange: fn<string[]>().mockResolvedValue([]),
        zcard: fn<number>().mockResolvedValue(1),
        set: fn<string>().mockResolvedValue('OK'),
        getdel: fn<string | null>().mockResolvedValue(null),
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('AuthService', () => {
    let service: AuthService;
    let prisma: DeepMockProxy<PrismaService>;
    let jwtServ: DeepMockProxy<JwtService>;
    let redisServ: DeepMockProxy<RedisService>;
    let authzServ: DeepMockProxy<AuthzService>;
    let auditServ: DeepMockProxy<AuditService>;
    let configService: DeepMockProxy<ConfigService>;
    let realtimeSessions: DeepMockProxy<RealtimeSessionRegistry>;
    let redisClient: MockRedis;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        jwtServ = mockDeep<JwtService>();
        redisServ = mockDeep<RedisService>();
        authzServ = mockDeep<AuthzService>();
        auditServ = mockDeep<AuditService>();
        configService = mockDeep<ConfigService>();
        realtimeSessions = mockDeep<RealtimeSessionRegistry>();

        redisClient = makeRedisClient();
        redisServ.getClient.mockReturnValue(redisClient as any);

        // Default: config returns undefined (use default 12)
        configService.get.mockReturnValue(undefined);
        configService.getOrThrow.mockReturnValue('refresh-secret');

        // Default JWT mocks
        jwtServ.sign.mockReturnValue('mock-token');
        jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });

        // Default authz: return empty permissions
        authzServ.getPermissionsForRole.mockResolvedValue([]);

        // Default audit: fire and forget void
        auditServ.log.mockReturnValue(undefined);

        // Default prisma transaction: pass through to callback
        prisma.$transaction.mockImplementation(async (fn: (tx: PrismaService) => Promise<unknown>) => fn(prisma));

        const ref = await Test.createTestingModule({
            providers: [
                AuthService,
                { provide: PrismaService, useValue: prisma },
                { provide: JwtService, useValue: jwtServ },
                { provide: RedisService, useValue: redisServ },
                { provide: AuthzService, useValue: authzServ },
                { provide: AuditService, useValue: auditServ },
                { provide: ConfigService, useValue: configService },
                { provide: RealtimeSessionRegistry, useValue: realtimeSessions },
            ],
        }).compile();

        service = ref.get(AuthService);

        // Reset bcrypt mocks between tests (clear call counts + reset return values)
        mockHash.mockClear();
        mockHash.mockResolvedValue('hashed-password');
        mockCompare.mockClear();
        mockCompare.mockResolvedValue(true);
    });

    // ── register ─────────────────────────────────────────────────────────────

    describe('register', () => {
        it('creates a user and returns tokens on success', async () => {
            const user = makeUser();
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(user as never);

            const result = await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(result).toHaveProperty('accessToken');
            expect(result).toHaveProperty('refreshToken');
            expect(result).toHaveProperty('permissions');
        });

        it('hashes password before storing', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(mockHash).toHaveBeenCalledWith('Pass123!', expect.any(Number));
            const createCall = prisma.user.create.mock.calls[0][0] as { data: { password: string } };
            expect(createCall.data.password).toBe('hashed-password');
        });

        it('uses saltRounds from config when provided', async () => {
            configService.get.mockReturnValue(10);
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(mockHash).toHaveBeenCalledWith('Pass123!', 10);
        });

        it('defaults to saltRounds=12 when config returns undefined', async () => {
            configService.get.mockReturnValue(undefined);
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(mockHash).toHaveBeenCalledWith('Pass123!', 12);
        });

        it('throws ConflictException when email already exists', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);

            await expect(
                service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' }),
            ).rejects.toThrow(ConflictException);
        });

        it('throws ConflictException with Vietnamese message on duplicate email', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);

            await expect(
                service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' }),
            ).rejects.toThrow('Email đã tồn tại');
        });

        it('fires audit log after successful registration', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(auditServ.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'user.registered', entityType: 'User' }),
            );
        });

        it('stores refresh token in redis with 7d TTL', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(redisClient.set).toHaveBeenCalledWith(
                expect.stringContaining('refresh_token:'),
                hashToken('mock-token'),
                'EX',
                7 * 24 * 60 * 60,
            );
        });

        it('stores active session allowlist in redis with 7d TTL', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(redisClient.set).toHaveBeenCalledWith(
                expect.stringContaining('session:'),
                expect.stringContaining('"userId":"user-1"'),
                'EX',
                7 * 24 * 60 * 60,
            );
        });

        it('calls getPermissionsForRole with user role after registration', async () => {
            const user = makeUser({ role: 'USER' });
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(user as never);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(authzServ.getPermissionsForRole).toHaveBeenCalledWith('USER');
        });
    });

    // ── login ─────────────────────────────────────────────────────────────────

    describe('login', () => {
        it('returns tokens on valid credentials', async () => {
            const user = makeUser();
            prisma.user.findUnique.mockResolvedValue(user as never);
            mockCompare.mockResolvedValue(true);

            const result = await service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1');

            expect(result).toHaveProperty('accessToken');
            expect(result).toHaveProperty('refreshToken');
        });

        it('fires audit log on successful login', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            mockCompare.mockResolvedValue(true);

            await service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1');

            expect(auditServ.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.login.success' }));
        });

        it('deletes login attempt counters on successful login', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            mockCompare.mockResolvedValue(true);

            await service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1');

            expect(redisClient.del).toHaveBeenCalledWith(
                expect.stringContaining('login_attempts:email:'),
                expect.stringContaining('login_attempts:ip:'),
            );
        });

        it('throws UnauthorizedException when user not found (always runs bcrypt)', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            // bcrypt.compare with DUMMY_HASH returns false for any real password
            mockCompare.mockResolvedValue(false);

            await expect(
                service.login({ email: 'notexist@example.com', password: 'Pass123!' }, '127.0.0.1'),
            ).rejects.toThrow(UnauthorizedException);
        });

        it('always calls bcrypt.compare even when user does not exist (timing attack protection)', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);

            await expect(
                service.login({ email: 'notexist@example.com', password: 'Pass123!' }, '127.0.0.1'),
            ).rejects.toThrow(UnauthorizedException);

            // Must always call compare (with DUMMY_HASH when user not found)
            expect(mockCompare).toHaveBeenCalledTimes(1);
        });

        it('throws UnauthorizedException when password is wrong', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            mockCompare.mockResolvedValue(false);

            await expect(
                service.login({ email: 'test@example.com', password: 'WrongPass' }, '127.0.0.1'),
            ).rejects.toThrow(UnauthorizedException);
        });

        it('increments login attempt counters on failed login', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);

            await expect(service.login({ email: 'test@example.com', password: 'Wrong' }, '127.0.0.1')).rejects.toThrow(
                UnauthorizedException,
            );

            expect(redisClient.incr).toHaveBeenCalledTimes(2); // email + ip
        });

        it('fires audit login.failed on bad credentials', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);

            await expect(
                service.login({ email: 'test@example.com', password: 'Wrong' }, '127.0.0.1'),
            ).rejects.toThrow();

            expect(auditServ.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.login.failed' }));
        });

        it('throws UnauthorizedException with email-block message when email attempts >= 5', async () => {
            redisClient.get = fn<string | null>()
                .mockResolvedValueOnce('5') // emailAttempts = 5 → blocked
                .mockResolvedValueOnce('0'); // ipAttempts = 0
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            // bcrypt still runs first (timing normalization)
            mockCompare.mockResolvedValue(true);

            await expect(
                service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1'),
            ).rejects.toThrow('Tài khoản bị tạm khóa');
        });

        it('throws UnauthorizedException with ip-block message when ip attempts >= 20', async () => {
            redisClient.get = fn<string | null>()
                .mockResolvedValueOnce('0') // emailAttempts = 0
                .mockResolvedValueOnce('20'); // ipAttempts = 20 → blocked
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            mockCompare.mockResolvedValue(true);

            await expect(
                service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1'),
            ).rejects.toThrow('IP bị tạm khóa');
        });

        it('email-block check fires AFTER bcrypt (timing normalization order)', async () => {
            const callOrder: string[] = [];
            redisClient.get = fn<string | null>().mockResolvedValueOnce('5').mockResolvedValueOnce('0');
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            mockCompare.mockImplementation(() => {
                callOrder.push('bcrypt');
                return Promise.resolve(true);
            });

            await expect(
                service.login({ email: 'test@example.com', password: 'Pass123!' }, '127.0.0.1'),
            ).rejects.toThrow();

            // bcrypt must have been called (normalization) before block decision
            expect(callOrder).toContain('bcrypt');
        });

        it('sets expire=900s on email counter when it is the first failure', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);
            redisClient.incr = fn<number>()
                .mockResolvedValueOnce(1) // first email failure → set expire
                .mockResolvedValueOnce(1); // first ip failure → set expire

            await expect(
                service.login({ email: 'test@example.com', password: 'Wrong' }, '127.0.0.1'),
            ).rejects.toThrow();

            expect(redisClient.expire).toHaveBeenCalledWith(expect.stringContaining('login_attempts:email:'), 15 * 60);
        });

        it('sets expire=3600s on ip counter when it is the first failure', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);
            redisClient.incr = fn<number>()
                .mockResolvedValueOnce(1) // first email failure
                .mockResolvedValueOnce(1); // first ip failure → expire

            await expect(
                service.login({ email: 'test@example.com', password: 'Wrong' }, '127.0.0.1'),
            ).rejects.toThrow();

            expect(redisClient.expire).toHaveBeenCalledWith(expect.stringContaining('login_attempts:ip:'), 60 * 60);
        });

        it('does NOT set expire when email counter > 1 (already expiring)', async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            mockCompare.mockResolvedValue(false);
            redisClient.incr = fn<number>()
                .mockResolvedValueOnce(3) // email: not first failure
                .mockResolvedValueOnce(3); // ip: not first failure

            await expect(
                service.login({ email: 'test@example.com', password: 'Wrong' }, '127.0.0.1'),
            ).rejects.toThrow();

            expect(redisClient.expire).not.toHaveBeenCalled();
        });
    });

    // ── logout ────────────────────────────────────────────────────────────────

    describe('logout', () => {
        it('deletes refresh_token and removes session from sorted set', async () => {
            const exp = Math.floor(Date.now() / 1000) + 900;

            await service.logout('user-1', 'sid-1', exp);

            expect(redisClient.del).toHaveBeenCalledWith('session:sid-1', 'refresh_token:sid-1');
            expect(redisClient.zrem).toHaveBeenCalledWith('user_sessions:user-1', 'sid-1');
        });

        it('disconnects realtime sockets of the logged-out session', async () => {
            await service.logout('user-1', 'sid-1', Math.floor(Date.now() / 1000) + 900);

            expect(realtimeSessions.disconnectSession).toHaveBeenCalledTimes(1);
            expect(realtimeSessions.disconnectSession).toHaveBeenCalledWith('sid-1');
        });

        it('adds sid to blocklist when token has not expired yet', async () => {
            const exp = Math.floor(Date.now() / 1000) + 900; // 15 min in future

            await service.logout('user-1', 'sid-1', exp);

            expect(redisClient.set).toHaveBeenCalledWith('blocklist:sid:sid-1', '1', 'EX', expect.any(Number));
        });

        it('does NOT add to blocklist when token is already expired', async () => {
            const exp = Math.floor(Date.now() / 1000) - 1; // already expired

            await service.logout('user-1', 'sid-1', exp);

            expect(redisClient.set).not.toHaveBeenCalled();
        });

        it('fires audit log for logout', async () => {
            const exp = Math.floor(Date.now() / 1000) + 900;

            await service.logout('user-1', 'sid-1', exp);

            expect(auditServ.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'user.logout', userId: 'user-1' }),
            );
        });
    });

    // ── refreshTokens ─────────────────────────────────────────────────────────

    describe('refreshTokens', () => {
        it('returns new tokens when refresh token is valid', async () => {
            const user = makeUser();
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(hashToken('mock-token'));
            prisma.user.findUnique.mockResolvedValue(user as never);

            const result = await service.refreshTokens('mock-token');

            expect(result).toHaveProperty('accessToken');
            expect(result).toHaveProperty('refreshToken');
        });

        it('rotates session — reuses same sid when generating new tokens', async () => {
            const user = makeUser();
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-xyz', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(hashToken('mock-token'));
            prisma.user.findUnique.mockResolvedValue(user as never);

            await service.refreshTokens('mock-token');

            // zadd must be called with the same sid ('sid-xyz')
            expect(redisClient.zadd).toHaveBeenCalledWith('user_sessions:user-1', expect.any(Number), 'sid-xyz');
        });

        it('throws UnauthorizedException when stored token is null (already consumed)', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(null);

            await expect(service.refreshTokens('mock-token')).rejects.toThrow(UnauthorizedException);
        });

        it('throws UnauthorizedException when stored token does not match (replay attack)', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(hashToken('different-token'));

            await expect(service.refreshTokens('mock-token')).rejects.toThrow(UnauthorizedException);
        });

        it('revokes session when refresh token is invalid', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(null);

            await expect(service.refreshTokens('mock-token')).rejects.toThrow();

            expect(redisClient.zrem).toHaveBeenCalledWith('user_sessions:user-1', 'sid-1');
            expect(redisClient.del).toHaveBeenCalledWith('session:sid-1', 'refresh_token:sid-1');
            expect(redisClient.set).toHaveBeenCalledWith('blocklist:sid:sid-1', '1', 'EX', 15 * 60);
            expect(auditServ.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'user.refresh_token.reuse_detected' }),
            );
            expect(realtimeSessions.disconnectSession).toHaveBeenCalledTimes(1);
            expect(realtimeSessions.disconnectSession).toHaveBeenCalledWith('sid-1');
        });

        it('rejects non-refresh token type on refresh endpoint', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'access' });

            await expect(service.refreshTokens('mock-token')).rejects.toThrow(UnauthorizedException);
            expect(redisClient.getdel).not.toHaveBeenCalled();
        });

        it('revokes session when session allowlist is missing', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue(null);

            await expect(service.refreshTokens('mock-token')).rejects.toThrow(UnauthorizedException);

            expect(redisClient.del).toHaveBeenCalledWith('session:sid-1', 'refresh_token:sid-1');
            expect(redisClient.getdel).not.toHaveBeenCalled();
        });

        it('throws UnauthorizedException when user does not exist anymore', async () => {
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(hashToken('mock-token'));
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.refreshTokens('mock-token')).rejects.toThrow(UnauthorizedException);
        });

        it('fires audit log on successful refresh', async () => {
            const user = makeUser();
            jwtServ.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sid-1', tokenType: 'refresh' });
            redisClient.get = fn<string | null>().mockResolvedValue('session');
            redisClient.getdel = fn<string | null>().mockResolvedValue(hashToken('mock-token'));
            prisma.user.findUnique.mockResolvedValue(user as never);

            await service.refreshTokens('mock-token');

            expect(auditServ.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.token.refreshed' }));
        });

        it('throws when jwt.verifyAsync rejects (expired/invalid signature)', async () => {
            jwtServ.verifyAsync.mockRejectedValue(new Error('jwt expired'));

            await expect(service.refreshTokens('bad-token')).rejects.toThrow('jwt expired');
        });
    });

    // ── generateTokens (via register/login) ──────────────────────────────────

    describe('generateTokens (side-effects via register)', () => {
        beforeEach(() => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(makeUser() as never);
        });

        it('kicks oldest session when session count exceeds 5', async () => {
            // zcard returns 6 → eviction path
            redisClient.zcard = fn<number>().mockResolvedValue(6);
            redisClient.zrange = fn<string[]>().mockResolvedValue(['old-sid']);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            // old session should be removed and blocklisted
            expect(redisClient.zrem).toHaveBeenCalledWith(expect.stringContaining('user_sessions:'), 'old-sid');
            expect(redisClient.del).toHaveBeenCalledWith('session:old-sid', 'refresh_token:old-sid');
            expect(redisClient.set).toHaveBeenCalledWith('blocklist:sid:old-sid', '1', 'EX', 15 * 60);
            expect(realtimeSessions.disconnectSession).toHaveBeenCalledTimes(1);
            expect(realtimeSessions.disconnectSession).toHaveBeenCalledWith('old-sid');
        });

        it('does NOT evict sessions when count is exactly 5', async () => {
            redisClient.zcard = fn<number>().mockResolvedValue(5);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(redisClient.zrange).not.toHaveBeenCalled();
            expect(realtimeSessions.disconnectSession).not.toHaveBeenCalled();
        });

        it('evicts multiple oldest sessions when count is way over limit', async () => {
            redisClient.zcard = fn<number>().mockResolvedValue(7);
            redisClient.zrange = fn<string[]>().mockResolvedValue(['old-sid-1', 'old-sid-2']);

            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(redisClient.zrem).toHaveBeenCalledWith(expect.stringContaining('user_sessions:'), 'old-sid-1');
            expect(redisClient.zrem).toHaveBeenCalledWith(expect.stringContaining('user_sessions:'), 'old-sid-2');
        });

        it('returns permissions array from authzService', async () => {
            authzServ.getPermissionsForRole.mockResolvedValue(['cart:read', 'order:create']);

            const result = await service.register({
                email: 'test@example.com',
                password: 'Pass123!',
                name: 'Test',
            });

            expect(result.permissions).toEqual(['cart:read', 'order:create']);
        });

        it('signs access token with expiresIn 15m', async () => {
            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(jwtServ.sign).toHaveBeenCalledWith(expect.objectContaining({ tokenType: 'access' }), {
                expiresIn: '15m',
            });
        });

        it('signs refresh token with expiresIn 7d', async () => {
            await service.register({ email: 'test@example.com', password: 'Pass123!', name: 'Test' });

            expect(jwtServ.sign).toHaveBeenCalledWith(expect.objectContaining({ tokenType: 'refresh' }), {
                secret: 'refresh-secret',
                expiresIn: '7d',
            });
        });
    });
});
