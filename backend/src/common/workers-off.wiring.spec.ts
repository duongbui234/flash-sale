import { describe, expect, it, jest } from '@jest/globals';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { mockDeep } from 'jest-mock-extended';
import type { PrismaService } from 'src/core/database/prisma.service';
import type { RedisService } from 'src/core/cache/redis.service';
import type { MinioService } from 'src/core/storage/minio.service';
import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import type { ResilientCallService } from 'src/resilience/resilient-call.service';
import type { DrainTracker } from 'src/lifecycle/drain-tracker.service';
import type { SearchMetrics } from 'src/modules/search/metrics/search-metrics';
import type { OrderService } from 'src/modules/order/order.service';
import type { PaymentService } from 'src/modules/payment/payment.service';
import type { PaymentConfig } from 'src/modules/payment/payment.config';
import type { FlashSaleMetrics } from 'src/modules/flash-sale/flash-sale.metrics';

// Nhánh bật/tắt của 17 worker theo NEST_WORKERS_OFF (10 của SP4a, 4 giao dịch của SP4b §5.8, 2 flash sale của
// SP5 §5, consumer thông báo của SP6 §5) (spec SP4 §7.1):
//   - consumer / bộ xử lý BullMQ: module không còn provider đó;
//   - cron / outbox publisher: nhịp `return` trước truy vấn (hay khoá) đầu tiên.
// isWorkerOff đọc env một lần ⇒ mỗi ca nạp lại module trong isolateModulesAsync
// với env đặt sẵn, và giữ env suốt ca vì cron đọc cờ lúc chạy nhịp.

// Không khởi tạo transport AMQP khi nạp module có consumer.
jest.mock('amqp-connection-manager', () => ({}));
// sanitize-html và minio kéo gói ESM (htmlparser2, decode-uri-component) mà
// ts-jest không biến đổi; ca nào ở đây cũng không gọi tới chúng.
jest.mock('sanitize-html', () => ({ __esModule: true, default: (s: string) => s }));
jest.mock('minio', () => ({}));

async function withWorkersOff(value: string, run: () => void | Promise<void>): Promise<void> {
    const original = process.env.NEST_WORKERS_OFF;
    process.env.NEST_WORKERS_OFF = value;
    try {
        await jest.isolateModulesAsync(async () => {
            // Logger của bản nạp lại (registry riêng): tắt để output test sạch.
            jest.requireActual<typeof import('@nestjs/common')>('@nestjs/common').Logger.overrideLogger(false);
            await run();
        });
    } finally {
        if (original === undefined) delete process.env.NEST_WORKERS_OFF;
        else process.env.NEST_WORKERS_OFF = original;
    }
}

function redisWithClient() {
    const redis = mockDeep<RedisService>();
    redis.getClient.mockReturnValue(mockDeep<ReturnType<RedisService['getClient']>>());
    return redis;
}

function providersOf(module: object): unknown[] {
    return Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module) as unknown[];
}

