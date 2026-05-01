import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Type-safe wrapper around ConfigService cho VNPay env vars
// Single source of truth cho ENV var names — refactor an toàn
@Injectable()
export class VNPayConfig {
    constructor(private readonly cs: ConfigService) {}

    get tmnCode(): string {
        return this.cs.getOrThrow<string>('VNPAY_TMN_CODE');
    }

    get hashSecret(): string {
        return this.cs.getOrThrow<string>('VNPAY_HASH_SECRET');
    }

    get baseUrl(): string {
        return this.cs.getOrThrow<string>('VNPAY_BASE_URL');
    }

    get apiUrl(): string {
        return this.cs.getOrThrow<string>('VNPAY_API_URL');
    }

    get ipnUrl(): string {
        return this.cs.get<string>('VNPAY_IPN_URL') ?? '';
    }

    get returnUrl(): string {
        return this.cs.getOrThrow<string>('VNPAY_RETURN_URL');
    }

    get apiTimeoutMs(): number {
        return this.cs.getOrThrow<number>('VNPAY_API_TIMEOUT_MS');
    }

    get locale(): 'vn' | 'en' {
        return this.cs.getOrThrow<'vn' | 'en'>('VNPAY_LOCALE');
    }
}
