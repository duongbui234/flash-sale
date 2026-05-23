'use client';

import { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import {
    useNotifications,
    useMarkAllRead,
    useMarkRead,
} from '@/modules/notifications/hooks/useNotifications';
import { NotificationItem } from '@/modules/notifications/components/NotificationItem';
import { cn } from '@/lib/utils';

export default function NotificationsPage() {
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useNotifications(filter);
    const markRead = useMarkRead();
    const markAllRead = useMarkAllRead();
    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="md" className="py-10 md:py-14 flex items-end justify-between gap-4">
                    <div>
                        <p className="eyebrow">Tài khoản · Thông báo</p>
                        <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                            Tin nhắn cho bạn
                        </h1>
                    </div>
                    <button
                        type="button"
                        onClick={() => markAllRead.mutate()}
                        className="inline-flex shrink-0 items-center gap-2 border border-ink px-4 py-2.5 text-[11px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        <CheckCheck className="h-4 w-4" />
                        Đánh dấu đã đọc
                    </button>
                </Container>
            </section>

            <Container size="md" className="py-10">
                <nav className="border-b border-haze flex gap-1 mb-6">
                    {[
                        { value: 'all', label: 'Tất cả' },
                        { value: 'unread', label: 'Chưa đọc' },
                    ].map((t) => (
                        <button
                            key={t.value}
                            onClick={() => setFilter(t.value as 'all' | 'unread')}
                            className={cn(
                                'px-5 py-3 text-sm font-medium -mb-px border-b-2 transition-colors',
                                filter === t.value
                                    ? 'border-ink text-ink'
                                    : 'border-transparent text-ash hover:text-ink',
                            )}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>

                <div className="border border-haze bg-card">
                    {items.length === 0 ? (
                        <div className="py-16 text-center">
                            <p className="font-display text-2xl text-ink mb-2">
                                Chưa có thông báo
                            </p>
                            <p className="text-sm text-ash">
                                Khi có cập nhật về đơn hàng hoặc phiên sale, chúng tôi sẽ
                                gửi tin tại đây.
                            </p>
                        </div>
                    ) : (
                        items.map((n) => (
                            <NotificationItem
                                key={n.id}
                                notification={n}
                                onClick={(x) => markRead.mutate(x.id)}
                            />
                        ))
                    )}
                </div>
                {hasNextPage && (
                    <div className="mt-8 flex justify-center">
                        <button
                            onClick={() => fetchNextPage()}
                            disabled={isFetchingNextPage}
                            className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                        >
                            {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                        </button>
                    </div>
                )}
            </Container>
        </div>
    );
}
