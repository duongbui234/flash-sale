import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ResponseDto } from 'src/shared/dto/response.dto';
import { RESPONSE_MESSAGE_KEY } from '../decorators/response-message.decorator';
import { SKIP_RESPONSE_TRANSFORM_KEY } from '../decorators/skip-response-transform.decorator';

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, ResponseDto<T> | T> {
    constructor(private reflector: Reflector) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<ResponseDto<T> | T> {
        // Webhook routes (vd VNPay IPN) yêu cầu raw response — bypass wrapping
        const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RESPONSE_TRANSFORM_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (skip) return next.handle() as Observable<T>;

        const message = this.reflector.get<string>(RESPONSE_MESSAGE_KEY, context.getHandler()) || 'Thao tác thành công';
        return next.handle().pipe(map((data) => ResponseDto.success(data, message)));
    }
}
