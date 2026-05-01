import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class MockConfig {
    constructor(private readonly cs: ConfigService) {}

    get delayMs(): number {
        return this.cs.getOrThrow<number>('MOCK_PAYMENT_DELAY_MS');
    }

    get failRate(): number {
        return this.cs.getOrThrow<number>('MOCK_PAYMENT_FAIL_RATE');
    }

    get hashSecret(): string {
        return this.cs.getOrThrow<string>('MOCK_HASH_SECRET');
    }

    get frontendUrl(): string {
        return this.cs.getOrThrow<string>('FRONTEND_URL');
    }
}
