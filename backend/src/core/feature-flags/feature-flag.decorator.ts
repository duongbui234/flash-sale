import { SetMetadata } from '@nestjs/common';

export const FEATURE_FLAG_KEY = 'feature_flag';

/**
 * Gate endpoint behind a feature flag.
 *
 * Returns 404 (not 403) when flag disabled — information hiding to avoid
 * leaking the existence of an unreleased feature.
 *
 * Usage:
 *   @Post(':reviewId/images')
 *   @FeatureFlag('enable_review_images')
 *   async uploadReviewImage() { ... }
 */
export const FeatureFlag = (flagName: string) => SetMetadata(FEATURE_FLAG_KEY, flagName);
