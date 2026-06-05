# Phase 17 — Testing & Load Test & CI/CD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang bị lưới an toàn tự động đầy đủ (unit + integration + E2E backend, unit + E2E frontend, load test, CI pipeline) cho hệ thống Flash Sale trước khi production.

**Architecture:** Test Pyramid. Backend Jest (unit mock bằng jest-mock-extended; integration + E2E chạy với PG/Redis thật từ docker-compose, reset+seed, `--runInBand`). Frontend Vitest+RTL (unit) + Playwright (E2E). Load test k6 scaled-local nhưng script 10k-ready, invariant chính = zero-oversell. CI GitHub Actions gate coverage; deploy k8s = skeleton/manual-gate.

**Tech Stack:** NestJS 11, Jest 30 + ts-jest, Supertest 7, jest-mock-extended, k6, Next.js 16, React 19, Vitest, React Testing Library, Playwright, GitHub Actions, Docker.

**Spec nguồn:** `docs/superpowers/specs/2026-06-04-phase-17-testing-load-cicd-design.md`

---

> ## ⚠️ QUY TẮC THỰC THI (đọc trước khi bắt đầu)
>
> 1. **KHÔNG COMMIT.** Project norm mọi phase: user review accumulated diff rồi commit thủ công. **Mỗi task kết thúc bằng bước VERIFY** (`tsc --noEmit` + `lint` + chạy test/coverage), **KHÔNG có bước git commit.** Để thay đổi trong working tree.
> 2. **Production code đã DONE (Phase 0–16).** Phần lớn task B/C/D là viết TEST cho code đã tồn tại — không phải red-green TDD cho feature mới. Nếu một test **phát hiện bug thật** trong production code → DỪNG, báo cáo, không tự ý sửa logic nghiệp vụ (chỉ sửa nếu user duyệt).
> 3. **Lệnh hiển thị dạng plain** (`pnpm ...`); RTK hook rewrite trong suốt hoặc tự prefix `rtk` theo norm.
> 4. **Exemplar pattern:** Task có code đầy đủ được đánh dấu **[EXEMPLAR]**. Các task "per-module" tham chiếu exemplar + liệt kê behaviors cụ thể cần cover + **acceptance = coverage gate** (lệnh + ngưỡng). Engineer đọc source-under-test (SUT) để viết body theo pattern.
> 5. **Verify mẫu cuối mỗi task:**
>    ```
>    cd backend && npx tsc --noEmit            # sạch
>    pnpm lint                                  # sạch (test files dùng override Section A)
>    pnpm test:unit:cov -- <path-liên-quan>     # đạt ngưỡng
>    ```

---

## File Structure

**Section A — config foundation**
- Modify: `backend/eslint.config.mjs` (append test-glob override)
- Modify: `backend/package.json` (jest `coverageThreshold`, `collectCoverageFrom`, scripts; dep `jest-mock-extended`)
- Create: `backend/.env.test`, `backend/.env.test.example`
- Modify: `backend/.gitignore`, `backend/src/config/*` (envFilePath theo NODE_ENV)

**Section B — backend unit** (test cạnh source trong `__tests__/` hoặc `*.spec.ts` cùng thư mục)
- Create: `*.spec.ts` cho `shared/value-objects/money.ts`, 6 guards, services của `payment/ order/ auth/ flash-sale/ product/ cart/ voucher/ user/`

**Section C — backend integration**
- Create: `backend/test/integration/jest-integration.json`, `backend/test/integration/setup.ts` (globalSetup/teardown), `backend/test/integration/order.int-spec.ts`, `backend/test/integration/flash-sale-oversell.int-spec.ts`

**Section D — backend E2E**
- Create: `backend/test/e2e/helpers/app.ts` (bootstrap + reset+seed), `backend/test/e2e/*.e2e-spec.ts` (5 flows). Modify `backend/test/jest-e2e.json`.

**Section E — load test**
- Create: `load-test/lib/{auth,idempotency,config}.js`, `load-test/flash-sale.js`, `load-test/normal-order.js`, `load-test/product-listing.js`, `load-test/README.md`

**Section F — frontend**
- Create: `frontend/vitest.config.ts`, `frontend/vitest.setup.ts`, `frontend/src/**/*.test.tsx`, `frontend/playwright.config.ts`, `frontend/e2e/*.spec.ts`, `frontend/Dockerfile`, `frontend/.dockerignore`
- Modify: `frontend/package.json` (scripts + dev deps), `frontend/next.config.ts` (`output: 'standalone'`)

**Section G — CI/CD**
- Create: `.github/workflows/ci.yml`, `.github/workflows/build-push.yml`
- Rename: `.github/workflows/sast.yml.disabled` → `sast.yml`

**Section H — wrap**
- Create: `docs/adr/026-*.md` … `030-*.md`
- Modify: `.agents/progress-log.md`, `.agents/task-v2.md` (tick Phase 17)

---

## Section A — Test Config Foundation

### Task 1: ESLint test-glob override

**Files:** Modify `backend/eslint.config.mjs`

- [ ] **Step 1: Append override object** as the **last** element inside `tseslint.config(...)` (after the existing rules block, before the closing `)`):

