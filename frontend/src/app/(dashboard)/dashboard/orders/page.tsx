'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ROUTES } from '@/config/routes';
import { useSellerOrdersQuery, OrderStatusBadge, StatsCardsBanner } from '@/modules/order';
import type { OrderStatus } from '@/modules/order';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';
import { cn } from '@/lib/utils';

const TABS: Array<{ key: 'ALL' | OrderStatus; label: string }> = [
    { key: 'PAID', label: 'Cần xác nhận' },
    { key: 'PROCESSING', label: 'Đang xử lý' },
    { key: 'SHIPPED', label: 'Đang giao' },
    { key: 'ALL', label: 'Tất cả' },
];

const VND = new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
});
const formatVND = (amount: string | number) => VND.format(Number(amount));

export default function DashboardOrdersPage() {
    const [tab, setTab] = useState<'ALL' | OrderStatus>('PAID');
    const status = tab === 'ALL' ? undefined : tab;
    const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } =
        useSellerOrdersQuery({ status });
    const orders = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <>
            <DashboardPageHeader
                eyebrow="Bán hàng"
                title="Đơn hàng"
                desc="Tiếp nhận, xử lý và giao đơn của cửa hàng."
            />

            <DashboardSection>
                <StatsCardsBanner />

                <nav className="flex gap-1 border-b border-haze mb-6 overflow-x-auto">
                    {TABS.map((t) => (
                        <button
                            key={t.key}
                            onClick={() => setTab(t.key)}
                            className={cn(
                                'shrink-0 px-5 py-3 text-sm font-medium -mb-px border-b-2 whitespace-nowrap transition-colors',
                                tab === t.key
                                    ? 'border-ink text-ink'
                                    : 'border-transparent text-ash hover:text-ink',
                            )}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>

                {isLoading ? (
                    <div className="space-y-2">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <div key={i} className="h-20 animate-pulse border border-haze bg-haze-soft" />
                        ))}
                    </div>
                ) : orders.length === 0 ? (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">
                            Chưa có đơn ở trạng thái này
                        </p>
                        <p className="text-sm text-ash">
                            {tab === 'ALL'
                                ? 'Đơn mới sẽ xuất hiện sau khi buyer thanh toán.'
                                : 'Chuyển sang tab khác để xem.'}
                        </p>
                    </div>
                ) : (
                    <div className="space-y-2">
                        {orders.map((order) => (
                            <Link
                                key={order.id}
                                href={ROUTES.DASHBOARD.ORDER_DETAIL(order.id)}
                                className="group flex items-center justify-between gap-4 border border-haze bg-card px-5 py-4 hover:border-ink/40 transition-colors"
                            >
                                <div className="min-w-0">
                                    <p className="font-mono tabular text-xs text-ash">
                                        #{order.orderNumber}
                                    </p>
                                    <p className="mt-1 font-display text-base text-ink tracking-tight truncate">
                                        {order.shopName}
                                    </p>
                                    <p className="text-[11px] text-ash tabular mt-0.5">
                                        {new Date(order.createdAt).toLocaleString('vi-VN', {
                                            day: '2-digit',
                                            month: '2-digit',
                                            year: 'numeric',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                        })}
                                    </p>
                                </div>
                                <div className="flex flex-col items-end gap-2 shrink-0">
                                    <OrderStatusBadge status={order.status} size="sm" />
                                    <span className="font-display tabular text-lg text-ink">
                                        {formatVND(order.totalPrice)}
                                    </span>
                                </div>
                            </Link>
                        ))}
                        {hasNextPage && (
                            <div className="pt-4 flex justify-center">
                                <button
                                    onClick={() => fetchNextPage()}
                                    disabled={isFetchingNextPage}
                                    className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                                >
                                    {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </DashboardSection>
        </>
    );
}
