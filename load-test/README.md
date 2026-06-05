# Load Test Scripts

k6 load test scripts for the Flash Sale backend. These scripts cover three scenarios:

| Script | Scenario | Default VUs | p95 Threshold |
|---|---|---|---|
| `flash-sale.js` | Flash-sale purchase burst | 500 | < 500 ms |
| `normal-order.js` | Cart → checkout → payment | 300 | < 500 ms |
| `product-listing.js` | Read-heavy product + campaign listing | 1 000 | < 200 ms |

> **Important:** Local VU counts are for correctness checks and baseline profiling only.
> The headline 10 000-CCU number requires a k8s staging cluster (not yet provisioned).
> The zero-oversell invariant is independently validated by the integration test suite
> (`pnpm test:int`) — do not rely solely on load test output for correctness assertions.

---

## Prerequisites

### Install k6

**macOS**
```bash
brew install k6
```

**Linux (Debian/Ubuntu)**
```bash
sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg \
  --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69
echo "deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main" \
  | sudo tee /etc/apt/sources.list.d/k6.list
sudo apt-get update && sudo apt-get install k6
```

**Docker (no install required)**
```bash
docker run --rm -i grafana/k6 run - < load-test/flash-sale.js
```

### Test database seeding

The default env vars assume the following test fixtures exist in the DB:

| Fixture | Value |
|---|---|
| `CAMPAIGN_ID` | `dddddddd-0000-0000-0000-000000000001` |
| `SKU_ID` (flash-sale) | `cccccccc-0000-0000-0000-000000000002` |
| `NORMAL_SKU_ID` (catalogue) | `aaaaaaaa-0000-0000-0000-000000000001` |
| Buyer account | `buyer@test.com` / `Test1234!` |

Run `pnpm seed` from `backend/` to seed the local dev database before running scripts locally.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `BASE_URL` | `http://localhost:8000/api/v1` | API base URL. Override for staging. |
| `VUS` | `500` (flash-sale / normal) / `1000` (listing) | Number of virtual users. |
| `DURATION` | `1m` | Hold duration at peak VUs (ramping stages add ~30 s). |
| `CAMPAIGN_ID` | `dddddddd-...` | UUID of the flash-sale campaign under test. |
| `SKU_ID` | `cccccccc-...` | UUID of the ProductSku inside that campaign. |
| `NORMAL_SKU_ID` | `aaaaaaaa-...` | UUID of a catalogue SKU for normal-order flow. |
| `BUYER_EMAIL` | `buyer@test.com` | Credentials for the test buyer account. |
| `BUYER_PASSWORD` | `Test1234!` | Password for the test buyer account. |

---

## Running the Scripts

All commands are run from the **repo root** (`/path/to/flash-sale`).

### Flash-sale purchase burst (zero-oversell test)
```bash
BASE_URL=http://localhost:8000/api/v1 \
  VUS=500 \
  DURATION=1m \
  k6 run load-test/flash-sale.js
```

With a specific campaign (e.g. after seeding a fresh one):
```bash
BASE_URL=http://localhost:8000/api/v1 \
  CAMPAIGN_ID=<uuid> \
  SKU_ID=<uuid> \
  VUS=500 \
  k6 run load-test/flash-sale.js
```

### Normal checkout flow
```bash
BASE_URL=http://localhost:8000/api/v1 \
  VUS=300 \
  DURATION=1m \
  k6 run load-test/normal-order.js
```

### Read-heavy product listing
```bash
BASE_URL=http://localhost:8000/api/v1 \
  VUS=1000 \
  DURATION=2m \
  k6 run load-test/product-listing.js
```

### k8s staging (headline numbers — cluster required)
```bash
BASE_URL=https://api.staging.flash-sale.internal/api/v1 \
  VUS=10000 \
  DURATION=5m \
  CAMPAIGN_ID=<real-campaign-uuid> \
  SKU_ID=<real-sku-uuid> \
  k6 run load-test/flash-sale.js
```

### Output to JSON for CI archiving
```bash
k6 run --out json=results/flash-sale-$(date +%Y%m%d-%H%M).json \
  load-test/flash-sale.js
```

---

## Interpreting k6 Output

k6 prints a summary table after the run. Key metrics:

| Metric | What it means |
|---|---|
| `http_req_duration` | End-to-end HTTP request time (p50/p95/p99) |
| `http_req_failed` | Rate of requests that failed (network error or status ≥ 400 *not* marked as expected) |
| `http_reqs` | Total request count and rate (req/s) |
| `oversell_errors` (flash-sale only) | Must be 0 — any non-zero value is a bug |
| `checks` | Percentage of inline `check()` assertions that passed |

### Reading p50 / p95 / p99

- **p50**: half of requests completed within this time — the "median" experience.
- **p95**: 95% of requests completed within this time — the SLA target here.
- **p99**: tail latency — a sudden spike here often points to GC pauses, lock contention, or a slow DB query.

If `http_req_duration{p(95)}` exceeds the threshold, the run exits with code 1 (threshold failure).

### Common failure patterns

| Symptom | Likely cause |
|---|---|
| `http_req_failed rate > 5%` | DB connection pool exhausted, Redis timeout, or 5xx from NestJS |
| `oversell_errors count > 0` | Race condition in Lua stock-decrement script — file a bug immediately |
| `p95 > 500 ms` (flash-sale) | Missing Redis pipeline, slow Prisma tx, or inadequate connection pool |
| `p95 > 200 ms` (listing) | ProductView cache miss — check Redis TTL / invalidation |
| Login fails in `setup()` | Test DB not seeded, wrong `BUYER_EMAIL`/`BUYER_PASSWORD`, or server not running |

---

## Baseline Results

Fill in after the first local run:

### flash-sale.js (VUS=500, DURATION=1m, local)

| Metric | Value |
|---|---|
| p50 | — |
| p95 | — |
| p99 | — |
| http_reqs/s | — |
| oversell_errors | — |
| Date | — |

### normal-order.js (VUS=300, DURATION=1m, local)

| Metric | Value |
|---|---|
| p50 | — |
| p95 | — |
| p99 | — |
| http_reqs/s | — |
| Date | — |

### product-listing.js (VUS=1000, DURATION=2m, local)

| Metric | Value |
|---|---|
| p50 | — |
| p95 | — |
| p99 | — |
| http_reqs/s | — |
| Date | — |

---

## Endpoint Reference

Confirmed from backend controllers (as of this writing):

| Operation | Method | Path |
|---|---|---|
| Login | POST | `/auth/login` |
| Add to cart | POST | `/cart/items` |
| Checkout | POST | `/checkout` |
| Create payment | POST | `/payments` |
| Flash-sale purchase | POST | `/flash-sale/campaigns/:id/purchase` |
| List campaigns | GET | `/flash-sale/campaigns` |
| Campaign detail | GET | `/flash-sale/campaigns/:idOrSlug` |
| List products | GET | `/products` |
| Product detail | GET | `/products/:idOrSlug` |

All endpoints are under the `BASE_URL` prefix (default `/api/v1`).
