'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useNotifications, useMarkAllRead, useMarkRead } from '@/modules/notifications/hooks/useNotifications';
import { NotificationItem } from '@/modules/notifications/components/NotificationItem';

export default function NotificationsPage() {
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useNotifications(filter);
    const markRead = useMarkRead();
    const markAllRead = useMarkAllRead();
    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="container max-w-2xl py-6">
            <header className="flex items-center justify-between mb-4">
                <h1 className="text-2xl font-bold">Thông báo</h1>
                <Button variant="outline" size="sm" onClick={() => markAllRead.mutate()}>
                    Đánh dấu tất cả đã đọc
                </Button>
            </header>
            <Tabs value={filter} onValueChange={(v) => setFilter(v as 'all' | 'unread')}>
                <TabsList>
                    <TabsTrigger value="all">Tất cả</TabsTrigger>
                    <TabsTrigger value="unread">Chưa đọc</TabsTrigger>
                </TabsList>
                <TabsContent value={filter} className="mt-4 rounded-md border bg-card divide-y">
                    {items.length === 0 && (
                        <div className="py-12 text-center text-muted-foreground">Chưa có thông báo</div>
                    )}
                    {items.map((n) => (
                        <NotificationItem key={n.id} notification={n} onClick={(x) => markRead.mutate(x.id)} />
                    ))}
                </TabsContent>
            </Tabs>
            {hasNextPage && (
                <div className="flex justify-center mt-4">
                    <Button variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                        {isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
                    </Button>
                </div>
            )}
        </div>
    );
}
