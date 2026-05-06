// 🔌 Realtime Module — Public API
export { SocketProvider, useFlashSaleSocket } from './context/SocketProvider';
export { useFlashSaleSubscription } from './hooks/useFlashSaleEvents';
export type {
    CheckoutReadyPayload,
    StockUpdatePayload,
    QueuePositionPayload,
    CampaignEndedPayload,
    OrderResultPayload,
    FlashSaleClientEvents,
    FlashSaleServerEvents,
} from './types/flash-sale-events';
