'use client';

import { useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthStore } from '@/modules/auth/stores/auth.store';
import { namespaceSocket, reconnectOnServerKick } from '@/modules/realtime/lib/socket-manager';
import type { Notification } from '../types/notification.types';

const RECENT_DEDUP_WINDOW_MS = 60_000;

export function useNotificationSocket() {
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const qc = useQueryClient();
    const socketRef = useRef<Socket | null>(null);
    const seenRef = useRef<Map<string, number>>(new Map());

    useEffect(() => {
        if (!isAuthenticated) return;

        // Dùng Manager chung với /flash-sale: cùng transport, cùng cấu hình reconnect,
        // chung một kết nối WebSocket. Token đọc mới mỗi lần nối (auth callback).
        const sock = namespaceSocket('/notifications');
        socketRef.current = sock;

        const dedup = (id: string): boolean => {
            const now = Date.now();
            for (const [k, t] of seenRef.current) {
                if (now - t > RECENT_DEDUP_WINDOW_MS) seenRef.current.delete(k);
            }
            if (seenRef.current.has(id)) return false;
            seenRef.current.set(id, now);
            return true;
        };

        sock.on('notification:new', (n: Notification) => {
            if (!dedup(n.id)) return;

            qc.setQueryData<{ count: number } | number>(
                ['notifications', 'unread-count'],
                (prev) => {
                    const c = typeof prev === 'number' ? prev : (prev?.count ?? 0);
                    return c + 1;
                },
            );
            qc.invalidateQueries({ queryKey: ['notifications'] });

            toast(n.title, {
                description: n.body,
                action: n.metadata?.link
                    ? { label: 'Xem', onClick: () => (window.location.href = n.metadata.link as string) }
                    : undefined,
                duration: 5000,
            });
        });

        sock.on('notification:unread-count', ({ count }: { count: number }) => {
            qc.setQueryData(['notifications', 'unread-count'], count);
        });

        sock.on('notification:read', () => {
            qc.invalidateQueries({ queryKey: ['notifications'] });
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        });

        sock.on('connect', () => {
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
            qc.invalidateQueries({ queryKey: ['notifications'] });
        });

        const stopKickHandler = reconnectOnServerKick(sock);
        sock.connect();

        return () => {
            // Manager cache socket theo namespace → gỡ listener của lượt effect này
            for (const event of ['notification:new', 'notification:unread-count', 'notification:read', 'connect']) {
                sock.off(event);
            }
            stopKickHandler();
            sock.disconnect();
            socketRef.current = null;
        };
    }, [isAuthenticated, qc]);
}
