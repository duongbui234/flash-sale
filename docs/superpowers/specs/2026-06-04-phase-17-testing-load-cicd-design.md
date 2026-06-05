# Phase 17 — Testing & Load Test & CI/CD (Design Spec)

> **Status:** Brainstorm chốt (2026-06-04). Implementation plan tách riêng sau (writing-plans).
> **Stage:** 2 — Production Hardening (section cuối trước Stage 3 Microservices).
> **Dependencies:** Phase 0–16 (toàn bộ core features DONE). Phase 14 (Dockerfile backend + sast.yml.disabled), Phase 15 (observability — không block), Phase 16 (sast skeleton chờ enable).
> **Stack:** Backend — NestJS 11, Jest 30 + ts-jest, Supertest 7, jest-mock-extended (mới), k6 (mới, binary). Frontend — Next.js 16, React 19, Vitest + React Testing Library (mới), Playwright (mới). CI — GitHub Actions.
> **Patterns:** Test Pyramid, Arrange-Act-Assert, Test Isolation, Deterministic Fixtures, typed mocks.
> **User instruction:** DO NOT commit spec/impl files — user review accumulated diff và commit thủ công (project norm mọi phase).

---

## 0. Mục tiêu

Cuối Phase 17 hệ thống có **lưới an toàn tự động đầy đủ** trước khi deploy production: unit + integration + E2E (backend), unit + E2E (frontend), load test, và CI pipeline gate mọi thứ.

7 section (đặt nhãn A–G theo convention Phase 14/15/16):

| Sec | Deliverable |
|---|---|
| **A** | Test config foundation: ESLint test-glob override + Jest `coverageThreshold` + `collectCoverageFrom` tuning + `.env.test` tách riêng |
| **B** | Backend **Unit tests** (Jest + typed mocks): services, `money.ts`, 5 guards |
| **C** | Backend **Integration tests** (docker-compose PG+Redis thật): order lifecycle, **flash-sale zero-oversell** |
| **D** | Backend **E2E tests** (Supertest in-process + DB thật): 5 critical flows |
| **E** | **Load test (k6)**: flash-sale / normal order / listing + baseline P50·P95·P99 + zero-oversell assertion |
| **F** | **Frontend testing**: Vitest + RTL (component/hook) + Playwright (E2E) + multi-stage Dockerfile |
| **G** | **CI/CD** (GitHub Actions): lint→test→build→SAST→build/push image; deploy k8s = skeleton/manual-gate |

### Metric mục tiêu

| Metric | Target | Lý do |
|--------|--------|-------|
| Backend unit coverage (business logic) | **≥ 80%** | Logic nghiệp vụ đúng |
| Coverage `payment/` · `order/` · `common/guards/` | **100%** | Zero tolerance tiền + bảo mật |
| Integration pass rate | 100% | DB + Redis hoạt động đúng cùng nhau |
| E2E critical flows | **5 flows** | Toàn bộ user journey |
| Frontend component coverage (critical) | ≥ 70% | Cart/checkout/countdown/voucher đúng |
| Load: flash-sale concurrency | **Zero oversell** (sold == stock) | Yêu cầu nghiệp vụ cứng — verify được local |
| Load baseline | P95 < 500ms @ scale local | UX chấp nhận được (số tham chiếu, không phải 10k thật) |
| CI pipeline | < 15 phút | Feedback loop nhanh |

### Out of scope (defer)

- **Full 10k-CCU load run** → cần k8s staging cluster (chưa provision). Phase 17 chỉ chạy scaled-local; script sẵn sàng 10k.
- **Deploy automation thật** (kubectl apply staging→prod) → skeleton/manual-gate. Cần cluster + secrets.
- **Contract testing (Pact)** → Phase 18 (extract IAM service).
- **Mutation testing, visual regression testing** → post-launch.
- **Frontend coverage gate cứng** → có coverage report nhưng không fail CI (FE thay đổi nhanh).

---

## 1. Decisions chốt

