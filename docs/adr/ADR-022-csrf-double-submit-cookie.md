# ADR-022: CSRF Double-submit Cookie Pattern

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

Project uses JWT access token (Authorization header) + cookie refresh token. Cookie-bearing requests need CSRF protection. Several patterns available.

## Options

**A. Double-submit cookie (CHỌN):** Server issues `XSRF-TOKEN` cookie (non-HttpOnly). Frontend echoes via `X-XSRF-TOKEN` header. Server verifies cookie === header. Stateless.

**B. Synchronizer token (session-based):** Server stores token in Redis per session. Requires server-side session state — conflicts with stateless JWT.

**C. SameSite cookie + Origin check:** Set refresh cookie SameSite=Strict + verify Origin header. Browser-only; legacy User-Agents don't send Origin.

**D. Skip CSRF entirely:** JWT-only auth (header-based). Requires removing refresh cookie. Not chosen because refresh token via cookie is more secure than localStorage.

## Decision

**Option A.** Stateless, JWT-compatible, industry standard for SPA + JWT. Constant-time compare via `crypto.timingSafeEqual` to prevent timing oracle.

Exempt list: `/auth/login`, `/auth/register`, `/auth/refresh` (bootstrap — no cookie yet), Mock payment webhook (3rd-party callers).

VNPay webhook uses GET → safe method, CsrfGuard auto-pass without @CsrfExempt.

## Trade-offs

- XSRF cookie must be readable by frontend JS (httpOnly=false). XSS attacker can read it — but XSS already pwned everything. CSRF protection assumes XSS-free.
- Mismatched compare must be constant-time to avoid timing attack on token bytes.
- Mobile clients (no browser cookies) need to read Set-Cookie + echo in header manually.

## Regret scenario

If frontend cannot easily echo header (e.g., SDK constraint) → drop to SameSite=Strict + Origin check (Option C). Reversibility: medium.