```js
  {
    files: ['**/*.spec.ts', '**/*.int-spec.ts', '**/*.e2e-spec.ts', 'test/**/*.ts'],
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

- [ ] **Step 2: Verify** existing 5 spec files still lint clean and override is active:

```
cd backend && pnpm lint
```
Expected: no errors (in particular no `no-unsafe-*` on any `*.spec.ts`).

> NO commit.

### Task 2: Jest coverageThreshold + collectCoverageFrom

**Files:** Modify `backend/package.json` (the `"jest"` block)

- [ ] **Step 1: Replace `collectCoverageFrom`** and **add `coverageThreshold`**:

```jsonc
"collectCoverageFrom": [
  "**/*.(t|j)s",
  "!**/*.module.ts",
  "!**/*.dto.ts",
  "!**/*.entity.ts",
  "!**/main.ts",
  "!**/*.spec.ts",
  "!**/*.int-spec.ts",
  "!**/index.ts",
  "!**/generated/**",
  "!**/prisma/**",
  "!**/node_modules/**"
],
"coverageThreshold": {
  "global":                  { "branches": 80, "functions": 80, "lines": 80, "statements": 80 },
  "./modules/payment/":      { "branches": 100, "functions": 100, "lines": 100, "statements": 100 },
  "./modules/order/":        { "branches": 100, "functions": 100, "lines": 100, "statements": 100 },
  "./common/guards/":        { "branches": 100, "functions": 100, "lines": 100, "statements": 100 }
}
```

> Note: paths are relative to `rootDir: "src"`. Confirm actual coverage path prefix in Step 2 output and adjust if jest reports e.g. `src/modules/...`.

- [ ] **Step 2: Verify config loads** (coverage run will FAIL thresholds now — that's expected, just confirm no config error):

```
cd backend && pnpm jest --coverage --passWithNoTests
```
Expected: runs, prints coverage table (thresholds unmet OK at this stage).

> NO commit.

### Task 3: Test scripts in package.json

**Files:** Modify `backend/package.json` (`"scripts"`)

- [ ] **Step 1: Add scripts:**

```jsonc
"test:unit":      "jest",
"test:unit:cov":  "jest --coverage",
"test:int":       "jest --config ./test/integration/jest-integration.json --runInBand",
"test:e2e":       "jest --config ./test/jest-e2e.json --runInBand",
"test:ci":        "jest --coverage --ci --reporters=default --reporters=jest-junit"
```

- [ ] **Step 2: Verify:** `cd backend && pnpm test:unit -- --passWithNoTests` runs clean.

> NO commit.

### Task 4: Install jest-mock-extended + jest-junit

**Files:** Modify `backend/package.json`

- [ ] **Step 1:** `cd backend && pnpm add -D jest-mock-extended jest-junit`
- [ ] **Step 2: Verify:** `pnpm ls jest-mock-extended jest-junit` shows versions; `npx tsc --noEmit` clean.

> NO commit.

### Task 5: `.env.test` split + config wiring

**Files:** Create `backend/.env.test`, `backend/.env.test.example`; Modify config loader + `.gitignore`

- [ ] **Step 1: Create `backend/.env.test`** — copy from `.env.development`, override DB + Redis to test targets:

```dotenv
NODE_ENV=test
DATABASE_URL=postgresql://<user>:<pass>@localhost:5432/flash_sale_test?schema=public
REDIS_URL=redis://localhost:6379/1
# ... copy remaining vars from .env.development (JWT secrets, etc.)
```

- [ ] **Step 2: Create `.env.test.example`** — same keys, secrets redacted (`changeme`).
- [ ] **Step 3: Wire envFilePath by NODE_ENV** in `ConfigModule.forRoot(...)` (find in `app.module.ts` or `src/config/`):

```ts
envFilePath: [`.env.${process.env.NODE_ENV ?? 'development'}`, '.env'],
```

- [ ] **Step 4: `.gitignore`** — ensure `.env.test` ignored, `.env.test.example` tracked:

```
.env.test
!.env.test.example
```

- [ ] **Step 5: Verify:** `NODE_ENV=test node -e "require('dotenv').config({path:'.env.test'}); console.log(process.env.DATABASE_URL)"` prints the test DB URL.

> NO commit.

---

## Section B — Backend Unit Tests

### Task 6 [EXEMPLAR]: Money value-object test → 100%

**Files:** Create `backend/src/shared/value-objects/money.spec.ts`
**SUT:** `backend/src/shared/value-objects/money.ts` (factory `of/zero`, `add/subtract/multiply/applyDiscount`, `isGreaterThan/equals`, `toDisplay/toJSON`, getters, private `assertSameCurrency`)

- [ ] **Step 1: Write the test (full body):**

```ts
import { describe, it, expect } from '@jest/globals';
import { Money, CurrencyCode } from './money';

