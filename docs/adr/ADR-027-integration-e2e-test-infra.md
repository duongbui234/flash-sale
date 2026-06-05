# ADR-027: Integration/E2E Test Infrastructure

**Date:** 2026-06-05
**Status:** Accepted; implementation pending (Sections C/D)
**Phase:** 17

## Context

Phase 17 cần integration tests (service + real DB/Redis) và E2E tests (HTTP request → real stack). Cần quyết định infra: dùng ephemeral containers (Testcontainers) hay docker-compose sẵn có.

## Options

**A. Testcontainers (ephemeral Postgres + Redis mỗi test run):** Isolation cao nhất — mỗi run có fresh container riêng. Overhead: khởi động container mỗi lần (~5-15s), phụ thuộc Docker daemon, thêm heavy dev dependency.

**B. Docker-compose sẵn có + dedicated test DB/Redis (CHỌN):** Dùng Postgres service đang chạy với `flash_sale_test` database riêng + Redis logical DB index 1. Schema reset + deterministic seed trước mỗi run. Match pattern smoke-test đã có từ các phase trước.

**C. In-memory SQLite + mock Redis:** Nhanh nhất nhưng không test được Postgres-specific behavior (JSONB, advisory locks, `FOR UPDATE SKIP LOCKED`). Không phù hợp với flash sale concurrency logic.

## Decision

**Option B.** Không thêm heavy dependency mới, tận dụng docker-compose đã có, phù hợp pattern smoke-test project.

### Cấu hình chi tiết

- **Test database:** `flash_sale_test` (Postgres DB riêng, không đụng `flash_sale` dev DB)
- **Test Redis:** logical DB index 1 (`REDIS_DB=1` env var); `redis.service.ts` phải honor `REDIS_DB` để isolation hoạt động — follow-up trong Section C
- **Schema lifecycle:** `beforeAll` reset schema (drop + re-migrate), seed deterministic fixtures; `afterAll` cleanup
- **Parallelism:** `--runInBand` cho integration/E2E (sequential) vì tests share DB state; unit tests vẫn parallel
- **E2E transport:** Supertest in-process (`Test.createTestingModule` → `app.getHttpServer()`) — không cần network port, fast, reliable

### Pattern seed

```
beforeAll: resetSchema() → runMigrations() → seedFixtures()
afterEach: (optional) truncate tables nếu test mutation
afterAll: closeConnections()
```

### Isolation trade-off

Không hoàn toàn isolated như Testcontainers — nếu test fail mid-run, DB có thể ở trạng thái dirty cho run tiếp theo. Mitigate: `beforeAll` luôn reset, không depend vào state từ run trước.

## Trade-offs

- Developer phải chạy docker-compose trước khi chạy integration/E2E tests. Không thể chạy trên machine không có Docker.
- Test run time chậm hơn unit tests vì I/O thực. Acceptable cho CI (chạy sau unit tests trong pipeline).
- `redis.service.ts` cần patch để honor `REDIS_DB` env — nếu quên, Redis index 0 (dev) bị polluted bởi test data.

## Regret scenario

Nếu CI environment không dễ chạy docker-compose (e.g., restrictive runner) → migrate sang Testcontainers. Reversibility: medium — cần refactor setup/teardown helpers nhưng test logic không thay đổi.
