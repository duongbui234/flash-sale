import { useMutation, useQueryClient } from '@tanstack/react-query';
import { orderDetailKeys } from '@/modules/order/hooks/useOrderDetailQuery';
import { refundService } from '../services/refund.service';
import type { CreateRefundRequestPayload } from '../types/refund.types';

export function useCreateRefundRequestMutation(orderId: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (payload: CreateRefundRequestPayload) => refundService.create(orderId, payload),
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'me'] });
        },
    });
}