describe('NEST_WORKERS_OFF — consumer bị loại khỏi providers lúc nạp module', () => {
    it('review-aggregation', async () => {
        for (const [value, present] of [
            ['', true],
            ['review-aggregation', false],
            ['product-view', true],
        ] as const) {
            await withWorkersOff(value, () => {
                const { ReviewModule } = jest.requireActual<typeof import('src/modules/review/review.module')>(
                    'src/modules/review/review.module',
                );
                const { ReviewAggregationConsumer } = jest.requireActual<
                    typeof import('src/modules/review/consumers/review-aggregation.consumer')
                >('src/modules/review/consumers/review-aggregation.consumer');
                const { ReviewAggregationService } = jest.requireActual<
                    typeof import('src/modules/review/services/review-aggregation.service')
                >('src/modules/review/services/review-aggregation.service');
                expect(providersOf(ReviewModule).includes(ReviewAggregationConsumer)).toBe(present);
                expect(providersOf(ReviewModule)).toContain(ReviewAggregationService);
            });
        }
    });

    it('product-view', async () => {
        for (const [value, present] of [
            ['', true],
            ['product-view', false],
            ['review-aggregation', true],
        ] as const) {
            await withWorkersOff(value, () => {
                const { ProductViewModule } = jest.requireActual<
                    typeof import('src/modules/product-view/product-view.module')
                >('src/modules/product-view/product-view.module');
                const { ProductViewConsumer } = jest.requireActual<
                    typeof import('src/modules/product-view/consumers/product-view.consumer')
                >('src/modules/product-view/consumers/product-view.consumer');
                const { ProductViewService } = jest.requireActual<
                    typeof import('src/modules/product-view/product-view.service')
                >('src/modules/product-view/product-view.service');
                expect(providersOf(ProductViewModule).includes(ProductViewConsumer)).toBe(present);
                expect(providersOf(ProductViewModule)).toContain(ProductViewService);
            });
        }
    });

    it('search-sync và search-category-moved tắt độc lập', async () => {
        for (const [value, sync, moved] of [
            ['', true, true],
            ['search-sync', false, true],
            ['search-category-moved', true, false],
            ['search-sync,search-category-moved', false, false],
        ] as const) {
            await withWorkersOff(value, () => {
                const { SearchModule } = jest.requireActual<typeof import('src/modules/search/search.module')>(
                    'src/modules/search/search.module',
                );
                const { SearchSyncConsumer } = jest.requireActual<
                    typeof import('src/modules/search/consumers/search-sync.consumer')
                >('src/modules/search/consumers/search-sync.consumer');
                const { SearchCategoryMovedConsumer } = jest.requireActual<
                    typeof import('src/modules/search/consumers/search-category-moved.consumer')
                >('src/modules/search/consumers/search-category-moved.consumer');
                const { SearchSyncService } = jest.requireActual<
                    typeof import('src/modules/search/services/search-sync.service')
                >('src/modules/search/services/search-sync.service');
                expect(providersOf(SearchModule).includes(SearchSyncConsumer)).toBe(sync);
                expect(providersOf(SearchModule).includes(SearchCategoryMovedConsumer)).toBe(moved);
                expect(providersOf(SearchModule)).toContain(SearchSyncService);
            });
        }
    });
});

describe('NEST_WORKERS_OFF — stock-reservation (SP4b)', () => {
    it('consumer bị loại khỏi providers của MessagingModule', async () => {
        for (const [value, present] of [
            ['', true],
            ['stock-reservation', false],
            ['order-expiry', true],
        ] as const) {
            await withWorkersOff(value, () => {
                const { MessagingModule } = jest.requireActual<typeof import('src/modules/messaging/messaging.module')>(
                    'src/modules/messaging/messaging.module',
                );
                const { StockReservationConsumer } = jest.requireActual<
                    typeof import('src/modules/messaging/consumers/stock-reservation.consumer')
                >('src/modules/messaging/consumers/stock-reservation.consumer');
                const { ProcessedEventService } = jest.requireActual<
                    typeof import('src/modules/messaging/consumers/processed-event.service')
                >('src/modules/messaging/consumers/processed-event.service');
                expect(providersOf(MessagingModule).includes(StockReservationConsumer)).toBe(present);
                expect(providersOf(MessagingModule)).toContain(ProcessedEventService);
            });
        }
    });
});

