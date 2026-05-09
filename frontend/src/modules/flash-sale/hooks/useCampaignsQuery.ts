import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    flashSaleService,
    type AddItemInput,
    type CreateCampaignInput,
    type PlaceOrderInput,
} from '../services/flash-sale.service';
import type { FlashSaleCampaignStatus } from '../types/flash-sale.types';
import { flashSaleKeys } from './flashSaleKeys';

// ============================================================================
// React Query hooks cho Flash Sale (campaign list/detail + admin mutations
// + buyer queue + buyer purchase).
// ============================================================================

export function useCampaignsQuery(params: { statuses?: FlashSaleCampaignStatus[]; limit?: number } = {}) {
    return useQuery({
        queryKey: flashSaleKeys.campaignList(params.statuses),
        queryFn: async () => {
            const res = await flashSaleService.list(params);
            return res.data;
        },
    });
}

export function useCampaignDetailQuery(
    idOrSlug: string | null,
    options: { refetchInterval?: number | false } = {},
) {
    return useQuery({
        queryKey: idOrSlug ? flashSaleKeys.campaignDetail(idOrSlug) : ['flash-sale-detail-disabled'],
        queryFn: async () => {
            const res = await flashSaleService.detail(idOrSlug as string);
            return res.data;
        },
        enabled: !!idOrSlug,
        refetchInterval: options.refetchInterval,
    });
}

// ── Admin mutations ──────────────────────────────────────────────────

export function useCreateCampaignMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: CreateCampaignInput) => flashSaleService.create(input).then((r) => r.data),
        onSuccess: () => qc.invalidateQueries({ queryKey: flashSaleKeys.campaigns() }),
    });
}

export function useUpdateCampaignMutation(id: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: Partial<CreateCampaignInput>) =>
            flashSaleService.update(id, input).then((r) => r.data),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaigns() });
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(id) });
        },
    });
}

export function useAddItemsMutation(id: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (items: AddItemInput[]) => flashSaleService.addItems(id, items).then((r) => r.data),
        onSuccess: () => qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(id) }),
    });
}

export function useRemoveItemMutation(id: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (itemId: string) => flashSaleService.removeItem(id, itemId).then((r) => r.data),
        onSuccess: () => qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(id) }),
    });
}

export function useScheduleCampaignMutation(id: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: () => flashSaleService.schedule(id).then((r) => r.data),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaigns() });
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(id) });
        },
    });
}

export function useCancelCampaignMutation(id: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: () => flashSaleService.cancel(id).then((r) => r.data),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaigns() });
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(id) });
        },
    });
}

// ── Buyer mutations / queries ────────────────────────────────────────

export function useJoinQueueMutation(campaignId: string) {
    return useMutation({
        mutationFn: () => flashSaleService.joinQueue(campaignId).then((r) => r.data),
    });
}

export function useQueuePositionQuery(campaignId: string | null, opts: { enabled?: boolean } = {}) {
    return useQuery({
        queryKey: campaignId ? flashSaleKeys.queuePosition(campaignId) : ['queue-pos-disabled'],
        queryFn: async () => {
            const res = await flashSaleService.getPosition(campaignId as string);
            return res.data;
        },
        enabled: !!campaignId && (opts.enabled ?? true),
        refetchInterval: 2000, // Polling fallback nếu socket chưa kết nối
    });
}

/**
 * Autocomplete SKU search cho admin picker.
 * `enabled` ở đây để gating khi popover đóng — tránh fetch lúc không cần.
 */
export function useSkuSearchQuery(q: string, opts: { enabled?: boolean; limit?: number } = {}) {
    return useQuery({
        queryKey: flashSaleKeys.skuSearch(q),
        queryFn: async () => {
            const res = await flashSaleService.searchSkus(q, opts.limit ?? 20);
            return res.data;
        },
        enabled: opts.enabled ?? true,
        staleTime: 30_000,
    });
}

export function usePlaceFlashSaleOrderMutation(campaignId: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({
            input,
            idempotencyKey,
        }: {
            input: PlaceOrderInput;
            idempotencyKey: string;
        }) => flashSaleService.placeOrder(campaignId, input, idempotencyKey).then((r) => r.data),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: flashSaleKeys.campaignDetail(campaignId) });
        },
    });
}
