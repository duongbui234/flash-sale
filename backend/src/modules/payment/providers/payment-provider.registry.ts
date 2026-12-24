import { Inject, Injectable } from '@nestjs/common';
import { PaymentProvider as PaymentProviderEnum } from 'src/generated/prisma/client';
import { IPaymentProvider } from './payment-provider.interface';
import { PAYMENT_PROVIDER } from './payment-provider.token';
import { UnsupportedPaymentProviderException } from '../exceptions/unsupported-provider.exception';

/**
 * Registry pattern — nhận mọi provider qua token PAYMENT_PROVIDER (PaymentModule gom bằng một factory).
 * Open/Closed: thêm provider không sửa class.
 */
@Injectable()
export class PaymentProviderRegistry {
    private readonly providers = new Map<PaymentProviderEnum, IPaymentProvider>();

    constructor(@Inject(PAYMENT_PROVIDER) providers: IPaymentProvider[] | IPaymentProvider) {
        // Factory của PaymentModule trả mảng; vẫn chấp nhận một instance hay undefined. Defensive normalize → array.
        const list = Array.isArray(providers) ? providers : providers ? [providers] : [];
        for (const provider of list) {
            this.providers.set(provider.name, provider);
        }
    }

    /** Get provider by name. Throws if unsupported. */
    get(name: PaymentProviderEnum): IPaymentProvider {
        const provider = this.providers.get(name);
        if (!provider) {
            throw new UnsupportedPaymentProviderException(name, [...this.providers.keys()]);
        }
        return provider;
    }

    /** Timeout refund lớn nhất trong các provider đã đăng ký (ms) — giới hạn một lượt gọi hoàn còn chạy. */
    maxRefundTimeoutMs(): number {
        let max = 0;
        for (const provider of this.providers.values()) {
            const timeout = Number(provider.refundTimeoutMs);
            if (Number.isFinite(timeout) && timeout > max) max = timeout;
        }
        return max;
    }

    /** List all registered providers — useful for /payments/providers endpoint */
    available(): PaymentProviderEnum[] {
        return [...this.providers.keys()];
    }
}
