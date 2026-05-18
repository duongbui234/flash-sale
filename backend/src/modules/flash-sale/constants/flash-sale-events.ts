// Flash sale domain event vocabulary — exchanges + routing keys + DLQ name.
//
// Co-locate trong flash-sale/ theo bounded-context principle: domain sở hữu
// event vocabulary của chính nó, `messaging/topology.ts` chỉ giữ AMQP
// infrastructure wiring và import từ đây.

export const FLASH_SALE_EVENTS_EXCHANGE = 'flash_sale.events';
export const FLASH_SALE_DLX_EXCHANGE = 'flash_sale.events.dlx';
export const FLASH_SALE_DLQ = 'flash_sale.events.dlq';

export const FLASH_SALE_ROUTING_KEYS = {
    ITEM_ADDED: 'flash_sale.item.added',
    ITEM_REMOVED: 'flash_sale.item.removed',
    CAMPAIGN_ACTIVATED: 'flash_sale.campaign.activated',
    CAMPAIGN_ENDED: 'flash_sale.campaign.ended',
} as const;

export type FlashSaleRoutingKey = (typeof FLASH_SALE_ROUTING_KEYS)[keyof typeof FLASH_SALE_ROUTING_KEYS];

export const FLASH_SALE_NOTIFICATION_ROUTING_KEYS = {
    CHECKOUT_READY: 'flash_sale.checkout_ready',
    REMINDER: 'flash_sale.reminder',
} as const;

export type FlashSaleNotificationRoutingKey =
    (typeof FLASH_SALE_NOTIFICATION_ROUTING_KEYS)[keyof typeof FLASH_SALE_NOTIFICATION_ROUTING_KEYS];
