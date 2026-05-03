import { useQuery } from '@tanstack/react-query';
import { refundService, type ListParams } from '../services/refund.service';

export function useAdminRefundRequestsQuery(params: ListParams = {}) {
    return useQuery({
        queryKey: ['refundRequests', 'admin', params],
        queryFn: () => refundService.listAdmin(params),
    });
}
