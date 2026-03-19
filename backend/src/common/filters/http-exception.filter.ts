import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { ResponseDto } from '../dto/response.dto';
import { Request, Response } from 'express';

// Để trống @Catch() nghĩa là bắt TẤT CẢ mọi loại lỗi trên đời (Kể cả sập Database)
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
    catch(exception: unknown, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse<Response>();
        const request = ctx.getRequest<Request>();

        let status = HttpStatus.INTERNAL_SERVER_ERROR;
        let message = 'Internal server error';

        if(exception instanceof HttpException) {
            const res = exception.getResponse() as any;
            status = exception.getStatus();
            message = typeof res === 'string' ? res : res.message || exception.message;
        } else {
            // Log lỗi 500 ra server để dev fix
            console.error('CRITICAL ERROR: ', exception);
        }

        response
            .status(status)
            .json(ResponseDto.error(null, Array.isArray(message) ? message[0] : message));
    }
}
