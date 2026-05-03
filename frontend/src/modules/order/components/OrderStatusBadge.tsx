import { Badge } from '@/components/ui/badge';
import type { OrderStatus } from '../types/order.types';

// Nhãn tiếng Việt hiển thị trên UI.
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

// Map sang Tailwind colors — phối với shadcn variant=outline để giữ nhẹ.
const STATUS_CLASS: Record<OrderStatus, string> = {
    PENDING: 'border-yellow-500 text-yellow-700 bg-yellow-50',
    PAID: 'border-blue-500 text-blue-700 bg-blue-50',
    PROCESSING: 'border-orange-500 text-orange-700 bg-orange-50',
    SHIPPED: 'border-purple-500 text-purple-700 bg-purple-50',
    DELIVERED: 'border-cyan-500 text-cyan-700 bg-cyan-50',
    COMPLETED: 'border-green-600 text-green-800 bg-green-50',
    CANCELLED: 'border-gray-400 text-gray-600 bg-gray-50',
    REFUNDED: 'border-red-500 text-red-700 bg-red-50',
};

interface Props {
    status: OrderStatus;
    size?: 'sm' | 'md';
}

export function OrderStatusBadge({ status, size = 'md' }: Props) {
    return (
        <Badge
            variant="outline"
            className={`${STATUS_CLASS[status]} ${size === 'sm' ? 'text-xs px-2' : 'text-sm px-3'}`}
        >
            {STATUS_LABEL[status]}
        </Badge>
    );
}