describe('Money', () => {
  describe('of()', () => {
    it('rounds float input to integer (đồng)', () => {
      expect(Money.of(99000.4).amount).toBe(99000);
      expect(Money.of(99000.6).amount).toBe(99001);
    });
    it('defaults to VND', () => {
      expect(Money.of(1000).currency).toBe(CurrencyCode.VND);
    });
    it('throws on negative', () => {
      expect(() => Money.of(-1)).toThrow('cannot be negative');
    });
  });

  it('zero() is 0 VND', () => {
    expect(Money.zero().amount).toBe(0);
  });

  describe('add / subtract', () => {
    it('adds same currency', () => {
      expect(Money.of(1000).add(Money.of(500)).amount).toBe(1500);
    });
    it('subtracts same currency', () => {
      expect(Money.of(1000).subtract(Money.of(400)).amount).toBe(600);
    });
    it('throws when subtraction goes negative', () => {
      expect(() => Money.of(100).subtract(Money.of(200))).toThrow('negative after subtraction');
    });
    it('throws on currency mismatch', () => {
      expect(() => Money.of(100, CurrencyCode.VND).add(Money.of(100, CurrencyCode.USD)))
        .toThrow('Currency mismatch');
    });
  });

  describe('multiply / applyDiscount', () => {
    it('multiplies and rounds', () => {
      expect(Money.of(1000).multiply(1.5).amount).toBe(1500);
      expect(Money.of(333).multiply(0.5).amount).toBe(167); // round(166.5)
    });
    it('applies discount percentage', () => {
      expect(Money.of(1000).applyDiscount(10).amount).toBe(900);
    });
    it('throws on invalid discount', () => {
      expect(() => Money.of(1000).applyDiscount(-1)).toThrow('Invalid discount');
      expect(() => Money.of(1000).applyDiscount(101)).toThrow('Invalid discount');
    });
  });

  describe('comparison', () => {
    it('isGreaterThan', () => {
      expect(Money.of(1000).isGreaterThan(Money.of(500))).toBe(true);
      expect(Money.of(500).isGreaterThan(Money.of(1000))).toBe(false);
    });
    it('isGreaterThan throws on mismatch', () => {
      expect(() => Money.of(1, CurrencyCode.VND).isGreaterThan(Money.of(1, CurrencyCode.USD)))
        .toThrow('Currency mismatch');
    });
    it('equals checks amount + currency', () => {
      expect(Money.of(1000).equals(Money.of(1000))).toBe(true);
      expect(Money.of(1000).equals(Money.of(1000, CurrencyCode.USD))).toBe(false);
    });
  });

  describe('serialization', () => {
    it('toJSON', () => {
      expect(Money.of(1000).toJSON()).toEqual({ amount: 1000, currency: 'VND' });
    });
    it('toDisplay formats vi-VN', () => {
      expect(Money.of(99000).toDisplay()).toContain('99');
    });
  });
});
```

- [ ] **Step 2: Run, expect PASS + 100%:**

```
cd backend && pnpm test:unit:cov -- src/shared/value-objects/money.spec.ts --collectCoverageFrom='src/shared/value-objects/money.ts'
```
Expected: all pass, `money.ts` = 100% statements/branches/functions/lines.

- [ ] **Step 3: Verify lint:** `pnpm lint` clean.

> NO commit. This `money.spec.ts` is the **pure-function exemplar** — reference it for any other value-object/pure-logic test.

### Task 7 [EXEMPLAR]: Guard tests → 100% (6 guards)

**Files:** Create `*.spec.ts` next to each guard.
**SUT (verified names):** `common/guards/jwt-auth.guard.ts`, `common/guards/roles.guard.ts` (class `RoleGuard`), `common/guards/rate-limit.guard.ts`, `modules/authz/guards/policies.guard.ts`, `modules/authz/guards/ownership.guard.ts`, `common/csrf/csrf.guard.ts`.

- [ ] **Step 1: Write `roles.guard.spec.ts` (full body — exemplar for guard mocking with a fake ExecutionContext):**

```ts
import { describe, it, expect, beforeEach } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mock } from 'jest-mock-extended';
import { RoleGuard } from './roles.guard';

function ctxWithUser(role?: string): ExecutionContext {
  const ctx = mock<ExecutionContext>();
  const http = { getRequest: () => ({ user: role ? { role } : undefined }) };
  ctx.switchToHttp.mockReturnValue(http as never);
  ctx.getHandler.mockReturnValue((() => {}) as never);
  ctx.getClass.mockReturnValue((() => {}) as never);
  return ctx;
}

describe('RoleGuard', () => {
  let reflector: Reflector;
  let guard: RoleGuard;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RoleGuard(reflector);
  });

  it('allows when no @Roles metadata', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    expect(guard.canActivate(ctxWithUser('BUYER'))).toBe(true);
  });

  it('allows when user role is in required roles', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(guard.canActivate(ctxWithUser('ADMIN'))).toBe(true);
  });

  it('throws Forbidden when role mismatch', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(() => guard.canActivate(ctxWithUser('BUYER'))).toThrow(ForbiddenException);
  });

  it('throws Forbidden when no user', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(() => guard.canActivate(ctxWithUser(undefined))).toThrow(ForbiddenException);
  });
});
```

- [ ] **Step 2: Write specs for the other 5 guards** following the same `mock<ExecutionContext>()` pattern. Behaviors to cover (read each SUT for exact deps):
  - **jwt-auth.guard:** valid token → true; missing/expired token → Unauthorized; token in Redis blocklist → Unauthorized; `@Public()` route → bypass.
  - **policies.guard:** `@RequirePermissions('x:y')` present & user has perm → true; missing perm → Forbidden; user with `__ALL__` (ADMIN) → true; no metadata → true.
  - **ownership.guard:** request user owns resource → true; different owner → Forbidden; admin override (if implemented) → true.
  - **rate-limit.guard:** under limit → true; over limit → ThrottlerException/429; key derivation correct.
  - **csrf.guard:** GET/HEAD/OPTIONS bypass; mutation with cookie==header → true; mismatch → 403; `@CsrfExempt()` → bypass.

- [ ] **Step 3: Run + expect 100% on `common/guards/`:**

```
cd backend && pnpm test:unit:cov -- --testPathPattern='guard' \
  --collectCoverageFrom='src/common/guards/**/*.ts' \
  --collectCoverageFrom='src/modules/authz/guards/**/*.ts'
