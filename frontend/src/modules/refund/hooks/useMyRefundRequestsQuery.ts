import { useQuery } from '@tanstack/react-query';
import { refundService, type ListParams } from '../services/refund.service';

export function useMyRefundRequestsQuery(params: ListParams = {}) {
    return useQuery({
        queryKey: ['refundRequests', 'me', params],
        queryFn: () => refundService.listMine(params),
    });
}
