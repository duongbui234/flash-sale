import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_GUARD, APP_FILTER } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { WinstonModule } from 'nest-winston';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TerminusModule } from '@nestjs/terminus';
import { ScheduleModule } from '@nestjs/schedule';

// Core — Infrastructure modules
import { RedisModule } from './core/cache/redis.module';
import { PrismaModule } from './core/database/prisma.module';
import { JwtConfigModule } from './core/jwt/jwt-config.module';
import { MinioModule } from './core/storage/minio.module';
import { AuditModule } from './core/audit/audit.module';
import { RealtimeModule } from './core/realtime/realtime.module';
import { winstonConfig } from './core/logger/winston.config';

// Common — NestJS pipeline
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';

// Config
import { envValidationSchema } from './config/env.validation';
import appConfig from '@config/app.config';

// Modules — Business features
import { AuthModule } from './modules/auth/auth.module';
import { ProductModule } from './modules/product/product.module';
import { UploadModule } from './modules/upload/upload.module';
import { AuthzModule } from '@modules/authz/authz.module';
import { SellerApplicationModule } from './modules/seller-application/seller-application.module';
import { ShopModule } from './modules/shop/shop.module';
import { CategoryModule } from './modules/category/category.module';
import { CartModule } from './modules/cart/cart.module';
import { HealthModule } from './health/health.module';
import { CheckoutModule } from '@modules/checkout/checkout.module';
import { MessagingModule } from '@modules/messaging/messaging.module';
import { OutboxModule } from './modules/outbox/outbox.module';
import { StockModule } from './modules/stock/stock.module';
import { IdempotencyModule } from '@modules/idempotency/idempotency.module';
import { OrderModule } from '@modules/order/order.module';
import { SagaModule } from '@modules/saga/saga.module';
import { JobsModule } from '@modules/jobs/jobs.module';
import { PaymentModule } from '@modules/payment/payment.module';
import { RefundModule } from '@modules/refund/refund.module';
import { ReviewModule } from '@modules/review/review.module';
import { VoucherModule } from '@modules/voucher/voucher.module';
import { FlashSaleModule } from '@modules/flash-sale/flash-sale.module';
import { NotificationModule } from '@modules/notification/notification.module';
import { ProductViewModule } from './modules/product-view/product-view.module';
import { SearchModule } from './modules/search/search.module';
import { ProductImageModule } from './modules/product-image/product-image.module';

// Resilience — Phase 13 Spec 1
import { ResilienceModule } from './resilience/resilience.module';
// Lifecycle — Phase 13 Spec 1
import { LifecycleModule } from './lifecycle/lifecycle.module';
import { DrainTrackerMiddleware } from './lifecycle/drain-tracker.middleware';
// Throttler — Phase 13 Spec 1
import { ThrottlerModule } from './throttler/throttler.module';
// Feature Flags — Phase 14
import { FeatureFlagsModule } from './core/feature-flags/feature-flags.module';
import { AdminModule } from './modules/admin/admin.module';
import { FeatureFlagsPublicModule } from './modules/feature-flags/feature-flags-public.module';
// Observability — Phase 15
import { ObservabilityModule } from './observability/observability.module';
import { HttpMetricsMiddleware } from './observability/http-metrics.middleware';
// CSRF — Phase 16
import { CsrfModule } from './common/csrf/csrf.module';

@Module({
    imports: [
        WinstonModule.forRoot(winstonConfig),
        ConfigModule.forRoot({
            isGlobal: true,
            validationSchema: envValidationSchema,
            envFilePath: [`.env.${process.env.NODE_ENV ?? 'development'}`, '.env'],
            load: [appConfig],
        }),
        EventEmitterModule.forRoot(),
        ScheduleModule.forRoot(),
        TerminusModule,
        RedisModule,
        AuthModule,
        AuthzModule,
        PrismaModule,
        ProductModule,
        JwtConfigModule,
        RealtimeModule,
        MinioModule,
        UploadModule,
        AuditModule,
        SellerApplicationModule,
        ShopModule,
        CategoryModule,
        CartModule,
        StockModule,
        IdempotencyModule,
        CheckoutModule,
        OrderModule,
        SagaModule,
        JobsModule,
        PaymentModule,
        RefundModule,
        ReviewModule,
        VoucherModule,
        FlashSaleModule,
        NotificationModule,
        ProductViewModule,
        SearchModule,
        ProductImageModule,
        OutboxModule,
        MessagingModule,
        HealthModule,
        ResilienceModule,
        LifecycleModule,
        ThrottlerModule,
        FeatureFlagsModule,
        AdminModule,
        FeatureFlagsPublicModule,
        ObservabilityModule,
        CsrfModule,
    ],
    controllers: [],
    providers: [
        // H-13: HttpExceptionFilter qua APP_FILTER để có DI (Winston logger được inject đúng cách)
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
        // H-13: JwtAuthGuard global — dùng @Public() để opt-out cho public endpoints
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RateLimitGuard },
    ],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        consumer.apply(CorrelationIdMiddleware, DrainTrackerMiddleware, HttpMetricsMiddleware).forRoutes('*');
    }
}
