'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { Button, buttonVariants } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import { useMyOrdersQuery, OrderCard } from '@/modules/order';
import type { OrderStatus } from '@/modules/order';

// Tab key mở rộng: 'PROCESSING_GROUP' gộp PAID + PROCESSING vào 1 tab "Đang xử lý".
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
    const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useMyOrdersQuery(queryParams);

    const orders = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="max-w-[800px] mx-auto p-4">
            <h1 className="text-2xl font-bold mb-4">Đơn mua</h1>

            <div className="flex gap-2 mb-4 border-b border-gray-200 overflow-x-auto">
                {TABS.map((t) => (
                    <button
                        key={t.key}
                        onClick={() => setTab(t.key)}
                        className={`px-4 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                            tab === t.key
                                ? 'border-primary text-primary'
                                : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {isLoading ? (
                <div className="space-y-3">
                    {[...Array(3)].map((_, i) => (
                        <Skeleton key={i} className="h-24" />
                    ))}
                </div>
            ) : orders.length === 0 ? (
                <div className="text-center py-12">
                    <p className="text-muted-foreground mb-4">Bạn chưa có đơn hàng nào</p>
                    <Link href={ROUTES.PRODUCTS.LIST} className={buttonVariants()}>
                        Khám phá sản phẩm
                    </Link>
                </div>
            ) : (
                <div className="space-y-3">
                    {orders.map((order) => (
                        <OrderCard key={order.id} order={order} href={ROUTES.ORDERS.DETAIL(order.id)} />
                    ))}
                    {hasNextPage && (
                        <div className="text-center pt-4">
                            <Button variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                                {isFetchingNextPage ? 'Đang tải...' : 'Tải thêm'}
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
