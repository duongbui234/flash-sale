'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { useMyOrdersQuery, OrderCard } from '@/modules/order';
import type { OrderStatus } from '@/modules/order';
import { cn } from '@/lib/utils';

type TabKey = 'ALL' | OrderStatus | 'PROCESSING_GROUP';

const TABS: Array<{ key: TabKey; label: string }> = [
    { key: 'ALL', label: 'Tất cả' },
    { key: 'PROCESSING_GROUP', label: 'Đang xử lý' },
    { key: 'SHIPPED', label: 'Đang giao' },
    { key: 'COMPLETED', label: 'Hoàn tất' },
    { key: 'CANCELLED', label: 'Đã huỷ' },
];

function tabToQueryParams(tab: TabKey): { status?: OrderStatus; statuses?: OrderStatus[] } {
    if (tab === 'ALL') return {};
    if (tab === 'PROCESSING_GROUP') return { statuses: ['PAID', 'PROCESSING'] };
    return { status: tab as OrderStatus };
}

export default function MyOrdersPage() {
    const [tab, setTab] = useState<TabKey>('ALL');
    const queryParams = tabToQueryParams(tab);
    const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } =
        useMyOrdersQuery(queryParams);

    const orders = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14">
                    <p className="eyebrow">Tài khoản · Đơn mua</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Đơn hàng của bạn
                    </h1>
                </Container>
            </section>

            <Container size="lg" className="py-10">
                <div className="border-b border-haze">
                    <nav className="flex gap-1 overflow-x-auto -mb-px">
                        {TABS.map((t) => (
                            <button
                                key={t.key}
                                onClick={() => setTab(t.key)}
                                className={cn(
                                    'shrink-0 px-5 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors',
                                    tab === t.key
                                        ? 'border-ink text-ink'
                                        : 'border-transparent text-ash hover:text-ink',
                                )}
                            >
                                {t.label}
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="mt-6 space-y-3">
                    {isLoading ? (
                        Array.from({ length: 3 }).map((_, i) => (
                            <div key={i} className="h-32 animate-pulse bg-haze-soft" />
                        ))
                    ) : orders.length === 0 ? (
                        <div className="border border-haze bg-card py-20 text-center">
                            <p className="font-display text-2xl text-ink mb-2">
                                Chưa có đơn nào
                            </p>
                            <p className="text-sm text-ash mb-6">
                                {tab === 'ALL'
                                    ? 'Bạn chưa mua hàng nào trên Lửa.'
                                    : `Không có đơn ở trạng thái này.`}
                            </p>
                            <Link
                                href={ROUTES.PRODUCTS.LIST}
                                className="inline-flex items-center gap-2 bg-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                            >
                                Khám phá sản phẩm
                            </Link>
                        </div>
                    ) : (
                        orders.map((order) => (
                            <OrderCard
                                key={order.id}
                                order={order}
                                href={ROUTES.ORDERS.DETAIL(order.id)}
                            />
                        ))
                    )}
                </div>

                {hasNextPage && (
                    <div className="mt-10 flex justify-center">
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
