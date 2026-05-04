'use client';

import { use } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
    REFUND_REASON_LABELS,
    RefundRequestStatusBadge,
    useCancelRefundRequestMutation,
    useRefundRequestQuery,
} from '@/modules/refund';

interface PageProps {
    params: Promise<{ id: string }>;
}

export default function RefundRequestDetailPage({ params }: PageProps) {
    const { id } = use(params);
    const { data, isLoading } = useRefundRequestQuery(id);
    const cancelMutation = useCancelRefundRequestMutation();

    if (isLoading) {
        return (
            <div className="mx-auto max-w-3xl space-y-4 p-4">
                <Skeleton className="h-8 w-40" />
                <Skeleton className="h-48 w-full" />
            </div>
        );
    }

    if (!data) {
        return <div className="mx-auto max-w-3xl p-4 text-muted-foreground">Không tìm thấy yêu cầu hoàn tiền.</div>;
    }

    return (
        <div className="mx-auto max-w-3xl space-y-4 p-4">
            <Link href="/refund-requests/me" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
                <ChevronLeft className="mr-1 h-4 w-4" />
                Yêu cầu của tôi
            </Link>

            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between gap-3">
                        <CardTitle>Yêu cầu hoàn tiền</CardTitle>
                        <RefundRequestStatusBadge status={data.status} />
                    </div>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div>
                        <div className="text-xs text-muted-foreground">Đơn hàng</div>
                        <div className="font-mono text-sm">#{data.orderId.slice(0, 8)}</div>
                    </div>
                    <div>
                        <div className="text-xs text-muted-foreground">Lý do</div>
                        <div className="text-sm font-medium">{REFUND_REASON_LABELS[data.reasonCode]}</div>
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-muted-foreground">{data.reasonText}</p>
                    {data.adminNote && (
                        <div className="rounded-lg bg-muted p-3 text-sm">
                            <div className="font-medium">Ghi chú admin</div>
                            <p className="mt-1 text-muted-foreground">{data.adminNote}</p>
                        </div>
                    )}
                    {data.status === 'PENDING' && (
                        <Button
                            variant="outline"
                            disabled={cancelMutation.isPending}
                            onClick={() => cancelMutation.mutate(data.id)}
                        >
                            {cancelMutation.isPending ? 'Đang hủy...' : 'Hủy yêu cầu'}
                        </Button>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
