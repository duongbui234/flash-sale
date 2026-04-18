import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rate_limit_config';

export interface RateLimitConfig {
    /** Số request tối đa trong window */
    max: number;
    /** Thời gian window tính bằng milliseconds */
    windowMs: number;
}

/**
 * Override rate limit mặc định cho endpoint cụ thể.
 *
 * @example
 * ```ts
 * @RateLimit({ max: 5, windowMs: 60_000 })
 * @Post('login')
 * async login() { ... }
 * ```
 */
export const RateLimit = (config: RateLimitConfig) => SetMetadata(RATE_LIMIT_KEY, config);
