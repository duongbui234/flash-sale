# Phase 11 — Test Scenarios Runbook

> **Companion to** [2026-05-14-phase-11-search-discovery.md](./2026-05-14-phase-11-search-discovery.md) — execute these scenarios at the end of each slice and as final acceptance.
>
> **Spec reference**: [2026-05-14-phase-11-search-discovery-design.md](../specs/2026-05-14-phase-11-search-discovery-design.md) — full details of all 14 scenarios live in section 8.2 of the spec.

---

## Test Environment Setup

### Pre-flight checklist
- [ ] Postgres running, DB seeded with ≥ 50 products across ≥ 3 categories
- [ ] Redis running
- [ ] RabbitMQ running
- [ ] Elasticsearch + Kibana running (`docker compose up -d elasticsearch kibana`)
- [ ] ES has `analysis-icu` plugin (`curl localhost:9200/_cat/plugins | grep icu`)
- [ ] Backend started: `pnpm --filter backend start:dev`
- [ ] Frontend started: `pnpm --filter frontend dev`
- [ ] Admin reindex done: `curl -X POST localhost:8000/admin/search/reindex -H 'Authorization: Bearer <ADMIN_TOKEN>' -d '{"fullBackfill":true}'`
- [ ] Wait 30s — verify `curl localhost:9200/products/_count` ≈ product count in DB

### Test data preparation script

Save as `backend/scripts/phase11-seed-test-data.ts`:

```typescript
import { PrismaClient } from '../src/generated/prisma/client';

async function main() {
  const prisma = new PrismaClient();

  // Ensure at least 50 products distributed across:
  // - "Điện Thoại" (15 products: iPhone 14, 15, Samsung Galaxy, etc.)
  // - "Áo Nam" / "Áo Nữ" (20 products: Áo thun, áo polo, etc.)
  // - "Laptop" (15 products: Macbook, Dell, HP)
  // With prices ranging 100k → 50tr to test all price buckets

  console.log('Run via standard seed (existing seed:dev). This is a placeholder.');
  await prisma.$disconnect();
}

main();
```

> If existing seed already covers this, skip this step.

---

## Execution Order

| Phase | Run | When | Time |
|---|---|---|---|
| **Backend smoke** | `pnpm smoke:phase11:01..12` | After slices 1-9 in order | ~15 min total |
| **Frontend manual** | Scenarios E2E-1 .. E2E-14 | After slice 8 + 9 | ~45 min total |
| **Acceptance** | All of the above + perf | Before merge | ~1 hour |

---

## Backend Smoke Tests Runbook

Run in this order (some depend on prior state):

| Order | Script | What it verifies | Pre-condition |
|---|---|---|---|
| 1 | `01-index-bootstrap.ts` | Index + alias + vi_analyzer exist | Backend started |
| 2 | `02-bulk-backfill.ts` | ES count ≥ Postgres count | Test data seeded |
| 3 | `03-sync-event.ts` | Create product → searchable within 10s | Seller user + auth token |
| 4 | `04-search-basic.ts` | `/search?q=iphone` returns items < 500ms | Test data |
| 5 | `05-search-facets.ts` | Filter + facets return correctly | Test data with multiple categories/prices |
| 6 | `06-search-vietnamese.ts` | "Điện Thoại" + "dien thoai" same overlap > 80% | Seed has VN products |
| 7 | `07-autocomplete.ts` | `/search/suggest?q=iph` returns shape | Test data |
| 8 | `08-typo-fuzzy.ts` | "iphine" → match or did-you-mean | Test data |
| 9 | `10-rate-limit.ts` | Burst 70 → some 429 | None (single user) |
| 10 | `11-reindex-zero-downtime.ts` | Reindex during continuous reads → 0 zero-result responses | ADMIN_TOKEN |
| 11 | `09-circuit-breaker.ts` | Stop ES → degraded fallback responds | docker compose authority |
| 12 | `12-dlq-replay.ts` | Drain DLQ → reprocess | DLQ has messages (force fail one to populate) |

Master invocation:
```bash
cd backend
ADMIN_TOKEN=<...> SELLER_TOKEN=<...> pnpm smoke:phase11:all
```

---

## Frontend Manual E2E Scenarios

All 14 scenarios are detailed step-by-step in **spec section 8.2**. Quick index:

