import { registerAs } from '@nestjs/config';

export type FeatureFlagsConfig = {
    l2TtlSeconds: number;
    pubsubChannel: string;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const featureFlagsConfig = registerAs(
    'featureFlags',
    (): FeatureFlagsConfig => ({
        l2TtlSeconds: num('FEATURE_FLAGS_L2_TTL_SECONDS', 60),
        pubsubChannel: process.env.FEATURE_FLAGS_PUBSUB_CHANNEL ?? 'feature-flags:invalidate',
    }),
);
