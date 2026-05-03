import { Badge } from '@/components/ui/badge';
import type { RefundRequestStatus } from '../types/refund.types';

const LABELS: Record<RefundRequestStatus, string> = {
    PENDING: 'Đang chờ',
    APPROVED: 'Đã duyệt',
    REJECTED: 'Từ chối',
    CANCELLED: 'Đã hủy',
};

const VARIANTS: Record<RefundRequestStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
    PENDING: 'secondary',
    APPROVED: 'default',
    REJECTED: 'destructive',
    CANCELLED: 'outline',
};

export function RefundRequestStatusBadge({ status }: { status: RefundRequestStatus }) {
    return <Badge variant={VARIANTS[status]}>{LABELS[status]}</Badge>;
}
