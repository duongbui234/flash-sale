import type { RabbitMQExchangeConfig, RabbitMQQueueConfig } from '@golevelup/nestjs-rabbitmq';
import {
    FLASH_SALE_DLX_EXCHANGE,
    FLASH_SALE_EVENTS_EXCHANGE,
    INVENTORY_DLX_EXCHANGE,
    INVENTORY_EVENTS_EXCHANGE,
    PRODUCT_DLX_EXCHANGE,
    PRODUCT_EVENTS_EXCHANGE,
    PRODUCT_VIEW_DLX_EXCHANGE,
    PRODUCT_VIEW_EXCHANGE,
} from 'src/modules/product-view/constants/product-view-events';
import { REVIEW_DLX_EXCHANGE, REVIEW_EVENTS_EXCHANGE } from 'src/modules/review/constants/review-events';
import { SEARCH_DLQ, SEARCH_DLX_EXCHANGE, SEARCH_EXCHANGE } from 'src/modules/search/constants/search-events';

// ============================================================================
// AMQP Topology — Phase 7 Order Processing Saga + Phase 5.5 Product Reviews.
//
// Single source of truth cho exchange names + routing keys. Mọi producer
// (OutboxPublisher) và consumer tham chiếu hằng số ở file này, không hard-code
// string magic.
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
//
// Phase 5.5: thêm review.events + review.events.dlx cho ProductReview pipeline.
// Mỗi domain có 1 cặp (events, dlx) riêng → cô lập failure giữa orders ↔ reviews.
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
    {
        name: REVIEW_EVENTS_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: REVIEW_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    // Phase 5.6: ProductView read-model — product/inventory/flash_sale event streams.
    // Mỗi domain có cặp (events, dlx) riêng → cô lập failure giữa các consumer.
    {
        name: PRODUCT_EVENTS_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: PRODUCT_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: INVENTORY_EVENTS_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: INVENTORY_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: FLASH_SALE_EVENTS_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: FLASH_SALE_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    // Phase 11: Search sync pipeline. Cô lập exchange + DLX để search consumer
    // failure không ảnh hưởng read-model ProductView (cùng nguồn event nhưng
    // tách stream → tách monitoring + DLQ replay).
    {
        name: SEARCH_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: SEARCH_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    // Phase 11.5: ProductView read-model emit `product-view.updated` SAU rebuild
    // commit thành công → fix race (Gap 2): SearchSyncConsumer subscribe stream
    // này thay vì write-side `product.created` → guarantee view đã sẵn sàng
    // trước khi consumer index ES.
    {
        name: PRODUCT_VIEW_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
    {
        name: PRODUCT_VIEW_DLX_EXCHANGE,
        type: 'topic',
        options: { durable: true },
        createExchangeIfNotExists: true,
    },
];

// ============================================================================
// Queue declarations — pass vào RabbitMQModule.forRootAsync({ queues: [...] }).
//
// Mục đích chính: bind DLQ vào DLX để message Nack không bị silent-drop.
//
// Phase 10.x đã expose vấn đề "DLX exchange tồn tại nhưng không có queue bind"
// → message Nack(false) route đến DLX nhưng vì DLX không có binding nào, broker
// drop. Phase 5.5 mở đầu việc fix: review.events.dlq bind `#` (wildcard match tất
// cả routing key) vào REVIEW_DLX_EXCHANGE.
//
// Consumer queue (review.aggregation.*.q) KHÔNG khai báo ở đây vì @RabbitSubscribe
// tự assert + bind qua queueOptions. Chỉ DLQ cần khai báo declarative vì không
// có @RabbitSubscribe handler.
// ============================================================================
export const RABBITMQ_QUEUES: RabbitMQQueueConfig[] = [
    {
        name: 'review.events.dlq',
        exchange: REVIEW_DLX_EXCHANGE,
        routingKey: '#', // topic wildcard — match mọi routing key route vào DLX
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    // Phase 5.6 ProductView DLQ — bind `#` để không silent-drop bất kỳ failed event nào.
    {
        name: 'product.events.dlq',
        exchange: PRODUCT_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    {
        name: 'inventory.events.dlq',
        exchange: INVENTORY_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    {
        name: 'flash_sale.events.dlq',
        exchange: FLASH_SALE_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    // Phase 11: bind search DLQ vào DLX với wildcard `#` để mọi search.* event
    // Nack được giữ lại cho DLQ replay (POST /admin/search/dlq/replay).
    {
        name: SEARCH_DLQ,
        exchange: SEARCH_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    // Phase 11.5: ProductView DLQ — bind `#` để mọi product-view.* event Nack
    // được giữ lại (tránh silent-drop). Replay via reindex (POST /admin/search/reindex).
    {
        name: 'product-view.events.dlq',
        exchange: PRODUCT_VIEW_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
];
