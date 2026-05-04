import { useMutation, useQueryClient } from '@tanstack/react-query';
import { refundService } from '../services/refund.service';

export function useCancelRefundRequestMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => refundService.cancel(id),
        onSuccess: (data) => {
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'me'] });
            void qc.invalidateQueries({ queryKey: ['refundRequests', data.id] });
        },
    });
}
