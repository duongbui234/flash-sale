// Product domain event vocabulary — exchanges + routing keys + DLQ name.
//
// Co-locate trong product/ theo bounded-context principle: domain sở hữu event
// vocabulary của chính nó, `messaging/topology.ts` chỉ giữ AMQP infrastructure
// wiring và import từ đây.

export const PRODUCT_EVENTS_EXCHANGE = 'product.events';
export const PRODUCT_DLX_EXCHANGE = 'product.events.dlx';
export const PRODUCT_DLQ = 'product.events.dlq';

export const PRODUCT_ROUTING_KEYS = {
    CREATED: 'product.created',
    UPDATED: 'product.updated',
    DELETED: 'product.deleted',
} as const;

export type ProductRoutingKey = (typeof PRODUCT_ROUTING_KEYS)[keyof typeof PRODUCT_ROUTING_KEYS];
