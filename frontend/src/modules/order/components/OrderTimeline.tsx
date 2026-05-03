import { CheckCircle2, Clock } from 'lucide-react';
import type { OrderTimelineEvent, OrderStatus } from '../types/order.types';

// Nhãn tiếng Việt cho từng trạng thái — dùng chung cho timeline.
const STATUS_LABEL: Record<OrderStatus, string> = {
    PENDING: 'Đặt hàng',
    PAID: 'Thanh toán',
    PROCESSING: 'Xử lý',
    SHIPPED: 'Giao vận',
    DELIVERED: 'Đã giao',
    COMPLETED: 'Hoàn tất',
    CANCELLED: 'Huỷ',
    REFUNDED: 'Hoàn tiền',
};

interface Props {
    events: OrderTimelineEvent[];
}

// Component thuần hiển thị — không tự fetch, dùng được cho cả seller + buyer detail.
export function OrderTimeline({ events }: Props) {
    if (events.length === 0) {
        return <p className="text-sm text-muted-foreground italic">Chưa có lịch sử thay đổi</p>;
    }

    return (
        <ol className="relative border-l border-gray-200 ml-3 space-y-4">
            {events.map((ev) => (
                <li key={ev.id} className="ml-4">
                    <span className="absolute -left-2 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <CheckCircle2 className="h-3 w-3" />
                    </span>
                    <div className="text-sm font-medium">
                        {STATUS_LABEL[ev.fromStatus]} → <strong>{STATUS_LABEL[ev.toStatus]}</strong>
                    </div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                        <Clock className="h-3 w-3" />
                        {new Date(ev.createdAt).toLocaleString('vi-VN')}
                    </div>
                    {ev.reason && <div className="text-xs text-gray-600 mt-1 italic">&quot;{ev.reason}&quot;</div>}
                </li>
            ))}
        </ol>
    );
}
