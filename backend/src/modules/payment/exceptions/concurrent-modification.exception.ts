import { ConflictException } from '@nestjs/common';

export class ConcurrentModificationException extends ConflictException {
    constructor(detail: string) {
        super({ code: 'PAYMENT_CONCURRENT_MODIFICATION', message: detail });
    }
}
