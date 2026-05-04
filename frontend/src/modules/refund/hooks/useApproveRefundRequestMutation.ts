import { useMutation, useQueryClient } from '@tanstack/react-query';
import { refundService } from '../services/refund.service';

export function useApproveRefundRequestMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, adminNote }: { id: string; adminNote?: string }) =>
            refundService.approve(id, adminNote, crypto.randomUUID()),
        onSuccess: (_, { id }) => {
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'admin'] });
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'admin', id] });
            void qc.invalidateQueries({ queryKey: ['refundRequests', 'me'] });
        },
    });
}
