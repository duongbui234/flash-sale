import type { RabbitMQExchangeConfig } from '@golevelup/nestjs-rabbitmq';

// ============================================================================
// AMQP Topology — Phase 7 Order Processing Saga.
//
// Single source of truth cho exchange names + routing keys. Mọi producer
// (OutboxPublisher) và consumer (Step 7+) tham chiếu hằng số ở file này,
// không hard-code string magic.
// ============================================================================

// Exchange names — đặt theo convention `domain.role` (vd "orders.events", "orders.dlx").
export const ORDERS_EVENTS_EXCHANGE = 'orders.events';
export const ORDERS_DLX_EXCHANGE = 'orders.dlx';

// Routing keys cho Order lifecycle events. Dùng dotted notation để topic
// exchange wildcard match được (vd consumer subscribe "order.*" nhận hết).
export const ORDER_ROUTING_KEYS = {
    PLACED: 'order.placed', // Checkout tạo order PENDING
    PAID: 'order.paid', // Payment provider confirm (Phase 8)
    PROCESSING: 'order.processing', // Seller xác nhận đơn → đang chuẩn bị
    SHIPPED: 'order.shipped', // Seller giao cho carrier
    DELIVERED: 'order.delivered', // Carrier xác nhận đã giao
    COMPLETED: 'order.completed', // Auto-complete sau 7 ngày không khiếu nại
    CANCELLED: 'order.cancelled', // User cancel hoặc auto-cancel timeout
    REFUNDED: 'order.refunded', // Admin/seller refund flow
} as const;

// Type union cho mọi routing key — dùng trong OutboxWriter để type-safe event publishing.
export type OrderRoutingKey = (typeof ORDER_ROUTING_KEYS)[keyof typeof ORDER_ROUTING_KEYS];

// Exchange declarations — pass vào RabbitMQModule.forRootAsync({ exchanges: [...] }).
// `durable: true` — exchange tồn tại qua broker restart (không phải transient).
export const RABBITMQ_EXCHANGES: RabbitMQExchangeConfig[] = [
    {
        name: ORDERS_EVENTS_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: ORDERS_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
];
