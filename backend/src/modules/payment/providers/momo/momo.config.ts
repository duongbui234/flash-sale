import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Type-safe wrapper around ConfigService cho MoMo env vars
// Single source of truth cho ENV var names — refactor an toàn
@Injectable()
export class MoMoConfig {
    constructor(private readonly cs: ConfigService) {}

    get partnerCode(): string {
        return this.cs.getOrThrow<string>('MOMO_PARTNER_CODE');
    }

    get accessKey(): string {
        return this.cs.getOrThrow<string>('MOMO_ACCESS_KEY');
    }

    get secretKey(): string {
        return this.cs.getOrThrow<string>('MOMO_SECRET_KEY');
    }

    get endpoint(): string {
        return this.cs.getOrThrow<string>('MOMO_ENDPOINT');
    }

    get refundEndpoint(): string {
        return this.cs.getOrThrow<string>('MOMO_REFUND_ENDPOINT');
    }

    get queryEndpoint(): string {
        return this.cs.getOrThrow<string>('MOMO_QUERY_ENDPOINT');
    }

    get ipnUrl(): string {
        return this.cs.getOrThrow<string>('MOMO_IPN_URL');
    }

    get redirectUrl(): string {
        return this.cs.getOrThrow<string>('MOMO_REDIRECT_URL');
    }
}