| # | Vấn đề | Choice | Rationale |
|---|---|---|---|
| 1 | Đóng gói | **1 phase nguyên khối** (7 section A–G) | User chọn; cohesion "testing & release readiness" |
| 2 | Norm "no jest" | **Override CHO PHASE NÀY** qua ESLint test-glob | Phase 17 mục đích chính là test; memory "no jest" là default-off không hard-block, user yêu cầu rõ |
| 3 | ESLint no-unsafe flood | **Override theo glob** `**/*.spec.ts` (disable `no-unsafe-*` family) | Cách chính thức typescript-eslint; production code vẫn strict |
| 4 | Backend coverage | **Literal ≥80% / 100% payment·order·guards**, gate bằng `coverageThreshold` | User chọn; số đo CI cứng |
| 5 | Integration/E2E infra | **Reuse docker-compose** (test DB + test Redis), reset+seed | Khớp pattern smoke test; không thêm dep nặng (vs Testcontainers) |
| 6 | E2E model | **Supertest in-process + DB/Redis thật** | Chuẩn NestJS, nhanh, không juggling port |
| 7 | Load 10k | **Scaled-local + script 10k-ready**, zero-oversell + baseline | 10k local bất khả thi (máy = bottleneck); full run defer staging |
| 8 | CI/CD | **CI + build/push image**, deploy skeleton | Chưa có cluster; build/test/scan khả thi ngay |
| 9 | Frontend | **Vitest + RTL + Playwright + Dockerfile** | Greenfield; Next.js khuyến nghị Vitest (không jest) + Playwright |
| 10 | Typed mocks | **jest-mock-extended** cho service deps | Mock đầy đủ kiểu → giảm `any` ngay cả khi rule on; sạch hơn |

---

## 2. Trạng thái hiện tại (scaffolded vs greenfield)

**Đã có sẵn (giảm việc):**
- `backend/package.json` → block `jest` config đầy đủ (ts-jest, path mappings `@modules/@common/@core`, `collectCoverageFrom: **/*.(t|j)s`, `coverageDirectory ../coverage`, `testRegex .*\.spec\.ts$`). **Thiếu `coverageThreshold`.**
- `backend/test/` → `jest-e2e.json` + `app.e2e-spec.ts` (scaffold mặc định Nest).
- `backend/eslint.config.mjs` → flat config, `recommendedTypeChecked` (no-unsafe-* = error trừ `no-unsafe-argument`=warn, `no-explicit-any`=off). **Chưa có test override.**
- **5 `.spec.ts` hiện hữu** pass sạch (pure functions): `flash_purchase.spec.ts`, `momo.signer/.provider.spec.ts`, `momo-webhook.controller.spec.ts`, `payment-provider.registry.spec.ts` → giữ nguyên, dùng làm tham chiếu pattern.
- Dockerfile backend (multi-stage) từ Phase 14.
- `.github/workflows/sast.yml.disabled` (Phase 16) chờ rename enable.
- `backend/scripts/smoke/phase-13..16/` — ~50+ smoke scripts (tsx) → giữ làm regression bổ sung, KHÔNG thay thế bằng jest.

**Greenfield 100%:**
- k6 (chưa cài), load-test scripts.
- Frontend test infra (Vitest/Playwright), frontend Dockerfile.
- CI pipeline chính (`ci.yml`, `build-push.yml`).
- `.env.test` (task-v2 line 52: tách `.env.development/.env.test/.env.production` → Phase 17).

---

## 3. Section A — Test config foundation

**A1. ESLint test-glob override** — append vào cuối `backend/eslint.config.mjs`:

```js
  {
    files: ['**/*.spec.ts', '**/*.e2e-spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
```

Production code không đổi độ strict. → diệt toàn bộ lỗi kiểu Phase 10.

**A2. Jest `coverageThreshold` + `collectCoverageFrom`** trong `package.json` jest block:

```jsonc
"collectCoverageFrom": [
  "**/*.(t|j)s",
  "!**/*.module.ts", "!**/*.dto.ts", "!**/*.entity.ts",
  "!**/main.ts", "!**/*.spec.ts", "!**/index.ts",
  "!**/prisma/**", "!**/node_modules/**"
],
"coverageThreshold": {
  "global": { "branches": 80, "functions": 80, "lines": 80, "statements": 80 },
  "./src/modules/payment/": { "branches": 100, "functions": 100, "lines": 100, "statements": 100 },
  "./src/modules/order/":   { "branches": 100, "functions": 100, "lines": 100, "statements": 100 },
  "./src/common/guards/":   { "branches": 100, "functions": 100, "lines": 100, "statements": 100 }
}
```

> **Rủi ro đã biết:** 100% branch trên `payment/`+`order/` rất khắt khe. Mitigate: loại file non-logic qua `collectCoverageFrom` (module/dto/entity), và nếu một nhánh thực sự unreachable thì dùng `/* istanbul ignore next */` có comment lý do (không lạm dụng).

**A3. Test scripts** thêm vào `package.json`:
```
test:unit, test:unit:cov, test:int, test:e2e, test:ci (cov + --ci + junit reporter)
```