```
Expected: all pass; `common/guards/` = 100%.

- [ ] **Step 4: Verify lint** clean.

> NO commit.

### Task 8 [EXEMPLAR]: Service unit-test pattern (typed mocks)

**Files:** Create one representative service spec, e.g. `backend/src/modules/cart/cart.service.spec.ts`
**Purpose:** Lock the **service mocking pattern** (PrismaService, Redis, other services) used by all Section B service tasks.

- [ ] **Step 1: Write the pattern (adapt deps to the real CartService constructor — read it first):**

```ts
import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PrismaService } from 'src/prisma/prisma.service'; // adjust import path
import { CartService } from './cart.service';

describe('CartService', () => {
  let service: CartService;
  let prisma: DeepMockProxy<PrismaService>;

  beforeEach(async () => {
    prisma = mockDeep<PrismaService>();
    const moduleRef = await Test.createTestingModule({
      providers: [
        CartService,
        { provide: PrismaService, useValue: prisma },
        // ...mock other deps the same way
      ],
    }).compile();
    service = moduleRef.get(CartService);
  });

  it('adds item to cart', async () => {
    prisma.cartItem.upsert.mockResolvedValue({ id: 'c1', qty: 2 } as never);
    const result = await service.addItem('user1', 'sku1', 2);
    expect(result.qty).toBe(2);
    expect(prisma.cartItem.upsert).toHaveBeenCalledTimes(1);
  });
  // ...edge + error cases
});
```

- [ ] **Step 2: Run + verify** the one spec passes. This is the **service exemplar**.

> NO commit.

### Tasks 9–16: Per-module unit tests (reference Task 8 pattern + Task 6/7 for pure/guard)

> Each task: read the module's services, write `*.spec.ts` covering the listed behaviors, **acceptance = coverage gate command passes at the module's target**. Use `mockDeep<T>()` for deps. For **bug found in SUT → STOP & report** (rule 2).

- [ ] **Task 9 — `payment/` → 100%.** Behaviors: idempotency 3-layer (Idempotency-Key replay returns same result; DB unique violation handled), provider registry resolution (already has spec — extend if gaps), signer/verify (has spec), webhook controller (has spec), payment state transitions, currency via Money. Gate: `pnpm test:unit:cov -- --testPathPattern='modules/payment' --collectCoverageFrom='src/modules/payment/**/*.ts'` → 100%.
- [ ] **Task 10 — `order/` → 100%.** Behaviors: order created in valid initial state; **oversell guard rejects when stock insufficient**; state machine valid transitions pass / invalid transitions throw; total computed via Money (exact); outbox event written on create; cancel path. Gate: `--testPathPattern='modules/order' --collectCoverageFrom='src/modules/order/**/*.ts'` → 100%.
- [ ] **Task 11 — `auth/` → 100%.** Behaviors: register hashes password; login issues JWT + sets CSRF; refresh rotates token; logout adds to blocklist; invalid credentials throw; duplicate email throws. Gate target 100%.
- [ ] **Task 12 — `flash-sale/` → 95%+.** Behaviors: campaign status checks (not-started/active/ended); queue join/position; Lua `flash_purchase` wrapper (has spec — extend); stock decrement path; kill-switch 503 (Phase 14). Gate target 95%.
- [ ] **Task 13 — `product/` → 90%+.** Behaviors: CRUD, inventory adjust, slug/SKU rules, category link, soft-delete. Gate 90%.
- [ ] **Task 14 — `cart/` → 90%+** (Task 8 covers the exemplar; extend to full). Behaviors: add/update/remove, merge guest→user cart, conflict on stock, totals via Money. Gate 90%.
- [ ] **Task 15 — `voucher/` → 90%+.** Behaviors: percentage vs fixed discount (Money exact), min-order threshold, expiry, usage limit, stacking rules. Gate 90%.
- [ ] **Task 16 — `user/` → 85%+.** Behaviors: profile read/update, address CRUD, anonymize (Phase 16). Gate 85%.

- [ ] **Task 17: Full coverage gate** — run the whole suite, must satisfy `coverageThreshold`:

```
cd backend && pnpm test:unit:cov
```
Expected: PASS, no `Jest: "global" coverage threshold ... not met` and no per-path threshold failures for payment/order/guards.

> NO commit.

---

## Section C — Backend Integration Tests

### Task 18: Integration jest config + DB setup/teardown

**Files:** Create `backend/test/integration/jest-integration.json`, `backend/test/integration/setup.ts`

- [ ] **Step 1: `jest-integration.json`:**

```json
{
  "moduleFileExtensions": ["js", "json", "ts"],
  "rootDir": "../..",
  "testRegex": ".*\\.int-spec\\.ts$",
  "transform": { "^.+\\.(t|j)s$": ["ts-jest", { "diagnostics": { "ignoreCodes": [5101] } }] },
  "moduleNameMapper": {
    "^src/(.*)$": "<rootDir>/src/$1",
    "^@modules/(.*)$": "<rootDir>/src/modules/$1",
    "^@common/(.*)$": "<rootDir>/src/common/$1",
    "^@config/(.*)$": "<rootDir>/src/config/$1",
    "^@core/(.*)$": "<rootDir>/src/core/$1"
  },
  "testEnvironment": "node",
  "globalSetup": "<rootDir>/test/integration/setup.ts",
  "setupFilesAfterEnv": ["<rootDir>/test/integration/setup.ts"]
}
```

- [ ] **Step 2: `setup.ts`** — reset test DB schema + seed deterministic fixtures before suite:

```ts
import { execSync } from 'child_process';

