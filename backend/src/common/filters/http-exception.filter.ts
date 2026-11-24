import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { Request, Response } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { RequestContext } from '../middleware/request-context';
import { isErrorLogged } from '../logging/logged-errors';

/**
 * Body lỗi trả về client. Giữ `success/data/msg` cho code FE cũ đang đọc `msg`,
 * đồng thời thêm field ổn định để FE xử lý theo mã lỗi thay vì theo câu chữ:
 *   - `message`: trùng `msg` (FE đọc `data.message` vẫn ra câu lỗi)
 *   - `code`: mã lỗi nghiệp vụ (vd FLASH_SALE_OUT_OF_STOCK) hoặc tên HTTP status
 *   - `errors`: toàn bộ lỗi validation (trước đây chỉ giữ phần tử đầu)
 *   - `details`: field bổ sung của exception (skuId, maxUserPerSku, validation…)
 *   - `correlationId`: để tra log của đúng request này
 */
export interface ErrorResponseBody {
    success: false;
    data: null;
    msg: string;
    message: string;
    code: string;
    statusCode: number;
    errors?: string[];
    details?: Record<string, unknown>;
    correlationId: string;
}

const RESERVED_KEYS = new Set(['code', 'message', 'error', 'statusCode']);

/** Tên enum HttpStatus cho status code, vd 404 → "NOT_FOUND". */
function statusName(status: number): string {
    const name = (HttpStatus as unknown as Record<number, string | undefined>)[status];
    return name ?? 'ERROR';
}

export function buildErrorBody(exception: unknown, correlationId: string): ErrorResponseBody {
    if (!(exception instanceof HttpException)) {
        return {
            success: false,
            data: null,
            msg: 'Internal server error',
            message: 'Internal server error',
            code: 'INTERNAL_SERVER_ERROR',
            statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
            correlationId,
        };
    }

    const status = exception.getStatus();
    const res = exception.getResponse();
    const body: Record<string, unknown> = typeof res === 'string' ? { message: res } : (res as Record<string, unknown>);

    const rawMessage = body.message;
    const errors = Array.isArray(rawMessage) ? rawMessage.map(String) : undefined;
    const message =
        errors?.[0] ?? (typeof rawMessage === 'string' && rawMessage.length > 0 ? rawMessage : exception.message);

    const code =
        typeof body.code === 'string' && body.code.length > 0
            ? body.code
            : errors && status === 400
              ? 'VALIDATION_FAILED'
              : statusName(status);

    const extra = Object.fromEntries(Object.entries(body).filter(([k]) => !RESERVED_KEYS.has(k)));

    return {
        success: false,
        data: null,
        msg: message,
        message,
        code,
        statusCode: status,
        ...(errors ? { errors } : {}),
        ...(Object.keys(extra).length > 0 ? { details: extra } : {}),
        correlationId,
    };
}

// Để trống @Catch() nghĩa là bắt TẤT CẢ mọi loại lỗi trên đời (Kể cả sập Database)
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
    constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

    catch(exception: unknown, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse<Response>();
        const request = ctx.getRequest<Request>();

        const correlationId = RequestContext.getCorrelationId();

        // LoggingInterceptor đã ghi lỗi đi qua handler ("HTTP Server Error", có mã). Filter chỉ
        // ghi lỗi 500 mà interceptor không thấy (ném từ middleware, guard) → mỗi lỗi một dòng.
        if (!(exception instanceof HttpException) && !isErrorLogged(exception)) {
            this.logger.error('Unhandled exception', {
                correlationId,
                error: exception instanceof Error ? exception.message : String(exception),
                stack: exception instanceof Error ? exception.stack : undefined,
                url: request.url,
                method: request.method,
            });
        }

        const body = buildErrorBody(exception, correlationId);
        response.status(body.statusCode).json(body);
    }
}
