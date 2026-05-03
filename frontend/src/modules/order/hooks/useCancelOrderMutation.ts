import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { orderService } from '../services/order.service';
import { orderDetailKeys } from './useOrderDetailQuery';
import { orderTimelineKeys } from './useOrderTimelineQuery';
import { buyerOrderKeys } from './useMyOrdersQuery';
import { sellerOrderKeys } from './useSellerOrdersQuery';
import { sellerStatsKeys } from './useSellerStatsQuery';
import type { OrderTransitionResponse } from '../types/order.types';

export function useCancelOrderMutation(orderId: string) {
    const qc = useQueryClient();
    return useMutation<OrderTransitionResponse, Error, { reason: string }>({
        mutationFn: ({ reason }) => orderService.cancel(orderId, reason, crypto.randomUUID()),
        onSuccess: () => {
            toast.success('Đã huỷ đơn hàng');
            qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            qc.invalidateQueries({ queryKey: orderTimelineKeys.timeline(orderId) });
            qc.invalidateQueries({ queryKey: buyerOrderKeys.all });
            qc.invalidateQueries({ queryKey: sellerOrderKeys.all });
            qc.invalidateQueries({ queryKey: sellerStatsKeys.stats });
        },
        onError: (err: unknown) => {
            const e = err as { response?: { status?: number; data?: { message?: string } } };
            toast.error(e.response?.data?.message ?? 'Không thể huỷ đơn');
            // 409 = version conflict — refetch để buyer thấy trạng thái mới nhất.
            if (e.response?.status === 409) {
                qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            }
        },
    });
}