**A4. `.env.test`** — tách env: `.env.development` / `.env.test` / `.env.production`. `.env.test` trỏ test DB (`flash_sale_test`) + Redis test (DB index riêng). Wire qua `NODE_ENV=test` + `dotenv`/Nest ConfigModule envFilePath. Cập nhật `.gitignore` (chỉ track `.env.test.example`).

**Verify A:** `pnpm lint` sạch trên cả test files; `jest --coverage` chạy được (chưa cần đạt threshold).

---

## 4. Section B — Backend Unit Tests (Jest + typed mocks)

**Pattern:** AAA, deterministic, mock dependency bằng `jest-mock-extended` (`mock<T>()`/`DeepMockProxy<T>`) để mock có kiểu đầy đủ.

**Phạm vi & coverage (theo bảng impl_phase17 §17.2.5):**

| Target | Coverage | Nội dung test |
|---|---|---|
| `shared/value-objects/money.ts` | 100% | Pure: cộng/trừ/nhân, rounding, currency mismatch throw, **không float op** (tie vào verify-decimal) |
| `common/guards/jwt-auth.guard.ts` | 100% | Token hợp lệ/hết hạn/blocklist |
| `common/guards/roles.guard.ts` | 100% | Role match/mismatch, public route |
| `modules/authz/guards/policies.guard.ts` | 100% | RequirePermissions allow/deny, __ALL__ inherit |
| `modules/authz/guards/ownership.guard.ts` | 100% | Owner vs non-owner resource |
| `common/guards/rate-limit.guard.ts` | 100% | Trong/vượt ngưỡng |
| `modules/payment/**` (services) | 100% | Idempotency 3-layer, provider registry, signer (đã có spec) |
| `modules/order/**` (services) | 100% | State machine, oversell guard logic, $transaction path |
| `auth/`, `flash-sale/`, `product/`, `cart/`, `voucher/`, `user/` | 100/95/90/90/90/85% | Theo bảng |

**Add dep:** `jest-mock-extended` (devDependency).

**Verify B:** `pnpm test:unit:cov` đạt threshold global + per-path; lint sạch.

---

## 5. Section C — Backend Integration Tests (docker-compose)

**Infra:** dùng PG + Redis container **đang chạy trong docker-compose**, nhưng:
- DB riêng `flash_sale_test` (cùng instance), Redis **DB index riêng** (vd `db 1`) — không đụng dev data.
- `globalSetup`: `prisma migrate reset --force` (hoặc `db push`) + seed deterministic fixture trên test DB.
- `globalTeardown`/`beforeEach`: truncate hoặc reset transaction để isolation.
- Chạy `--runInBand` (serial) tránh contention DB.

**Test trọng tâm:**
1. **Order service integration** — tạo order qua `$transaction` thật, verify state + tồn kho + outbox event ghi đúng.
2. **Flash-sale race condition (zero-oversell)** — seed stock = N, bắn **M > N** purchase đồng thời (Promise.all) qua service thật + Redis Lua `flash_purchase` thật → assert: đúng N thành công, M−N bị từ chối, **stock cuối == 0, không âm**. Đây là invariant nghiệp vụ cốt lõi.
3. Cart merge / voucher apply (nếu trong coverage ambition).

**Config:** `jest-integration.json` (testRegex `.*\.int-spec\.ts$`, globalSetup/Teardown trỏ test DB).

**Verify C:** integration suite pass 100% với docker-compose up; zero-oversell test PASS lặp lại deterministic.

---

## 6. Section D — Backend E2E Tests (Supertest in-process)

**Model:** `Test.createTestingModule({ imports: [AppModule] })` → `app.init()` → `request(app.getHttpServer())`. App connect **test PG + Redis thật** (không mock). Reset schema + seed trước mỗi suite. `--runInBand`.

**5 critical flows:**
1. **Buyer happy path** — Register → Login → Browse/Search → Add to Cart → Checkout → Pay (mock provider) → Order received.
2. **Seller lifecycle** — Apply seller → Admin approve → Create Product → nhận Order → Ship.
3. **Flash Sale flow** — Pre-warm campaign → Join virtual queue → Checkout trong slot → Pay.
4. **Auth/session flow** — Login → access protected → refresh token → logout → blocklist chặn token cũ (+ CSRF từ Phase 16).
5. **Voucher/discount flow** — Apply voucher hợp lệ/hết hạn/sai điều kiện → giá đúng (Money chính xác).

**Verify D:** 5 flows pass; chạy được qua `pnpm test:e2e` với docker-compose.

---

## 7. Section E — Load Test (k6)

