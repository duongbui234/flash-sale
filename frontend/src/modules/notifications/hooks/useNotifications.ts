'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationService } from '../services/notification.service';

export const notificationKeys = {
    all: ['notifications'] as const,
    list: (filter: 'all' | 'unread') => ['notifications', 'list', filter] as const,
    unreadCount: () => ['notifications', 'unread-count'] as const,
};

export const useNotifications = (filter: 'all' | 'unread' = 'all') =>
    useInfiniteQuery({
        queryKey: notificationKeys.list(filter),
        queryFn: ({ pageParam }) =>
            notificationService.list({ cursor: pageParam as string | undefined, limit: 20, filter }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
    });

export const useMarkRead = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => notificationService.markRead(id),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: notificationKeys.all });
        },
    });
};

export const useMarkAllRead = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: () => notificationService.markAllRead(),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: notificationKeys.all });
        },
    });
};
