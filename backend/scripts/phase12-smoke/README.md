# Phase 12 Smoke Tests

Verifies voucher system end-to-end.

## Prerequisites

1. Backend running (`pnpm --filter backend dev`)
2. Postgres up + migrations applied
3. Seed shops + users (project seed)
4. Run seed: `pnpm --filter backend exec tsx scripts/phase12-smoke/01-seed-vouchers.ts`

## Running

Individual:
```bash
pnpm --filter backend exec tsx scripts/phase12-smoke/00-discount-calculator.ts
```

All:
```bash
pnpm --filter backend exec tsx scripts/phase12-smoke/run-all.ts
```

## Scripts

| # | What | Backend required? |
|---|---|---|
| 00 | DiscountCalculator pure math | No |
| 01 | Seed 5 platform + 5 shop + 2 shipping vouchers | DB only |
| 02 | Claim voucher (auth required) | Yes |
| 03 | Preview discount stacking | Yes |
| 04 | Full checkout with voucher → verify DB | Yes |
| 05 | 50-user concurrency on limit-10 flash voucher | Yes |
| 06 | Expired voucher claim → 410 | Yes (DB) |
| 07 | Full refund releases voucher | Yes |
| 08 | 4-slot stacking | Yes (needs 2 shops in cart) |
| 09 | Hamilton sum invariant (pure) | No |
| 10 | Seller cannot create platform voucher | Yes |

## Env vars

- `API_BASE_URL` (default `http://localhost:8000/api/v1`)
- `SMOKE_USER_EMAIL` / `SMOKE_USER_PASSWORD`
- `SMOKE_SELLER_EMAIL` / `SMOKE_SELLER_PASSWORD`
- `SMOKE_ADMIN_EMAIL` / `SMOKE_ADMIN_PASSWORD`

Defaults assume project seed creates `user@flash.local`, `seller@flash.local`, `admin@flash.local` all with password `Password@123`.
