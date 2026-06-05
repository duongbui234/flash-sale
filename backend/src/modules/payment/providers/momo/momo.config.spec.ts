import { describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { MoMoConfig } from './momo.config';

function makeCs(returnValue: unknown) {
    return { getOrThrow: jest.fn().mockReturnValue(returnValue) } as unknown as ConfigService;
}

async function buildConfig(value: unknown) {
    const cs = makeCs(value);
    const module = await Test.createTestingModule({
        providers: [MoMoConfig, { provide: ConfigService, useValue: cs }],
    }).compile();
    return module.get(MoMoConfig);
}

describe('MoMoConfig', () => {
    it('partnerCode delegates to getOrThrow', async () => {
        expect((await buildConfig('MOMO_PARTNER')).partnerCode).toBe('MOMO_PARTNER');
    });

    it('accessKey delegates to getOrThrow', async () => {
        expect((await buildConfig('access-key-123')).accessKey).toBe('access-key-123');
    });

    it('secretKey delegates to getOrThrow', async () => {
        expect((await buildConfig('secret-key-abc')).secretKey).toBe('secret-key-abc');
    });

    it('endpoint delegates to getOrThrow', async () => {
        expect((await buildConfig('https://momo.endpoint')).endpoint).toBe('https://momo.endpoint');
    });

    it('refundEndpoint delegates to getOrThrow', async () => {
        expect((await buildConfig('https://momo.refund')).refundEndpoint).toBe('https://momo.refund');
    });

    it('queryEndpoint delegates to getOrThrow', async () => {
        expect((await buildConfig('https://momo.query')).queryEndpoint).toBe('https://momo.query');
    });

    it('ipnUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://momo.ipn')).ipnUrl).toBe('https://momo.ipn');
    });

    it('redirectUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://momo.redirect')).redirectUrl).toBe('https://momo.redirect');
    });
});
