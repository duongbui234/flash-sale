import { SetMetadata } from '@nestjs/common';
import { RouteLimit } from './throttler.config';

export const TB_METADATA = 'tb:options';
export const TB_SKIP = 'tb:skip';

export type TokenBucketDecoratorOptions = {
    name: string;
    /** Single-tier limit applied to all callers regardless of auth. */
    rate?: number;
    capacity?: number;
    /** Per-tier limits — guard picks based on req.user presence. */
    anon?: RouteLimit;
    auth?: RouteLimit;
    /** Token cost per request, default 1. */
    cost?: number;
};

export function TokenBucket(opts: TokenBucketDecoratorOptions): MethodDecorator {
    return SetMetadata(TB_METADATA, opts);
}

export function SkipTokenBucket(): MethodDecorator {
    return SetMetadata(TB_SKIP, true);
}
