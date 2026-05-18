// Phase 11.5 — ProductView read-model phát event SAU KHI rebuild() commit thành công.
// Tách stream khỏi product.events (write-side) để SearchSyncConsumer subscribe
// HAPPENS-AFTER view đã sẵn sàng → không còn race với ProductService.create.
export const PRODUCT_VIEW_EXCHANGE = 'product-view.events';
export const PRODUCT_VIEW_DLX_EXCHANGE = 'product-view.events.dlx';
export const PRODUCT_VIEW_DLQ = 'product-view.events.dlq';

export const PRODUCT_VIEW_ROUTING_KEYS = {
    UPDATED: 'product-view.updated',
} as const;

export type ProductViewRoutingKey = (typeof PRODUCT_VIEW_ROUTING_KEYS)[keyof typeof PRODUCT_VIEW_ROUTING_KEYS];
