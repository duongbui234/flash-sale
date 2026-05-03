import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { orderService } from '../services/order.service';
import { orderDetailKeys } from './useOrderDetailQuery';
import { orderTimelineKeys } from './useOrderTimelineQuery';
import { buyerOrderKeys } from './useMyOrdersQuery';
import type { ConfirmDeliveredResponse } from '../types/order.types';

export function useConfirmDeliveredMutation(orderId: string) {
    const qc = useQueryClient();
    return useMutation<ConfirmDeliveredResponse, Error>({
        mutationFn: () => orderService.confirmDelivered(orderId, crypto.randomUUID()),
        onSuccess: () => {
            toast.success('Cảm ơn bạn đã xác nhận nhận hàng!');
            qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            qc.invalidateQueries({ queryKey: orderTimelineKeys.timeline(orderId) });
            qc.invalidateQueries({ queryKey: buyerOrderKeys.all });
        },
        onError: (err: unknown) => {
            const e = err as { response?: { data?: { message?: string } } };
            toast.error(e.response?.data?.message ?? 'Có lỗi xảy ra');
        },
    });
}
