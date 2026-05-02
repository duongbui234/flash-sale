import { Badge } from '@/components/ui/badge';
import type { PaymentStatus } from '../types/payment.types';

interface PaymentStatusBadgeProps {
    status: PaymentStatus;
}

const STATUS_CONFIG: Record<
    PaymentStatus,
    { label: string; variant: 'default' | 'destructive' | 'secondary' | 'outline' }
> = {
    PENDING: { label: 'Đang xử lý', variant: 'secondary' },
    COMPLETED: { label: 'Thành công', variant: 'default' },
    FAILED: { label: 'Thất bại', variant: 'destructive' },
    EXPIRED: { label: 'Hết hạn', variant: 'destructive' },
    REFUNDED: { label: 'Đã hoàn tiền', variant: 'outline' },
};

export function PaymentStatusBadge({ status }: PaymentStatusBadgeProps) {
    const config = STATUS_CONFIG[status];
    return <Badge variant={config.variant}>{config.label}</Badge>;
}
