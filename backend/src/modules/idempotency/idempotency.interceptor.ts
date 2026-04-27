import {
    BadRequestException,
    CallHandler,
    ExecutionContext,
    Injectable,
    Logger,
    NestInterceptor,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, Observable, of } from 'rxjs';
import type { Request, Response } from 'express';
import { hashRequestBody } from './canonicalize.util';
import { IdempotencyService } from './idempotency.service';
import { USE_IDEMPOTENCY_KEY, type UseIdempotencyOptions } from './decorators/use-idempotency.decorator';

interface JwtUser {
    id: string;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
    private readonly logger = new Logger(IdempotencyInterceptor.name);

    constructor(
        private readonly idempotency: IdempotencyService,
        private readonly reflector: Reflector,
    ) {}

    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
        // Skip non-HTTP context (consumer, websocket).
        if (context.getType() !== 'http') return next.handle();

        // Skip nếu method không có @UseIdempotency().
        const opts = this.reflector.getAllAndOverride<UseIdempotencyOptions | undefined>(USE_IDEMPOTENCY_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (!opts) return next.handle();

        const request = context.switchToHttp().getRequest<Request>();
        const response = context.switchToHttp().getResponse<Response>();

        // Header name lowercase — Express normalize headers. Stripe convention "Idempotency-Key".
        const key = request.headers['idempotency-key'] as string | undefined;
        if (!key) {
            if (opts.required) {
                throw new BadRequestException({
                    code: 'IDEMPOTENCY_KEY_MISSING',
                    message: 'Header "Idempotency-Key" bắt buộc cho endpoint này',
                });
            }
            // Optional mode — pass through không dedup.
            return next.handle();
        }

        // User auth required — JwtAuthGuard đã chạy trước, request.user phải có.
        const user = (request as Request & { user?: JwtUser }).user;
        if (!user?.id) {
            throw new UnauthorizedException({
                code: 'IDEMPOTENCY_REQUIRES_AUTH',
                message: 'Idempotency-Key cần auth',
            });
        }

        // Endpoint scope — route path (vd "/orders/:id/cancel") thay vì URL có path param.
        // Express: request.route.path. NestJS: request.route?.path.
        const routeLike = (request as unknown as { route?: { path?: unknown } }).route;
        const routePath = typeof routeLike?.path === 'string' ? routeLike.path : undefined;
        const endpoint = `${request.method} ${routePath ?? request.path}`;
        const requestHash = hashRequestBody(request.body as unknown);

        // Atomic claim
        const result = await this.idempotency.claim(key, user.id, endpoint, requestHash, request.method);

        if (!result.firstTime && result.cached) {
            // Replay cached response — set status code + return raw body.
            // TransformInterceptor (global) sẽ wrap lại body → client nhận response giống lần đầu.
            response.status(result.cached.statusCode);
            this.logger.log(`Idempotency replay: key=${key} endpoint=${endpoint} status=${result.cached.statusCode}`);
            return of(result.cached.responseBody);
        }

        // First time — chạy controller, sau đó UPDATE row hoặc release lock.
        try {
            const responseBody: unknown = await firstValueFrom(next.handle());
            const statusCode = response.statusCode || 200;
            await this.idempotency.complete(key, user.id, endpoint, statusCode, responseBody);
            this.logger.debug(`Idempotency completed: key=${key} endpoint=${endpoint} status=${statusCode}`);
            return of(responseBody);
        } catch (err) {
            // Controller error — release lock cho phép retry tạo fresh attempt.
            await this.idempotency.release(key, user.id, endpoint);
            throw err;
        }
    }
}
