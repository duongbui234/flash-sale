import { Inject, Injectable } from '@nestjs/common';
import { PaymentProvider as PaymentProviderEnum } from 'src/generated/prisma/client';
import { IPaymentProvider } from './payment-provider.interface';
import { PAYMENT_PROVIDER } from './payment-provider.token';
import { UnsupportedPaymentProviderException } from '../exceptions/unsupported-provider.exception';

/**
 * Registry pattern thay vì Factory — pickup mọi provider đã register
 * vào DI container qua multi-injection. Open/Closed: thêm provider không sửa class.
 */
@Injectable()
export class PaymentProviderRegistry {
    private readonly providers = new Map<PaymentProviderEnum, IPaymentProvider>();

    constructor(@Inject(PAYMENT_PROVIDER) providers: IPaymentProvider[] | IPaymentProvider) {
        // NestJS multi-injection có thể trả về single instance nếu chỉ 1 provider
        // hoặc undefined nếu không có. Defensive normalize → array.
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

    /** List all registered providers — useful for /payments/providers endpoint */
    available(): PaymentProviderEnum[] {
        return [...this.providers.keys()];
    }
}
