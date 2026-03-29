import { CallHandler, ExecutionContext, Inject, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Observable, tap } from 'rxjs';
import { RequestContext } from '../middleware/request-context';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const request = context.switchToHttp().getRequest<Request>();
        const { method, url } = request;
        const correlationId = RequestContext.getCorrelationId();
        const userId = request['user']?.id ?? 'anonymous';
        const startTime = Date.now();

        return next.handle().pipe(
            tap({
                next: () => {
                    const duration = Date.now() - startTime;
                    const statusCode = context.switchToHttp().getResponse().statusCode;

                    this.logger.log('info', 'HTTP Request', {
                        correlationId,
                        method,
                        url,
                        statusCode,
                        duration: `${duration}ms`,
                        userId,
                        // ❌ KHÔNG log req.body (PII risk)
                    });
                },
                error: (error) => {
                    const duration = Date.now() - startTime;
                    const statusCode = error.status ?? 500;
                    const isServerError = statusCode >= 500;

                    this.logger.log(
                        isServerError ? 'error' : 'warn',
                        isServerError ? 'HTTP Server Error' : 'HTTP Client Error',
                        {
                            correlationId,
                            method,
                            url,
                            statusCode,
                            duration: `${duration}ms`,
                            userId,
                            error: error.message,
                            // Stack trace chỉ cho server error ở dev (4xx không cần stack)
                            stack:
                                isServerError && process.env.NODE_ENV !== 'production'
                                    ? error.stack
                                    : undefined,
                        },
                    );
                },
            }),
        );
    }
}
