import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PaymentConfig {
    constructor(private readonly cs: ConfigService) {}

    get timeoutMinutes(): number {
        return this.cs.getOrThrow<number>('PAYMENT_TIMEOUT_MINUTES');
    }

    get timeoutMs(): number {
        return this.timeoutMinutes * 60 * 1000;
    }

    get expiryBatchSize(): number {
        return this.cs.getOrThrow<number>('PAYMENT_EXPIRY_BATCH_SIZE');
    }

    get expiryLockTtlSeconds(): number {
        return this.cs.getOrThrow<number>('PAYMENT_EXPIRY_LOCK_TTL_SECONDS');
    }
}
