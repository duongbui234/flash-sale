'use client';

import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthStore } from '@/modules/auth/stores/auth.store';
import type { Notification } from '../types/notification.types';

const RECENT_DEDUP_WINDOW_MS = 60_000;

export function useNotificationSocket() {
    const accessToken = useAuthStore((s) => s.accessToken);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const qc = useQueryClient();
    const socketRef = useRef<Socket | null>(null);
    const seenRef = useRef<Map<string, number>>(new Map());

    useEffect(() => {
        if (!isAuthenticated || !accessToken) return;

        // NEXT_PUBLIC_API_URL = "http://localhost:8000/api/v1" — strip path, keep origin only
        const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000/api/v1';
        const origin = new URL(apiUrl).origin;
        const sock = io(`${origin}/notifications`, { auth: { token: accessToken } });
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

        return () => {
            sock.disconnect();
            socketRef.current = null;
        };
    }, [accessToken, isAuthenticated, qc]);
}