describe('NEST_WORKERS_OFF — flash sale (SP5)', () => {
    it('flash-sale: bộ xử lý BullMQ bị loại khỏi FlashSaleModule, route và service giữ nguyên', async () => {
        for (const [value, present] of [
            ['', true],
            ['flash-sale', false],
            ['flash-sale-metrics', true],
        ] as const) {
            await withWorkersOff(value, () => {
                const { FlashSaleModule } = jest.requireActual<
                    typeof import('src/modules/flash-sale/flash-sale.module')
                >('src/modules/flash-sale/flash-sale.module');
                const { FlashSaleProcessor } = jest.requireActual<
                    typeof import('src/modules/flash-sale/workers/flash-sale.processor')
                >('src/modules/flash-sale/workers/flash-sale.processor');
                const { FlashSaleReconcileService } = jest.requireActual<
                    typeof import('src/modules/flash-sale/workers/flash-sale-reconcile.service')
                >('src/modules/flash-sale/workers/flash-sale-reconcile.service');
                expect(providersOf(FlashSaleModule).includes(FlashSaleProcessor)).toBe(present);
                expect(providersOf(FlashSaleModule)).toContain(FlashSaleReconcileService);
                expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, FlashSaleModule)).toHaveLength(3);
            });
        }
    });

    it('flash-sale-metrics: nhịp trả về trước khi chạm Redis', async () => {
        for (const [value, runs] of [
            ['', true],
            ['flash-sale-metrics', false],
            ['flash-sale', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { FlashSaleMetricsScheduler } = jest.requireActual<
                    typeof import('src/modules/flash-sale/flash-sale-metrics.scheduler')
                >('src/modules/flash-sale/flash-sale-metrics.scheduler');
                const redis = redisWithClient();
                const scan = redis.getClient().scan as unknown as jest.Mock<() => Promise<[string, string[]]>>;
                scan.mockResolvedValue(['0', []]);
                redis.getClient.mockClear();
                await new FlashSaleMetricsScheduler(redis, mockDeep<FlashSaleMetrics>()).emit();
                expect(redis.getClient).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });
});

describe('NEST_WORKERS_OFF — thông báo (SP6)', () => {
    it('notification-dispatch: chỉ consumer bị loại, route, WebSocket và worker email giữ nguyên', async () => {
        for (const [value, present] of [
            ['', true],
            ['notification-dispatch', false],
            ['flash-sale', true],
        ] as const) {
            await withWorkersOff(value, () => {
                const { NotificationModule } = jest.requireActual<
                    typeof import('src/modules/notification/notification.module')
                >('src/modules/notification/notification.module');
                const { NotificationDispatchConsumer } = jest.requireActual<
                    typeof import('src/modules/notification/consumers/notification-dispatch.consumer')
                >('src/modules/notification/consumers/notification-dispatch.consumer');
                const { NotificationGateway } = jest.requireActual<
                    typeof import('src/modules/notification/realtime/notification.gateway')
                >('src/modules/notification/realtime/notification.gateway');
                const { NotificationService } = jest.requireActual<
                    typeof import('src/modules/notification/services/notification.service')
                >('src/modules/notification/services/notification.service');
                const { EmailWorker } = jest.requireActual<
                    typeof import('src/modules/notification/email/email.worker')
                >('src/modules/notification/email/email.worker');
                const { EmailDispatcher } = jest.requireActual<
                    typeof import('src/modules/notification/dispatchers/email.dispatcher')
                >('src/modules/notification/dispatchers/email.dispatcher');
                expect(providersOf(NotificationModule).includes(NotificationDispatchConsumer)).toBe(present);
                for (const kept of [NotificationGateway, NotificationService, EmailWorker, EmailDispatcher]) {
                    expect(providersOf(NotificationModule)).toContain(kept);
                }
                expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, NotificationModule)).toHaveLength(2);
            });
        }
    });
});

