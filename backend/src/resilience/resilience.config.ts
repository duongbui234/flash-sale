// backend/src/resilience/resilience.config.ts
import { registerAs } from '@nestjs/config';

export type CbTargetConfig = {
    timeout: number;
    errorThresholdPercentage: number;
    volumeThreshold: number;
    rollingCountTimeout: number;
    resetTimeout: number;
};

export type ResilienceConfig = {
    targets: Record<string, CbTargetConfig>;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const resilienceConfig = registerAs('resilience', (): ResilienceConfig => {
    const baseDefaults: CbTargetConfig = {
        timeout: 3000,
        errorThresholdPercentage: 50,
        volumeThreshold: 5,
        rollingCountTimeout: 10_000,
        resetTimeout: 30_000,
    };
    return {
        targets: {
            'momo-charge': {
                ...baseDefaults,
                timeout: num('RESILIENCE_MOMO_CHARGE_TIMEOUT_MS', 5000),
                errorThresholdPercentage: num('RESILIENCE_MOMO_CHARGE_ERROR_THR_PCT', 50),
            },
            'vnpay-charge': {
                ...baseDefaults,
                timeout: num('RESILIENCE_VNPAY_CHARGE_TIMEOUT_MS', 5000),
                errorThresholdPercentage: num('RESILIENCE_VNPAY_CHARGE_ERROR_THR_PCT', 50),
            },
            'rabbitmq-publish': {
                ...baseDefaults,
                timeout: num('RESILIENCE_RABBITMQ_PUBLISH_TIMEOUT_MS', 2000),
                errorThresholdPercentage: num('RESILIENCE_RABBITMQ_PUBLISH_ERROR_THR_PCT', 30),
                volumeThreshold: 10,
                resetTimeout: 15_000,
            },
            'es-bulk-index': {
                ...baseDefaults,
                timeout: num('RESILIENCE_ES_BULK_INDEX_TIMEOUT_MS', 3000),
            },
            'es-search': {
                ...baseDefaults,
                timeout: 1500,
            },
        },
    };
});
