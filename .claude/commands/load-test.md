---
description: Benchmark 1 endpoint với k6/autocannon — đo p50/p99/RPS với Idempotency-Key headers
argument-hint: <endpoint-path, vd: /api/v1/products | /api/v1/checkout>
allowed-tools: Bash, Read
---

Mục tiêu: load test 1 endpoint của backend dev (port 8000) để đo throughput + latency. Dùng k6 nếu có, fallback autocannon (npx).

Bước 1: Validate input.
- `$ARGUMENTS` phải bắt đầu bằng `/api/v1/` hoặc absolute URL `http://...`.
- Default base URL: `http://localhost:8000` nếu user chỉ truyền path.
- Default duration: 30s, default RPS target: 50.

Bước 2: Detect tool.
- `which k6` — nếu có → dùng k6 (preferred, advanced metrics).
- Fallback: `npx -y autocannon` — không cần install global.

Bước 3: Auth.
- Endpoint nào cần auth (không phải `/health`, `/auth/login`, `/api/v1/products` GET) → cần JWT token.
- Lấy token bằng `POST /api/v1/auth/login` với `user_000001@flashsale.com / Password123!` (seed user, đã verify).
- Cache token trong env var để không re-login mỗi request.

Bước 4: Build request body.
- GET endpoints: không body, chỉ query params nếu user truyền.
- POST `/api/v1/checkout`: cần body shippingAddress sample + header `Idempotency-Key`. **Dùng key MỚI mỗi virtual user** để không bị cached:
  ```
  Idempotency-Key: $(uuidgen)  # mỗi VU 1 key
  ```
- POST `/api/v1/cart/items`: body `{ skuId: <fixed-test-sku>, quantity: 1 }`.

Bước 5: Run benchmark.

Nếu **k6**:
```bash
k6 run --vus 10 --duration 30s --quiet \
  -e BASE_URL=http://localhost:8000 \
  -e TOKEN=<token> \
  /tmp/load-test-<endpoint>.js
```
Sinh script JS tạm với endpoint logic.

Nếu **autocannon**:
```bash
npx -y autocannon -c 10 -d 30 \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -m POST -b '<body-json>' \
  http://localhost:8000$ARGUMENTS
```

Bước 6: Output report.

```
Endpoint: $ARGUMENTS
Tool: k6 / autocannon
Duration: 30s, Concurrent: 10

📊 Results:
  Total requests:   1,234
  Requests/sec:     41.13
  Latency p50:      120ms
  Latency p95:      350ms
  Latency p99:      890ms
  Errors:           2 (0.16%)
  Status 2xx:       1,232
  Status 4xx:       2
  Status 5xx:       0
```

Bước 7: Cảnh báo nếu vấn đề:
- Error rate > 1% → 🔴 "Endpoint không stable, check log backend"
- p99 > 1000ms → 🟡 "Latency cao, có thể N+1 query / missing index"
- RPS < 10 → 🟡 "Throughput thấp, suspect blocking IO"
- Status 5xx > 0 → 🔴 stack trace trong backend log

Lưu ý:
- Backend phải đang chạy (`pnpm start:dev` ở port 8000). Nếu không reachable → DỪNG, báo user.
- KHÔNG load test endpoint mutation lên DB lớn (tạo orders hàng loạt) — sẽ pollute data. Nếu user run `/load-test /api/v1/checkout`, cảnh báo và yêu cầu confirm.
- Cleanup nếu sinh test data (vd tạo cart items) → optional, nhắc user.
- Tiếng Việt có dấu.
