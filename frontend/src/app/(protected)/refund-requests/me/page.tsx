'use client';

import { useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { RefundRequestCard, useMyRefundRequestsQuery } from '@/modules/refund';
import type { RefundRequestStatus } from '@/modules/refund';

const TABS: Array<{ value: RefundRequestStatus | 'ALL'; label: string }> = [
    { value: 'ALL', label: 'Tất cả' },
    { value: 'PENDING', label: 'Đang chờ' },
    { value: 'APPROVED', label: 'Đã duyệt' },
    { value: 'REJECTED', label: 'Từ chối' },
    { value: 'CANCELLED', label: 'Đã hủy' },
];

export default function MyRefundRequestsPage() {
    const [tab, setTab] = useState<RefundRequestStatus | 'ALL'>('ALL');
    const { data, isLoading } = useMyRefundRequestsQuery(tab === 'ALL' ? {} : { status: tab });

    return (
        <div className="mx-auto max-w-3xl space-y-4 p-4">
            <div>
                <h1 className="text-2xl font-bold">Yêu cầu hoàn tiền của tôi</h1>
                <p className="mt-1 text-sm text-muted-foreground">Theo dõi trạng thái các yêu cầu đã gửi cho admin.</p>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-border">
                {TABS.map((item) => (
                    <button
                        key={item.value}
                        onClick={() => setTab(item.value)}
                        className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                            tab === item.value
                                ? 'border-primary text-primary'
                                : 'border-transparent text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {isLoading ? (
                <div className="space-y-3">
                    {Array.from({ length: 3 }).map((_, index) => (
                        <Skeleton key={index} className="h-28 w-full" />
                    ))}
                </div>
            ) : !data?.items.length ? (
                <div className="rounded-xl border bg-card p-12 text-center text-muted-foreground">
                    Chưa có yêu cầu hoàn tiền nào
                </div>
            ) : (
                <div className="space-y-3">
                    {data.items.map((request) => (
                        <RefundRequestCard key={request.id} request={request} />
                    ))}
                </div>
            )}
        </div>
    );
}
