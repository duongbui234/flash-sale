// auth.js — login against the real API, return tokens needed for subsequent calls.
//
// Login response shape (confirmed from auth.controller.ts):
//   POST /auth/login  → 200 { data: { accessToken, permissions } }
//   Sets HttpOnly cookie: refreshToken (path=/api/v1/auth/refresh)
//   Sets XSRF-TOKEN cookie (via CsrfService.issueToken)
//
// The CSRF token must be echoed back as:
//   Header: x-xsrf-token: <value>
//   Cookie: XSRF-TOKEN=<value>  (browser double-submit pattern)

import http from 'k6/http';
import { BASE } from './config.js';

/**
 * Login as the given user and return { accessToken, csrfToken }.
 * Returns null on failure (caller should fail the setup step with an explicit error).
 *
 * @param {string} email
 * @param {string} password
 * @returns {{ accessToken: string, csrfToken: string } | null}
 */
export function loginAs(email, password) {
  const res = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email, password }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  if (res.status !== 200 && res.status !== 201) {
    console.error(`loginAs(${email}) failed: status=${res.status} body=${res.body}`);
    return null;
  }

  const body = res.json();
  // NestJS ResponseMessage decorator wraps payload under data.
  const accessToken = body?.data?.accessToken ?? body?.accessToken;

  // k6 stores cookies per-URL. XSRF-TOKEN is set as a non-httpOnly cookie by
  // CsrfService so the browser (and k6) can read it.
  const csrfCookies = res.cookies['XSRF-TOKEN'];
  const csrfToken = csrfCookies && csrfCookies.length > 0 ? csrfCookies[0].value : '';

  if (!accessToken) {
    console.error(`loginAs(${email}): no accessToken in response — check response shape. body=${res.body}`);
    return null;
  }

  return { accessToken, csrfToken };
}

/**
 * Build the standard auth headers for an authenticated request.
 *
 * @param {string} accessToken
 * @param {string} csrfToken
 * @returns {Record<string, string>}
 */
export function authHeaders(accessToken, csrfToken) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'x-xsrf-token': csrfToken,
    Cookie: `XSRF-TOKEN=${csrfToken}`,
  };
}
