import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { WinstonModule } from 'nest-winston';
import { EventEmitterModule } from '@nestjs/event-emitter';

// Core — Infrastructure modules
import { RedisModule } from './core/cache/redis.module';
import { PrismaModule } from './core/database/prisma.module';
import { JwtConfigModule } from './core/jwt/jwt-config.module';
import { MinioModule } from './core/storage/minio.module';
import { AuditModule } from './core/audit/audit.module';
import { winstonConfig } from './core/logger/winston.config';

// Common — NestJS pipeline
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { RateLimitGuard } from './common/guards/rate-limit.guard';

// Config
import { envValidationSchema } from './config/env.validation';

// Modules — Business features
import { AuthModule } from './modules/auth/auth.module';
import { ProductModule } from './modules/product/product.module';
import { UploadModule } from './modules/upload/upload.module';
import { AuthzModule } from '@modules/authz/authz.module';
import { SellerApplicationModule } from './modules/seller-application/seller-application.module';
import appConfig from '@config/app.config';

@Module({
    imports: [
        WinstonModule.forRoot(winstonConfig),
        ConfigModule.forRoot({
            isGlobal: true,
            validationSchema: envValidationSchema,
            envFilePath: '.env',
            load: [appConfig],
        }),
        EventEmitterModule.forRoot(),
        RedisModule,
        AuthModule,
        AuthzModule,
        PrismaModule,
        ProductModule,
        JwtConfigModule,
        MinioModule,
        UploadModule,
        AuditModule,
        SellerApplicationModule,
    ],
    controllers: [],
    providers: [
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
        { provide: APP_GUARD, useClass: RateLimitGuard },
    ],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        consumer.apply(CorrelationIdMiddleware).forRoutes('*');
    }
}
