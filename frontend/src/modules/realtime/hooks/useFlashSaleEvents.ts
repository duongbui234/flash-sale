'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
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
//
// Why ref-based handler dispatch:
//   - Inline `handlers` object là object literal mới mỗi lần parent re-render.
//   - Nếu dùng `handlers.onX` trực tiếp trong `socket.on(...)`, đồng nghĩa với
//     việc capture closure đầu tiên và tham chiếu các state ban đầu → stale.
//   - Nếu add `handlers` vào deps thì effect tear-down + attach lại mỗi render
//     → có cửa sổ ngắn không có listener → drop event.
//   - Giải pháp: stash handlers vào ref, listener đọc `handlersRef.current.onX`.
//
// Why không phụ thuộc `isConnected`:
//   - Effect chỉ chạy lại khi socket instance hoặc campaignId thay đổi.
//   - Tự re-subscribe khi reconnect thông qua `socket.on('connect', subscribe)`.
//   - Nếu thêm `isConnected` vào deps, listener bị tháo trong cửa sổ disconnect
//     → event push từ adapter có thể trượt mất.
// ============================================================================

interface SubscriptionHandlers {
    onCheckoutReady?: (payload: CheckoutReadyPayload) => void;
    onStockUpdate?: (payload: StockUpdatePayload) => void;
    onQueuePosition?: (payload: QueuePositionPayload) => void;
    onCampaignEnded?: (payload: CampaignEndedPayload) => void;
    onOrderResult?: (payload: OrderResultPayload) => void;
}

export function useFlashSaleSubscription(campaignId: string | null, handlers: SubscriptionHandlers) {
    const { socket } = useFlashSaleSocket();
    const handlersRef = useRef<SubscriptionHandlers>(handlers);

    // Cập nhật trước khi browser nhận event, chỉ dùng handlers từ render đã commit.
    useLayoutEffect(() => {
        handlersRef.current = handlers;
    }, [handlers]);

    useEffect(() => {
        if (!socket || !campaignId) return;

        const subscribe = () => socket.emit('subscribe_campaign', { campaignId });
        if (socket.connected) subscribe();
        socket.on('connect', subscribe);

        const onCheckoutReady = (p: CheckoutReadyPayload) => handlersRef.current.onCheckoutReady?.(p);
        const onStockUpdate = (p: StockUpdatePayload) => handlersRef.current.onStockUpdate?.(p);
        const onQueuePosition = (p: QueuePositionPayload) => handlersRef.current.onQueuePosition?.(p);
        const onCampaignEnded = (p: CampaignEndedPayload) => handlersRef.current.onCampaignEnded?.(p);
        const onOrderResult = (p: OrderResultPayload) => handlersRef.current.onOrderResult?.(p);

        socket.on('checkout_ready', onCheckoutReady);
        socket.on('stock_update', onStockUpdate);
        socket.on('queue_position', onQueuePosition);
        socket.on('campaign_ended', onCampaignEnded);
        socket.on('order_result', onOrderResult);

        return () => {
            socket.off('connect', subscribe);
            socket.off('checkout_ready', onCheckoutReady);
            socket.off('stock_update', onStockUpdate);
            socket.off('queue_position', onQueuePosition);
            socket.off('campaign_ended', onCampaignEnded);
            socket.off('order_result', onOrderResult);

            if (socket.connected) socket.emit('unsubscribe_campaign', { campaignId });
        };
    }, [socket, campaignId]);
}
