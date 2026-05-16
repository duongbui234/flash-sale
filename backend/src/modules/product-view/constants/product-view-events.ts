export const PRODUCT_EVENTS_EXCHANGE = 'product.events';
export const PRODUCT_DLX_EXCHANGE = 'product.events.dlx';
export const INVENTORY_EVENTS_EXCHANGE = 'inventory.events';
export const INVENTORY_DLX_EXCHANGE = 'inventory.events.dlx';
export const FLASH_SALE_EVENTS_EXCHANGE = 'flash_sale.events';
export const FLASH_SALE_DLX_EXCHANGE = 'flash_sale.events.dlx';

// Phase 11.5 — ProductView read-model phát event SAU KHI rebuild() commit thành công.
// Tách stream khỏi product.events (write-side) để SearchSyncConsumer subscribe
// HAPPENS-AFTER view đã sẵn sàng → không còn race với ProductService.create.
export const PRODUCT_VIEW_EXCHANGE = 'product-view.events';
export const PRODUCT_VIEW_DLX_EXCHANGE = 'product-view.events.dlx';

export const PRODUCT_ROUTING_KEYS = {
    CREATED: 'product.created',
    UPDATED: 'product.updated',
    DELETED: 'product.deleted',
} as const;

export const INVENTORY_ROUTING_KEYS = {
    CHANGED: 'inventory.changed',
} as const;

export const FLASH_SALE_ROUTING_KEYS = {
    ITEM_ADDED: 'flash_sale.item.added',
    ITEM_REMOVED: 'flash_sale.item.removed',
    CAMPAIGN_ACTIVATED: 'flash_sale.campaign.activated',
    CAMPAIGN_ENDED: 'flash_sale.campaign.ended',
} as const;

export const PRODUCT_VIEW_ROUTING_KEYS = {
    UPDATED: 'product-view.updated',
} as const;
