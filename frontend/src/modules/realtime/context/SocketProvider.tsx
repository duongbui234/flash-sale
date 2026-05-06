'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '@/modules/auth';
import { env } from '@/config/env';
import type { FlashSaleClientEvents, FlashSaleServerEvents } from '../types/flash-sale-events';

// ============================================================================
// SocketProvider — kết nối Socket.IO khi user đăng nhập, tự reconnect khi token
// đổi (refresh). Ngoài auth → socket null, không chiếm tài nguyên.
//
// Namespace `/flash-sale` — backend FlashSaleGateway expose ở đây.
// ============================================================================

export type FlashSaleSocket = Socket<FlashSaleServerEvents, FlashSaleClientEvents>;

interface SocketContextValue {
    socket: FlashSaleSocket | null;
    isConnected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, isConnected: false });

/**
 * Extract base URL (origin) từ API_URL `http://host:port/api/v1` → `http://host:port`.
 * Socket.IO connect tới root, namespace là path component.
 */
function extractBaseUrl(apiUrl: string): string {
    try {
        const u = new URL(apiUrl);
        return `${u.protocol}//${u.host}`;
    } catch {
        return apiUrl;
    }
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
    const accessToken = useAuthStore((s) => s.accessToken);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    const [socket, setSocket] = useState<FlashSaleSocket | null>(null);
    const [isConnected, setIsConnected] = useState(false);

    useEffect(() => {
        if (!isAuthenticated || !accessToken) {
            return;
        }

        const baseUrl = extractBaseUrl(env.API_URL);
        const instance: FlashSaleSocket = io(`${baseUrl}/flash-sale`, {
            auth: { token: accessToken },
            transports: ['websocket'],
            withCredentials: true,
            reconnection: true,
            reconnectionAttempts: 5,
            reconnectionDelay: 1000,
        });

        instance.on('connect', () => setIsConnected(true));
        instance.on('disconnect', () => setIsConnected(false));
        instance.on('connect_error', () => setIsConnected(false));

        // Pattern chuẩn React: subscribe external system trong effect, expose
        // qua state để consumer (context) đọc được. setState 1 lần khi mount
        // không gây cascading render — đây chính là use case rule cho phép.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSocket(instance);

        return () => {
            instance.disconnect();
            setSocket(null);
            setIsConnected(false);
        };
    }, [isAuthenticated, accessToken]);

    const value = useMemo(() => ({ socket, isConnected }), [socket, isConnected]);

    return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useFlashSaleSocket(): SocketContextValue {
    return useContext(SocketContext);
}
