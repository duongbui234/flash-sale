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
    // CategoryService.move ghi event này (aggregateType SearchSync) sau khi đã sửa
    // product_view.category_path. Consumer reindex ES theo lô, mỗi lô tự ghi
    // event cho lô kế tiếp kèm cursor.
    CATEGORY_MOVED: 'category.moved',
} as const;

export const SEARCH_CATEGORY_MOVED_QUEUE = 'search.sync.category-moved';

export interface CategoryMovedPayload {
    categoryId: string;
    /** Cursor của ProductViewRepository.findAllCursor; null/undefined = lô đầu. */
    cursor?: string | null;
}

export const SEARCH_EVENT_TYPES = {
    PRODUCT_UPSERTED: 'search.product.upserted',
    PRODUCT_DELETED: 'search.product.deleted',
} as const;
