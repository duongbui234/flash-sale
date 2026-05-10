'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import { useNotifications, useMarkAllRead, useMarkRead } from '../hooks/useNotifications';
import { NotificationItem } from './NotificationItem';

export function NotificationDropdown() {
    const { data, isLoading } = useNotifications();
    const markRead = useMarkRead();
    const markAllRead = useMarkAllRead();

    const items = data?.pages.flatMap((p) => p.items).slice(0, 10) ?? [];

    return (
        <div className="w-96 max-h-[28rem] flex flex-col">
            <div className="px-4 py-3 border-b flex items-center justify-between">
                <h3 className="font-semibold">Thông báo</h3>
                <Button variant="ghost" size="sm" onClick={() => markAllRead.mutate()}>
                    Đánh dấu đã đọc
                </Button>
            </div>
            <div className="flex-1 overflow-y-auto">
                {isLoading && (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">Đang tải…</div>
                )}
                {!isLoading && items.length === 0 && (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                        Chưa có thông báo nào
                    </div>
                )}
                {items.map((n) => (
                    <NotificationItem key={n.id} notification={n} onClick={(x) => markRead.mutate(x.id)} />
                ))}
            </div>
            <div className="border-t px-4 py-2 text-center">
                <Link href={ROUTES.NOTIFICATIONS} className="text-sm text-primary hover:underline">
                    Xem tất cả
                </Link>
            </div>
        </div>
    );
}
