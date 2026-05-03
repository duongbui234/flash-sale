'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import { useSellerOrdersQuery, OrderStatusBadge, StatsCardsBanner } from '@/modules/order';
import type { OrderStatus } from '@/modules/order';

// Tab filter — 3 trạng thái thường tương tác + tab Tất cả.
// PENDING không hiển thị vì seller chỉ thao tác từ PAID trở đi (state machine PENDING → PAID là trách nhiệm payment).
const TABS: Array<{ key: 'ALL' | OrderStatus; label: string }> = [
    { key: 'PAID', label: 'Cần xác nhận' },
    { key: 'PROCESSING', label: 'Đang xử lý' },
    { key: 'SHIPPED', label: 'Đang giao' },
    { key: 'ALL', label: 'Tất cả' },
];

const VND_FORMATTER = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const formatVND = (amount: string | number) => VND_FORMATTER.format(Number(amount));

export default function DashboardOrdersPage() {
    const [tab, setTab] = useState<'ALL' | OrderStatus>('PAID');
    const status = tab === 'ALL' ? undefined : tab;
    const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useSellerOrdersQuery({ status });

    const orders = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-6">Quản lý đơn hàng</h1>

            {/* Banner 3 cards thống kê — refresh tự động sau confirm/ship */}
            <StatsCardsBanner />

            {/* Tabs filter theo status */}
            <div className="flex gap-2 mb-4 border-b border-gray-200">
                {TABS.map((t) => (
                    <button
                        key={t.key}
                        onClick={() => setTab(t.key)}
                        className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                            tab === t.key
                                ? 'border-primary text-primary'
                                : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {/* Danh sách đơn */}
            {isLoading ? (
                <div className="space-y-3">
                    {[...Array(5)].map((_, i) => (
                        <Skeleton key={i} className="h-20 w-full" />
                    ))}
                </div>
            ) : orders.length === 0 ? (
                <div className="rounded-xl border border-gray-200 bg-white p-12 text-center text-gray-400">
                    {tab === 'ALL'
                        ? 'Chưa có đơn nào — đơn mới sẽ hiển thị tại đây sau khi buyer thanh toán'
                        : 'Không có đơn ở trạng thái này'}
                </div>
            ) : (
                <div className="space-y-3">
                    {orders.map((order) => (
                        <Link key={order.id} href={ROUTES.DASHBOARD.ORDER_DETAIL(order.id)}>
                            <Card className="hover:border-primary transition-colors cursor-pointer">
                                <CardContent className="p-4 flex items-center justify-between">
                                    <div>
                                        <div className="text-xs text-muted-foreground font-mono">
                                            #{order.orderNumber}
                                        </div>
                                        <div className="text-sm font-medium mt-1">{order.shopName}</div>
                                        <div className="text-xs text-muted-foreground mt-1">
                                            {new Date(order.createdAt).toLocaleString('vi-VN')}
                                        </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-2">
                                        <OrderStatusBadge status={order.status} />
                                        <div className="text-sm font-semibold">{formatVND(order.totalPrice)}</div>
                                    </div>
                                </CardContent>
                            </Card>
                        </Link>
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
