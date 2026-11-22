import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { JwtService } from '@nestjs/jwt';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import type { Socket } from 'socket.io';
import { RedisService } from 'src/core/cache/redis.service';
import { RealtimeSessionRegistry } from './realtime-session.registry';
import { SocketAuthService } from './socket-auth.service';

describe('SocketAuthService', () => {
    let jwt: DeepMockProxy<JwtService>;
    let store: Record<string, string>;
    let service: SocketAuthService;
    const exp = () => Math.floor(Date.now() / 1000) + 900;

    beforeEach(() => {
        jwt = mockDeep<JwtService>();
        store = { 'session:sid-1': '{}' };
        const redis = mockDeep<RedisService>();
        redis.getClient.mockReturnValue({
            get: jest.fn((key: string) => Promise.resolve(store[key] ?? null)),
        } as never);
        service = new SocketAuthService(jwt, redis);
    });

    const socket = (auth: Record<string, unknown> = { token: 't' }, headers: Record<string, string> = {}) =>
        ({ id: 's1', handshake: { auth, headers } }) as unknown as Socket;

    it('accepts a live access token and returns claims', async () => {
        const e = exp();
        jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 'sid-1', exp: e, tokenType: 'access' });
        await expect(service.authenticate(socket())).resolves.toEqual({ userId: 'u1', sid: 'sid-1', exp: e });
    });

    it('falls back to the Authorization header', async () => {
        jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 'sid-1', exp: exp(), tokenType: 'access' });
        await service.authenticate(socket({}, { authorization: 'Bearer hdr' }));
        expect(jwt.verifyAsync).toHaveBeenCalledWith('hdr');
    });

    it('rejects a token whose session was logged out (session key gone)', async () => {
        delete store['session:sid-1'];
        jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 'sid-1', exp: exp(), tokenType: 'access' });
        await expect(service.authenticate(socket())).resolves.toBeNull();
    });

    it('rejects a blocklisted sid even if the session key still exists', async () => {
        store['blocklist:sid:sid-1'] = '1';
        jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 'sid-1', exp: exp(), tokenType: 'access' });
        await expect(service.authenticate(socket())).resolves.toBeNull();
    });

    it.each([
        ['refresh token', { sub: 'u1', sid: 'sid-1', exp: 1, tokenType: 'refresh' }],
        ['missing sid', { sub: 'u1', exp: 1, tokenType: 'access' }],
        ['missing user', { sid: 'sid-1', exp: 1, tokenType: 'access' }],
    ])('rejects %s', async (_name, payload) => {
        jwt.verifyAsync.mockResolvedValue(payload);
        await expect(service.authenticate(socket())).resolves.toBeNull();
    });

    it('rejects a missing token and a bad signature', async () => {
        await expect(service.authenticate(socket({}))).resolves.toBeNull();
        jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
        await expect(service.authenticate(socket())).resolves.toBeNull();
    });

    describe('disconnectAtExpiry', () => {
        beforeEach(() => {
            jest.useFakeTimers();
        });
        afterEach(() => {
            jest.useRealTimers();
        });

        it('disconnects when the token expires, not before', () => {
            const s = { disconnect: jest.fn(), once: jest.fn() } as unknown as Socket;
            service.disconnectAtExpiry(s, Math.floor(Date.now() / 1000) + 60);
            jest.advanceTimersByTime(59_000);
            expect(s.disconnect).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1_000);
            expect(s.disconnect).toHaveBeenCalledWith(true);
        });

        it('clears the timer when the socket disconnects first', () => {
            let onDisconnect = () => {};
            const s = {
                disconnect: jest.fn(),
                once: jest.fn((_e: string, fn: () => void) => (onDisconnect = fn)),
            } as unknown as Socket;
            service.disconnectAtExpiry(s, Math.floor(Date.now() / 1000) + 60);
            onDisconnect();
            jest.advanceTimersByTime(120_000);
            expect(s.disconnect).not.toHaveBeenCalled();
        });
    });
});

describe('RealtimeSessionRegistry', () => {
    it('disconnects the session room on every registered namespace and survives adapter errors', () => {
        const disconnectSockets = jest.fn();
        const ok = { in: jest.fn((room: string) => ({ room, disconnectSockets })) };
        const broken = {
            in: jest.fn(() => ({
                disconnectSockets: () => {
                    throw new Error('redis down');
                },
            })),
        };
        const registry = new RealtimeSessionRegistry();
        registry.register(broken as never);
        registry.register(ok as never);

        expect(() => registry.disconnectSession('sid-1')).not.toThrow();
        expect(ok.in).toHaveBeenCalledWith('session:sid-1');
        expect(disconnectSockets).toHaveBeenCalledWith(true);
    });
});
