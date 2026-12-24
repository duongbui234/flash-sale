import { describe, it, expect, jest } from '@jest/globals';
import { MODULE_METADATA } from '@nestjs/common/constants';
import type { Provider } from '@nestjs/common';

// Nạp payment.module kéo cả cây import (outbox, order, voucher...): chặn transport AMQP và các gói ESM
// mà ts-jest không biến đổi, như src/common/workers-off.wiring.spec.ts; không ca nào gọi tới chúng.
jest.mock('amqp-connection-manager', () => ({}));
jest.mock('sanitize-html', () => ({ __esModule: true, default: (s: string) => s }));
jest.mock('minio', () => ({}));

const VNPAY_API_TIMEOUT_MS = 30_000;

/**
 * Dựng đúng danh sách providers mà @Module của PaymentModule khai (không chép tay), phụ thuộc ngoài thay bằng
 * giả, rồi trả registry. `isProd` của module tính lúc import ⇒ mỗi ca nạp lại module với NODE_ENV đặt sẵn.
 * NestJS bỏ qua `multi: true` (giữ provider khai sau cùng cho một token), nên ca này bắt được registry chỉ
 * có một cổng.
 */
async function bootRegistry(
    nodeEnv: string,
    config: Record<string, unknown> = {},
): Promise<{ available: string[]; maxRefundTimeoutMs: number }> {
    const values: Record<string, unknown> = { VNPAY_API_TIMEOUT_MS, MOCK_HASH_SECRET: 'mock-secret', ...config };
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = nodeEnv;
    let result!: { available: string[]; maxRefundTimeoutMs: number };
    try {
        await jest.isolateModulesAsync(async () => {
            // Logger của bản nạp lại (registry riêng): tắt để output test sạch.
            jest.requireActual<typeof import('@nestjs/common')>('@nestjs/common').Logger.overrideLogger(false);
            const { Test } = jest.requireActual<typeof import('@nestjs/testing')>('@nestjs/testing');
            const { PaymentModule } = jest.requireActual<typeof import('./payment.module')>('./payment.module');
            const { PaymentProviderRegistry } = jest.requireActual<
                typeof import('./providers/payment-provider.registry')
            >('./providers/payment-provider.registry');

            const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PaymentModule) as Provider[];
            const ref = await Test.createTestingModule({ providers })
                .useMocker((token) => {
                    if (typeof token === 'function' && token.name === 'ConfigService') {
                        return {
                            get: (key: string) => values[key],
                            getOrThrow: (key: string) => {
                                if (!(key in values)) throw new Error(`missing config ${key}`);
                                return values[key];
                            },
                        };
                    }
                    return {};
                })
                .compile();
            const registry = ref.get(PaymentProviderRegistry);
            result = { available: [...registry.available()].sort(), maxRefundTimeoutMs: registry.maxRefundTimeoutMs() };
        });
    } finally {
        process.env.NODE_ENV = original;
    }
    return result;
}

describe('PaymentModule — registry nhận đủ mọi cổng thanh toán', () => {
    it('ngoài production: VNPAY, MOMO và MOCK; maxRefundTimeoutMs là max trên cả ba (VNPay 30s)', async () => {
        const registry = await bootRegistry('test');
        expect(registry.available).toEqual(['MOCK', 'MOMO', 'VNPAY']);
        // VNPay = VNPAY_API_TIMEOUT_MS, MoMo = 15s, Mock = 0
        expect(registry.maxRefundTimeoutMs).toBe(VNPAY_API_TIMEOUT_MS);
    });

    it('maxRefundTimeoutMs lấy MoMo (15s) khi timeout VNPay nhỏ hơn', async () => {
        const registry = await bootRegistry('test', { VNPAY_API_TIMEOUT_MS: 5_000 });
        expect(registry.maxRefundTimeoutMs).toBe(15_000);
    });

    it('production: VNPAY và MOMO, không có MOCK', async () => {
        const registry = await bootRegistry('production');
        expect(registry.available).toEqual(['MOMO', 'VNPAY']);
        expect(registry.maxRefundTimeoutMs).toBe(VNPAY_API_TIMEOUT_MS);
    });
});
