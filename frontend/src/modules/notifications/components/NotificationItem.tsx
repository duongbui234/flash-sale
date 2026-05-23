'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import type { Notification } from '../types/notification.types';

function relativeTime(dateStr: string): string {
    const diff = Date.now() - new Date(dateStr).getTime();
    const seconds = Math.floor(diff / 1000);
    if (seconds < 60) return 'vừa xong';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} phút trước`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} giờ trước`;
    const days = Math.floor(hours / 24);
    return `${days} ngày trước`;
}

export function NotificationItem({
    notification,
    onClick,
}: {
    notification: Notification;
    onClick: (n: Notification) => void;
}) {
    const link = (notification.metadata.link as string) ?? '#';
    const time = relativeTime(notification.createdAt);

    return (
        <Link
            href={link}
            onClick={() => onClick(notification)}
            className={cn(
                'flex gap-4 px-5 py-4 border-b border-haze-soft last:border-b-0 transition-colors',
                notification.isRead ? 'hover:bg-bone' : 'bg-ember-soft/30 hover:bg-ember-soft/50',
            )}
        >
            <span
                className={cn(
                    'mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full',
                    notification.isRead ? 'bg-transparent' : 'bg-ember',
                )}
            />
            <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-ink leading-snug">
                    {notification.title}
                </p>
                <p className="mt-1 text-sm text-ash line-clamp-2 leading-relaxed">
                    {notification.body}
                </p>
                <p className="mt-2 text-[11px] uppercase tracking-[0.15em] text-ash">
                    {time}
                </p>
            </div>
        </Link>
    );
}
