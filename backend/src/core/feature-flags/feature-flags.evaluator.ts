import { createHash } from 'crypto';
import type { EvalContext, FeatureFlag } from './types';

/**
 * Pure evaluation function for feature flags.
 *
 * Order of resolution:
 *   1. Flag null/missing  → false (fail-closed)
 *   2. Flag disabled       → false
 *   3. userId in allowlist → true
 *   4. role in allowlist   → true
 *   5. rolloutPercentage >= 100 → true
 *   6. rolloutPercentage > 0 AND userId → SHA256(flagName + ":" + userId) % 100 < rolloutPercentage
 *   7. otherwise → false
 *
 * Deterministic hash: same (flagName, userId) always produces same bucket.
 * No flickering on refresh. Bucket changes if flagName renamed (expected).
 */
export function evaluateFlag(flag: FeatureFlag | null, ctx: EvalContext): boolean {
    if (!flag) return false;
    if (!flag.enabled) return false;
    if (ctx.userId && flag.allowedUserIds.includes(ctx.userId)) return true;
    if (ctx.role && flag.allowedRoles.includes(ctx.role)) return true;
    if (flag.rolloutPercentage >= 100) return true;
    if (flag.rolloutPercentage > 0 && ctx.userId) {
        return hashBucket(flag.name, ctx.userId) < flag.rolloutPercentage;
    }
    return false;
}

/** SHA256(flagName + ":" + userId), first 8 hex chars → int → mod 100. */
export function hashBucket(flagName: string, userId: string): number {
    const hash = createHash('sha256').update(`${flagName}:${userId}`).digest('hex');
    return parseInt(hash.substring(0, 8), 16) % 100;
}
