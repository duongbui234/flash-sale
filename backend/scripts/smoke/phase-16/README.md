# Phase 16 Smoke Tests

6 smoke scripts verifying security hardening. Standalone TS, exit 0=PASS / 1=FAIL.

## Categories

| # | Test | Requires |
|---|---|---|
| 01 | Helmet security headers on /api/v1/* | backend running |
| 02 | CSRF double-submit cookie roundtrip | backend running + admin credentials |
| 03 | HTML sanitize XSS strip (pure function) | — |
| 04 | PII masker pure function | — |
| 05 | IDOR cross-user attempts | backend + 2 test users + SMOKE_PRODUCT_ID env |
| 06 | SQL audit script exit 0 | — |

## Setup

```bash
# Pure smokes (03, 04, 06) — no backend needed
pnpm exec tsx scripts/smoke/phase-16/03-html-sanitize.ts
pnpm exec tsx scripts/smoke/phase-16/04-pii-masking.ts
pnpm exec tsx scripts/smoke/phase-16/06-sql-audit.ts

# Headers + CSRF — backend on :8000
export SMOKE_ADMIN_EMAIL=admin@flashsale.com
export SMOKE_ADMIN_PASSWORD=Admin123!
pnpm exec tsx scripts/smoke/phase-16/01-headers.ts
pnpm exec tsx scripts/smoke/phase-16/02-csrf.ts

# IDOR — backend + 2 test users + a reviewable product
export SMOKE_USER_A_EMAIL=usera@flashsale.com
export SMOKE_USER_A_PASSWORD=Password123!
export SMOKE_USER_B_EMAIL=userb@flashsale.com
export SMOKE_USER_B_PASSWORD=Password123!
export SMOKE_PRODUCT_ID=<reviewable-product-uuid>
pnpm exec tsx scripts/smoke/phase-16/05-idor-attempts.ts
```

## Notes

- Smoke 05 prints SKIP if `SMOKE_PRODUCT_ID` env not set (user A may not have order history to review).
- Smoke 02 requires admin login + grabbed XSRF-TOKEN cookie; mismatch path tested.
- All HTTP smokes use markers with `Date.now()` to avoid collision.
