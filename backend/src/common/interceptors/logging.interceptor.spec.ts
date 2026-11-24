import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import type { Logger } from 'winston';
import { LoggingInterceptor } from './logging.interceptor';
import { RequestContext } from '../middleware/request-context';
import { isErrorLogged } from '../logging/logged-errors';

function httpContext(statusCode: number): ExecutionContext {
    return {
        getType: () => 'http',
        switchToHttp: () => ({
            getRequest: () => ({ method: 'POST', url: '/api/v1/orders', user: { id: 'u-1' } }),
            getResponse: () => ({ statusCode }),
        }),
    } as unknown as ExecutionContext;
}

function runInRequest<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        RequestContext.run({ correlationId: 'req-int', ip: '1.1.1.1', userAgent: 'jest', startTime: 0 }, () => {
            fn().then(resolve, reject);
        });
    });
}

describe('LoggingInterceptor', () => {
    function setup() {
        const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        return { logger, interceptor: new LoggingInterceptor(logger as unknown as Logger) };
    }

    it('ghi durationMs dạng số và correlationId khi request thành công', async () => {
        const { logger, interceptor } = setup();
        const next: CallHandler = { handle: () => of({ ok: true }) };

        await runInRequest(() => lastValueFrom(interceptor.intercept(httpContext(201), next)));

        const [message, meta] = logger.info.mock.calls[0] as [string, Record<string, unknown>];
        expect(message).toBe('HTTP Request');
        expect(meta).toMatchObject({ correlationId: 'req-int', statusCode: 201, userId: 'u-1' });
        expect(typeof meta.durationMs).toBe('number');
        expect(meta).not.toHaveProperty('duration');
    });

    it('lỗi 5xx: ghi một dòng error có stack và đánh dấu lỗi đã ghi cho filter', async () => {
        const { logger, interceptor } = setup();
        const err = new Error('db down');
        const next: CallHandler = { handle: () => throwError(() => err) };

        await expect(runInRequest(() => lastValueFrom(interceptor.intercept(httpContext(500), next)))).rejects.toBe(
            err,
        );

        const [message, meta] = logger.error.mock.calls[0] as [string, Record<string, unknown>];
        expect(message).toBe('HTTP Server Error');
        expect(meta).toMatchObject({ correlationId: 'req-int', statusCode: 500, error: 'db down' });
        expect(meta.stack).toEqual(err.stack);
        expect(isErrorLogged(err)).toBe(true);
    });

    it('lỗi 4xx: ghi warn, không kèm stack', async () => {
        const { logger, interceptor } = setup();
        const err = Object.assign(new Error('bad input'), { status: 400 });
        const next: CallHandler = { handle: () => throwError(() => err) };

        await expect(runInRequest(() => lastValueFrom(interceptor.intercept(httpContext(400), next)))).rejects.toBe(
            err,
        );

        const [, meta] = logger.warn.mock.calls[0] as [string, Record<string, unknown>];
        expect(meta).toMatchObject({ statusCode: 400, stack: undefined });
        expect(logger.error).not.toHaveBeenCalled();
    });
});
