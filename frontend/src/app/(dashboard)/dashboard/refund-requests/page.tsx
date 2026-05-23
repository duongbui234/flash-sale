'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import {
    AdminRefundRequestDetailModal,
    REFUND_REASON_LABELS,
    RefundRequestStatusBadge,
    useAdminRefundRequestsQuery,
} from '@/modules/refund';
import type { RefundRequestStatus } from '@/modules/refund';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';
import { cn } from '@/lib/utils';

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
        <>
            <DashboardPageHeader
                eyebrow="Quản trị · Hoàn tiền"
                title="Yêu cầu hoàn tiền"
                desc="Duyệt hoặc từ chối các yêu cầu refund buyer gửi lên."
            />

            <DashboardSection>
                <nav className="flex gap-1 border-b border-haze mb-6">
                    {TABS.map((item) => (
                        <button
                            key={item.value}
                            onClick={() => setTab(item.value)}
                            className={cn(
                                'shrink-0 px-5 py-3 text-sm font-medium -mb-px border-b-2 whitespace-nowrap transition-colors inline-flex items-center gap-2',
                                tab === item.value
                                    ? 'border-ink text-ink'
                                    : 'border-transparent text-ash hover:text-ink',
                            )}
                        >
                            {item.label}
                            {item.value === 'PENDING' && pendingCount > 0 && (
                                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-ember px-1.5 text-[10px] font-medium text-bone tabular">
                                    {pendingCount}
                                </span>
                            )}
                        </button>
                    ))}
                </nav>

                {isLoading ? (
                    <div className="space-y-2">
                        {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="h-16 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : !data?.items.length ? (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">
                            Không có yêu cầu
                        </p>
                        <p className="text-sm text-ash">
                            Không có yêu cầu hoàn tiền ở trạng thái này.
                        </p>
                    </div>
                ) : (
                    <div className="border border-haze bg-card">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Đơn hàng</TableHead>
                                    <TableHead>Khách</TableHead>
                                    <TableHead>Lý do</TableHead>
                                    <TableHead>Thời gian</TableHead>
                                    <TableHead>Trạng thái</TableHead>
                                    <TableHead className="text-right">Hành động</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.items.map((request) => (
                                    <TableRow key={request.id}>
                                        <TableCell className="font-mono text-xs">
                                            #{request.order.orderNumber}
                                        </TableCell>
                                        <TableCell className="text-sm">
                                            {request.user.name || request.user.email}
                                        </TableCell>
                                        <TableCell className="text-sm">
                                            {REFUND_REASON_LABELS[request.reasonCode]}
                                        </TableCell>
                                        <TableCell className="text-xs text-ash tabular">
                                            {new Date(request.createdAt).toLocaleString('vi-VN', {
                                                day: '2-digit',
                                                month: '2-digit',
                                                year: 'numeric',
                                                hour: '2-digit',
                                                minute: '2-digit',
                                            })}
                                        </TableCell>
                                        <TableCell>
                                            <RefundRequestStatusBadge status={request.status} />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => setSelectedId(request.id)}
                                            >
                                                Chi tiết
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </DashboardSection>

            <AdminRefundRequestDetailModal
                requestId={selectedId}
                open={!!selectedId}
                onOpenChange={(next) => {
                    if (!next) setSelectedId(undefined);
                }}
            />
        </>
    );
}