export default function globalSetup(): void {
  process.env.NODE_ENV = 'test';
  // reset schema on the TEST database only
  execSync('npx prisma migrate reset --force --skip-generate --skip-seed', {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'test' },
  });
  execSync('npx tsx prisma/seed-test.ts', { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test' } });
}
```

> Create a lean `prisma/seed-test.ts` (deterministic, fixed IDs — a smaller variant of `seed.ts`) if the full 8-minute seed is too heavy for CI. Keep fixtures minimal: 1 seller, 1 buyer, 1 product w/ stock, 1 flash-sale campaign.

- [ ] **Step 3: Verify** config parses: `cd backend && pnpm test:int -- --passWithNoTests` (with docker-compose up) runs setup without error.

> NO commit.

### Task 19: Order lifecycle integration test

**Files:** Create `backend/test/integration/order.int-spec.ts`

- [ ] **Step 1: Write** — boot real `OrderModule` (or full `AppModule`) against test DB, create an order through the service, assert DB rows (order + items + stock decrement + outbox event). Use the seeded buyer/product IDs.
- [ ] **Step 2: Run + PASS:** `cd backend && pnpm test:int -- order.int-spec.ts`
- [ ] **Step 3: Verify lint + tsc.**

> NO commit.

### Task 20 [EXEMPLAR]: Flash-sale zero-oversell integration (CRITICAL)

**Files:** Create `backend/test/integration/flash-sale-oversell.int-spec.ts`

- [ ] **Step 1: Write the concurrency invariant test:**

```ts
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { AppModule } from 'src/app.module';
// import the real order/flash-sale purchase entrypoint + a way to read remaining stock

describe('Flash-sale zero-oversell invariant', () => {
  let app: INestApplication;
  const STOCK = 50;
  const CONCURRENT_BUYERS = 200; // M > N

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    await app.init();
    // arrange: seed a campaign+SKU with exactly STOCK units, pre-warm Redis stock key
  });
  afterAll(async () => { await app.init(); await app.close(); });

  it('never sells more than stock under concurrent purchase', async () => {
    const buyers = Array.from({ length: CONCURRENT_BUYERS }, (_, i) => `buyer-${i}`);
    const results = await Promise.allSettled(
      buyers.map((b) => /* call real purchase(campaignId, skuId, b) */ Promise.resolve(b)),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const remaining = 0; // read real remaining stock from Redis/DB

    expect(ok).toBe(STOCK);          // exactly STOCK succeed
    expect(remaining).toBe(0);       // nothing left
    expect(remaining).toBeGreaterThanOrEqual(0); // NEVER negative
  });
});
```

- [ ] **Step 2: Wire the real purchase call + stock read** (read `flash-sale` service + Lua `flash_purchase`). Replace placeholders.
- [ ] **Step 3: Run 3× to confirm deterministic:** `cd backend && pnpm test:int -- flash-sale-oversell.int-spec.ts` ×3 — all PASS, `ok == 50`, `remaining == 0`, never negative.
- [ ] **Step 4: Verify lint + tsc.**

> NO commit. This invariant is the single most important test in Phase 17.

---

## Section D — Backend E2E Tests (Supertest in-process)

### Task 21: E2E bootstrap helper + jest-e2e config

**Files:** Create `backend/test/e2e/helpers/app.ts`; Modify `backend/test/jest-e2e.json`

- [ ] **Step 1:** Update `jest-e2e.json` `testRegex` → `.*\\.e2e-spec\\.ts$`, add same moduleNameMapper + `globalSetup` reset+seed (reuse Task 18 setup.ts).
- [ ] **Step 2: `helpers/app.ts`:**

```ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AppModule } from 'src/app.module';

