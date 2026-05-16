export const SELLER_APPLICATION_ROUTING_KEYS = {
    APPROVED: 'seller.application.approved',
    REJECTED: 'seller.application.rejected',
} as const;

export type SellerApplicationRoutingKey =
    (typeof SELLER_APPLICATION_ROUTING_KEYS)[keyof typeof SELLER_APPLICATION_ROUTING_KEYS];
