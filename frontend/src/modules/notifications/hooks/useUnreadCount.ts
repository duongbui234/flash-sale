'use client';

import { useQuery } from '@tanstack/react-query';
import { notificationService } from '../services/notification.service';
import { notificationKeys } from './useNotifications';

export const useUnreadCount = () =>
    useQuery({
        queryKey: notificationKeys.unreadCount(),
        queryFn: () => notificationService.unreadCount(),
        staleTime: 30_000,
    });
