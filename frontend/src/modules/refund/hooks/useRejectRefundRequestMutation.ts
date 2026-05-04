import { useMutation, useQueryClient } from '@tanstack/react-query';
import { refundService } from '../services/refund.service';

export function useRejectRefundRequestMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, adminNote }: { id: string; adminNote: string }) => refundService.reject(id, adminNote),
        onSuccess: (_, { id }) => {
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'admin'] });
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'admin', id] });
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'me'] });
        },
    });
}
