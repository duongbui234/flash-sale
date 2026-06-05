import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from 'src/app.module';
import cookieParser from 'cookie-parser';

/**
 * Bootstrap a full NestJS app for E2E testing.
 *
 * Mirrors main.ts setup (prefix, pipes, middleware) but skips:
 *  - OpenTelemetry tracing (side-effect import — only needed in production bootstrap)
 *  - Redis WebSocket adapter (no live WebSocket tests in E2E suite)
 *  - Graceful shutdown wiring (irrelevant for test teardown)
 *
 * APP_GUARD (JwtAuthGuard, RateLimitGuard, CsrfGuard) and APP_FILTER/APP_INTERCEPTOR
 * are all registered inside AppModule so they activate automatically here.
 */
export async function createE2EApp(): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
    }).compile();

    const app = moduleRef.createNestApplication();

    // Match main.ts
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
        }),
    );
    app.use(cookieParser());

    await app.init();
    return app;
}
