// Vocabulary chính thức cho `platform.outbox_events.aggregate_type`.
// Writer và Publisher phải dùng chung constant này để tránh lệch routing ngầm.
export const OUTBOX_AGGREGATE_TYPES = {
    PRODUCT_REVIEW: 'ProductReview',
    PRODUCT: 'Product',
    ORDER: 'Order',
    PAYMENT: 'Payment',
    SHOP: 'Shop',
    PRODUCT_WRITE: 'ProductWrite',
    INVENTORY: 'Inventory',
    FLASH_SALE_ITEM: 'FlashSaleItem',
    FLASH_SALE_CAMPAIGN: 'FlashSaleCampaign',
    FLASH_SALE_ORDER: 'FlashSaleOrder',
    SEARCH_SYNC: 'SearchSync',
    PRODUCT_VIEW: 'ProductView',
    REFUND_REQUEST: 'RefundRequest',
} as const;

export type OutboxAggregateType = (typeof OUTBOX_AGGREGATE_TYPES)[keyof typeof OUTBOX_AGGREGATE_TYPES];