**Cài đặt:** k6 binary (doc hướng dẫn install macOS/Linux; KHÔNG là npm dep). Scripts trong `load-test/` (root) — `flash-sale.js`, `normal-order.js`, `product-listing.js`, `lib/` (auth helper, Idempotency-Key generator).

**Scenarios (parameterized qua env `VUS`/`STAGES`, headline = 10k):**
| Script | Headline target | Chạy local | Assertion |
|---|---|---|---|
| flash-sale | 10k VU virtual queue → checkout | ~500–1000 VU | **Zero oversell** (post-run check sold == stock qua API/DB) + queue fairness |
| normal-order | 1k concurrent checkout | ~300–500 VU | Error rate < 1%, baseline P50/P95/P99 |
| product-listing | 5k concurrent reads | ~1000 VU | Cache hit, P95 < 200ms |

**k6 thresholds block** (fail run nếu vi phạm): `http_req_duration p(95)<500`, `http_req_failed rate<0.01`, custom check `oversell == 0`.

**Tất cả request checkout mang `Idempotency-Key` header** (khớp load-test skill + Phase 8 idempotency).

**Doc rõ:** số P95/throughput local là **tham chiếu correctness**, không phải capacity thật; full 10k-CCU cần k8s staging (defer). Invariant verify được ngay = **zero oversell dưới concurrency cao**.

**Verify E:** 3 script chạy local pass thresholds ở scale local; zero-oversell check PASS.

---

## 8. Section F — Frontend Testing (Vitest + Playwright + Dockerfile)

> Frontend = workspace riêng (`frontend/`), ESLint riêng → norm "no jest" backend KHÔNG áp. Dùng Vitest (không jest).

**F1. Vitest + RTL (component/hook unit):**
- Add dev deps: `vitest`, `@vitejs/plugin-react`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom` (hoặc happy-dom). Lưu ý tương thích **React 19 + Next.js 16** (chọn version Vitest mới nhất hỗ trợ).
- `vitest.config.ts` (jsdom env, setup file, alias khớp tsconfig paths, coverage v8).
- Test: component critical — Cart, Checkout form, **Countdown timer** (flash sale), Voucher form (validation), + custom hooks (TanStack Query hooks, form resolvers). Coverage target ≥70% critical (report-only, không gate cứng).

**F2. Playwright (E2E browser):**
- `@playwright/test` + `playwright.config.ts` (baseURL dev server, webServer auto-start `next build && next start` hoặc `next dev`).
- Tận dụng **Playwright MCP** sẵn có khi viết/debug spec.
- E2E flows từ browser (hit backend thật qua docker-compose): Buyer checkout flow, Flash-sale join-queue→checkout. Tối thiểu 2–3 flow trùng critical journey BE.

**F3. Frontend multi-stage Dockerfile** — Next.js 16 `output: 'standalone'`, stage deps→build→runtime, non-root, tini PID 1 (khớp pattern backend Phase 14).

**F4. Frontend scripts:** `test` (vitest), `test:cov`, `test:e2e` (playwright).

**Verify F:** `pnpm --filter frontend test` pass; `playwright test` pass ≥2 flows; `docker build frontend` thành công.

---

## 9. Section G — CI/CD (GitHub Actions)

**Workflows trong `.github/workflows/`:**

**G1. `ci.yml` (trigger: PR + push)** — jobs:
1. `lint` — backend `pnpm lint` + frontend `pnpm lint` + prettier check.
2. `backend-test` — service containers `postgres` + `redis` (mirror docker-compose test) → `pnpm test:unit:cov` (gate coverageThreshold) → `pnpm test:int` → `pnpm test:e2e`.
3. `frontend-test` — `pnpm --filter frontend test` (Vitest) + build.
4. `build` — `docker build` backend + frontend (verify build, không push trên PR).
5. (optional) `playwright-e2e` — dựng app + chạy Playwright (có thể tách workflow nếu vượt budget 15').

**G2. Enable `sast.yml`** — rename `sast.yml.disabled` → `sast.yml` (Phase 16 skeleton: pnpm audit high + TruffleHog secret scan).

**G3. `build-push.yml` (trigger: push `master` / tag)** — build & push Docker image BE+FE lên registry (GHCR), tag = sha + semver.

**G4. Deploy job = SKELETON/manual-gate** — `environment: production` với required reviewers; step `kubectl apply -k deploy/k8s/overlays/...` **comment-out hoặc behind manual approval** + doc "enable khi cluster ready". Không chạy thật (chưa có cluster + secrets).

**Service containers (CI)** thay cho docker-compose local: GitHub Actions `services: { postgres, redis }`, env trỏ tới chúng (tương đương `.env.test`).

**Verify G:** workflow YAML valid (`actionlint`); coverage gate fail đúng khi dưới ngưỡng; sast.yml chạy; image build/push thành công trên branch test.

---

## 10. Test infra topology

```
docker-compose (đang chạy)
├── postgres  → DB "flash_sale" (dev) + "flash_sale_test" (test, reset+seed)
├── redis     → db0 (dev) + db1 (test)
├── rabbitmq, elasticsearch, ... (E2E/load dùng khi cần)
│
Backend tests:
  unit         → no infra (mocked, jest-mock-extended)
  integration  → test DB + test Redis (globalSetup reset+seed, --runInBand)
  e2e          → AppModule in-process + test DB/Redis (Supertest)
