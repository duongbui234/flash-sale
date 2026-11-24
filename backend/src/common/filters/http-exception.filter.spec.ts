import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpException,
    HttpStatus,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import type { Logger } from 'winston';
import {
    FlashSaleOutOfStockException,
    FlashSaleUserLimitException,
} from '@modules/flash-sale/exceptions/flash-sale.exceptions';
import { buildErrorBody, HttpExceptionFilter } from './http-exception.filter';
import { RequestContext } from '../middleware/request-context';
import { markErrorLogged } from '../logging/logged-errors';

describe('buildErrorBody', () => {
    it('giữ code nghiệp vụ và message của exception domain', () => {
        const body = buildErrorBody(new FlashSaleOutOfStockException(), 'req-1');
        expect(body).toEqual({
            success: false,
            data: null,
            msg: 'Rất tiếc, sản phẩm đã hết hàng',
            message: 'Rất tiếc, sản phẩm đã hết hàng',
            code: 'FLASH_SALE_OUT_OF_STOCK',
            statusCode: 409,
            correlationId: 'req-1',
        });
    });

    it('đưa field bổ sung của exception vào details', () => {
        const body = buildErrorBody(new FlashSaleUserLimitException(2), 'req-2');
        expect(body.code).toBe('FLASH_SALE_USER_LIMIT_EXCEEDED');
        expect(body.details).toEqual({ maxUserPerSku: 2 });
    });

    it('giữ toàn bộ lỗi validation thay vì chỉ phần tử đầu', () => {
        const ex = new BadRequestException(['items không được rỗng', 'property coupon should not exist']);
        const body = buildErrorBody(ex, 'req-3');
        expect(body.code).toBe('VALIDATION_FAILED');
        expect(body.msg).toBe('items không được rỗng');
        expect(body.message).toBe('items không được rỗng');
        expect(body.errors).toEqual(['items không được rỗng', 'property coupon should not exist']);
        expect(body.details).toBeUndefined();
    });

    it('exception không có code thì dùng tên HTTP status', () => {
        expect(buildErrorBody(new NotFoundException('Không tìm thấy sản phẩm'), 'r').code).toBe('NOT_FOUND');
        expect(buildErrorBody(new ForbiddenException(), 'r').code).toBe('FORBIDDEN');
        expect(buildErrorBody(new HttpException('Quá nhiều request', HttpStatus.TOO_MANY_REQUESTS), 'r')).toMatchObject(
            {
                code: 'TOO_MANY_REQUESTS',
                msg: 'Quá nhiều request',
                statusCode: 429,
            },
        );
    });

    it('giữ details của lỗi 422 và 409 trong checkout', () => {
        const validation = { ok: false, issues: [{ skuId: 's1', reason: 'INACTIVE' }] };
        const v = buildErrorBody(
            new UnprocessableEntityException({
                code: 'CART_VALIDATION_FAILED',
                message: 'Cart validation failed',
                validation,
            }),
            'r',
        );
        expect(v).toMatchObject({ code: 'CART_VALIDATION_FAILED', statusCode: 422, details: { validation } });

        const c = buildErrorBody(
            new ConflictException({ code: 'OUT_OF_STOCK_AT_RESERVE', message: 'Có sản phẩm hết hàng', skuId: 's9' }),
            'r',
        );
        expect(c).toMatchObject({ code: 'OUT_OF_STOCK_AT_RESERVE', statusCode: 409, details: { skuId: 's9' } });
    });

    it('lỗi không phải HttpException thành 500 và không lộ chi tiết', () => {
        const body = buildErrorBody(new Error('connection refused: 10.0.0.5:5432'), 'req-9');
        expect(body).toEqual({
            success: false,
            data: null,
            msg: 'Internal server error',
            message: 'Internal server error',
            code: 'INTERNAL_SERVER_ERROR',
            statusCode: 500,
            correlationId: 'req-9',
        });
    });
});

describe('HttpExceptionFilter', () => {
    function hostFor() {
        const json = jest.fn();
        const status = jest.fn().mockReturnValue({ json });
        const host = {
            switchToHttp: () => ({
                getResponse: () => ({ status }),
                getRequest: () => ({ url: '/api/v1/checkout', method: 'POST' }),
            }),
        } as unknown as ArgumentsHost;
        return { host, status, json };
    }

    it('ghi status và body kèm correlation id của request', () => {
        const logger = { error: jest.fn() } as unknown as Logger;
        const filter = new HttpExceptionFilter(logger);
        const { host, status, json } = hostFor();

        RequestContext.run({ correlationId: 'req-ctx', ip: '1.1.1.1', userAgent: 'jest', startTime: 0 }, () => {
            filter.catch(new FlashSaleOutOfStockException(), host);
        });

        expect(status).toHaveBeenCalledWith(409);
        expect(json).toHaveBeenCalledWith(
            expect.objectContaining({ code: 'FLASH_SALE_OUT_OF_STOCK', correlationId: 'req-ctx' }),
        );
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('log lỗi 500 qua Winston', () => {
        const logger = { error: jest.fn() } as unknown as Logger;
        const filter = new HttpExceptionFilter(logger);
        const { host, status } = hostFor();

        filter.catch(new Error('boom'), host);

        expect(status).toHaveBeenCalledWith(500);
        expect(logger.error).toHaveBeenCalledWith('Unhandled exception', expect.objectContaining({ error: 'boom' }));
    });

    it('lỗi 500 interceptor chưa thấy (vd ném từ guard) được ghi kèm correlation id', () => {
        const logger = { error: jest.fn() } as unknown as Logger;
        const filter = new HttpExceptionFilter(logger);
        const { host } = hostFor();

        RequestContext.run({ correlationId: 'req-guard', ip: '1.1.1.1', userAgent: 'jest', startTime: 0 }, () => {
            filter.catch(new Error('redis down'), host);
        });

        expect(logger.error).toHaveBeenCalledWith(
            'Unhandled exception',
            expect.objectContaining({ correlationId: 'req-guard', error: 'redis down' }),
        );
    });

    it('không ghi lại lỗi 500 mà LoggingInterceptor đã ghi', () => {
        const logger = { error: jest.fn() } as unknown as Logger;
        const filter = new HttpExceptionFilter(logger);
        const { host, status, json } = hostFor();
        const err = new Error('boom');
        markErrorLogged(err);

        RequestContext.run({ correlationId: 'req-dup', ip: '1.1.1.1', userAgent: 'jest', startTime: 0 }, () => {
            filter.catch(err, host);
        });

        expect(logger.error).not.toHaveBeenCalled();
        expect(status).toHaveBeenCalledWith(500);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({ correlationId: 'req-dup' }));
    });
});
