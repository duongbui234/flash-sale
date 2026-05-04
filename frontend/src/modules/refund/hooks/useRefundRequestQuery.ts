import { useQuery } from '@tanstack/react-query';
import { refundService } from '../services/refund.service';

export function useRefundRequestQuery(id: string | undefined, enabled = true) {
    return useQuery({
        queryKey: ['refundRequests', id],
        queryFn: () => refundService.getOne(id!),
        enabled: !!id && enabled,
    });
}
