import { SetMetadata } from '@nestjs/common';

export const CSRF_EXEMPT_KEY = 'csrf_exempt';

/**
 * Opt-out from CsrfGuard verification. Use for:
 *   - Auth bootstrap endpoints (no cookie yet): /auth/login, /auth/register, /auth/refresh
 *   - External webhooks (3rd-party caller): payment IPN, return URLs
 *
 * IMPORTANT: Webhook endpoints MUST have separate HMAC signature verification
 * (Phase 8 responsibility). CSRF exemption alone is NOT sufficient.
 */
export const CsrfExempt = () => SetMetadata(CSRF_EXEMPT_KEY, true);
