import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';

const { refreshSession } = vi.hoisted(() => ({ refreshSession: vi.fn<() => Promise<string>>() }));
vi.mock('@/shared/lib/api/interceptors', () => ({ refreshSession }));
vi.mock('@/config/env', () => ({ env: { API_URL: 'https://api.example.test/api/v1' } }));

import { useAuthStore } from '@/modules/auth/stores/auth.store';
import { extractBaseUrl, getSocketManager, namespaceSocket, reconnectOnServerKick } from './socket-manager';

afterEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clearAuth();
});

describe('socket manager', () => {
    it('serves /flash-sale and /notifications from one manager with one config', () => {
        const flash = namespaceSocket('/flash-sale');
        const notifications = namespaceSocket('/notifications');

        expect(flash.io).toBe(notifications.io);
        expect(flash.io).toBe(getSocketManager());
        expect(flash.io.opts.transports).toEqual(['websocket']);
        // Không giới hạn số lần nối lại (mặc định Infinity của socket.io-client)
        expect(flash.io.reconnectionAttempts()).toBe(Infinity);
        expect(flash.io.reconnectionDelayMax()).toBe(5000);
        // autoConnect tắt: chưa đăng nhập thì chưa mở kết nối
        expect(flash.connected).toBe(false);
        expect(flash.active).toBe(false);
    });

    it('reads the latest access token on every (re)connect', () => {
        const socket = namespaceSocket('/flash-sale');
        const auth = socket.auth as (cb: (data: object) => void) => void;
        const user = { id: 'u1', role: 'USER', permissions: [] };

        useAuthStore.getState().setAuth(user, 'token-1');
        auth((data) => expect(data).toEqual({ token: 'token-1' }));
        useAuthStore.getState().setAuth(user, 'token-2');
        auth((data) => expect(data).toEqual({ token: 'token-2' }));
    });

    it('strips the API path to the origin', () => {
        expect(extractBaseUrl('http://localhost:8000/api/v1')).toBe('http://localhost:8000');
        expect(extractBaseUrl('not a url')).toBe('not a url');
    });
});

describe('reconnectOnServerKick', () => {
    function fakeSocket() {
        const listeners = new Map<string, (reason: string) => Promise<void>>();
        return {
            on: vi.fn((event: string, fn: (reason: string) => Promise<void>) => listeners.set(event, fn)),
            off: vi.fn((event: string) => listeners.delete(event)),
            connect: vi.fn(),
            kick: (reason = 'io server disconnect') => listeners.get('disconnect')?.(reason),
            listeners,
        };
    }
    const login = () => useAuthStore.getState().setAuth({ id: 'u1', role: 'USER', permissions: [] }, 'old');

    it('refreshes the token and reconnects after the server kicks an expired token', async () => {
        login();
        refreshSession.mockResolvedValue('new');
        const socket = fakeSocket();
        reconnectOnServerKick(socket as unknown as Socket);

        await socket.kick();

        expect(refreshSession).toHaveBeenCalledTimes(1);
        expect(socket.connect).toHaveBeenCalledTimes(1);
    });

    it('logs out when the refresh fails (session revoked elsewhere)', async () => {
        login();
        refreshSession.mockRejectedValue(new Error('401'));
        const socket = fakeSocket();
        reconnectOnServerKick(socket as unknown as Socket);

        await socket.kick();

        expect(socket.connect).not.toHaveBeenCalled();
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });

    it('leaves transport drops to the built-in reconnect and stops after a repeated kick', async () => {
        login();
        refreshSession.mockResolvedValue('new');
        const socket = fakeSocket();
        const stop = reconnectOnServerKick(socket as unknown as Socket);

        await socket.kick('transport close');
        expect(refreshSession).not.toHaveBeenCalled();

        await socket.kick();
        await socket.kick(); // ngay sau đó: token mới cũng bị từ chối → không lặp
        expect(refreshSession).toHaveBeenCalledTimes(1);

        stop();
        expect(socket.listeners.has('disconnect')).toBe(false);
    });
});
