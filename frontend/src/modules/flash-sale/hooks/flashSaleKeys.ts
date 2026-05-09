// ============================================================================
// React Query key factory cho Flash Sale module.
// ============================================================================

import type { FlashSaleCampaignStatus } from '../types/flash-sale.types';

export const flashSaleKeys = {
    all: ['flash-sale'] as const,
    campaigns: () => [...flashSaleKeys.all, 'campaigns'] as const,
    campaignList: (statuses?: FlashSaleCampaignStatus[]) =>
        [...flashSaleKeys.campaigns(), 'list', { statuses: statuses ?? null }] as const,
    campaignDetail: (idOrSlug: string) => [...flashSaleKeys.campaigns(), 'detail', idOrSlug] as const,
    queuePosition: (campaignId: string) => [...flashSaleKeys.all, 'queue', campaignId] as const,
    skuSearch: (q: string) => [...flashSaleKeys.all, 'sku-search', q] as const,
};
