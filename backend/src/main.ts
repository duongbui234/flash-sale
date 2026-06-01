// PHẢI là dòng đầu tiên — OpenTelemetry SDK monkey-patch require cache lúc load.
// Nếu đặt sau bất kỳ import nào khác, các module đã loaded sẽ không bị instrument.
import './observability/tracing';

import 'dotenv/config'; // ← Dòng này PHẢI ĐỨNG ĐẦU TIÊN
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import { apiHelmet, swaggerHelmet } from './common/middleware/security-headers';
import { winstonConfig } from './core/logger/winston.config';
import { WinstonModule } from 'nest-winston';
import { RedisIoAdapter } from './core/realtime/redis-io-adapter';
import { ShutdownService } from './lifecycle/shutdown.service';
import { DrainTracker } from './lifecycle/drain-tracker.service';
import { ReadinessState } from './lifecycle/readiness-state.service';
import { OutboxPublisherService } from './modules/outbox/outbox-publisher.service';
import { JobsManager } from './modules/jobs/jobs.manager';
import { PrismaService } from './core/database/prisma.service';

async function bootstrap() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
        logger: WinstonModule.createLogger(winstonConfig),
    });

    const logger = new Logger('Bootstrap');

    const configService = app.get(ConfigService);

    app.enableCors({
        origin: configService.getOrThrow<string>('FRONTEND_URL'),
        credentials: true, // Cho phép gửi cookie
    });

    app.setGlobalPrefix('api/v1');

    // Cấu hình Swagger
    const config = new DocumentBuilder()
        .setTitle('Flash Sale E-commerce API')
        .setDescription('API documentation for Flash Sale E-commerce chuuẩn senior')
        .setVersion('1.0')
        .addTag('flash-sale')
        .addBearerAuth()
        .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);

    // H-15: trust proxy — req.ip trả về IP thật của client đằng sau Nginx/ALB
    app.set('trust proxy', 1);

    // Phase 16 — Route-specific Helmet:
    //   - apiHelmet: strict CSP for /api/v1/* (JSON-only)
    //   - swaggerHelmet: relaxed for /api/docs (Swagger UI requires inline scripts)
    app.use('/api/docs', swaggerHelmet);
    app.use(apiHelmet);
    app.use(cookieParser());

    // HttpExceptionFilter được đăng ký qua APP_FILTER trong AppModule để có DI (Winston logger)
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true, // Hành động tự động chặt đứt các key rác rưởi người dùng cố tình nhét thêm vào Postman hòng phá API
            forbidNonWhitelisted: true, // Thấy key lạ là báo lỗi liền không khoan nhượng
            transform: true, // Tự động convert ID từ chuỗi ('1') trên URL sang kiểu Number (1) cực kỳ tiện.
        }),
    );

    //log metadata
    // const metadata = Reflect.getMetadataKeys(AppModule);
    // console.log(metadata);

    // for (const key of metadata) {
    //     if (key === 'imports') {
    //         const imports = Reflect.getMetadata(key, AppModule);
    //         console.log('Imports', imports);
    //     }
    // }

    // Phase 9: Socket.IO + Redis adapter cho multi-instance scaling.
    // PHẢI gắn TRƯỚC app.listen() để Gateway dùng đúng adapter.
    const redisIoAdapter = new RedisIoAdapter(app);
    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);

    // Phase 13 — Graceful shutdown wiring. Replaces app.enableShutdownHooks().
    // Phase 1 (stop accepting, ~2s) → Phase 2 (drain in-flight, ~20s) → Phase 3 (close resources, ~5s).
    const shutdown = app.get(ShutdownService);
    const drain = app.get(DrainTracker);
    const readiness = app.get(ReadinessState);
    const outbox = app.get(OutboxPublisherService);
    const jobs = app.get(JobsManager);
    const prisma = app.get(PrismaService);

    shutdown.registerPhase1('readiness-flip', () => readiness.markNotReady());
    shutdown.registerPhase1(
        'http-stop-accepting',
        () =>
            new Promise<void>((resolve) => {
                app.getHttpServer().close(() => resolve());
            }),
    );
    shutdown.registerPhase1('outbox-stop-loop', () => outbox.stopLoop());
    shutdown.registerPhase1('bullmq-pause', () => jobs.pauseAll());

    shutdown.registerPhase2('drain-http', async () => {
        await drain.awaitDrain('http', 20_000);
    });
    shutdown.registerPhase2('drain-mq', async () => {
        await drain.awaitDrain('mq-handler', 20_000);
    });
    shutdown.registerPhase2('drain-outbox', async () => {
        await drain.awaitDrain('outbox-publish', 20_000);
    });
    shutdown.registerPhase2('drain-bullmq', async () => {
        await drain.awaitDrain('bullmq-job', 20_000);
    });

    shutdown.registerPhase3('prisma-close', () => prisma.$disconnect());

    process.on('SIGTERM', () => {
        void shutdown.run('SIGTERM');
    });
    process.on('SIGINT', () => {
        void shutdown.run('SIGINT');
    });

    await app.listen(configService.getOrThrow<number>('PORT'));
    logger.log(`Application is running on: ${await app.getUrl()}`);
}
void bootstrap();
