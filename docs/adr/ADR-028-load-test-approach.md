# ADR-028: Load Test Approach (k6)

**Date:** 2026-06-05
**Status:** Accepted; implementation pending (Section E)
**Phase:** 17

## Context

Flash sale business case: 10.000 concurrent users (10k CCU) hit checkout trong cùng 1 thời điểm. Cần verify hệ thống không oversell (sold > stock) và đáp ứng latency SLA. Cần quyết định tool + execution environment.

## Options

**A. k6 full 10k VU trên máy local:** k6 scripts với `vus: 10000`. Máy laptop không đủ sức — machine trở thành bottleneck, không đo được server behavior, số liệu sai lệch.

**B. k6 scaled-local (~500-1000 VU) + defer 10k lên staging cluster (CHỌN):** Chạy đủ tải để verify logic correctness và lấy baseline; true 10k-CCU dành cho k8s staging cluster khi có.

**C. Artillery hoặc Locust:** Alternative tools. k6 được chọn vì scripting JS/TS-friendly, output Prometheus-compatible, team đã quen.

**D. Chỉ chạy unit/integration tests, không load test:** Không verify concurrency invariants. Unacceptable với flash sale.

## Decision

**Option B.** k6 parameterized để scale; local run tập trung vào correctness, không phải absolute throughput numbers.

### Thresholds

```js
thresholds: {
  'http_req_duration{scenario:checkout}': ['p(95)<500'],
  'checks{type:no-oversell}': ['rate==1.0'],   // zero oversell, count==0
}
```

### Business-critical invariant

**Zero oversell**: nếu stock = N và concurrent buyers > N thì `sold == N` (chính xác), không bao giờ `sold > N` (oversell) và không bao giờ `sold < N` (undersell khi còn stock — bỏ lỡ doanh thu). Đây là invariant cốt lõi của flash sale logic.

Verify bằng k6 custom metric: sau mỗi checkout wave, query `/admin/flash-sale/:id/stats` → assert `soldCount <= initialStock`.

### Script structure

```
Stage 1 (warmup): 0 → 200 VU / 30s
Stage 2 (sustained): 200 → 500 VU / 60s
Stage 3 (spike): 500 → 1000 VU / 10s  (correctness stress)
Stage 4 (cooldown): 1000 → 0 / 30s
```

Full 10k headline: documented trong script comment, param `VU_COUNT` envvar. Staging cluster run: `K6_VU_COUNT=10000 k6 run checkout.k6.js`.

### Deferred: true 10k-CCU run

Prerequisite: k8s staging cluster + load generator node (không thể co-locate k6 + service trên cùng machine). Timeline: sau khi ADR-017 (k8s stage 2) được provisioned.

## Trade-offs

- Local run ở 500-1000 VU không phản ánh được toàn bộ production load pattern. Correctness invariants vẫn verify được; throughput/latency ở 10k không thể đo local.
- k6 JS scripting mạnh nhưng không native TypeScript — cần build step nếu muốn `.ts` scripts.
- `p(95)<500ms` threshold tại 500 VU local ≠ `p(95)<500ms` tại 10k VU trên cluster. Threshold sau staging run có thể cần tune.

## Regret scenario

Nếu zero-oversell fail tại 500 VU → bug trong Redis SETNX / Lua script / advisory lock logic. Fix trước khi raise VU count. Load test đóng vai trò correctness gate, không chỉ performance benchmark.
