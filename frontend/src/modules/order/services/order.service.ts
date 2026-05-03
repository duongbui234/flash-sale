import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    Order,
    OrderListResponse,
    OrderStatus,
    OrderDetail,
    OrderTimelineEvent,
    OrderTransitionResponse,
    ConfirmDeliveredResponse,
    SellerStats,
    ShipOrderPayload,
} from '../types/order.types';

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

interface ListParams {
    status?: OrderStatus;
    /** Multi-status filter — gửi BE dưới dạng comma-separated string. */
    statuses?: OrderStatus[];
    cursor?: string;
    limit?: number;
}

export const orderService = {
    listByGroup: async (groupId: string): Promise<Order[]> => {
        const res = await unwrap<OrderListResponse<Order>>(
            apiClient.get('/orders', { params: { groupId, limit: 50 } }),
        );
        return res.items;
    },

    // Seller scope — list đơn thuộc shop của user hiện tại.
    listForSeller: async (params: ListParams = {}): Promise<OrderListResponse> => {
        return unwrap<OrderListResponse>(
            apiClient.get('/orders', {
                params: { scope: 'seller', limit: 20, ...params },
            }),
        );
    },

    // Buyer scope — list đơn của user (chính chủ).
    listForBuyer: async (params: ListParams = {}): Promise<OrderListResponse> => {
        const { statuses, ...rest } = params;
        return unwrap<OrderListResponse>(
            apiClient.get('/orders', {
                params: {
                    scope: 'buyer',
                    limit: 20,
                    ...rest,
                    // BE nhận statuses dưới dạng comma-separated: PAID,PROCESSING
                    ...(statuses?.length ? { statuses: statuses.join(',') } : {}),
                },
            }),
        );
    },

    // Lấy chi tiết 1 đơn — BE assertCanRead cho phép buyer/seller/admin.
    getDetail: async (id: string): Promise<OrderDetail> => {
        return unwrap<OrderDetail>(apiClient.get(`/orders/${id}`));
    },

    // Lấy timeline (lịch sử chuyển trạng thái) của đơn.
    getTimeline: async (id: string): Promise<OrderTimelineEvent[]> => {
        return unwrap<OrderTimelineEvent[]>(apiClient.get(`/orders/${id}/timeline`));
    },

    // Seller xác nhận đơn (PAID → PROCESSING). Cần Idempotency-Key tránh double-submit.
    confirm: async (id: string, idempotencyKey: string): Promise<OrderTransitionResponse> => {
        return unwrap<OrderTransitionResponse>(
            apiClient.patch(`/orders/${id}/confirm`, undefined, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        );
    },

    // Seller bàn giao đơn cho carrier (PROCESSING → SHIPPED).
    // Body: { trackingNumber, provider, note? }. Cần Idempotency-Key tránh double-submit.
    ship: async (id: string, payload: ShipOrderPayload, idempotencyKey: string): Promise<OrderTransitionResponse> => {
        return unwrap<OrderTransitionResponse>(
            apiClient.patch(`/orders/${id}/ship`, payload, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        );
    },

    // Stats counts cho seller dashboard banner. BE cache 60s/owner.
    getSellerStats: async (): Promise<SellerStats> => {
        return unwrap<SellerStats>(apiClient.get('/orders/seller/stats'));
    },

    // Buyer huỷ đơn PENDING/PAID — bắt buộc có lý do + Idempotency-Key.
    cancel: async (id: string, reason: string, idempotencyKey: string): Promise<OrderTransitionResponse> => {
        return unwrap<OrderTransitionResponse>(
            apiClient.post(
                `/orders/${id}/cancel`,
                { reason },
                {
                    headers: { 'Idempotency-Key': idempotencyKey },
                },
            ),
        );
    },

    // Buyer xác nhận đã nhận hàng (SHIPPED → DELIVERED) — Idempotency-Key tránh double-submit.
    confirmDelivered: async (id: string, idempotencyKey: string): Promise<ConfirmDeliveredResponse> => {
        return unwrap<ConfirmDeliveredResponse>(
            apiClient.post(`/orders/${id}/confirm-delivered`, undefined, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        );
    },
};
