'use client';

import { useEffect } from 'react';
import { useFlashSaleSocket } from '../context/SocketProvider';
import type {
    CampaignEndedPayload,
    CheckoutReadyPayload,
    OrderResultPayload,
    QueuePositionPayload,
    StockUpdatePayload,
} from '../types/flash-sale-events';

// ============================================================================
// useFlashSaleSubscription — subscribe campaign room khi mount, unsubscribe khi
// unmount. Tự xử lý reconnect: emit lại 'subscribe_campaign' khi socket vừa
// connect lại.
// ============================================================================

interface SubscriptionHandlers {
    onCheckoutReady?: (payload: CheckoutReadyPayload) => void;
    onStockUpdate?: (payload: StockUpdatePayload) => void;
    onQueuePosition?: (payload: QueuePositionPayload) => void;
    onCampaignEnded?: (payload: CampaignEndedPayload) => void;
    onOrderResult?: (payload: OrderResultPayload) => void;
}

export function useFlashSaleSubscription(campaignId: string | null, handlers: SubscriptionHandlers) {
    const { socket, isConnected } = useFlashSaleSocket();

    useEffect(() => {
        if (!socket || !campaignId) return;

        const subscribe = () => socket.emit('subscribe_campaign', { campaignId });
        if (socket.connected) subscribe();
        socket.on('connect', subscribe);

        if (handlers.onCheckoutReady) socket.on('checkout_ready', handlers.onCheckoutReady);
        if (handlers.onStockUpdate) socket.on('stock_update', handlers.onStockUpdate);
        if (handlers.onQueuePosition) socket.on('queue_position', handlers.onQueuePosition);
        if (handlers.onCampaignEnded) socket.on('campaign_ended', handlers.onCampaignEnded);
        if (handlers.onOrderResult) socket.on('order_result', handlers.onOrderResult);

        return () => {
            socket.off('connect', subscribe);
            if (handlers.onCheckoutReady) socket.off('checkout_ready', handlers.onCheckoutReady);
            if (handlers.onStockUpdate) socket.off('stock_update', handlers.onStockUpdate);
            if (handlers.onQueuePosition) socket.off('queue_position', handlers.onQueuePosition);
            if (handlers.onCampaignEnded) socket.off('campaign_ended', handlers.onCampaignEnded);
            if (handlers.onOrderResult) socket.off('order_result', handlers.onOrderResult);

            if (socket.connected) socket.emit('unsubscribe_campaign', { campaignId });
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [socket, campaignId, isConnected]);
}
