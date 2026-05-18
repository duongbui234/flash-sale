import type { RabbitMQExchangeConfig, RabbitMQQueueConfig } from '@golevelup/nestjs-rabbitmq';
import {
    FLASH_SALE_DLQ,
    FLASH_SALE_DLX_EXCHANGE,
    FLASH_SALE_EVENTS_EXCHANGE,
} from 'src/modules/flash-sale/constants/flash-sale-events';
import { ORDERS_DLX_EXCHANGE, ORDERS_EVENTS_EXCHANGE } from 'src/modules/order/constants/order-events';
import {
    PRODUCT_DLQ,
    PRODUCT_DLX_EXCHANGE,
    PRODUCT_EVENTS_EXCHANGE,
} from 'src/modules/product/constants/product-events';
import {
    PRODUCT_VIEW_DLQ,
    PRODUCT_VIEW_DLX_EXCHANGE,
    PRODUCT_VIEW_EXCHANGE,
} from 'src/modules/product-view/constants/product-view-events';
import { REVIEW_DLQ, REVIEW_DLX_EXCHANGE, REVIEW_EVENTS_EXCHANGE } from 'src/modules/review/constants/review-events';
import { SEARCH_DLQ, SEARCH_DLX_EXCHANGE, SEARCH_EXCHANGE } from 'src/modules/search/constants/search-events';
import {
    INVENTORY_DLQ,
    INVENTORY_DLX_EXCHANGE,
    INVENTORY_EVENTS_EXCHANGE,
} from 'src/modules/stock/constants/inventory-events';

// ============================================================================
// AMQP Topology — Phase 7 Order Processing Saga + Phase 5.5 Product Reviews.
//
// File này chỉ giữ AMQP infrastructure wiring (exchange + DLQ declarations).
// Event vocabulary (exchange names + routing keys) co-locate trong từng domain
// (vd order/constants/order-events.ts, review/constants/review-events.ts) →
// bounded context sở hữu event của chính nó.
// ============================================================================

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
        name: REVIEW_DLQ,
        exchange: REVIEW_DLX_EXCHANGE,
        routingKey: '#', // topic wildcard — match mọi routing key route vào DLX
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    // Phase 5.6 ProductView DLQ — bind `#` để không silent-drop bất kỳ failed event nào.
    {
        name: PRODUCT_DLQ,
        exchange: PRODUCT_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    {
        name: INVENTORY_DLQ,
        exchange: INVENTORY_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
    {
        name: FLASH_SALE_DLQ,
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
        name: PRODUCT_VIEW_DLQ,
        exchange: PRODUCT_VIEW_DLX_EXCHANGE,
        routingKey: '#',
        options: { durable: true },
        createQueueIfNotExists: true,
    },
];
