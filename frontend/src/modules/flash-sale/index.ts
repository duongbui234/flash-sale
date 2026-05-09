// 🔥 Flash Sale Module — Public API

export { flashSaleService } from './services/flash-sale.service';
export type { CreateCampaignInput, AddItemInput, PlaceOrderInput } from './services/flash-sale.service';

export {
    flashSaleKeys,
} from './hooks/flashSaleKeys';

export {
    useCampaignsQuery,
    useCampaignDetailQuery,
    useCreateCampaignMutation,
    useUpdateCampaignMutation,
    useAddItemsMutation,
    useRemoveItemMutation,
    useScheduleCampaignMutation,
    useCancelCampaignMutation,
    useJoinQueueMutation,
    useQueuePositionQuery,
    usePlaceFlashSaleOrderMutation,
    useSkuSearchQuery,
} from './hooks/useCampaignsQuery';

export type {
    FlashSaleCampaign,
    FlashSaleCampaignStatus,
    FlashSaleItem,
    FlashSaleOrder,
    FlashSaleOrderItem,
    JoinQueueResponse,
    QueuePositionResponse,
    SkuSearchResult,
} from './types/flash-sale.types';

export {
    createCampaignSchema,
    addItemSchema,
    addItemsSchema,
} from './schemas/create-campaign.schema';

export type {
    CreateCampaignFormValues,
    AddItemFormValues,
    AddItemsFormValues,
} from './schemas/create-campaign.schema';
