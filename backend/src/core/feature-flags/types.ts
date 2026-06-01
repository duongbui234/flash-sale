import type { FeatureFlag as FeatureFlagModel } from 'src/generated/prisma/client';

export type FeatureFlag = FeatureFlagModel;

export type EvalContext = {
    userId?: string;
    role?: string;
};

export type FeatureFlagSeed = {
    name: string;
    description: string;
    enabled: boolean;
    rolloutPercentage: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
};

export type InvalidationMessage = {
    flagName: string;
    version: number;
    action: 'updated' | 'deleted';
};

export const FEATURE_FLAG_PUBSUB_CHANNEL = 'feature-flags:invalidate';
export const FEATURE_FLAG_L2_KEY = 'feature-flags:cache';
