import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Observable, tap } from 'rxjs';
import { Logger } from 'winston';
import { RequestContext } from '../middleware/request-context';
import { markErrorLogged } from '../logging/logged-errors';

interface HttpError {
    status?: number;
    message?: string;
    stack?: string;
}

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        // Skip non-HTTP context (RabbitMQ consumer, WebSocket, gRPC).
        // Logging cho consumer được handle riêng trong BaseConsumer.dispatch.
        if (context.getType() !== 'http') return next.handle();

        const request = context.switchToHttp().getRequest<Request>();
        const { method, url } = request;
        const correlationId = RequestContext.getCorrelationId();
        const userId = (request['user'] as { id?: string } | undefined)?.id ?? 'anonymous';
        const startTime = Date.now();

        return next.handle().pipe(
            tap({
                next: () => {
                    const duration = Date.now() - startTime;
                    const statusCode = context.switchToHttp().getResponse<{ statusCode: number }>().statusCode;

                    this.logger.info('HTTP Request', {
                        correlationId,
                        method,
                        url,
                        statusCode,
                        durationMs: duration, // số (ms) để kho log tính được trung bình, p95
                        userId,
                        // ❌ KHÔNG log req.body (PII risk)
                    });
                },
                error: (err: unknown) => {
                    const duration = Date.now() - startTime;
                    const httpError = err as HttpError;
                    const statusCode = httpError.status ?? 500;
                    const isServerError = statusCode >= 500;

                    const meta = {
                        correlationId,
                        method,
                        url,
                        statusCode,
                        durationMs: duration, // số (ms) để kho log tính được trung bình, p95
                        userId,
                        error: httpError.message,
                        // Stack cho mọi lỗi 5xx, cả production: đây là dòng log duy nhất của lỗi
                        // (filter không ghi lại). Stack chỉ nằm trong log, không trả về client.
                        stack: isServerError ? httpError.stack : undefined,
                    };
                    // Filter sẽ thấy lại đúng lỗi này: đánh dấu để nó không ghi dòng thứ hai.
                    markErrorLogged(err);
                    if (isServerError) {
                        this.logger.error('HTTP Server Error', meta);
                    } else {
                        this.logger.warn('HTTP Client Error', meta);
                    }
                },
            }),
        );
    }
}
