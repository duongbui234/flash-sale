# ADR-030: CI/CD Pipeline (GitHub Actions)

**Date:** 2026-06-05
**Status:** Accepted / Implemented (CI); deploy deferred
**Phase:** 17

## Context

Phase 17 cần CI tự động: lint, test, build, security scan, container publish. Deploy automation cần quyết định: implement ngay hay defer. Chưa có k8s cluster hay KUBECONFIG secret.

## Options

**A. Full CI/CD ngay bao gồm deploy:** Implement pipeline deploy lên k8s. Blocker: cluster chưa tồn tại → pipeline luôn fail → noise, không value.

**B. CI pipeline + deploy skeleton disabled (CHỌN):** Implement lint/test/build/scan/publish ngay. Deploy step là skeleton với `if: false` guard — được document, không chạy, không fail.

**C. Không có CI, chỉ local check:** Không scale, không gate on PR.

## Decision

**Option B.** CI có value ngay lập tức; deploy automation deferred đến khi có cluster.

### Workflows

#### `ci.yml` — Gate chính trên mọi PR + push

```
lint (ESLint + tsc --noEmit)
→ backend-unit (jest --coverage + coverage gate)
→ frontend-build (next build)
→ docker-build (build image, không push)
```

Steps TODO-commented (pending implementation):
- Integration tests (Section C): `jest --config jest.int.config.js --runInBand`
- E2E tests (Section D): `jest --config jest.e2e.config.js --runInBand`
- Frontend tests (Section F): `vitest run + playwright test`

CI dùng service containers (Postgres 15 + Redis 7) mirror docker-compose test setup:
```yaml
services:
  postgres:
    image: postgres:15
    env: POSTGRES_DB: flash_sale_test
  redis:
    image: redis:7
```

#### `sast.yml` — Security scan

- `pnpm audit --audit-level=high`: dependency vulnerability check
- TruffleHog: secret scanning trên git history

#### `build-push.yml` — Container publish

- Trigger: push to `main` + semver tags
- Build backend Docker image
- Push to GitHub Container Registry (GHCR): `ghcr.io/<owner>/flash-sale-backend:<sha>`

#### `deploy.yml` — Deploy skeleton (disabled)

```yaml
environment: production
if: false   # DISABLED — k8s cluster + KUBECONFIG secret chưa có
```

Skeleton document hóa intent: rolling update `kubectl set image`, health check wait, rollback on fail. Khi cluster ready: xóa `if: false`, add `KUBECONFIG` secret, done.

### Lý do `if: false` thay vì xóa file

Document intent trong code. Reviewer biết deploy automation đã được thiết kế, chỉ chờ infra. Không tạo false impression là "deploy chưa nghĩ tới".

## Trade-offs

- CI service containers (Postgres + Redis) cần `flash_sale_test` DB được tạo tự động — init script trong `postgres` service container.
- `pnpm audit` có thể false positive trên dev dependencies. Policy: fail chỉ trên `--audit-level=high` (severity HIGH+).
- TruffleHog scan toàn git history chậm cho repo lớn. Mitigate: scan only changed commits trên PR, full scan chỉ trên main push.
- GHCR image visibility: private by default, cần `packages: write` permission trong workflow token.

## Regret scenario

Nếu staging cluster bị provision → enable deploy skeleton bằng 1 line change (`if: false` → `if: github.ref == 'refs/heads/main'`). Không cần viết lại workflow logic. Reversibility: trivial.
