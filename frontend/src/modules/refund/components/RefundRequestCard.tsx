import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { REFUND_REASON_LABELS, type RefundRequest } from '../types/refund.types';
import { RefundRequestStatusBadge } from './RefundRequestStatusBadge';

export function RefundRequestCard({ request, hrefPrefix = '/refund-requests' }: { request: RefundRequest; hrefPrefix?: string }) {
    return (
        <Link href={`${hrefPrefix}/${request.id}`} className="block">
            <Card className="transition-colors hover:border-primary">
                <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                            <div className="text-xs text-muted-foreground">Đơn #{request.orderId.slice(0, 8)}</div>
                            <div className="mt-1 font-medium">{REFUND_REASON_LABELS[request.reasonCode]}</div>
                            <div className="mt-1 line-clamp-2 text-sm text-muted-foreground">{request.reasonText}</div>
                        </div>
                        <RefundRequestStatusBadge status={request.status} />
                    </div>
                    <div className="mt-2 text-xs text-muted-foreground">
                        {new Date(request.createdAt).toLocaleString('vi-VN')}
                    </div>
                </CardContent>
            </Card>
        </Link>
    );
}
