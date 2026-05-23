import { cn } from '@/lib/utils';
import type { OrderStatus } from '../types/order.types';

const STATUS_LABEL: Record<OrderStatus, string> = {
    PENDING: 'Chờ thanh toán',
    PAID: 'Đã thanh toán',
    PROCESSING: 'Đang xử lý',
    SHIPPED: 'Đang giao',
    DELIVERED: 'Đã giao',
    COMPLETED: 'Hoàn tất',
    CANCELLED: 'Đã huỷ',
    REFUNDED: 'Đã hoàn tiền',
};

// Editorial palette: pair each status with an ink, ember, moss, or amber accent.
const STATUS_CLASS: Record<OrderStatus, string> = {
    PENDING: 'border-amber-glow/40 text-amber-glow bg-amber-glow/10',
    PAID: 'border-ink/30 text-ink bg-ink/[0.04]',
    PROCESSING: 'border-ember/30 text-ember bg-ember-soft',
    SHIPPED: 'border-amber-glow/50 text-amber-glow bg-amber-glow/10',
    DELIVERED: 'border-moss/30 text-moss bg-moss/10',
    COMPLETED: 'border-moss/40 text-moss bg-moss/10',
    CANCELLED: 'border-haze text-ash bg-haze-soft',
    REFUNDED: 'border-rust/30 text-rust bg-rust/10',
};

interface Props {
    status: OrderStatus;
    size?: 'sm' | 'md';
}

export function OrderStatusBadge({ status, size = 'md' }: Props) {
    return (
        <span
            className={cn(
                'inline-flex items-center border rounded-sm uppercase tracking-[0.16em] font-medium',
                size === 'sm'
                    ? 'text-[10px] px-2 py-0.5'
                    : 'text-[11px] px-2.5 py-1',
                STATUS_CLASS[status],
            )}
        >
            {STATUS_LABEL[status]}
        </span>
    );
}
