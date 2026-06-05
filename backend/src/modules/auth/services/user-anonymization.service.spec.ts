import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { UserAnonymizationService } from './user-anonymization.service';

// Helper: typed jest.fn that avoids 'never' inference with @jest/globals
const fn = <T = any>() => jest.fn<(...args: any[]) => Promise<T>>();
type MockRedis = Record<string, ReturnType<typeof jest.fn<(...args: any[]) => any>>>;

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeUser(overrides: Record<string, unknown> = {}) {
    return {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        phone: '+84900000000',
        avatar: 'https://cdn.example.com/avatar.jpg',
        password: 'hashed-password',
        role: 'USER',
        deleted: 0,
        status: 1,
        ...overrides,
    };
}

function makeRedisClient(): MockRedis {
    return {
        keys: fn<string[]>().mockResolvedValue([]),
        setex: fn<string>().mockResolvedValue('OK'),
        del: fn<number>().mockResolvedValue(1),
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('UserAnonymizationService', () => {
    let service: UserAnonymizationService;
    let prisma: DeepMockProxy<PrismaService>;
    let redisServ: DeepMockProxy<RedisService>;
    let redisClient: MockRedis;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        redisServ = mockDeep<RedisService>();

        redisClient = makeRedisClient();
        redisServ.getClient.mockReturnValue(redisClient as any);

        const ref = await Test.createTestingModule({
            providers: [
                UserAnonymizationService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redisServ },
            ],
        }).compile();

        service = ref.get(UserAnonymizationService);
    });

    // ── anonymize — happy path ────────────────────────────────────────────────

    describe('anonymize — happy path', () => {
        it('completes without throwing for a valid active user', async () => {
            const user = makeUser();
            prisma.user.findUnique.mockResolvedValue(user as never);
            prisma.user.update.mockResolvedValue(user as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await expect(service.anonymize('user-1', 'GDPR')).resolves.toBeUndefined();
        });

        it('sets email to deleted-<sha256prefix>@anonymized.local format', async () => {
            const user = makeUser({ email: 'test@example.com' });
            prisma.user.findUnique.mockResolvedValue(user as never);
            prisma.user.update.mockResolvedValue(user as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            const updateCall = prisma.user.update.mock.calls[0][0] as unknown as {
                data: { email: string };
            };
            // email must match pattern deleted-<16 hex chars>@anonymized.local
            expect(updateCall.data.email).toMatch(/^deleted-[0-9a-f]{16}@anonymized\.local$/);
        });

        it('sets name to "Deleted User"', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            const updateCall = prisma.user.update.mock.calls[0][0] as unknown as {
                data: { name: string };
            };
            expect(updateCall.data.name).toBe('Deleted User');
        });

        it('nulls phone, avatar', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            const updateCall = prisma.user.update.mock.calls[0][0] as unknown as {
                data: { phone: null; avatar: null };
            };
            expect(updateCall.data.phone).toBeNull();
            expect(updateCall.data.avatar).toBeNull();
        });

        it('sets password to "__anonymized__" (unbookable login)', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            const updateCall = prisma.user.update.mock.calls[0][0] as unknown as {
                data: { password: string };
            };
            expect(updateCall.data.password).toBe('__anonymized__');
        });

        it('sets deleted=1 and status=0', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            const updateCall = prisma.user.update.mock.calls[0][0] as unknown as {
                data: { deleted: number; status: number };
            };
            expect(updateCall.data.deleted).toBe(1);
            expect(updateCall.data.status).toBe(0);
        });

        it('creates an audit log entry with action "user.anonymized"', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'compliance-purge');

            expect(prisma.auditLog.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        action: 'user.anonymized',
                        userId: 'user-1',
                        entityType: 'User',
                        entityId: 'user-1',
                    }),
                }),
            );
        });

        it('includes reason in audit log newValue', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR-request-42');

            const createCall = prisma.auditLog.create.mock.calls[0][0] as unknown as {
                data: { newValue: { reason: string } };
            };
            expect(createCall.data.newValue.reason).toBe('GDPR-request-42');
        });

        it('produces a deterministic email hash for the same input', async () => {
            const user = makeUser({ email: 'alice@example.com' });
            prisma.user.findUnique.mockResolvedValue(user as never);
            prisma.user.update.mockResolvedValue(user as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');
            await service.anonymize('user-1', 'GDPR');

            const emails = prisma.user.update.mock.calls.map(
                (c) => (c[0] as unknown as { data: { email: string } }).data.email,
            );
            // Both calls should produce identical hashed email
            expect(emails[0]).toBe(emails[1]);
        });

        it('produces different hashed emails for different input emails', async () => {
            // First call: alice
            const alice = makeUser({ email: 'alice@example.com' });
            prisma.user.findUnique.mockResolvedValueOnce(alice as never);
            prisma.user.update.mockResolvedValue(alice as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            await service.anonymize('user-1', 'GDPR');

            // Second call: bob
            const bob = makeUser({ email: 'bob@example.com' });
            prisma.user.findUnique.mockResolvedValueOnce(bob as never);

            await service.anonymize('user-1', 'GDPR');

            const emails = prisma.user.update.mock.calls.map(
                (c) => (c[0] as unknown as { data: { email: string } }).data.email,
            );
            expect(emails[0]).not.toBe(emails[1]);
        });
    });

    // ── anonymize — edge cases ────────────────────────────────────────────────

    describe('anonymize — edge cases', () => {
        it('throws NotFoundException when user does not exist', async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.anonymize('nonexistent', 'GDPR')).rejects.toThrow(NotFoundException);
        });

        it('throws NotFoundException with message containing userId', async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.anonymize('ghost-id', 'GDPR')).rejects.toThrow('ghost-id');
        });

        it('is idempotent — returns without update when user is already deleted', async () => {
            const deletedUser = makeUser({ deleted: 1 });
            prisma.user.findUnique.mockResolvedValue(deletedUser as never);

            await service.anonymize('user-1', 'GDPR');

            expect(prisma.user.update).not.toHaveBeenCalled();
            expect(prisma.auditLog.create).not.toHaveBeenCalled();
        });

        it('does not return a value (void)', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);

            const result = await service.anonymize('user-1', 'GDPR');

            expect(result).toBeUndefined();
        });
    });

    // ── Redis session invalidation ────────────────────────────────────────────

    describe('Redis session invalidation', () => {
        it('scans for session keys matching the user pattern', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue([]);

            await service.anonymize('user-1', 'GDPR');

            expect(redisClient.keys).toHaveBeenCalledWith('refresh:user:user-1:*');
        });

        it('blocklists each active session sid found in redis', async () => {
            const sessionKey = 'refresh:user:user-1:sid-abc';
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue([sessionKey]);

            await service.anonymize('user-1', 'GDPR');

            expect(redisClient.setex).toHaveBeenCalledWith('blocklist:sid:sid-abc', 15 * 60, 'anonymized');
        });

        it('deletes the session key after blocklisting', async () => {
            const sessionKey = 'refresh:user:user-1:sid-abc';
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue([sessionKey]);

            await service.anonymize('user-1', 'GDPR');

            expect(redisClient.del).toHaveBeenCalledWith(sessionKey);
        });

        it('handles multiple active sessions — blocklists all', async () => {
            const sessionKeys = ['refresh:user:user-1:sid-1', 'refresh:user:user-1:sid-2', 'refresh:user:user-1:sid-3'];
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue(sessionKeys);

            await service.anonymize('user-1', 'GDPR');

            expect(redisClient.setex).toHaveBeenCalledTimes(3);
            expect(redisClient.del).toHaveBeenCalledTimes(3);
        });

        it('does NOT throw when Redis fails — best-effort invalidation', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockRejectedValue(new Error('Redis connection refused'));

            // Should not throw — Redis failure is best-effort
            await expect(service.anonymize('user-1', 'GDPR')).resolves.toBeUndefined();
        });

        it('does NOT throw when keys array is empty (no active sessions)', async () => {
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue([]);

            await expect(service.anonymize('user-1', 'GDPR')).resolves.toBeUndefined();

            expect(redisClient.setex).not.toHaveBeenCalled();
        });

        it('still deletes key but skips setex when sid extracted is falsy (key ends with colon)', async () => {
            // key.split(':').pop() === '' for a key like 'refresh:user:user-1:'
            const badKey = 'refresh:user:user-1:';
            prisma.user.findUnique.mockResolvedValue(makeUser() as never);
            prisma.user.update.mockResolvedValue(makeUser() as never);
            prisma.auditLog.create.mockResolvedValue({} as never);
            redisClient.keys = fn<string[]>().mockResolvedValue([badKey]);

            await expect(service.anonymize('user-1', 'GDPR')).resolves.toBeUndefined();

            // setex NOT called (no valid sid), but del IS called (we still clean up the key)
            expect(redisClient.setex).not.toHaveBeenCalled();
            expect(redisClient.del).toHaveBeenCalledWith(badKey);
        });
    });
});
