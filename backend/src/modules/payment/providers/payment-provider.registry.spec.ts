import { describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { PaymentProvider as PaymentProviderEnum } from 'src/generated/prisma/client';
import { PaymentProviderRegistry } from './payment-provider.registry';
import { PAYMENT_PROVIDER } from './payment-provider.token';
import { IPaymentProvider } from './payment-provider.interface';
import { UnsupportedPaymentProviderException } from '../exceptions/unsupported-provider.exception';

const mockVNPay: Partial<IPaymentProvider> = { name: PaymentProviderEnum.VNPAY };
const mockMock: Partial<IPaymentProvider> = { name: PaymentProviderEnum.MOCK };

describe('PaymentProviderRegistry', () => {
    it('register all providers from multi-injection', async () => {
        const module = await Test.createTestingModule({
            providers: [PaymentProviderRegistry, { provide: PAYMENT_PROVIDER, useValue: [mockVNPay, mockMock] }],
        }).compile();

        const registry = module.get(PaymentProviderRegistry);

        expect(registry.available()).toEqual(
            expect.arrayContaining([PaymentProviderEnum.VNPAY, PaymentProviderEnum.MOCK]),
        );
        expect(registry.available()).toHaveLength(2);
    });

    it('returns provider by name', async () => {
        const module = await Test.createTestingModule({
            providers: [PaymentProviderRegistry, { provide: PAYMENT_PROVIDER, useValue: [mockVNPay] }],
        }).compile();

        const registry = module.get(PaymentProviderRegistry);
        expect(registry.get(PaymentProviderEnum.VNPAY)).toBe(mockVNPay);
    });

    it('throws UnsupportedPaymentProviderException for unknown provider', async () => {
        const module = await Test.createTestingModule({
            providers: [PaymentProviderRegistry, { provide: PAYMENT_PROVIDER, useValue: [mockVNPay] }],
        }).compile();

        const registry = module.get(PaymentProviderRegistry);
        expect(() => registry.get('NONEXISTENT' as any)).toThrow(UnsupportedPaymentProviderException);
    });

    it('throws when no providers registered', async () => {
        const module = await Test.createTestingModule({
            providers: [PaymentProviderRegistry, { provide: PAYMENT_PROVIDER, useValue: [] }],
        }).compile();

        const registry = module.get(PaymentProviderRegistry);
        expect(registry.available()).toEqual([]);
        expect(() => registry.get(PaymentProviderEnum.VNPAY)).toThrow(UnsupportedPaymentProviderException);
    });
});
