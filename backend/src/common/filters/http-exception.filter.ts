import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { ResponseDto } from 'src/shared/dto/response.dto';
import { Request, Response } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';

interface HttpExceptionBody {
    message?: string | string[];
}

// Để trống @Catch() nghĩa là bắt TẤT CẢ mọi loại lỗi trên đời (Kể cả sập Database)
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
    constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

    catch(exception: unknown, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse<Response>();
        const request = ctx.getRequest<Request>();

        let status = HttpStatus.INTERNAL_SERVER_ERROR;
        let message = 'Internal server error';

        if (exception instanceof HttpException) {
            const res = exception.getResponse();
            status = exception.getStatus();
            if (typeof res === 'string') {
                message = res;
            } else {
                const body = res as HttpExceptionBody;
                const msg = body.message;
                message = Array.isArray(msg) ? msg[0] : (msg ?? exception.message);
            }
        } else {
            // Log lỗi 500 qua Winston để có correlationId + structured JSON → ship lên log aggregator
            this.logger.error('Unhandled exception', {
                error: exception instanceof Error ? exception.message : String(exception),
                stack: exception instanceof Error ? exception.stack : undefined,
                url: request.url,
                method: request.method,
            });
        }

        response.status(status).json(ResponseDto.error(null, message));
    }
}
