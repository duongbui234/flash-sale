'use client';

import Link from 'next/link';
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
            className={`flex gap-3 px-4 py-3 hover:bg-muted/50 ${
                notification.isRead ? '' : 'bg-primary/5'
            }`}
        >
            {!notification.isRead && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" />}
            <div className="flex-1 min-w-0">
                <p className="font-medium text-sm">{notification.title}</p>
                <p className="text-sm text-muted-foreground line-clamp-2">{notification.body}</p>
                <p className="text-xs text-muted-foreground mt-1">{time}</p>
            </div>
        </Link>
    );
}
