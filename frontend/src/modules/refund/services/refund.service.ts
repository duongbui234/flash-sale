import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    CreateRefundRequestPayload,
    RefundRequest,
    RefundRequestAdminDetail,
    RefundRequestAdminListItem,
    RefundRequestList,
    RefundRequestStatus,
} from '../types/refund.types';

async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export interface ListParams {
    status?: RefundRequestStatus;
    cursor?: string;
    limit?: number;
}

export const refundService = {
    create: (orderId: string, payload: CreateRefundRequestPayload): Promise<RefundRequest> =>
        unwrap(apiClient.post(`/orders/${orderId}/refund-request`, payload)),

    listMine: (params: ListParams = {}): Promise<RefundRequestList> =>
        unwrap(apiClient.get('/refund-requests/me', { params: { limit: 20, ...params } })),

    getOne: (id: string): Promise<RefundRequest> => unwrap(apiClient.get(`/refund-requests/${id}`)),

    cancel: (id: string): Promise<RefundRequest> => unwrap(apiClient.patch(`/refund-requests/${id}/cancel`)),

    listAdmin: (params: ListParams = {}): Promise<RefundRequestList<RefundRequestAdminListItem>> =>
        unwrap(apiClient.get('/admin/refund-requests', { params: { limit: 20, ...params } })),

    getAdminOne: (id: string): Promise<RefundRequestAdminDetail> =>
        unwrap(apiClient.get(`/admin/refund-requests/${id}`)),

    approve: (id: string, adminNote?: string, idempotencyKey?: string): Promise<RefundRequest> =>
        unwrap(
            apiClient.patch(
                `/admin/refund-requests/${id}/approve`,
                { adminNote },
                { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {} },
            ),
        ),

    reject: (id: string, adminNote: string): Promise<RefundRequest> =>
        unwrap(apiClient.patch(`/admin/refund-requests/${id}/reject`, { adminNote })),
};
