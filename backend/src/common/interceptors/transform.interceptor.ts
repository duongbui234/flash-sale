import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ResponseDto } from '../dto/response.dto';
import { RESPONSE_MESSAGE_KEY } from '../decorators/response-message.decorator';

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, ResponseDto<T>> {
    constructor(private reflector: Reflector) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<ResponseDto<T>> {
        const message = this.reflector.get<string>(RESPONSE_MESSAGE_KEY, context.getHandler()) || 'Thao tác thành công';

        return next.handle().pipe(
            map(data => ResponseDto.success(data, message))
        );
    }
}