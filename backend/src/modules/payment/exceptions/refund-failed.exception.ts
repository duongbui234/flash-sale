import { UnprocessableEntityException } from '@nestjs/common';

export class RefundFailedException extends UnprocessableEntityException {
    constructor(detail: string, errorCode?: string) {
        super({ code: 'REFUND_FAILED', message: detail, providerErrorCode: errorCode });
    }
}
