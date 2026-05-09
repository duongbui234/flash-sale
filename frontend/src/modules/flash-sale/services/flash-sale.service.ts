import { apiClient } from '@/shared/lib/api';
import type { ResponseDto } from '@flash-sale/shared-types';
import type {
    FlashSaleCampaign,
    FlashSaleCampaignStatus,
    FlashSaleOrder,
    JoinQueueResponse,
    QueuePositionResponse,
    SkuSearchResult,
} from '../types/flash-sale.types';

// ============================================================================
// flashSaleService — REST calls tới /flash-sale/* (backend Phase 9).
// ============================================================================

export interface CreateCampaignInput {
    name: string;
    slug: string;
    startTime: string; // ISO 8601
    endTime: string;
    maxUserPerSku?: number;
    queueBatchSize?: number;
    queueIntervalMs?: number;
}

export interface AddItemInput {
    skuId: string;
    flashSalePrice: string;
    allocatedStock: number;
}

export interface PlaceOrderInput {
    skuId: string;
    quantity: number;
}

export const flashSaleService = {
    listActive: (limit = 20): Promise<ResponseDto<FlashSaleCampaign[]>> =>
        apiClient.get(`/flash-sale/campaigns?limit=${limit}`),

    list: (params: { statuses?: FlashSaleCampaignStatus[]; limit?: number } = {}): Promise<
        ResponseDto<FlashSaleCampaign[]>
    > => {
        const qs = new URLSearchParams();
        if (params.statuses?.length) qs.set('status', params.statuses.join(','));
        if (params.limit) qs.set('limit', String(params.limit));
        const suffix = qs.toString();
        return apiClient.get(`/flash-sale/campaigns${suffix ? `?${suffix}` : ''}`);
    },

    detail: (idOrSlug: string): Promise<ResponseDto<FlashSaleCampaign>> =>
        apiClient.get(`/flash-sale/campaigns/${idOrSlug}`),

    create: (input: CreateCampaignInput): Promise<ResponseDto<FlashSaleCampaign>> =>
        apiClient.post('/flash-sale/campaigns', input),

    update: (
        id: string,
        input: Partial<CreateCampaignInput>,
    ): Promise<ResponseDto<FlashSaleCampaign>> =>
        apiClient.patch(`/flash-sale/campaigns/${id}`, input),

    addItems: (id: string, items: AddItemInput[]): Promise<ResponseDto<unknown>> =>
        apiClient.post(`/flash-sale/campaigns/${id}/items`, { items }),

    removeItem: (id: string, itemId: string): Promise<ResponseDto<unknown>> =>
        apiClient.delete(`/flash-sale/campaigns/${id}/items/${itemId}`),

    schedule: (id: string): Promise<ResponseDto<{ campaignId: string; status: string }>> =>
        apiClient.post(`/flash-sale/campaigns/${id}/schedule`),

    cancel: (id: string): Promise<ResponseDto<{ campaignId: string; status: string }>> =>
        apiClient.post(`/flash-sale/campaigns/${id}/cancel`),

    joinQueue: (campaignId: string): Promise<ResponseDto<JoinQueueResponse>> =>
        apiClient.post(`/flash-sale/campaigns/${campaignId}/queue/join`),

    getPosition: (campaignId: string): Promise<ResponseDto<QueuePositionResponse>> =>
        apiClient.get(`/flash-sale/campaigns/${campaignId}/queue/position`),

    placeOrder: (
        campaignId: string,
        input: PlaceOrderInput,
        idempotencyKey: string,
    ): Promise<ResponseDto<FlashSaleOrder>> =>
        apiClient.post(`/flash-sale/campaigns/${campaignId}/purchase`, input, {
            headers: { 'Idempotency-Key': idempotencyKey },
        }),

    searchSkus: (q: string, limit = 20): Promise<ResponseDto<SkuSearchResult[]>> => {
        const qs = new URLSearchParams();
        if (q) qs.set('q', q);
        qs.set('limit', String(limit));
        return apiClient.get(`/products/skus/search?${qs.toString()}`);
    },
};
