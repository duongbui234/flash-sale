import { describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PaymentConfig } from './payment.config';

// Simple stub to avoid jest-mock-extended's strict overload typing
function makeConfigService(returnValue: unknown) {
    return {
        getOrThrow: jest.fn().mockReturnValue(returnValue),
        get: jest.fn().mockReturnValue(returnValue),
    } as unknown as ConfigService;
}

describe('PaymentConfig', () => {
    async function buildConfig(value: unknown) {
        const cs = makeConfigService(value);
        const module = await Test.createTestingModule({
            providers: [PaymentConfig, { provide: ConfigService, useValue: cs }],
        }).compile();
        return { config: module.get(PaymentConfig), cs };
    }

    it('timeoutMinutes delegates to ConfigService.getOrThrow', async () => {
        const { config } = await buildConfig(15);
        expect(config.timeoutMinutes).toBe(15);
    });

    it('timeoutMs returns timeoutMinutes × 60000', async () => {
        const { config } = await buildConfig(10);
        expect(config.timeoutMs).toBe(600_000);
    });

    it('expiryBatchSize delegates to ConfigService.getOrThrow', async () => {
        const { config } = await buildConfig(50);
        expect(config.expiryBatchSize).toBe(50);
    });

    it('expiryLockTtlSeconds delegates to ConfigService.getOrThrow', async () => {
        const { config } = await buildConfig(120);
        expect(config.expiryLockTtlSeconds).toBe(120);
    });
});
