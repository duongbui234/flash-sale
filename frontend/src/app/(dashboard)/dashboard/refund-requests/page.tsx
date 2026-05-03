'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
    AdminRefundRequestDetailModal,
    REFUND_REASON_LABELS,
    RefundRequestStatusBadge,
    useAdminRefundRequestsQuery,
} from '@/modules/refund';
import type { RefundRequestStatus } from '@/modules/refund';

const TABS: Array<{ value: RefundRequestStatus; label: string }> = [
    { value: 'PENDING', label: 'Đang chờ' },
    { value: 'APPROVED', label: 'Đã duyệt' },
    { value: 'REJECTED', label: 'Từ chối' },
];

export default function AdminRefundRequestsPage() {
    const [tab, setTab] = useState<RefundRequestStatus>('PENDING');
    const [selectedId, setSelectedId] = useState<string | undefined>();
    const { data: pendingData } = useAdminRefundRequestsQuery({ status: 'PENDING' });
    const { data, isLoading } = useAdminRefundRequestsQuery({ status: tab });
    const pendingCount = pendingData?.items.length ?? 0;

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold text-gray-900">Yêu cầu hoàn tiền</h1>
                <p className="mt-1 text-sm text-muted-foreground">Duyệt hoặc từ chối yêu cầu refund buyer gửi lên.</p>
            </div>

            <div className="flex gap-2 border-b border-gray-200">
                {TABS.map((item) => (
                    <button
                        key={item.value}
                        onClick={() => setTab(item.value)}
                        className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                            tab === item.value
                                ? 'border-primary text-primary'
                                : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                    >
                        {item.label}
                        {item.value === 'PENDING' && pendingCount > 0 && (
                            <span className="ml-2 rounded-full bg-red-500 px-1.5 py-0.5 text-xs text-white">
                                {pendingCount}
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {isLoading ? (
                <div className="space-y-3">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <Skeleton key={index} className="h-20 w-full" />
                    ))}
                </div>
            ) : !data?.items.length ? (
                <Card>
                    <CardContent className="p-12 text-center text-muted-foreground">Không có yêu cầu nào</CardContent>
                </Card>
            ) : (
                <div className="overflow-hidden rounded-xl border bg-white">
                    <table className="w-full border-collapse">
                        <thead className="bg-gray-50 text-left text-sm">
                            <tr>
                                <th className="p-3">Order</th>
                                <th className="p-3">Khách</th>
                                <th className="p-3">Lý do</th>
                                <th className="p-3">Thời gian</th>
                                <th className="p-3">Status</th>
                                <th className="p-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {data.items.map((request) => (
                                <tr key={request.id} className="border-t hover:bg-gray-50">
                                    <td className="p-3 font-mono text-xs">#{request.order.orderNumber}</td>
                                    <td className="p-3 text-sm">{request.user.name || request.user.email}</td>
                                    <td className="p-3 text-sm">{REFUND_REASON_LABELS[request.reasonCode]}</td>
                                    <td className="p-3 text-xs text-muted-foreground">
                                        {new Date(request.createdAt).toLocaleString('vi-VN')}
                                    </td>
                                    <td className="p-3">
                                        <RefundRequestStatusBadge status={request.status} />
                                    </td>
                                    <td className="p-3 text-right">
                                        <Button variant="outline" size="sm" onClick={() => setSelectedId(request.id)}>
                                            Chi tiết
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <AdminRefundRequestDetailModal
                requestId={selectedId}
                open={!!selectedId}
                onOpenChange={(next) => {
                    if (!next) setSelectedId(undefined);
                }}
            />
        </div>
    );
}
