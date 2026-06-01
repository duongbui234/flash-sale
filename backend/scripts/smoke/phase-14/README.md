# Phase 14 Smoke Tests

13 smoke scripts verifying Feature Flag system behavior. Standalone TS, exit 0 = PASS / 1 = FAIL.

## Categories

| # | Type | Requires | What it tests |
|---|---|---|---|
| 01 | HTTP | backend + ADMIN_TOKEN | Create / GET / DELETE round-trip |
| 02 | Pure | — | 50% rollout produces ~50% (±5%) distribution over 10K users |
| 03 | Pure | — | SHA256 hash deterministic, in [0,100), discriminates inputs |
| 04 | Pure | — | `allowedUserIds` bypasses rollout % |
| 05 | Pure | — | `allowedRoles` bypasses rollout % |
| 06 | Redis | Redis :6379 | Pub/Sub broadcast lag < 200ms |
| 07 | HTTP | backend + ADMIN_TOKEN | Optimistic lock: stale version → 409 Conflict |
| 08 | Manual | running backend + stop Redis | L1 fallback when Redis down |
| 09 | Manual | running backend + stop PG | Fail-closed when PG down (skip — operational) |
| 10 | HTTP+DB | backend + ADMIN_TOKEN | Audit trail captures created/updated/deleted |
| 11 | Manual | sample decorated endpoint | @FeatureFlag → 404 not 403 (skip — operational) |
| 12 | HTTP | backend + ADMIN_TOKEN + USER_TOKEN + CAMPAIGN_ID | Kill switch off → /flash-sale/order returns 503 |
| 13 | HTTP | backend (anonymous) | Bootstrap returns only `clientVisible=true` flags |

## Setup

```bash
# 1. Boot infra
docker compose up -d postgres redis pgbouncer

# 2. Apply migrations + seed defaults
cd backend
pnpm prisma migrate deploy
pnpm start:prod   # boot triggers default flag seed in OnModuleInit

# 3. Get an ADMIN token
export ADMIN_TOKEN=$(curl -s -X POST http://localhost:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@flashsale.com","password":"<admin-password>"}' \
  | jq -r .data.accessToken)
```

## Run individual

```bash
# Pure (no setup needed beyond `pnpm install`)
pnpm tsx scripts/smoke/phase-14/02-percentage-rollout.ts
pnpm tsx scripts/smoke/phase-14/03-deterministic-hash.ts
pnpm tsx scripts/smoke/phase-14/04-allowlist-userid.ts
pnpm tsx scripts/smoke/phase-14/05-allowlist-role.ts

# Pub/Sub (Redis only)
pnpm tsx scripts/smoke/phase-14/06-cache-pubsub-invalidation.ts

# HTTP (needs ADMIN_TOKEN + running backend on :8000)
pnpm tsx scripts/smoke/phase-14/01-create-and-eval-flag.ts
pnpm tsx scripts/smoke/phase-14/07-optimistic-lock-conflict.ts
pnpm tsx scripts/smoke/phase-14/10-audit-log-trail.ts
pnpm tsx scripts/smoke/phase-14/13-bootstrap-endpoint.ts

# Integration (needs CAMPAIGN_ID env)
export CAMPAIGN_ID="<real-campaign-uuid>"
pnpm tsx scripts/smoke/phase-14/12-killswitch-integration.ts
```

## Run all (script)

```bash
for f in scripts/smoke/phase-14/0[1-9]*.ts scripts/smoke/phase-14/1[0-9]*.ts; do
  echo "=== $f ==="
  pnpm tsx "$f"
done
```

## Notes

- Smoke 08, 09, 11 are operational (require stopping containers / adding decorated endpoint). They print SKIP and exit 0; perform manual verification per their header comments.
- Smoke 12 modifies `flash_sale_kill_switch` flag state temporarily — script restores after. If interrupted mid-run, check flag state manually.
- All HTTP smokes use unique flag names with `Date.now()` suffix to avoid collisions on re-run.
