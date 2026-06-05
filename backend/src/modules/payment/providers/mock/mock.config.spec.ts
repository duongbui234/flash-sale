import { describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { MockConfig } from './mock.config';

function makeCs(returnValue: unknown) {
    return { getOrThrow: jest.fn().mockReturnValue(returnValue) } as unknown as ConfigService;
}

async function buildConfig(value: unknown) {
    const cs = makeCs(value);
    const module = await Test.createTestingModule({
        providers: [MockConfig, { provide: ConfigService, useValue: cs }],
    }).compile();
    return module.get(MockConfig);
}

describe('MockConfig', () => {
    it('delayMs delegates to getOrThrow', async () => {
        expect((await buildConfig(3000)).delayMs).toBe(3000);
    });

    it('failRate delegates to getOrThrow', async () => {
        expect((await buildConfig(0.1)).failRate).toBe(0.1);
    });

    it('hashSecret delegates to getOrThrow', async () => {
        expect((await buildConfig('mock-secret')).hashSecret).toBe('mock-secret');
    });

    it('frontendUrl delegates to getOrThrow', async () => {
        expect((await buildConfig('https://frontend.test')).frontendUrl).toBe('https://frontend.test');
    });
});
