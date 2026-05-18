// Inventory domain event vocabulary — exchanges + routing keys + DLQ name.
//
// Co-locate trong stock/ theo bounded-context principle: domain sở hữu event
// vocabulary của chính nó, `messaging/topology.ts` chỉ giữ AMQP infrastructure
// wiring và import từ đây.

export const INVENTORY_EVENTS_EXCHANGE = 'inventory.events';
export const INVENTORY_DLX_EXCHANGE = 'inventory.events.dlx';
export const INVENTORY_DLQ = 'inventory.events.dlq';

export const INVENTORY_ROUTING_KEYS = {
    CHANGED: 'inventory.changed',
} as const;

export type InventoryRoutingKey = (typeof INVENTORY_ROUTING_KEYS)[keyof typeof INVENTORY_ROUTING_KEYS];
