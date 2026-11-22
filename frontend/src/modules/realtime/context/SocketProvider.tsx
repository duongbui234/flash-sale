'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { useAuthStore } from '@/modules/auth';
import { namespaceSocket, reconnectOnServerKick } from '../lib/socket-manager';
import type { FlashSaleClientEvents, FlashSaleServerEvents } from '../types/flash-sale-events';

// ============================================================================
// SocketProvider — kết nối Socket.IO khi user đăng nhập. Ngoài auth → socket null,
// không chiếm tài nguyên.
//
// Namespace `/flash-sale` — backend FlashSaleGateway expose ở đây. Cấu hình kết nối
// (transport, reconnect) nằm ở lib/socket-manager, dùng chung với /notifications.
// Token đổi (refresh) không cần dựng lại socket: `auth` đọc token mới mỗi lần nối.
// ============================================================================

export type FlashSaleSocket = Socket<FlashSaleServerEvents, FlashSaleClientEvents>;

interface SocketContextValue {
    socket: FlashSaleSocket | null;
    isConnected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, isConnected: false });

export function SocketProvider({ children }: { children: React.ReactNode }) {
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    const [socket, setSocket] = useState<FlashSaleSocket | null>(null);
    const [isConnected, setIsConnected] = useState(false);

    useEffect(() => {
        if (!isAuthenticated) {
            return;
        }

        const instance = namespaceSocket<FlashSaleSocket>('/flash-sale');
        const onConnect = () => setIsConnected(true);
        const onDisconnect = () => setIsConnected(false);

        instance.on('connect', onConnect);
        instance.on('disconnect', onDisconnect);
        instance.on('connect_error', onDisconnect);
        const stopKickHandler = reconnectOnServerKick(instance);
        instance.connect();

        // Pattern chuẩn React: subscribe external system trong effect, expose
        // qua state để consumer (context) đọc được. setState 1 lần khi mount
        // không gây cascading render — đây chính là use case rule cho phép.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSocket(instance);

        return () => {
            // Manager cache socket theo namespace → phải gỡ listener, không chỉ disconnect
            instance.off('connect', onConnect);
            instance.off('disconnect', onDisconnect);
            instance.off('connect_error', onDisconnect);
            stopKickHandler();
            instance.disconnect();
            setSocket(null);
            setIsConnected(false);
        };
    }, [isAuthenticated]);

    const value = useMemo(() => ({ socket, isConnected }), [socket, isConnected]);

    return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useFlashSaleSocket(): SocketContextValue {
    return useContext(SocketContext);
}
