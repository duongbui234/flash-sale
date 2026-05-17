// Order domain event vocabulary — exchanges + routing keys.
//
// Phase 7: Order là domain đầu tiên dùng RabbitMQ nên các hằng số này từng
// nằm trong `messaging/topology.ts`. Phase 19 tách ra đây để nhất quán với
// review/product-view/search/... convention: event vocabulary thuộc bounded
// context sở hữu, `messaging/` chỉ giữ AMQP infrastructure wiring.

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

export type OrderRoutingKey = (typeof ORDER_ROUTING_KEYS)[keyof typeof ORDER_ROUTING_KEYS];
