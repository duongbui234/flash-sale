import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { NotificationPage } from '../types/notification.types';

async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const notificationService = {
    list: (params: { cursor?: string; limit?: number; filter?: 'all' | 'unread' }): Promise<NotificationPage> =>
        unwrap<NotificationPage>(apiClient.get('/notifications', { params })),

    unreadCount: (): Promise<number> =>
        unwrap<{ count: number }>(apiClient.get('/notifications/unread-count')).then((r) => r.count),

    markRead: (id: string): Promise<void> =>
        unwrap<void>(apiClient.patch(`/notifications/${id}/read`)),

    markAllRead: (): Promise<{ count: number }> =>
        unwrap<{ count: number }>(apiClient.patch('/notifications/read-all')),
};
