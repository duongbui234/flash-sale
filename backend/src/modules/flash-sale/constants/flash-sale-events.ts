export const FLASH_SALE_NOTIFICATION_ROUTING_KEYS = {
    CHECKOUT_READY: 'flash_sale.checkout_ready',
    REMINDER: 'flash_sale.reminder',
} as const;

export type FlashSaleNotificationRoutingKey =
    (typeof FLASH_SALE_NOTIFICATION_ROUTING_KEYS)[keyof typeof FLASH_SALE_NOTIFICATION_ROUTING_KEYS];