export async function createE2EApp(): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = ref.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  // apply same global guards/interceptors/prefix as main.ts (read main.ts to match)
  await app.init();
  return app;
}
```

- [ ] **Step 3: Verify** `pnpm test:e2e -- --passWithNoTests` boots (docker-compose up).

> NO commit.

### Tasks 22–26: 5 critical-flow E2E specs

> Each: `request(app.getHttpServer())` chained calls; assert status + body (`as ApiResponse<...>` to satisfy types). Reset+seed via globalSetup. Acceptance = flow passes.

- [ ] **Task 22 — `buyer-checkout.e2e-spec.ts`:** Register → Login (capture JWT + CSRF) → Browse/Search product → Add to Cart → Checkout → Pay (mock provider success) → assert Order status `PAID`/`CONFIRMED`.
- [ ] **Task 23 — `seller-lifecycle.e2e-spec.ts`:** Register seller → Apply → Admin approve → Create Product → (buyer orders it) → Seller sees order → Ship → assert status `SHIPPED`.
- [ ] **Task 24 — `flash-sale.e2e-spec.ts`:** Admin pre-warm campaign → buyer Join queue → get slot → Checkout within slot → Pay → assert success; assert a 2nd over-stock buyer is rejected gracefully (409/sold-out).
- [ ] **Task 25 — `auth-session.e2e-spec.ts`:** Login → access protected route 200 → refresh → old refresh rejected → logout → access with old access token → 401 (blocklist). Include CSRF header behavior (Phase 16).
- [ ] **Task 26 — `voucher-checkout.e2e-spec.ts`:** Apply valid voucher → price reduced (exact Money) → expired voucher rejected → over-limit rejected.

- [ ] **Task 27: Run all E2E:** `cd backend && pnpm test:e2e` → 5 flows PASS. Verify lint + tsc.

> NO commit.

---

## Section E — Load Test (k6)

### Task 28: Install k6 + dir scaffold + lib

**Files:** Create `load-test/lib/{config,auth,idempotency}.js`, `load-test/README.md`

- [ ] **Step 1: Install k6** (document both): macOS `brew install k6`; Linux per k6 docs. Verify `k6 version`.
- [ ] **Step 2: `lib/config.js`** — base URL + scenario VUs from env:

```js
export const BASE = __ENV.BASE_URL || 'http://localhost:3000/api/v1';
export const VUS = Number(__ENV.VUS || 500);     // local default; 10000 = headline (staging)
export const DURATION = __ENV.DURATION || '1m';
```

- [ ] **Step 3: `lib/idempotency.js`** — per-iteration key:

```js
export function idemKey(prefix) {
  return `${prefix}-${__VU}-${__ITER}-${Date.now()}`;
}
```

- [ ] **Step 4: `lib/auth.js`** — login helper returning JWT + CSRF (setup() stage).
- [ ] **Step 5: `README.md`** — how to run each script, env knobs, and the note: *local numbers are correctness/baseline references; true 10k-CCU requires k8s staging.*

> NO commit.

### Task 29 [EXEMPLAR]: flash-sale.js (zero-oversell + thresholds)

**Files:** Create `load-test/flash-sale.js`

- [ ] **Step 1: Write:**

```js
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { BASE, VUS, DURATION } from './lib/config.js';
import { idemKey } from './lib/idempotency.js';

const oversell = new Counter('oversell_errors');

export const options = {
  scenarios: {
    flash: { executor: 'ramping-vus', startVUs: 0,
      stages: [ { duration: '20s', target: VUS }, { duration: DURATION, target: VUS }, { duration: '10s', target: 0 } ] },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.05'],   // sold-out 409s are expected, allow some
    oversell_errors: ['count==0'],    // HARD invariant
  },
};

const CAMPAIGN = __ENV.CAMPAIGN_ID, SKU = __ENV.SKU_ID;

export default function () {
  const res = http.post(`${BASE}/flash-sale/${CAMPAIGN}/purchase`,
    JSON.stringify({ skuId: SKU, qty: 1 }),
    { headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey('fs') } });
  check(res, { 'ok or sold-out': (r) => r.status === 201 || r.status === 409 });
}

// teardown: assert DB sold count <= initial stock (call an admin/debug endpoint)
export function teardown() {
  const r = http.get(`${BASE}/flash-sale/${CAMPAIGN}/stock-audit`);
  const body = r.json();
  if (body.sold > body.initialStock) oversell.add(body.sold - body.initialStock);
}
```

- [ ] **Step 2: Run scaled-local:** `BASE_URL=... CAMPAIGN_ID=... SKU_ID=... VUS=500 k6 run load-test/flash-sale.js`
  Expected: thresholds pass; `oversell_errors count==0`.

> NO commit.

### Task 30: normal-order.js + product-listing.js

**Files:** Create both.

- [ ] **Step 1: `normal-order.js`** — login → add to cart → checkout → pay; `VUS=300`; thresholds `p(95)<500`, `http_req_failed rate<0.01`.
- [ ] **Step 2: `product-listing.js`** — GET listing + search (read-heavy); `VUS=1000`; thresholds `p(95)<200`.
- [ ] **Step 3: Run both scaled-local; record P50/P95/P99 in `load-test/README.md` baseline table.**

> NO commit.

---

## Section F — Frontend (Vitest + Playwright + Dockerfile)

### Task 31: Vitest + RTL install + config

**Files:** Modify `frontend/package.json`; Create `frontend/vitest.config.ts`, `frontend/vitest.setup.ts`

- [ ] **Step 1: Install** (pin versions compatible with React 19 / Next 16):
```
cd frontend && pnpm add -D vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/dom @testing-library/jest-dom @testing-library/user-event @vitest/coverage-v8
```
- [ ] **Step 2: `vitest.config.ts`:**

```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    coverage: { provider: 'v8', reporter: ['text', 'html'] },
    exclude: ['e2e/**', 'node_modules/**'],
  },
  resolve: { alias: { '@': resolve(__dirname, 'src') } }, // match tsconfig paths
});
```

- [ ] **Step 3: `vitest.setup.ts`:** `import '@testing-library/jest-dom/vitest';`
- [ ] **Step 4: scripts** in `frontend/package.json`: `"test": "vitest run"`, `"test:watch": "vitest"`, `"test:cov": "vitest run --coverage"`.
- [ ] **Step 5: Verify** `pnpm --filter frontend test --passWithNoTests` runs.

> NO commit.

### Task 32 [EXEMPLAR]: Countdown component test + remaining critical components

**Files:** Create `frontend/src/**/*.test.tsx` (locate actual component paths first)

- [ ] **Step 1: Write a component test (exemplar)** — e.g. flash-sale Countdown timer (fake timers, deterministic):

```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Countdown } from '@/...'; // real path