describe('NEST_WORKERS_OFF — cron giao dịch không truy vấn DB, không gọi Redis set (SP4b)', () => {
    it('order-expiry', async () => {
        for (const [value, runs] of [
            ['', true],
            ['order-expiry', false],
            ['payment-expiry', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { OrderExpiryService } = jest.requireActual<
                    typeof import('src/modules/order/order-expiry.service')
                >('src/modules/order/order-expiry.service');
                const prisma = mockDeep<PrismaService>();
                prisma.$transaction.mockResolvedValue({ found: 0, success: 0 });
                await new OrderExpiryService(prisma, mockDeep<OrderService>()).expirePendingOrders();
                expect(prisma.$transaction).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });

    it('payment-expiry', async () => {
        for (const [value, runs] of [
            ['', true],
            ['payment-expiry', false],
            ['order-expiry', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { PaymentExpiryService } = jest.requireActual<
                    typeof import('src/modules/payment/payment-expiry.service')
                >('src/modules/payment/payment-expiry.service');
                const redis = redisWithClient();
                const paymentService = mockDeep<PaymentService>();
                await new PaymentExpiryService(redis, paymentService, mockDeep<PaymentConfig>()).tick();
                expect(redis.getClient().set).toHaveBeenCalledTimes(runs ? 1 : 0);
                expect(paymentService.findStalePayments).not.toHaveBeenCalled(); // khoá bận ở nhánh bật
            });
        }
    });

    it('order-auto-complete', async () => {
        for (const [value, runs] of [
            ['', true],
            ['order-auto-complete', false],
            ['order-expiry', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { OrderAutoCompleteService } = jest.requireActual<
                    typeof import('src/modules/order/order-auto-complete.service')
                >('src/modules/order/order-auto-complete.service');
                const prisma = mockDeep<PrismaService>();
                const redis = redisWithClient();
                await new OrderAutoCompleteService(mockDeep<OrderService>(), prisma, redis).processBatch();
                expect(redis.getClient().set).toHaveBeenCalledTimes(runs ? 1 : 0);
                expect(prisma.order.findMany).not.toHaveBeenCalled(); // khoá bận ở nhánh bật
            });
        }
    });
});

describe('NEST_WORKERS_OFF — cron / outbox publisher return trước truy vấn đầu tiên', () => {
    it('outbox-publisher', async () => {
        for (const [value, runs] of [
            ['', true],
            ['outbox-publisher', false],
            ['outbox-cleanup', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { OutboxPublisherService } = jest.requireActual<
                    typeof import('src/modules/outbox/outbox-publisher.service')
                >('src/modules/outbox/outbox-publisher.service');
                const prisma = mockDeep<PrismaService>();
                prisma.$transaction.mockResolvedValue({ published: 0, failed: 0 });
                const svc = new OutboxPublisherService(
                    prisma,
                    mockDeep<AmqpConnection>(),
                    mockDeep<ResilientCallService>(),
                    mockDeep<DrainTracker>(),
                );
                await svc.publishPending();
                expect(prisma.$transaction).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });

    it('outbox-cleanup', async () => {
        for (const [value, runs] of [
            ['', true],
            ['outbox-cleanup', false],
            ['outbox-publisher', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { OutboxCleanupService } = jest.requireActual<
                    typeof import('src/modules/outbox/outbox-cleanup.service')
                >('src/modules/outbox/outbox-cleanup.service');
                const prisma = mockDeep<PrismaService>();
                await new OutboxCleanupService(prisma).cleanup();
                expect(prisma.$transaction).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });

    it('idempotency-cleanup', async () => {
        for (const [value, runs] of [
            ['', true],
            ['idempotency-cleanup', false],
            ['outbox-cleanup', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { IdempotencyCleanupService } = jest.requireActual<
                    typeof import('src/modules/idempotency/idempotency-cleanup.service')
                >('src/modules/idempotency/idempotency-cleanup.service');
                const prisma = mockDeep<PrismaService>();
                await new IdempotencyCleanupService(prisma).cleanup();
                expect(prisma.$transaction).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });

    it('search-log-partition', async () => {
        for (const [value, runs] of [
            ['', true],
            ['search-log-partition', false],
            ['search-popular', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { SearchLogPartitionService } = jest.requireActual<
                    typeof import('src/modules/search/services/search-log-partition.service')
                >('src/modules/search/services/search-log-partition.service');
                const prisma = mockDeep<PrismaService>();
                prisma.$queryRaw.mockResolvedValue([] as never);
                await new SearchLogPartitionService(prisma).rotatePartitions();
                expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(runs ? 1 : 0);
                expect(prisma.$queryRaw).toHaveBeenCalledTimes(runs ? 1 : 0);
            });
        }
    });

    it('search-popular: nhịp cron tắt, GET /search/popular vẫn làm mới khi cache trống', async () => {
        for (const [value, runs] of [
            ['', true],
            ['search-popular', false],
            ['search-log-partition', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { SearchPopularService } = jest.requireActual<
                    typeof import('src/modules/search/services/search-popular.service')
                >('src/modules/search/services/search-popular.service');
                const prisma = mockDeep<PrismaService>();
                prisma.$queryRaw.mockResolvedValue([] as never);
                const redis = redisWithClient();
                const svc = new SearchPopularService(redis, prisma, mockDeep<SearchMetrics>());

                await svc.refreshPopularTick();
                expect(prisma.$queryRaw).toHaveBeenCalledTimes(runs ? 1 : 0);

                // Đường route (cache-first, làm mới khi trống) không thuộc worker.
                prisma.$queryRaw.mockClear();
                await svc.getPopular();
                expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
            });
        }
    });

    it('file-gc: tắt thì không lấy khoá Redis', async () => {
        for (const [value, runs] of [
            ['', true],
            ['file-gc', false],
            ['outbox-publisher', true],
        ] as const) {
            await withWorkersOff(value, async () => {
                const { FileGarbageCollectorService } = jest.requireActual<
                    typeof import('src/core/storage/file-garbage-collector.service')
                >('src/core/storage/file-garbage-collector.service');
                const prisma = mockDeep<PrismaService>();
                const redis = redisWithClient();
                await new FileGarbageCollectorService(prisma, redis, mockDeep<MinioService>()).sweep();
                // Khoá bận (set trả undefined) ⇒ nhánh bật dừng ngay sau khi thử khoá.
                expect(redis.getClient).toHaveBeenCalledTimes(runs ? 1 : 0);
                expect(prisma.fileObject.findMany).not.toHaveBeenCalled();
            });
        }
    });
});
