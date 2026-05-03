import { useQuery } from '@tanstack/react-query';
import { refundService } from '../services/refund.service';

export function useAdminRefundRequestQuery(id: string | undefined, enabled = true) {
    return useQuery({
        queryKey: ['refundRequests', 'admin', id],
        queryFn: () => refundService.getAdminOne(id!),
        enabled: !!id && enabled,
    });
}
