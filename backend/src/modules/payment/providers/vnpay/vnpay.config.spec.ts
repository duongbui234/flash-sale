import { describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { VNPayConfig } from './vnpay.config';

function makeCs(returnValue: unknown, getReturnValue?: unknown) {
    return {
        getOrThrow: jest.fn().mockReturnValue(returnValue),
        get: jest.fn().mockReturnValue(getReturnValue),
    } as unknown as ConfigService;
}

async function buildConfig(value: unknown, getVal?: unknown) {
    const cs = makeCs(value, getVal);
    const module = await Test.createTestingModule({
        providers: [VNPayConfig, { provide: ConfigService, useValue: cs }],
    }).compile();
    return module.get(VNPayConfig);
}

describe('VNPayConfig', () => {
    it('tmnCode delegates to getOrThrow', async () => {
        expect((await buildConfig('VNPAYTEST')).tmnCode).toBe('VNPAYTEST');
    });

    it('hashSecret delegates to getOrThrow', async () => {
        expect((await buildConfig('secret123')).hashSecret).toBe('secret123');
    });

    it('baseUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://base.url')).baseUrl).toBe('https://base.url');
    });

    it('apiUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://api.url')).apiUrl).toBe('https://api.url');
    });

    it('ipnUrl returns empty string when cs.get returns undefined', async () => {
        expect((await buildConfig('x', undefined)).ipnUrl).toBe('');
    });

    it('ipnUrl returns configured value', async () => {
        expect((await buildConfig('x', 'https://ipn.url')).ipnUrl).toBe('https://ipn.url');
    });

    it('returnUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://return.url')).returnUrl).toBe('https://return.url');
    });

    it('apiTimeoutMs delegates to getOrThrow', async () => {
        expect((await buildConfig(5000)).apiTimeoutMs).toBe(5000);
    });

    it('locale delegates to getOrThrow', async () => {
        expect((await buildConfig('vn')).locale).toBe('vn');
    });
});