Load (k6)      → hit backend thật (docker-compose), scaled-local
Frontend:
  vitest       → jsdom, no infra
  playwright   → browser → frontend dev/build → backend thật

CI: docker-compose thay bằng GitHub Actions `services:` (postgres+redis)
```

---

## 11. Determinism, isolation & chống flaky

1. **Seed cố định** — không `Math.random()`/`Date.now()` trong test (fixed clock / faker với seed). Khớp ràng buộc môi trường (Date.now/Math.random bị cấm ở một số nơi).
2. **Isolation** — integration/E2E reset DB + seed per suite; unique data per test; Redis test db index riêng.
3. **Serial cho infra test** — `--runInBand` (integration/E2E) tránh DB contention.
4. **Idempotent** — chạy 100 lần cùng kết quả (đặc biệt zero-oversell test).
5. **CI parity** — env CI (service containers) khớp `.env.test` local.

---

## 12. ADRs sẽ viết (tiếp nối 014–025)

| ADR | Nội dung |
|---|---|
| **026** | Test strategy: Jest pyramid + ESLint test-glob relaxation (override norm "no jest" cho Phase 17 — ghi rõ vì sao + scope) |
| **027** | Integration/E2E qua docker-compose (không Testcontainers) — rationale + trade-off |
| **028** | Load test scaled-local + script 10k-ready; full 10k defer staging |
| **029** | Frontend testing: Vitest + Playwright (Next.js 16 / React 19) |
| **030** | CI/CD: build/push image + deploy skeleton (deploy automation defer) |

---

## 13. Risks & mitigations

| Risk | Mitigation |
|---|---|
| 100% branch coverage payment/order quá khắt khe | `collectCoverageFrom` loại non-logic; `istanbul ignore` có comment cho nhánh unreachable thật |
| Flaky integration/E2E (shared DB) | reset+seed per suite, `--runInBand`, unique data |
| k6 số local không đại diện capacity | Scope rõ là correctness; invariant thật = zero-oversell |
| Next.js 16 + React 19 + Vitest còn rất mới | Pin version tương thích; nếu vỡ → giảm FE unit scope, ưu tiên Playwright E2E |
| CI > 15' khi thêm E2E + Playwright | Tách Playwright thành workflow riêng / shard / cache pnpm store + Docker layer |
| jest-mock-extended typing tốn công | Chỉ áp cho service deps; guard/value-object test không cần |

---

## 14. Mở (open questions)

Không còn — toàn bộ ngã rẽ đã chốt ở phần Decisions (mục 1). Nếu trong implementation phát hiện Next.js 16 + Vitest incompat nghiêm trọng, sẽ quay lại điều chỉnh scope Section F (ưu tiên Playwright over Vitest unit).

---

## 15. Định nghĩa hoàn thành (Definition of Done)

- [ ] A: lint sạch trên test files; coverageThreshold cấu hình; `.env.test` tách.
- [ ] B: unit coverage đạt ≥80% global, 100% payment/order/guards.
- [ ] C: integration pass 100%; zero-oversell test deterministic PASS.
- [ ] D: 5 E2E flows pass (Supertest in-process + DB thật).
- [ ] E: 3 k6 script pass thresholds scale-local; zero-oversell check PASS; doc 10k-staging.
- [ ] F: Vitest critical components pass; ≥2 Playwright flows pass; frontend Dockerfile build.
- [ ] G: ci.yml + sast.yml + build-push.yml chạy; coverage gate hoạt động; deploy skeleton documented.
- [ ] 5 ADR (026–030) viết.
- [ ] `tsc --noEmit` sạch toàn project; smoke tests cũ không vỡ.
- [ ] progress-log.md cập nhật. NO commit (user review thủ công).