describe('Countdown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('renders remaining time and reaches 00:00', () => {
    render(<Countdown endsAt={new Date(Date.now() + 5000).toISOString()} />);
    expect(screen.getByText(/00:0/)).toBeInTheDocument();
    vi.advanceTimersByTime(5000);
    expect(screen.getByText('00:00')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Add tests** for Cart, Checkout form (react-hook-form validation), Voucher form, and 1–2 TanStack Query hooks (mock fetch). Target ≥70% on these critical components (report-only).
- [ ] **Step 3: Verify** `pnpm --filter frontend test:cov` passes; `pnpm --filter frontend lint` clean.

> NO commit.

### Task 33: Playwright install + config + flows

**Files:** Create `frontend/playwright.config.ts`, `frontend/e2e/*.spec.ts`

- [ ] **Step 1: Install:** `cd frontend && pnpm add -D @playwright/test && npx playwright install --with-deps chromium`
- [ ] **Step 2: `playwright.config.ts`:**

```ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' },
  webServer: { command: 'pnpm build && pnpm start', url: 'http://localhost:3000', reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
```

- [ ] **Step 3: Write ≥2 flows** (`e2e/buyer-checkout.spec.ts`, `e2e/flash-sale.spec.ts`) hitting the real backend (docker-compose up). Use Playwright MCP to author/debug selectors.
- [ ] **Step 4: scripts:** `"test:e2e": "playwright test"`.
- [ ] **Step 5: Verify** `pnpm --filter frontend test:e2e` → flows PASS (backend running).

> NO commit.

### Task 34: Frontend multi-stage Dockerfile

**Files:** Create `frontend/Dockerfile`, `frontend/.dockerignore`; Modify `frontend/next.config.ts`

- [ ] **Step 1:** Set `output: 'standalone'` in `next.config.ts`.
- [ ] **Step 2: `Dockerfile`** (deps → build → runtime, non-root, tini — mirror backend Phase 14 pattern):

```dockerfile
FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build
FROM node:22-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache tini && addgroup -g 1001 app && adduser -u 1001 -G app -S app
ENV NODE_ENV=production
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
ENTRYPOINT ["/sbin/tini","--"]
CMD ["node","server.js"]
```

- [ ] **Step 3: `.dockerignore`** (node_modules, .next, .env*).
- [ ] **Step 4: Verify build:** `docker build -t flash-sale-frontend ./frontend` succeeds.

> NO commit.

---

## Section G — CI/CD (GitHub Actions)

### Task 35: ci.yml (PR + push pipeline)

**Files:** Create `.github/workflows/ci.yml`

- [ ] **Step 1: Write** (service containers mirror docker-compose test):

```yaml
name: CI
on:
  pull_request:
  push: { branches: [master] }
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter backend lint && pnpm --filter frontend lint
  backend-test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env: { POSTGRES_PASSWORD: postgres, POSTGRES_DB: flash_sale_test }
        ports: ['5432:5432']
        options: >-
          --health-cmd pg_isready --health-interval 10s --health-timeout 5s --health-retries 5
      redis:
        image: redis:7
        ports: ['6379:6379']
    env:
      NODE_ENV: test
      DATABASE_URL: postgresql://postgres:postgres@localhost:5432/flash_sale_test?schema=public
      REDIS_URL: redis://localhost:6379/1
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter backend prisma migrate deploy
      - run: pnpm --filter backend test:ci        # unit + coverage gate
      - run: pnpm --filter backend test:int
      - run: pnpm --filter backend test:e2e
  frontend-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter frontend test:cov
      - run: pnpm --filter frontend build
  build:
    needs: [lint, backend-test, frontend-test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker build -t flash-sale-backend ./backend
      - run: docker build -t flash-sale-frontend ./frontend
```

- [ ] **Step 2: Verify** YAML: `npx actionlint .github/workflows/ci.yml` (or `actionlint`) clean.

> NO commit. (Playwright E2E can be a separate optional workflow if CI time > 15 min.)

### Task 36: Enable sast.yml

**Files:** Rename `.github/workflows/sast.yml.disabled` → `.github/workflows/sast.yml`

- [ ] **Step 1:** `git mv .github/workflows/sast.yml.disabled .github/workflows/sast.yml` (or plain `mv` — no commit).
- [ ] **Step 2:** Confirm triggers (`on: pull_request, push`) and jobs (pnpm audit + TruffleHog) are valid; `actionlint` clean.

> NO commit.

### Task 37: build-push.yml (image publish)

**Files:** Create `.github/workflows/build-push.yml`

- [ ] **Step 1: Write** — on push `master` / tags, build & push BE+FE to GHCR (`docker/login-action` + `docker/build-push-action`, tags = sha + semver, `permissions: packages: write`).
- [ ] **Step 2: Verify** `actionlint` clean.

> NO commit.

### Task 38: Deploy skeleton (manual-gate)

**Files:** Add a `deploy` job to `build-push.yml` (or a separate `deploy.yml`)

- [ ] **Step 1: Write a gated, non-executing deploy job:**

```yaml
  deploy:
    needs: [build-and-push]
    runs-on: ubuntu-latest
    environment: production   # require manual approval in repo settings
    if: false                 # DISABLED until k8s cluster + secrets provisioned (Phase 17 deferred)
    steps:
      - uses: actions/checkout@v4
      # - run: kubectl apply -k deploy/k8s/overlays/prod   # ENABLE when cluster ready
      - run: echo "Deploy skeleton — enable when cluster + KUBECONFIG secret exist."
```

- [ ] **Step 2:** Document enable steps in `deploy/k8s/README.md` (KUBECONFIG secret, remove `if: false`, set reviewers).
- [ ] **Step 3: Verify** `actionlint` clean.

> NO commit.

---

## Section H — Wrap-up

### Task 39: ADRs 026–030

**Files:** Create `docs/adr/026-test-strategy-eslint-test-glob.md` … `030-cicd-build-push-deploy-skeleton.md`

- [ ] **Step 1:** Write 5 short ADRs (Context/Decision/Consequences) per spec §12:
  - 026 Test strategy + ESLint test-glob relaxation (why override "no jest" for Phase 17, scope).
  - 027 Integration/E2E via docker-compose (not Testcontainers).
  - 028 Load scaled-local + 10k-ready scripts, full run deferred.
  - 029 Frontend Vitest + Playwright (Next 16/React 19).
  - 030 CI build/push + deploy skeleton.
- [ ] **Step 2: Verify** files exist, ADR index updated if one exists.

> NO commit.

### Task 40: Progress log + task-v2 tick + final regression

**Files:** Modify `.agents/progress-log.md`, `.agents/task-v2.md`

- [ ] **Step 1:** Tick Phase 17 items in `task-v2.md` (lines 1335–1366) + line 52 (`.env` split).
- [ ] **Step 2:** Prepend a Phase 17 entry to `progress-log.md` (sections A–G summary, what passed, deferred items: full 10k run, deploy automation, Pact).
- [ ] **Step 3: Final regression — must all pass:**

```
cd backend && npx tsc --noEmit && pnpm lint && pnpm test:unit:cov && pnpm test:int && pnpm test:e2e
cd ../frontend && pnpm lint && pnpm test:cov && pnpm build
```
Plus spot-run a couple existing smoke scripts (`backend/scripts/smoke/phase-16/*`) to confirm nothing broke.

- [ ] **Step 4:** Report completion to user with the verify output. **NO commit — user reviews diff & commits.**

---

## Self-Review (filled by plan author)

**1. Spec coverage** — every spec section maps to tasks:
- A (ESLint/coverage/.env.test) → T1–T5 ✓
- B (unit 80/100%) → T6–T17 ✓
- C (integration + zero-oversell) → T18–T20 ✓
- D (5 E2E flows) → T21–T27 ✓
- E (k6 3 scenarios + baseline) → T28–T30 ✓
- F (Vitest + Playwright + Dockerfile) → T31–T34 ✓
- G (ci.yml + sast + build-push + deploy skeleton) → T35–T38 ✓
- ADRs 026–030 → T39 ✓; progress-log/task tick + `.env` split (spec A4 / task line 52) → T40/T5 ✓
- Metric targets (coverage gate, zero-oversell, P95) → enforced in T17 (gate), T20/T29 (oversell), T29/T30 (P95). ✓

**2. Placeholder scan** — test-writing tasks (T9–16, 22–26, 32–33) intentionally specify *behaviors + coverage gate* rather than full bodies, because production code already exists and bodies derive from reading each SUT; full **exemplars** are provided for each pattern (T6 pure, T7 guard, T8 service, T20 integration, T29 k6, T32 component, T33 playwright). Config/greenfield tasks have complete code. No "TBD/handle edge cases" placeholders remain.

**3. Type/name consistency** — verified against source: guard class is `RoleGuard` (not RolesGuard); `CurrencyCode` enum lives in `money.ts`; permission guard is `PoliciesGuard` in `modules/authz/guards/`; test regexes (`.spec.ts` / `.int-spec.ts` / `.e2e-spec.ts`) are mutually exclusive (hyphen vs dot). coverageThreshold paths relative to `rootDir: src` (flagged for runtime confirmation in T2 Step 2).

> **Known judgment call:** This is one large monolithic plan (40 tasks) because the user chose a monolithic Phase 17. Per-module test tasks are pattern+gate driven. If executing via subagents, dispatch one task at a time; the coverage gate (T17) is the backstop that catches any module left under-covered.