| # | Scenario | Steps | Where |
|---|---|---|---|
| E2E-1 | Search bar visibility & basic submit | 9 | [spec §8.2 E2E-1](../specs/2026-05-14-phase-11-search-discovery-design.md) |
| E2E-2 | Autocomplete dropdown (hybrid + keyboard nav) | 15 | spec §8.2 E2E-2 |
| E2E-3 | URL state synchronization | 12 | spec §8.2 E2E-3 |
| E2E-4 | Faceted search counts + filters | 11 | spec §8.2 E2E-4 |
| E2E-5 | Infinite scroll cursor pagination | 9 | spec §8.2 E2E-5 |
| E2E-6 | Vietnamese diacritics-insensitive | 6 | spec §8.2 E2E-6 |
| E2E-7 | Did-you-mean typo fuzzy | 7 | spec §8.2 E2E-7 |
| E2E-8 | Highlight matched terms | 4 | spec §8.2 E2E-8 |
| E2E-9 | Empty state & popular searches | 8 | spec §8.2 E2E-9 |
| E2E-10 | Degraded mode (ES down) | 11 | spec §8.2 E2E-10 |
| E2E-11 | Popular searches homepage widget | 5 | spec §8.2 E2E-11 |
| E2E-12 | Real product create → search visibility | 11 | spec §8.2 E2E-12 |
| E2E-13 | Mobile responsive (iPhone 14 viewport) | 10 | spec §8.2 E2E-13 |
| E2E-14 | Rate limit triggered (DevTools script) | 5 | spec §8.2 E2E-14 |

### Execution tracking template

For each scenario, fill this template as you go:

```markdown
## E2E-N: <name>
- [ ] Step 1 ✅ / ❌ <notes if failed>
- [ ] Step 2 ✅ / ❌
- ...
Verdict: PASS / FAIL — <root cause if fail>
```

---

## Performance Acceptance

Run k6 (or autocannon) load tests against `/search`:

```bash
# Install k6 if missing: brew install k6
k6 run --vus 50 --duration 60s scripts/perf/phase11-search-load.js
```

Sample `scripts/perf/phase11-search-load.js`:

```javascript
import http from 'k6/http';
import { check } from 'k6';

export default function () {
  const queries = ['iphone', 'samsung', 'áo thun', 'laptop dell', 'tai nghe'];
  const q = queries[Math.floor(Math.random() * queries.length)];
  const res = http.get(`http://localhost:8000/search?q=${encodeURIComponent(q)}`);
  check(res, {
    'status 200': (r) => r.status === 200,
    'latency < 500ms': (r) => r.timings.duration < 500,
  });
}
```

Acceptance:
- P50 latency < 100ms
- P99 latency < 500ms
- 0% errors
- RPS > 100 with 50 VUs

---

## Final Acceptance Checklist (before requesting code review / merge)

- [ ] All 12 backend smoke tests PASS
- [ ] All 14 frontend E2E scenarios PASS
- [ ] `cd backend && pnpm exec tsc --noEmit` clean
- [ ] `cd frontend && pnpm exec tsc --noEmit` clean
- [ ] k6 performance acceptance met
- [ ] DLQ size = 0 after smoke run
- [ ] Cache hit ratio > 50% on repeated queries (`curl localhost:8000/metrics | grep search_cache_hit_total`)
- [ ] Kibana accessible, can run DevTools queries on `products` index
- [ ] Container `fs-elasticsearch` healthy (`docker ps`)
- [ ] No errors in backend logs over 5-min idle: `pm2 logs` or `docker compose logs backend`
- [ ] `.agents/task-v2.md` Phase 11 checkboxes ticked
- [ ] Append entry to `.agents/progress-log.md` via `/log-progress`

---

## Bug Tracking Template

If any scenario fails, capture:

```markdown
### Bug: <one-line summary>
- **Scenario**: E2E-N step M
- **Expected**: ...
- **Actual**: ...
- **Repro**: <minimal steps>
- **Error logs**: ```
   <relevant lines from backend/frontend console>
   ```
- **Severity**: P0 (blocks merge) / P1 (fix before next phase) / P2 (nice-to-have)
- **Owner**: <self>
- **Linked PR/commit**: <if fixed>
```
