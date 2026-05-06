// ============================================================================
// Phase 9 Socket.IO event payload types — phải đồng bộ với backend
// FlashSaleGateway. KHÔNG sửa 1 phía mà không sửa phía kia.
// ============================================================================

export interface CheckoutReadyPayload {
    campaignId: string;
    expiresInSeconds: number;
    message: string;
}

export interface StockUpdatePayload {
    campaignId: string;
    /** Map skuId → remaining stock. */
    stocks: Record<string, number>;
    updatedAt: string;
}

export interface QueuePositionPayload {
    totalInQueue: number;
    lastBatchSize: number;
}

export interface CampaignEndedPayload {
    campaignId: string;
    endedAt: string;
}

export interface OrderResultPayload {
    campaignId: string;
    status: 'success' | 'failed';
    orderId?: string;
    message: string;
}

export interface FlashSaleServerEvents {
    checkout_ready: (payload: CheckoutReadyPayload) => void;
    stock_update: (payload: StockUpdatePayload) => void;
    queue_position: (payload: QueuePositionPayload) => void;
    campaign_ended: (payload: CampaignEndedPayload) => void;
    order_result: (payload: OrderResultPayload) => void;
}

export interface FlashSaleClientEvents {
    subscribe_campaign: (
        body: { campaignId: string },
        ack?: (resp: { event: 'subscribed'; data: { campaignId: string } }) => void,
    ) => void;
    unsubscribe_campaign: (
        body: { campaignId: string },
        ack?: (resp: { event: 'unsubscribed'; data: { campaignId: string } }) => void,
    ) => void;
}
