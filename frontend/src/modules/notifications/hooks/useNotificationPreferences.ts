'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { NotificationChannel, NotificationType } from '../types/notification.types';

export interface ResolvedPreference {
    type: NotificationType;
    channel: NotificationChannel;
    enabled: boolean;
    isDefault: boolean;
}

async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const useNotificationPreferences = () =>
    useQuery({
        queryKey: ['notification-preferences'],
        queryFn: () =>
            unwrap<{ items: ResolvedPreference[] }>(apiClient.get('/me/notification-preferences')).then((r) => r.items),
    });

export const useUpdateNotificationPreferences = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (items: Array<Pick<ResolvedPreference, 'type' | 'channel' | 'enabled'>>) =>
            unwrap<{ items: ResolvedPreference[] }>(apiClient.patch('/me/notification-preferences', { items })).then((r) => r.items),
        onSuccess: (items) => qc.setQueryData(['notification-preferences'], items),
    });
};
