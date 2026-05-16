export const SEARCH_INDEX_ALIAS = 'products';
export const SEARCH_INDEX_PREFIX = 'products_v';

export const SEARCH_EXCHANGE = 'search.events';
export const SEARCH_DLX_EXCHANGE = 'search.events.dlx';
export const SEARCH_QUEUE = 'search.sync.product';
export const SEARCH_DLQ = 'search.sync.product.dlq';
export const SEARCH_MANUAL_REVIEW_QUEUE = 'search.sync.product.manual-review';

export const SEARCH_ROUTING_KEYS = {
    PRODUCT_UPSERTED: 'search.product.upserted',
    PRODUCT_DELETED: 'search.product.deleted',
} as const;

export const SEARCH_EVENT_TYPES = {
    PRODUCT_UPSERTED: 'search.product.upserted',
    PRODUCT_DELETED: 'search.product.deleted',
} as const;
