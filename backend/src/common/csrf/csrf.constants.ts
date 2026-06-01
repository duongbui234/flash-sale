export const CSRF_COOKIE_NAME = 'XSRF-TOKEN';
export const CSRF_HEADER_NAME = 'x-xsrf-token';
export const CSRF_TOKEN_BYTES = 32;
export const CSRF_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days, match refresh token
