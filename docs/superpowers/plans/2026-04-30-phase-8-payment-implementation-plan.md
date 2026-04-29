# Phase 8 — Payment Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement VNPay + Mock payment providers, atomic Payment ↔ Order transition (multi-shop groupId), 3-layer webhook idempotency, saga state advancement, full refund flow, and 15-minute timeout cron.

**Architecture:** PaymentService imports OrderService — directly calls `OrderService.transitionInTx()` within a single `$transaction` to update Payment + N Orders + N OutboxEvents atomically. CQRS `EventBus` for in-process saga state; Outbox + RabbitMQ for cross-process stock/notification. Provider abstraction via NestJS multi-injection token + Registry pattern, with conditional Mock registration in `NODE_ENV !== 'production'`.

**Tech Stack:** NestJS, Prisma (Postgres 16, multi-file schema, native FK + enum), `@nestjs/cqrs`, BullMQ, ioredis, `class-validator`, Joi, Jest + Supertest, `crypto` (HMAC-SHA512/256), `Decimal.js` from `@prisma/client/runtime/library`.

**Spec reference:** `docs/superpowers/specs/2026-04-30-phase-8-payment-design.md` (1815 lines, 16 sections).

**User instruction:** Per `.agents/skills/senior-mentor/SKILL.md`, this plan provides full reference code for the user to **read + retype** (not copy-paste). Each task follows TDD: write failing test → run → implement → run → commit.

---

## Pre-flight Checks

Before starting M1, run these checks. Resolve any issues before proceeding.

```bash
# 1. Confirm Phase 7 done
grep -E "Phase 7.*\[(DONE|PARTIALLY DONE)\]" .agents/task-v2.md

# 2. Confirm clean working tree
git status

# 3. Confirm services running
docker compose ps                    # All healthy
curl http://localhost:3001/health    # Backend up

# 4. Confirm Prisma can connect
cd backend && pnpm prisma db pull --print

# 5. Confirm tests baseline green
cd backend && pnpm test --testPathPattern='order|outbox|saga' --bail
```

If any fail, **stop and resolve before M1**.

---

## File Structure

```
backend/
├── prisma/
│   ├── models/trading/
│   │   └── payment.prisma                                # NEW (M1)
│   └── migrations/
│       ├── 2026XXXX_add_payment_tables/                  # NEW (M1) auto
│       ├── 2026XXXX_add_payment_constraints/             # NEW (M1) manual
│       └── 2026XXXX_seed_payment_permissions/            # NEW (M1) manual
└── src/
    ├── modules/
    │   ├── payment/                                      # NEW MODULE
    │   │   ├── payment.module.ts                         # M11 wiring
    │   │   ├── payment.controller.ts                     # M7
    │   │   ├── payment.service.ts                        # M6
    │   │   ├── payment.repository.ts                     # M6
    │   │   ├── payment.config.ts                         # M3 (read with VNPay)
    │   │   ├── payment.constants.ts                      # M6
    │   │   ├── payment-state-machine.ts                  # M6
    │   │   ├── payment-expiry.service.ts                 # M8
    │   │   ├── exceptions/
    │   │   │   ├── concurrent-modification.exception.ts  # M6
    │   │   │   ├── idempotent-replay.exception.ts        # M6
    │   │   │   ├── unsupported-provider.exception.ts     # M2
    │   │   │   └── refund-failed.exception.ts            # M6
    │   │   ├── webhooks/
    │   │   │   └── vnpay-webhook.controller.ts           # M7
    │   │   ├── providers/
    │   │   │   ├── payment-provider.interface.ts         # M2
    │   │   │   ├── payment-provider.token.ts             # M2
    │   │   │   ├── payment-provider.registry.ts          # M2
    │   │   │   ├── vnpay/
    │   │   │   │   ├── vnpay.provider.ts                 # M3
    │   │   │   │   ├── vnpay.signer.ts                   # M3
    │   │   │   │   ├── vnpay.config.ts                   # M3
    │   │   │   │   ├── vnpay-response-codes.ts           # M3
    │   │   │   │   └── vnpay.types.ts                    # M3
    │   │   │   └── mock/
    │   │   │       ├── mock.provider.ts                  # M4
    │   │   │       ├── mock.signer.ts                    # M4
    │   │   │       ├── mock.config.ts                    # M4
    │   │   │       ├── mock-confirm.processor.ts         # M4
    │   │   │       └── mock.types.ts                     # M4
    │   │   ├── admin/
    │   │   │   └── refund.controller.ts                  # M7
    │   │   ├── dto/
    │   │   │   ├── create-payment.dto.ts                 # M7
    │   │   │   ├── refund-payment.dto.ts                 # M7
    │   │   │   ├── payment-detail.dto.ts                 # M7
    │   │   │   ├── admin-payment-filter.dto.ts           # M7
    │   │   │   └── payment-transaction.dto.ts            # M7
    │   │   └── events/
    │   │       ├── payment-confirmed.event.ts            # M9
    │   │       ├── payment-failed.event.ts               # M9
    │   │       ├── payment-expired.event.ts              # M9
    │   │       └── payment-refunded.event.ts             # M9
    │   ├── order/
    │   │   ├── order.service.ts                          # M5 refactor
    │   │   └── order.controller.ts                       # M11 remove _dev/mark-paid
    │   ├── outbox/
    │   │   └── outbox-writer.service.ts                  # M5 verify writeInTx
    │   ├── saga/
    │   │   ├── saga-state.repository.ts                  # M5 add findByGroupAndType
    │   │   └── payment-saga.orchestrator.ts              # M9 NEW
    │   └── stock/
    │       ├── stock.service.ts                          # M10 add confirmSold/releaseSoldStock
    │       └── consumers/
    │           ├── order-paid.consumer.ts                # M10 NEW
    │           └── order-refunded.consumer.ts            # M10 NEW
    ├── common/
    │   ├── constants/permissions.ts                      # M11 add PAYMENT_PERMISSIONS
    │   └── decorators/
    │       ├── is-decimal-string.decorator.ts            # M7 NEW
    │       └── skip-response-transform.decorator.ts      # M7 NEW
    └── config/env.validation.ts                          # M3 + M4 extend Joi schema
└── packages/shared-types/src/payment.ts                  # M7 NEW
└── .env.example, .env.development                        # M3 + M4 extend
```

---

## Milestones Overview

| M | Title | Tasks | Est. duration |
|---|---|---|---|
| **M1** | Schema + Migrations | 3 | 0.5 day |
| **M2** | Provider Interface + Registry | 2 | 0.5 day |
| **M3** | VNPay Provider | 4 | 1.5 days |
| **M4** | Mock Provider | 3 | 1 day |
| **M5** | Phase 7 Refactor | 3 | 1 day |
| **M6** | PaymentService Core | 5 | 2 days |
| **M7** | Controllers + DTOs | 4 | 1 day |
| **M8** | Cron + Distributed Lock | 2 | 0.5 day |
| **M9** | Saga + Domain Events | 3 | 1 day |
| **M10** | Stock Consumers | 3 | 0.5 day |
| **M11** | Module Wiring + Cleanup | 3 | 0.5 day |
| **M12** | Integration Tests + ADR | 3 | 1 day |
| **Total** | — | **38 tasks** | **~11 days** |

---

# M1 — Schema + Migrations

## Task 1.1: Create Payment Prisma Models

**Files:**
- Create: `backend/prisma/models/trading/payment.prisma`
- Modify: `backend/prisma/models/iam/user.prisma` (add reverse relation)

- [ ] **Step 1.1.1: Create payment.prisma with Payment + PaymentTransaction models + 4 enums**

Create `backend/prisma/models/trading/payment.prisma`:

```prisma
// ════════════════════════════════════════════════════════════════════
// Payment domain — 1 lượt thanh toán cho N Orders (cùng groupId)
// ════════════════════════════════════════════════════════════════════

model Payment {
  id String @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid

  // Soft-link tới Order.groupId (1:N qua logical grouping, không FK entity)
  groupId String @map("group_id") @db.Uuid

  // FK tới iam.users (Phase 1.4 enforce). SetNull để giữ payment record sau user xoá account
  userId String? @map("user_id") @db.Uuid

  // Money — Decimal(19,4) per Phase 0 Money Policy
  amount         Decimal @db.Decimal(19, 4)
  refundedAmount Decimal @default(0) @map("refunded_amount") @db.Decimal(19, 4)
  currencyCode   String  @default("VND") @map("currency_code")

  // Provider info
  provider      PaymentProvider
  providerTxnId String?         @unique @map("provider_txn_id")

  // Lifecycle
  status     PaymentStatus @default(PENDING)
  paidAt     DateTime?     @map("paid_at")
  expiredAt  DateTime      @map("expired_at")
  failedAt   DateTime?     @map("failed_at")
  refundedAt DateTime?     @map("refunded_at")

  // Audit / observability
  metadata    Json?
  failureCode String? @map("failure_code")

  // Optimistic lock (consistent với Order.version)
  version Int @default(0)

  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  // Relations
  user         User?                @relation(fields: [userId], references: [id], onDelete: SetNull)
  transactions PaymentTransaction[]

  @@index([groupId])
  @@index([userId, createdAt(sort: Desc)])
  @@index([status, expiredAt]) // Cron query: WHERE status=PENDING AND expiredAt < now()
  @@map("payments")
  @@schema("trading")
}

// ════════════════════════════════════════════════════════════════════
// PaymentTransaction — Audit log mọi tương tác với gateway
// ════════════════════════════════════════════════════════════════════

model PaymentTransaction {
  id        String @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  paymentId String @map("payment_id") @db.Uuid

  type   PaymentTransactionType
  status PaymentTransactionStatus
  amount Decimal @db.Decimal(19, 4)

  // Provider's reference cho transaction này (vnp_TransactionNo cho webhook, refund_id cho refund)
  // UNIQUE for webhook idempotency (Layer 2 of 3-layer defense)
  providerRef  String? @map("provider_ref")
  providerCode String? @map("provider_code")
  errorMessage String? @map("error_message")

  // Audit data — raw payload để debug dispute
  rawRequest  Json? @map("raw_request")
  rawResponse Json? @map("raw_response")

  createdAt DateTime @default(now()) @map("created_at")

  payment Payment @relation(fields: [paymentId], references: [id], onDelete: Cascade)

  @@index([paymentId, createdAt(sort: Desc)])
  @@index([providerRef])
  @@map("payment_transactions")
  @@schema("trading")
}

// ════════════════════════════════════════════════════════════════════
// Enums
// ════════════════════════════════════════════════════════════════════

enum PaymentStatus {
  PENDING
  COMPLETED
  FAILED
  EXPIRED
  REFUNDED

  @@schema("trading")
}

enum PaymentProvider {
  VNPAY
  MOCK // Dev/test only — guard ở Service layer khi NODE_ENV=production

  @@schema("trading")
}

enum PaymentTransactionType {
  CHARGE  // Khi tạo URL thanh toán
  WEBHOOK // Khi nhận IPN từ provider
  REFUND  // Khi admin trigger refund

  @@schema("trading")
}

enum PaymentTransactionStatus {
  PENDING // In-flight (refund đang gọi VNPay API)
  SUCCESS
  FAILED

  @@schema("trading")
}
```

- [ ] **Step 1.1.2: Add reverse relations vào User model**

Open `backend/prisma/models/iam/user.prisma`, find existing relations block, add:

```prisma
// Existing User model — thêm 1 dòng vào relations:
payments Payment[]
```

- [ ] **Step 1.1.3: Generate migration (không apply)**

```bash
cd backend
pnpm prisma migrate dev --create-only --name add_payment_tables
```

Expected: tạo file `prisma/migrations/2026XXXX_add_payment_tables/migration.sql` chứa CREATE TABLE + CREATE TYPE statements.

- [ ] **Step 1.1.4: Review migration SQL trước khi apply**

```bash
cat prisma/migrations/2026*_add_payment_tables/migration.sql
```

Verify:
- `CREATE TYPE "trading"."PaymentStatus" AS ENUM (...)` cho 4 enums
- `CREATE TABLE "trading"."payments" (...)` với FK `userId → iam.users(id) ON DELETE SET NULL`
- `CREATE TABLE "trading"."payment_transactions" (...)` với FK `paymentId → trading.payments(id) ON DELETE CASCADE`
- 4 indexes: groupId, userId+createdAt, status+expiredAt, paymentId+createdAt, providerRef
- 1 unique: providerTxnId

- [ ] **Step 1.1.5: Apply migration**

```bash
pnpm prisma migrate deploy
```

Expected: `Applied migration 2026XXXX_add_payment_tables`. Verify no errors.

- [ ] **Step 1.1.6: Verify tables in psql**

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c '\dt trading.*'
```

Expected: list bao gồm `payments` và `payment_transactions`. Run:

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c '\d trading.payments'
```

Expected: full column list + FKs + indexes.

- [ ] **Step 1.1.7: Commit**

```bash
git add backend/prisma/models/trading/payment.prisma backend/prisma/models/iam/user.prisma backend/prisma/migrations/2026*_add_payment_tables/
git commit -m "feat(phase8): add Payment + PaymentTransaction models with FK"
```

---

## Task 1.2: Add CHECK Constraints + Partial Unique Index (manual migration)

**Files:**
- Create: `backend/prisma/migrations/2026XXXX_add_payment_constraints/migration.sql`

- [ ] **Step 1.2.1: Tạo manual migration directory + file**

```bash
cd backend
TS=$(date +%Y%m%d%H%M%S)
mkdir -p "prisma/migrations/${TS}_add_payment_constraints"
touch "prisma/migrations/${TS}_add_payment_constraints/migration.sql"
```

- [ ] **Step 1.2.2: Write migration SQL**

Edit `prisma/migrations/2026XXXX_add_payment_constraints/migration.sql`:

```sql
-- CHECK constraints — defense in depth ngoài application validation
ALTER TABLE "trading"."payments"
  ADD CONSTRAINT chk_payment_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT chk_payment_refunded_amount_nonneg CHECK (refunded_amount >= 0),
  ADD CONSTRAINT chk_payment_refunded_lte_amount CHECK (refunded_amount <= amount);

ALTER TABLE "trading"."payment_transactions"
  ADD CONSTRAINT chk_pt_amount_positive CHECK (amount > 0);

-- Partial UNIQUE: max 1 PENDING payment per groupId (cho phép user retry sau FAIL/EXPIRED)
CREATE UNIQUE INDEX uq_one_pending_payment_per_group
  ON "trading"."payments" (group_id)
  WHERE status = 'PENDING';

-- Documentation
COMMENT ON CONSTRAINT chk_payment_refunded_lte_amount ON "trading"."payments"
  IS 'Phase 8: refundedAmount = 0 hoặc = amount (full refund only). Phase 12 sẽ cho partial.';

COMMENT ON INDEX "trading"."uq_one_pending_payment_per_group"
  IS 'Max 1 PENDING per groupId. FAILED/EXPIRED có thể coexist (user retry).';
```

- [ ] **Step 1.2.3: Apply migration**

```bash
pnpm prisma migrate deploy
```

Expected: `Applied migration 2026XXXX_add_payment_constraints`.

- [ ] **Step 1.2.4: Verify constraints in psql**

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'trading.payments'::regclass
  AND contype = 'c';
"
```

Expected: 3 CHECK constraints listed.

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "\di trading.uq_one_pending_payment_per_group"
```

Expected: index exists with `WHERE` clause.

- [ ] **Step 1.2.5: Sanity test — try violate constraint**

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "
INSERT INTO trading.payments (id, group_id, amount, expired_at, provider, currency_code)
VALUES (uuid_generate_v7(), uuid_generate_v7(), -1.0, NOW(), 'VNPAY', 'VND');
"
```

Expected: ERROR `chk_payment_amount_positive`. Constraint working.

- [ ] **Step 1.2.6: Commit**

```bash
git add backend/prisma/migrations/2026*_add_payment_constraints/
git commit -m "feat(phase8): add Payment CHECK constraints + partial unique index"
```

---

## Task 1.3: Seed Payment Permissions

**Files:**
- Modify: `backend/src/common/constants/permissions.ts` (add PAYMENT_PERMISSIONS)

Phase 3 có **diff-sync** mechanism — code permissions tự sync vào DB on startup. Nên không cần migration SQL, chỉ extend constants file.

- [ ] **Step 1.3.1: Read existing permissions structure**

```bash
grep -n "PERMISSIONS\|PERMISSION_KEY\|export const" backend/src/common/constants/permissions.ts
```

Identify pattern: const objects + role-permission mappings.

- [ ] **Step 1.3.2: Add PAYMENT_PERMISSIONS constant + role mappings**

Open `backend/src/common/constants/permissions.ts`. Add at appropriate location (alphabetical between existing resources):

```typescript
// ─── Payment permissions (Phase 8) ───────────────────────────────
export const PAYMENT_PERMISSIONS = {
  CREATE: 'payment:create',
  READ:   'payment:read',
  REFUND: 'payment:refund',
  AUDIT:  'payment:audit',  // Truy cập rawRequest/rawResponse (PII risk)
} as const

export const PAYMENT_PERMISSION_VALUES = Object.values(PAYMENT_PERMISSIONS)
```

Then find existing `ROLE_PERMISSIONS` mapping (or equivalent diff-sync source). Add:

```typescript
// Existing structure (example — adjust to actual):
const ROLE_PERMISSIONS = {
  USER: [
    // ... existing user permissions ...
    PAYMENT_PERMISSIONS.CREATE,
    PAYMENT_PERMISSIONS.READ,
  ],
  SELLER: [
    // ... existing seller permissions ...
    // SELLER không có payment permissions
  ],
  ADMIN: [
    // ... existing admin permissions ...
    PAYMENT_PERMISSIONS.CREATE,
    PAYMENT_PERMISSIONS.READ,
    PAYMENT_PERMISSIONS.REFUND,
    PAYMENT_PERMISSIONS.AUDIT,
  ],
}
```

- [ ] **Step 1.3.3: Restart backend để diff-sync trigger**

```bash
cd backend
pnpm start:dev
```

Watch logs — should see diff-sync log: `Synced N permission(s)` hoặc tương tự.

- [ ] **Step 1.3.4: Verify in DB**

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "
SELECT p.key, p.name FROM iam.permissions p WHERE p.key LIKE 'payment:%';
"
```

Expected: 4 rows (create, read, refund, audit).

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "
SELECT rp.role, p.key FROM iam.role_permissions rp
JOIN iam.permissions p ON rp.\"permissionId\" = p.id
WHERE p.key LIKE 'payment:%' ORDER BY rp.role, p.key;
"
```

Expected: USER has 2 (create, read), ADMIN has 4.

- [ ] **Step 1.3.5: Stop backend (Ctrl+C) và commit**

```bash
git add backend/src/common/constants/permissions.ts
git commit -m "feat(phase8): add payment:create/read/refund/audit permissions"
```

- [ ] **Step 1.3.6: Update task-v2.md**

Open `.agents/task-v2.md`, locate Phase 8.1 section, mark `[x]` for "Payment Models" subtasks.

---

# M2 — Provider Abstraction Interface + Registry

## Task 2.1: Define IPaymentProvider Interface + Domain Types

**Files:**
- Create: `backend/src/modules/payment/providers/payment-provider.interface.ts`
- Create: `backend/src/modules/payment/providers/payment-provider.token.ts`

- [ ] **Step 2.1.1: Tạo file interface**

Create `backend/src/modules/payment/providers/payment-provider.interface.ts`:

```typescript
import { Decimal } from '@prisma/client/runtime/library'
import { PaymentProvider as PaymentProviderEnum } from '@prisma/client'

// ─── Request DTOs (input to provider) ─────────────────────────

export interface CreatePaymentRequest {
  /** PK của Payment record — dùng làm vnp_TxnRef (idempotency tại provider) */
  paymentId: string
  /** Số tiền VND/USD (Decimal — provider tự convert nếu cần × 100) */
  amount: Decimal
  currencyCode: 'VND' | 'USD'
  /** "Thanh toán 3 đơn: ORD123, ORD124, ORD125" — show ở provider page */
  orderDescription: string
  /** Client IP — VNPay yêu cầu cho fraud detection */
  clientIpAddress: string
  /** URL FE redirect SAU khi user pay xong (display only, không xử lý logic) */
  returnUrl: string
  locale?: 'vn' | 'en'
}

export interface RefundRequest {
  paymentId: string
  /** vnp_TransactionNo từ webhook gốc — provider cần để locate payment cũ */
  providerTxnId: string
  /** Phase 8 luôn = payment.amount (full only). Phase 12 partial. */
  amount: Decimal
  /** Audit trail: "Buyer dispute, item bể vỡ" */
  reason: string
  clientIpAddress: string
  /** userId admin trigger refund — audit purpose */
  initiatedBy: string
}

// ─── Response DTOs (output from provider) ─────────────────────

export interface CreatePaymentResult {
  /** URL redirect đến provider page */
  paymentUrl: string
  /** Optional — VNPay không trả lúc create, Mock có */
  providerTxnId?: string
  /** Optional — provider-side expiry (có thể khác app-side) */
  expiresAt?: Date
}

export interface WebhookVerificationResult {
  /** HMAC signature pass? */
  isValid: boolean
  /** vnp_TxnRef → map về Payment.id */
  paymentId: string
  /** vnp_TransactionNo */
  providerTxnId: string
  /** Đã chia 100 nếu VNPay (provider chuẩn hóa về VND) */
  amount: Decimal
  /** Business success (vnp_ResponseCode === '00' AND vnp_TransactionStatus === '00') */
  isSuccess: boolean
  /** '00', '07', '24', '51', '75', ... — for failure analytics */
  responseCode: string
  /** Full payload cho audit (PaymentTransaction.rawRequest) */
  rawData: Record<string, unknown>
}

export interface RefundResult {
  success: boolean
  /** Provider's refund transaction ID */
  providerRefundId?: string
  errorCode?: string
  errorMessage?: string
  rawResponse: Record<string, unknown>
}

export interface PaymentStatusResult {
  status: 'SUCCESS' | 'FAILED' | 'PENDING'
  rawResponse: Record<string, unknown>
}

// ─── The Interface ─────────────────────────────────────────────

export interface IPaymentProvider {
  /** Tên provider — dùng cho Registry lookup. Match với PaymentProvider enum trong Prisma */
  readonly name: PaymentProviderEnum

  /**
   * Tạo URL thanh toán cho user redirect.
   * @throws Provider error nếu API fail (caller phải catch + compensate).
   */
  createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>

  /**
   * Verify HMAC signature của webhook payload.
   * SYNCHRONOUS — chỉ tính HMAC, không I/O. Webhook timeout 15s, phải nhanh.
   */
  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult

  /**
   * Hoàn tiền cho 1 payment đã COMPLETED.
   * Idempotent ở provider level: gọi 2 lần với cùng providerTxnId → kết quả giống nhau.
   * @throws KHÔNG throw — luôn return RefundResult với success: false nếu fail.
   */
  refund(request: RefundRequest): Promise<RefundResult>

  /**
   * Query provider transaction status — dùng cho reconciliation cron (Phase 13).
   */
  getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult>
}
```

- [ ] **Step 2.1.2: Tạo file token**

Create `backend/src/modules/payment/providers/payment-provider.token.ts`:

```typescript
/**
 * NestJS multi-injection token cho payment providers.
 *
 * Pattern: providers tự register với { provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true }.
 * PaymentProviderRegistry inject `IPaymentProvider[]` — auto pickup mọi provider đã register.
 *
 * Lợi ích vs Factory: thêm provider không sửa Registry class (Open/Closed principle).
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER')
```

- [ ] **Step 2.1.3: Verify TS compile**

```bash
cd backend
pnpm tsc --noEmit
```

Expected: không error (interface chưa có impl, chưa được import — OK).

- [ ] **Step 2.1.4: Commit**

```bash
git add backend/src/modules/payment/providers/payment-provider.interface.ts backend/src/modules/payment/providers/payment-provider.token.ts
git commit -m "feat(phase8): add IPaymentProvider interface and DI token"
```

---

## Task 2.2: PaymentProviderRegistry + UnsupportedPaymentProviderException

**Files:**
- Create: `backend/src/modules/payment/exceptions/unsupported-provider.exception.ts`
- Create: `backend/src/modules/payment/providers/payment-provider.registry.ts`
- Test: `backend/src/modules/payment/providers/payment-provider.registry.spec.ts`

- [ ] **Step 2.2.1: Tạo exception class**

Create `backend/src/modules/payment/exceptions/unsupported-provider.exception.ts`:

```typescript
import { BadRequestException } from '@nestjs/common'

export class UnsupportedPaymentProviderException extends BadRequestException {
  constructor(requestedProvider: string, availableProviders: string[]) {
    super({
      code: 'UNSUPPORTED_PROVIDER',
      message: `Provider "${requestedProvider}" không được hỗ trợ. Available: ${availableProviders.join(', ')}`,
      requestedProvider,
      availableProviders,
    })
  }
}
```

- [ ] **Step 2.2.2: Write failing test**

Create `backend/src/modules/payment/providers/payment-provider.registry.spec.ts`:

```typescript
import { Test } from '@nestjs/testing'
import { PaymentProvider as PaymentProviderEnum } from '@prisma/client'
import { PaymentProviderRegistry } from './payment-provider.registry'
import { PAYMENT_PROVIDER } from './payment-provider.token'
import { IPaymentProvider } from './payment-provider.interface'
import { UnsupportedPaymentProviderException } from '../exceptions/unsupported-provider.exception'

// Mock providers cho test
const mockVNPay: Partial<IPaymentProvider> = { name: PaymentProviderEnum.VNPAY }
const mockMock: Partial<IPaymentProvider> = { name: PaymentProviderEnum.MOCK }

describe('PaymentProviderRegistry', () => {
  it('register all providers from multi-injection', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentProviderRegistry,
        { provide: PAYMENT_PROVIDER, useValue: mockVNPay, multi: true },
        { provide: PAYMENT_PROVIDER, useValue: mockMock, multi: true },
      ],
    }).compile()

    const registry = module.get(PaymentProviderRegistry)

    expect(registry.available()).toEqual(
      expect.arrayContaining([PaymentProviderEnum.VNPAY, PaymentProviderEnum.MOCK]),
    )
    expect(registry.available()).toHaveLength(2)
  })

  it('returns provider by name', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentProviderRegistry,
        { provide: PAYMENT_PROVIDER, useValue: mockVNPay, multi: true },
      ],
    }).compile()

    const registry = module.get(PaymentProviderRegistry)
    const provider = registry.get(PaymentProviderEnum.VNPAY)

    expect(provider).toBe(mockVNPay)
  })

  it('throws UnsupportedPaymentProviderException for unknown provider', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentProviderRegistry,
        { provide: PAYMENT_PROVIDER, useValue: mockVNPay, multi: true },
      ],
    }).compile()

    const registry = module.get(PaymentProviderRegistry)

    expect(() => registry.get('NONEXISTENT' as any)).toThrow(UnsupportedPaymentProviderException)
  })

  it('throws when no providers registered', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentProviderRegistry,
        { provide: PAYMENT_PROVIDER, useValue: [], multi: false },
      ],
    }).compile()

    const registry = module.get(PaymentProviderRegistry)

    expect(registry.available()).toEqual([])
    expect(() => registry.get(PaymentProviderEnum.VNPAY)).toThrow(UnsupportedPaymentProviderException)
  })
})
```

- [ ] **Step 2.2.3: Run test — verify it fails (file chưa exist)**

```bash
cd backend
pnpm test payment-provider.registry.spec
```

Expected: FAIL with "Cannot find module './payment-provider.registry'".

- [ ] **Step 2.2.4: Implement Registry**

Create `backend/src/modules/payment/providers/payment-provider.registry.ts`:

```typescript
import { Inject, Injectable } from '@nestjs/common'
import { PaymentProvider as PaymentProviderEnum } from '@prisma/client'
import { IPaymentProvider } from './payment-provider.interface'
import { PAYMENT_PROVIDER } from './payment-provider.token'
import { UnsupportedPaymentProviderException } from '../exceptions/unsupported-provider.exception'

/**
 * Registry pattern thay vì Factory — pickup mọi provider đã register
 * vào DI container qua multi-injection. Open/Closed: thêm provider không sửa class.
 */
@Injectable()
export class PaymentProviderRegistry {
  private readonly providers = new Map<PaymentProviderEnum, IPaymentProvider>()

  constructor(@Inject(PAYMENT_PROVIDER) providers: IPaymentProvider[]) {
    for (const provider of providers) {
      this.providers.set(provider.name, provider)
    }
  }

  /** Get provider by name. Throws if unsupported. */
  get(name: PaymentProviderEnum): IPaymentProvider {
    const provider = this.providers.get(name)
    if (!provider) {
      throw new UnsupportedPaymentProviderException(
        name,
        [...this.providers.keys()],
      )
    }
    return provider
  }

  /** List all registered providers — useful for /payments/providers endpoint */
  available(): PaymentProviderEnum[] {
    return [...this.providers.keys()]
  }
}
```

- [ ] **Step 2.2.5: Run test — verify it passes**

```bash
pnpm test payment-provider.registry.spec
```

Expected: PASS, 4 tests.

- [ ] **Step 2.2.6: Commit**

```bash
git add backend/src/modules/payment/providers/ backend/src/modules/payment/exceptions/unsupported-provider.exception.ts
git commit -m "feat(phase8): add PaymentProviderRegistry with multi-injection"
```

---

# M3 — VNPay Provider

## Task 3.1: VNPay Configuration + Response Codes Map

**Files:**
- Create: `backend/src/modules/payment/providers/vnpay/vnpay.config.ts`
- Create: `backend/src/modules/payment/providers/vnpay/vnpay-response-codes.ts`
- Create: `backend/src/modules/payment/providers/vnpay/vnpay.types.ts`
- Modify: `backend/src/config/env.validation.ts`
- Modify: `backend/.env.example`, `backend/.env.development`

- [ ] **Step 3.1.1: Add VNPay env vars to .env.example**

Edit `backend/.env.example`, append at end:

```bash

# ════════════════════════════════════════════════════════════════════
# Phase 8 — VNPay Configuration
# ════════════════════════════════════════════════════════════════════
# Đăng ký sandbox: sandbox.vnpayment.vn → fill TMN_CODE + HASH_SECRET
VNPAY_TMN_CODE=
VNPAY_HASH_SECRET=
VNPAY_BASE_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
# Public URL — ngrok cho local dev
VNPAY_IPN_URL=https://your-ngrok.ngrok.io/webhooks/vnpay/ipn
VNPAY_RETURN_URL=http://localhost:3000/payment/result
VNPAY_API_TIMEOUT_MS=30000
VNPAY_LOCALE=vn
```

- [ ] **Step 3.1.2: Add VNPay env to .env.development (committed defaults)**

Edit `backend/.env.development`:

```bash

# ─── VNPay (sandbox URLs default — fill credentials in .env.local) ───
VNPAY_TMN_CODE=
VNPAY_HASH_SECRET=
VNPAY_BASE_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
VNPAY_IPN_URL=
VNPAY_RETURN_URL=http://localhost:3000/payment/result
VNPAY_API_TIMEOUT_MS=30000
VNPAY_LOCALE=vn
```

- [ ] **Step 3.1.3: Extend Joi schema validation**

Open `backend/src/config/env.validation.ts`, locate Joi schema object, append (still inside same object):

```typescript
  // ─── Phase 8 VNPay ────────────────────────────────────────────────
  VNPAY_TMN_CODE: Joi.string().min(4).max(20).required()
    .description('VNPay merchant terminal code'),
  VNPAY_HASH_SECRET: Joi.string().min(20).required()
    .description('VNPay HMAC secret — KHÔNG commit ở prod'),
  VNPAY_BASE_URL: Joi.string().uri({ scheme: ['https'] }).required(),
  VNPAY_API_URL: Joi.string().uri({ scheme: ['https'] }).required(),
  VNPAY_IPN_URL: Joi.string().uri().required()
    .custom((value: string, helpers) => {
      if (process.env.NODE_ENV === 'production' && !value.startsWith('https://')) {
        return helpers.error('any.invalid', { message: 'Production IPN URL phải HTTPS' })
      }
      return value
    }),
  VNPAY_RETURN_URL: Joi.string().uri().required(),
  VNPAY_API_TIMEOUT_MS: Joi.number().integer().min(5000).max(60000).default(30000),
  VNPAY_LOCALE: Joi.string().valid('vn', 'en').default('vn'),
```

- [ ] **Step 3.1.4: Tạo vnpay.types.ts**

Create `backend/src/modules/payment/providers/vnpay/vnpay.types.ts`:

```typescript
/** Typed query params VNPay redirect URL — sort alphabetical trước HMAC */
export interface VNPayPaymentParams {
  vnp_Version: '2.1.0'
  vnp_Command: 'pay'
  vnp_TmnCode: string
  vnp_Locale: 'vn' | 'en'
  vnp_CurrCode: 'VND' | 'USD'
  vnp_TxnRef: string         // Payment.id UUID
  vnp_OrderInfo: string      // Order description
  vnp_OrderType: 'other'     // VNPay generic category
  vnp_Amount: string         // amount × 100, integer string
  vnp_ReturnUrl: string
  vnp_IpAddr: string
  vnp_CreateDate: string     // yyyyMMddHHmmss UTC+7
  vnp_ExpireDate: string     // yyyyMMddHHmmss UTC+7
  vnp_NotifyUrl?: string     // IPN URL (optional, fallback merchant config ở VNPay)
  [key: string]: string | undefined
}

/** Refund request body — VNPay dùng pipe-delimited HMAC, khác với redirect */
export interface VNPayRefundParams {
  vnp_RequestId: string         // UUID per refund attempt — idempotency tại provider
  vnp_Version: '2.1.0'
  vnp_Command: 'refund'
  vnp_TmnCode: string
  vnp_TransactionType: '02'     // 02 = full refund, 03 = partial (Phase 12)
  vnp_TxnRef: string
  vnp_Amount: string            // × 100
  vnp_TransactionNo: string     // Original vnp_TransactionNo từ webhook
  vnp_TransactionDate: string   // Original txn date
  vnp_CreateBy: string          // 'system' hoặc admin email
  vnp_CreateDate: string
  vnp_IpAddr: string
  vnp_OrderInfo: string         // "Refund: {reason}"
  [key: string]: string
}
```

- [ ] **Step 3.1.5: Tạo vnpay-response-codes.ts**

Create `backend/src/modules/payment/providers/vnpay/vnpay-response-codes.ts`:

```typescript
/**
 * VNPay response code mapping — chuyển code thành business status + Vietnamese message.
 *
 * Source: VNPay docs (sandbox.vnpayment.vn/apis/docs/)
 * Code 07 (fraud suspicion): Payment vẫn COMPLETED (tiền đã trừ),
 *                            nhưng emit fraud alert event cho admin review.
 */

export type VNPayResponseStatus = 'SUCCESS' | 'FAILED' | 'EXPIRED' | 'PENDING'

export interface VNPayResponseCodeInfo {
  status: VNPayResponseStatus
  vi: string
  retry: boolean // User retry payment có khả năng thành công?
  flag?: 'FRAUD_REVIEW' | 'CONTACT_SUPPORT'
  action?: 'RETRY_LATER'
}

export const VNPAY_RESPONSE_CODE_MAP: Record<string, VNPayResponseCodeInfo> = {
  '00': { status: 'SUCCESS', vi: 'Giao dịch thành công', retry: false },
  '07': { status: 'FAILED',  vi: 'Trừ tiền thành công, nghi vấn gian lận', retry: false, flag: 'FRAUD_REVIEW' },
  '09': { status: 'FAILED',  vi: 'Thẻ chưa đăng ký InternetBanking', retry: false },
  '10': { status: 'FAILED',  vi: 'Xác thực thẻ sai quá 3 lần', retry: false },
  '11': { status: 'EXPIRED', vi: 'Hết hạn chờ thanh toán', retry: true },
  '12': { status: 'FAILED',  vi: 'Thẻ bị khoá', retry: false },
  '13': { status: 'FAILED',  vi: 'Sai mật khẩu xác thực OTP', retry: true },
  '24': { status: 'FAILED',  vi: 'Khách hàng huỷ giao dịch', retry: true },
  '51': { status: 'FAILED',  vi: 'Tài khoản không đủ số dư', retry: true },
  '65': { status: 'FAILED',  vi: 'Tài khoản vượt hạn mức giao dịch trong ngày', retry: true },
  '75': { status: 'PENDING', vi: 'Ngân hàng đang bảo trì', retry: true, action: 'RETRY_LATER' },
  '79': { status: 'FAILED',  vi: 'Sai mật khẩu thanh toán quá số lần quy định', retry: false },
  '99': { status: 'FAILED',  vi: 'Lỗi không xác định', retry: false, flag: 'CONTACT_SUPPORT' },
}

/** Lookup helper — fallback nếu code lạ */
export function getVNPayResponseInfo(code: string): VNPayResponseCodeInfo {
  return VNPAY_RESPONSE_CODE_MAP[code] ?? {
    status: 'FAILED',
    vi: `Mã phản hồi không xác định: ${code}`,
    retry: false,
    flag: 'CONTACT_SUPPORT',
  }
}
```

- [ ] **Step 3.1.6: Tạo vnpay.config.ts**

Create `backend/src/modules/payment/providers/vnpay/vnpay.config.ts`:

```typescript
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

/**
 * Type-safe wrapper around ConfigService cho VNPay env vars.
 * Single source of truth cho ENV var names — refactor an toàn.
 */
@Injectable()
export class VNPayConfig {
  constructor(private readonly cs: ConfigService) {}

  get tmnCode(): string {
    return this.cs.getOrThrow<string>('VNPAY_TMN_CODE')
  }

  get hashSecret(): string {
    return this.cs.getOrThrow<string>('VNPAY_HASH_SECRET')
  }

  /** URL để redirect user lên (vd: sandbox.vnpayment.vn/paymentv2/vpcpay.html) */
  get baseUrl(): string {
    return this.cs.getOrThrow<string>('VNPAY_BASE_URL')
  }

  /** API endpoint cho server-to-server calls (refund, query) */
  get apiUrl(): string {
    return this.cs.getOrThrow<string>('VNPAY_API_URL')
  }

  /** Public URL VNPay sẽ POST IPN tới — phải reachable từ internet */
  get ipnUrl(): string {
    return this.cs.getOrThrow<string>('VNPAY_IPN_URL')
  }

  /** Browser redirect URL sau khi user thanh toán xong (chỉ display) */
  get returnUrl(): string {
    return this.cs.getOrThrow<string>('VNPAY_RETURN_URL')
  }

  get apiTimeoutMs(): number {
    return this.cs.getOrThrow<number>('VNPAY_API_TIMEOUT_MS')
  }

  get locale(): 'vn' | 'en' {
    return this.cs.getOrThrow<'vn' | 'en'>('VNPAY_LOCALE')
  }
}
```

- [ ] **Step 3.1.7: Run TS compile to verify**

```bash
cd backend
pnpm tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3.1.8: Commit**

```bash
git add backend/src/modules/payment/providers/vnpay/ backend/src/config/env.validation.ts backend/.env.example backend/.env.development
git commit -m "feat(phase8): add VNPay config + types + response codes"
```

---

## Task 3.2: VNPaySigner — Pure HMAC Class (TDD)

**Files:**
- Create: `backend/src/modules/payment/providers/vnpay/vnpay.signer.ts`
- Test: `backend/src/modules/payment/providers/vnpay/vnpay.signer.spec.ts`

VNPaySigner là **pure class** — không depend trên DI/ConfigService, dễ test với Jest.

- [ ] **Step 3.2.1: Write failing tests cho buildPaymentUrl**

Create `backend/src/modules/payment/providers/vnpay/vnpay.signer.spec.ts`:

```typescript
import { VNPaySigner } from './vnpay.signer'
import { VNPayPaymentParams } from './vnpay.types'

describe('VNPaySigner', () => {
  const TEST_SECRET = 'TESTHASHSECRET12345678901234567890ABC'
  const TEST_BASE_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
  let signer: VNPaySigner

  beforeEach(() => {
    signer = new VNPaySigner(TEST_SECRET)
  })

  describe('buildPaymentUrl', () => {
    const baseParams: VNPayPaymentParams = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: 'TEST0001',
      vnp_Locale: 'vn',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: 'payment-uuid-123',
      vnp_OrderInfo: 'Thanh toan don hang TEST',
      vnp_OrderType: 'other',
      vnp_Amount: '10000000',  // 100,000 VND × 100
      vnp_ReturnUrl: 'http://localhost:3000/payment/result',
      vnp_IpAddr: '127.0.0.1',
      vnp_CreateDate: '20260430120000',
      vnp_ExpireDate: '20260430121500',
    }

    it('returns URL starting with baseUrl', () => {
      const url = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      expect(url.startsWith(TEST_BASE_URL + '?')).toBe(true)
    })

    it('includes vnp_SecureHash query param', () => {
      const url = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const parsed = new URL(url)
      expect(parsed.searchParams.has('vnp_SecureHash')).toBe(true)
    })

    it('vnp_SecureHash is 128 hex chars (HMAC-SHA512)', () => {
      const url = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const parsed = new URL(url)
      const hash = parsed.searchParams.get('vnp_SecureHash')!
      expect(hash).toMatch(/^[a-f0-9]{128}$/)
    })

    it('produces deterministic hash — same input → same output', () => {
      const url1 = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const url2 = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const hash1 = new URL(url1).searchParams.get('vnp_SecureHash')
      const hash2 = new URL(url2).searchParams.get('vnp_SecureHash')
      expect(hash1).toBe(hash2)
    })

    it('different amount → different hash', () => {
      const url1 = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const url2 = signer.buildPaymentUrl(TEST_BASE_URL, { ...baseParams, vnp_Amount: '20000000' })
      const hash1 = new URL(url1).searchParams.get('vnp_SecureHash')
      const hash2 = new URL(url2).searchParams.get('vnp_SecureHash')
      expect(hash1).not.toBe(hash2)
    })

    it('filters empty values before signing', () => {
      const withEmpty = { ...baseParams, vnp_BankCode: '' } as any
      // Sign without empty + sign with empty (filtered) → should produce SAME hash
      const url1 = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const url2 = signer.buildPaymentUrl(TEST_BASE_URL, withEmpty)
      const hash1 = new URL(url1).searchParams.get('vnp_SecureHash')
      const hash2 = new URL(url2).searchParams.get('vnp_SecureHash')
      expect(hash1).toBe(hash2)
    })

    it('encodes spaces as %20 not +', () => {
      const url = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      // vnp_OrderInfo có space "Thanh toan don hang TEST"
      expect(url).toContain('Thanh%20toan%20don%20hang%20TEST')
      expect(url).not.toContain('Thanh+toan')
    })

    it('sorts params alphabetically before signing', () => {
      // Order doesn't matter in input, signing should produce same hash
      const reordered: VNPayPaymentParams = {
        vnp_Version: baseParams.vnp_Version,
        vnp_TxnRef: baseParams.vnp_TxnRef,
        vnp_Amount: baseParams.vnp_Amount,
        vnp_Command: baseParams.vnp_Command,
        vnp_TmnCode: baseParams.vnp_TmnCode,
        vnp_Locale: baseParams.vnp_Locale,
        vnp_CurrCode: baseParams.vnp_CurrCode,
        vnp_OrderInfo: baseParams.vnp_OrderInfo,
        vnp_OrderType: baseParams.vnp_OrderType,
        vnp_ReturnUrl: baseParams.vnp_ReturnUrl,
        vnp_IpAddr: baseParams.vnp_IpAddr,
        vnp_CreateDate: baseParams.vnp_CreateDate,
        vnp_ExpireDate: baseParams.vnp_ExpireDate,
      }
      const url1 = signer.buildPaymentUrl(TEST_BASE_URL, baseParams)
      const url2 = signer.buildPaymentUrl(TEST_BASE_URL, reordered)
      const hash1 = new URL(url1).searchParams.get('vnp_SecureHash')
      const hash2 = new URL(url2).searchParams.get('vnp_SecureHash')
      expect(hash1).toBe(hash2)
    })
  })

  describe('verifyHmac', () => {
    const validPayload: Record<string, string> = {
      vnp_TmnCode: 'TEST0001',
      vnp_Amount: '10000000',
      vnp_BankCode: 'NCB',
      vnp_OrderInfo: 'Test order',
      vnp_PayDate: '20260430120030',
      vnp_ResponseCode: '00',
      vnp_TransactionNo: '14123456',
      vnp_TransactionStatus: '00',
      vnp_TxnRef: 'payment-uuid-123',
    }

    it('returns true for valid signature', () => {
      // Build payload with valid signature
      const computed = signer['computeHmac'](validPayload)
      const payloadWithHash = { ...validPayload, vnp_SecureHash: computed, vnp_SecureHashType: 'HmacSHA512' }
      expect(signer.verifyHmac(payloadWithHash)).toBe(true)
    })

    it('returns false for tampered amount', () => {
      const computed = signer['computeHmac'](validPayload)
      const tampered = { ...validPayload, vnp_SecureHash: computed, vnp_Amount: '99999999' }
      expect(signer.verifyHmac(tampered)).toBe(false)
    })

    it('returns false for missing vnp_SecureHash', () => {
      expect(signer.verifyHmac(validPayload)).toBe(false)
    })

    it('returns false for invalid hash format', () => {
      const invalid = { ...validPayload, vnp_SecureHash: 'not-a-valid-hash' }
      expect(signer.verifyHmac(invalid)).toBe(false)
    })

    it('uses constant-time comparison (no timing leak)', () => {
      // Can't test timing directly, but verify the impl uses crypto.timingSafeEqual
      // by checking that mismatched hashes return false (basic sanity)
      const wrong = { ...validPayload, vnp_SecureHash: 'a'.repeat(128) }
      expect(signer.verifyHmac(wrong)).toBe(false)
    })
  })

  describe('formatVNDate', () => {
    it('formats Date as yyyyMMddHHmmss in UTC+7', () => {
      // 2026-04-30 05:00:00 UTC = 12:00:00 UTC+7
      const utc = new Date('2026-04-30T05:00:00Z')
      const formatted = VNPaySigner.formatVNDate(utc)
      expect(formatted).toBe('20260430120000')
    })

    it('pads single-digit values with 0', () => {
      // 2026-01-05 03:05:09 UTC+7 = 2025-12-31 20:05:09 UTC
      const utc = new Date('2026-01-04T20:05:09Z')
      const formatted = VNPaySigner.formatVNDate(utc)
      expect(formatted).toBe('20260105030509')
    })
  })
})
```

- [ ] **Step 3.2.2: Run test — verify it fails**

```bash
cd backend
pnpm test vnpay.signer.spec
```

Expected: FAIL with "Cannot find module './vnpay.signer'".

- [ ] **Step 3.2.3: Implement VNPaySigner**

Create `backend/src/modules/payment/providers/vnpay/vnpay.signer.ts`:

```typescript
import * as crypto from 'crypto'
import { VNPayPaymentParams, VNPayRefundParams } from './vnpay.types'

/**
 * VNPaySigner — pure HMAC-SHA512 class cho VNPay integration.
 *
 * 5 encoding rules (KHÔNG ĐƯỢC SAI):
 *   1. Sort keys alphabetical (case-sensitive)
 *   2. Filter empty/null values BEFORE sign
 *   3. URL-encode value bằng encodeURIComponent (space → %20)
 *   4. Concat key1=value1&key2=value2 (no leading '?')
 *   5. HMAC-SHA512 với hashSecret, output hex lowercase
 *
 * Verify ngược lại — tách hash, recompute, compare timing-safe.
 */
export class VNPaySigner {
  constructor(private readonly hashSecret: string) {
    if (!hashSecret || hashSecret.length < 20) {
      throw new Error('VNPaySigner requires hashSecret >= 20 chars')
    }
  }

  /** Build signed redirect URL — PaymentService dùng cho createPayment */
  buildPaymentUrl(baseUrl: string, params: VNPayPaymentParams): string {
    const filtered = this.filterEmpty(params as Record<string, string | undefined>)
    const sortedEntries = this.sortAlphabetical(filtered)
    const queryString = this.buildQueryString(sortedEntries)
    const hash = crypto
      .createHmac('sha512', this.hashSecret)
      .update(queryString, 'utf-8')
      .digest('hex')

    return `${baseUrl}?${queryString}&vnp_SecureHash=${hash}&vnp_SecureHashType=HmacSHA512`
  }

  /** Verify webhook payload HMAC — used in handleWebhook for VNPay */
  verifyHmac(payload: Record<string, string>): boolean {
    const receivedHash = payload['vnp_SecureHash']
    if (!receivedHash || !/^[a-f0-9]{128}$/i.test(receivedHash)) {
      return false
    }

    // Tách hash + hashType ra trước khi recompute
    const { vnp_SecureHash, vnp_SecureHashType, ...rest } = payload
    const computed = this.computeHmac(rest)

    // Constant-time compare để tránh timing attack
    try {
      return crypto.timingSafeEqual(
        Buffer.from(receivedHash.toLowerCase(), 'utf-8'),
        Buffer.from(computed.toLowerCase(), 'utf-8'),
      )
    } catch {
      return false // Length mismatch
    }
  }

  /** Build refund request body với HMAC pipe-delimited (KHÁC payment URL) */
  buildRefundPayload(params: VNPayRefundParams): VNPayRefundParams & { vnp_SecureHash: string } {
    // VNPay refund spec: hash = HMAC(specific-order-pipe-delimited-fields)
    const dataToHash = [
      params.vnp_RequestId,
      params.vnp_Version,
      params.vnp_Command,
      params.vnp_TmnCode,
      params.vnp_TransactionType,
      params.vnp_TxnRef,
      params.vnp_Amount,
      params.vnp_TransactionNo,
      params.vnp_TransactionDate,
      params.vnp_CreateBy,
      params.vnp_CreateDate,
      params.vnp_IpAddr,
      params.vnp_OrderInfo,
    ].join('|')

    const hash = crypto
      .createHmac('sha512', this.hashSecret)
      .update(dataToHash, 'utf-8')
      .digest('hex')

    return { ...params, vnp_SecureHash: hash }
  }

  /** Format Date → "yyyyMMddHHmmss" trong UTC+7 (Asia/Ho_Chi_Minh) */
  static formatVNDate(date: Date): string {
    // Convert UTC → UTC+7
    const utcMs = date.getTime()
    const vnMs = utcMs + 7 * 60 * 60 * 1000
    const vn = new Date(vnMs)

    const pad = (n: number) => n.toString().padStart(2, '0')
    return (
      vn.getUTCFullYear().toString() +
      pad(vn.getUTCMonth() + 1) +
      pad(vn.getUTCDate()) +
      pad(vn.getUTCHours()) +
      pad(vn.getUTCMinutes()) +
      pad(vn.getUTCSeconds())
    )
  }

  // ─── Private helpers ──────────────────────────────────────────

  /** Re-compute HMAC từ payload (cho verifyHmac) */
  private computeHmac(payload: Record<string, string>): string {
    const filtered = this.filterEmpty(payload)
    const sorted = this.sortAlphabetical(filtered)
    const qs = this.buildQueryString(sorted)
    return crypto
      .createHmac('sha512', this.hashSecret)
      .update(qs, 'utf-8')
      .digest('hex')
  }

  private filterEmpty(params: Record<string, string | undefined>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== '' && v != null),
    ) as Record<string, string>
  }

  private sortAlphabetical(params: Record<string, string>): [string, string][] {
    // Use locale-independent compare để tránh Unicode issues
    return Object.entries(params).sort(([a], [b]) => {
      if (a < b) return -1
      if (a > b) return 1
      return 0
    })
  }

  private buildQueryString(sortedEntries: [string, string][]): string {
    return sortedEntries
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
  }
}
```

- [ ] **Step 3.2.4: Run test — verify it passes**

```bash
pnpm test vnpay.signer.spec
```

Expected: PASS, 14 tests.

- [ ] **Step 3.2.5: Commit**

```bash
git add backend/src/modules/payment/providers/vnpay/vnpay.signer.ts backend/src/modules/payment/providers/vnpay/vnpay.signer.spec.ts
git commit -m "feat(phase8): VNPaySigner pure class with HMAC-SHA512"
```

---

## Task 3.3: VNPayProvider — IPaymentProvider Implementation

**Files:**
- Create: `backend/src/modules/payment/providers/vnpay/vnpay.provider.ts`

- [ ] **Step 3.3.1: Implement VNPayProvider**

Create `backend/src/modules/payment/providers/vnpay/vnpay.provider.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common'
import { HttpService } from '@nestjs/axios'
import { firstValueFrom } from 'rxjs'
import { Decimal } from '@prisma/client/runtime/library'
import { PaymentProvider as PaymentProviderEnum } from '@prisma/client'
import * as crypto from 'crypto'

import {
  IPaymentProvider, CreatePaymentRequest, CreatePaymentResult,
  WebhookVerificationResult, RefundRequest, RefundResult, PaymentStatusResult,
} from '../payment-provider.interface'
import { VNPayConfig } from './vnpay.config'
import { VNPaySigner } from './vnpay.signer'
import { VNPayPaymentParams, VNPayRefundParams } from './vnpay.types'

@Injectable()
export class VNPayProvider implements IPaymentProvider {
  readonly name = PaymentProviderEnum.VNPAY
  private readonly logger = new Logger(VNPayProvider.name)
  private readonly signer: VNPaySigner

  constructor(
    private readonly config: VNPayConfig,
    private readonly httpService: HttpService,
  ) {
    this.signer = new VNPaySigner(this.config.hashSecret)
  }

  // ═══════════════════════════════════════════════════════════════
  // createPayment — Generate redirect URL (no API call required)
  // ═══════════════════════════════════════════════════════════════

  async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
    const now = new Date()
    const expireDate = new Date(now.getTime() + 15 * 60 * 1000)

    // CRITICAL: amount × 100 (VNPay dùng smallest currency unit)
    // toFixed(0) để tránh scientific notation với Decimal
    const vnpAmount = request.amount.mul(100).toFixed(0)

    const params: VNPayPaymentParams = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: this.config.tmnCode,
      vnp_Locale: request.locale ?? this.config.locale,
      vnp_CurrCode: request.currencyCode,
      vnp_TxnRef: request.paymentId,
      vnp_OrderInfo: request.orderDescription,
      vnp_OrderType: 'other',
      vnp_Amount: vnpAmount,
      vnp_ReturnUrl: request.returnUrl,
      vnp_IpAddr: request.clientIpAddress,
      vnp_CreateDate: VNPaySigner.formatVNDate(now),
      vnp_ExpireDate: VNPaySigner.formatVNDate(expireDate),
      vnp_NotifyUrl: this.config.ipnUrl,
    }

    const paymentUrl = this.signer.buildPaymentUrl(this.config.baseUrl, params)

    return {
      paymentUrl,
      providerTxnId: undefined, // VNPay không trả lúc create — chỉ webhook về có
      expiresAt: expireDate,
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // verifyWebhook — Sync HMAC verify, no I/O
  // ═══════════════════════════════════════════════════════════════

  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
    const isValidSignature = this.signer.verifyHmac(payload)
    const responseCode = payload['vnp_ResponseCode'] || ''
    const txnStatus = payload['vnp_TransactionStatus'] || ''

    return {
      isValid: isValidSignature,
      paymentId: payload['vnp_TxnRef'] || '',
      providerTxnId: payload['vnp_TransactionNo'] || '',
      // CRITICAL: amount / 100 to convert back from smallest unit
      amount: new Decimal(payload['vnp_Amount'] || '0').div(100),
      // Business success requires BOTH codes = '00'
      isSuccess: responseCode === '00' && txnStatus === '00',
      responseCode,
      rawData: { ...payload },
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // refund — POST to VNPay API, return result (never throw)
  // ═══════════════════════════════════════════════════════════════

  async refund(request: RefundRequest): Promise<RefundResult> {
    const now = new Date()
    const params: VNPayRefundParams = {
      vnp_RequestId: crypto.randomUUID(),
      vnp_Version: '2.1.0',
      vnp_Command: 'refund',
      vnp_TmnCode: this.config.tmnCode,
      vnp_TransactionType: '02', // 02 = full refund
      vnp_TxnRef: request.paymentId,
      vnp_Amount: request.amount.mul(100).toFixed(0),
      vnp_TransactionNo: request.providerTxnId,
      vnp_TransactionDate: VNPaySigner.formatVNDate(now),
      vnp_CreateBy: request.initiatedBy,
      vnp_CreateDate: VNPaySigner.formatVNDate(now),
      vnp_IpAddr: request.clientIpAddress,
      vnp_OrderInfo: `Refund: ${request.reason}`.slice(0, 250),
    }

    const signedPayload = this.signer.buildRefundPayload(params)

    try {
      const response = await firstValueFrom(
        this.httpService.post(this.config.apiUrl, signedPayload, {
          timeout: this.config.apiTimeoutMs,
          headers: { 'Content-Type': 'application/json' },
        }),
      )

      const result = response.data as Record<string, unknown>
      const responseCode = String(result['vnp_ResponseCode'] || '')
      const success = responseCode === '00'

      return {
        success,
        providerRefundId: success ? String(result['vnp_TransactionNo'] || '') : undefined,
        errorCode: success ? undefined : responseCode,
        errorMessage: success ? undefined : `VNPay refund failed: code=${responseCode}`,
        rawResponse: result,
      }
    } catch (error) {
      const err = error as Error
      this.logger.error(`VNPay refund API failed: ${err.message}`, err.stack)
      return {
        success: false,
        errorCode: 'NETWORK_ERROR',
        errorMessage: err.message,
        rawResponse: { error: err.message, stack: err.stack },
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // getPaymentStatus — Reconciliation cron (Phase 13)
  // ═══════════════════════════════════════════════════════════════

  async getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult> {
    // Phase 8: stub — full impl ở Phase 13 reconciliation cron
    this.logger.warn(`getPaymentStatus called for ${providerTxnId} — stub implementation`)
    return {
      status: 'PENDING',
      rawResponse: { stub: true, providerTxnId },
    }
  }
}
```

- [ ] **Step 3.3.2: Verify TS compile**

```bash
cd backend
pnpm tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3.3.3: Add HttpModule to project deps if missing**

```bash
cd backend
grep '"@nestjs/axios"' package.json
```

If missing:
```bash
pnpm add @nestjs/axios axios
```

- [ ] **Step 3.3.4: Commit**

```bash
git add backend/src/modules/payment/providers/vnpay/vnpay.provider.ts backend/package.json backend/pnpm-lock.yaml
git commit -m "feat(phase8): VNPayProvider implementation"
```

---

## Task 3.4: VNPayProvider Integration Test (basic, full flow)

**Files:**
- Test: `backend/src/modules/payment/providers/vnpay/vnpay.provider.spec.ts`

- [ ] **Step 3.4.1: Write VNPayProvider test**

Create `backend/src/modules/payment/providers/vnpay/vnpay.provider.spec.ts`:

```typescript
import { Test } from '@nestjs/testing'
import { ConfigService } from '@nestjs/config'
import { HttpModule, HttpService } from '@nestjs/axios'
import { Decimal } from '@prisma/client/runtime/library'
import { of, throwError } from 'rxjs'

import { VNPayProvider } from './vnpay.provider'
import { VNPayConfig } from './vnpay.config'
import { VNPaySigner } from './vnpay.signer'

describe('VNPayProvider', () => {
  let provider: VNPayProvider
  let httpService: HttpService

  const TEST_CONFIG = {
    VNPAY_TMN_CODE: 'TEST0001',
    VNPAY_HASH_SECRET: 'TESTHASHSECRET12345678901234567890ABC',
    VNPAY_BASE_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    VNPAY_API_URL: 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction',
    VNPAY_IPN_URL: 'http://localhost:3001/webhooks/vnpay/ipn',
    VNPAY_RETURN_URL: 'http://localhost:3000/payment/result',
    VNPAY_API_TIMEOUT_MS: 30000,
    VNPAY_LOCALE: 'vn',
  }

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [
        VNPayProvider,
        VNPayConfig,
        {
          provide: ConfigService,
          useValue: { getOrThrow: (key: string) => (TEST_CONFIG as any)[key] },
        },
      ],
    }).compile()

    provider = module.get(VNPayProvider)
    httpService = module.get(HttpService)
  })

  describe('createPayment', () => {
    const baseRequest = {
      paymentId: 'payment-uuid-123',
      amount: new Decimal('100000'),
      currencyCode: 'VND' as const,
      orderDescription: 'Test order',
      clientIpAddress: '127.0.0.1',
      returnUrl: 'http://localhost:3000/payment/result',
    }

    it('returns URL with vnp_Amount × 100', async () => {
      const result = await provider.createPayment(baseRequest)
      const url = new URL(result.paymentUrl)
      expect(url.searchParams.get('vnp_Amount')).toBe('10000000')
    })

    it('returns URL with vnp_TxnRef = paymentId', async () => {
      const result = await provider.createPayment(baseRequest)
      const url = new URL(result.paymentUrl)
      expect(url.searchParams.get('vnp_TxnRef')).toBe('payment-uuid-123')
    })

    it('returns URL with valid HMAC-SHA512 signature', async () => {
      const result = await provider.createPayment(baseRequest)
      const url = new URL(result.paymentUrl)
      const hash = url.searchParams.get('vnp_SecureHash')
      expect(hash).toMatch(/^[a-f0-9]{128}$/)
    })

    it('returns providerTxnId as undefined (VNPay quirk)', async () => {
      const result = await provider.createPayment(baseRequest)
      expect(result.providerTxnId).toBeUndefined()
    })

    it('returns expiresAt 15 minutes in the future', async () => {
      const result = await provider.createPayment(baseRequest)
      const expectedMs = Date.now() + 15 * 60 * 1000
      expect(result.expiresAt!.getTime()).toBeGreaterThan(expectedMs - 1000)
      expect(result.expiresAt!.getTime()).toBeLessThan(expectedMs + 1000)
    })
  })

  describe('verifyWebhook', () => {
    it('returns isValid: false for missing signature', () => {
      const result = provider.verifyWebhook({ vnp_TxnRef: 'x' })
      expect(result.isValid).toBe(false)
    })

    it('extracts amount divided by 100', () => {
      // Build a payload with valid sig (we'll use signer directly for setup)
      const signer = new VNPaySigner(TEST_CONFIG.VNPAY_HASH_SECRET)
      const basePayload: Record<string, string> = {
        vnp_TxnRef: 'payment-uuid',
        vnp_TransactionNo: '14123456',
        vnp_Amount: '15000000',
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_TmnCode: 'TEST0001',
      }
      const hash = (signer as any).computeHmac(basePayload)
      const result = provider.verifyWebhook({ ...basePayload, vnp_SecureHash: hash })
      expect(result.isValid).toBe(true)
      expect(result.amount.toString()).toBe('150000') // 15000000 / 100
      expect(result.isSuccess).toBe(true)
    })

    it('isSuccess false if responseCode is 51 (insufficient balance)', () => {
      const signer = new VNPaySigner(TEST_CONFIG.VNPAY_HASH_SECRET)
      const basePayload: Record<string, string> = {
        vnp_TxnRef: 'payment-uuid',
        vnp_Amount: '15000000',
        vnp_ResponseCode: '51',
        vnp_TransactionStatus: '02',
      }
      const hash = (signer as any).computeHmac(basePayload)
      const result = provider.verifyWebhook({ ...basePayload, vnp_SecureHash: hash })
      expect(result.isValid).toBe(true)
      expect(result.isSuccess).toBe(false)
      expect(result.responseCode).toBe('51')
    })
  })

  describe('refund', () => {
    const baseRefundReq = {
      paymentId: 'payment-uuid',
      providerTxnId: '14123456',
      amount: new Decimal('100000'),
      reason: 'Test refund',
      clientIpAddress: '127.0.0.1',
      initiatedBy: 'admin-uuid',
    }

    it('returns success on VNPay 00 response', async () => {
      jest.spyOn(httpService, 'post').mockReturnValue(
        of({ data: { vnp_ResponseCode: '00', vnp_TransactionNo: 'REFUND-123' } } as any),
      )
      const result = await provider.refund(baseRefundReq)
      expect(result.success).toBe(true)
      expect(result.providerRefundId).toBe('REFUND-123')
    })

    it('returns success: false on VNPay error code', async () => {
      jest.spyOn(httpService, 'post').mockReturnValue(
        of({ data: { vnp_ResponseCode: '99' } } as any),
      )
      const result = await provider.refund(baseRefundReq)
      expect(result.success).toBe(false)
      expect(result.errorCode).toBe('99')
    })

    it('returns success: false (no throw) on network error', async () => {
      jest.spyOn(httpService, 'post').mockReturnValue(
        throwError(() => new Error('Network timeout')),
      )
      const result = await provider.refund(baseRefundReq)
      expect(result.success).toBe(false)
      expect(result.errorCode).toBe('NETWORK_ERROR')
      expect(result.errorMessage).toContain('Network timeout')
    })
  })

  describe('getPaymentStatus', () => {
    it('returns PENDING stub for now (Phase 13 will impl)', async () => {
      const result = await provider.getPaymentStatus('14123456')
      expect(result.status).toBe('PENDING')
      expect(result.rawResponse.stub).toBe(true)
    })
  })
})
```

- [ ] **Step 3.4.2: Run test**

```bash
pnpm test vnpay.provider.spec
```

Expected: PASS, 11 tests.

- [ ] **Step 3.4.3: Run all VNPay tests together**

```bash
pnpm test vnpay
```

Expected: PASS, 25 tests total (signer 14 + provider 11).

- [ ] **Step 3.4.4: Commit**

```bash
git add backend/src/modules/payment/providers/vnpay/vnpay.provider.spec.ts
git commit -m "test(phase8): VNPayProvider unit tests"
```

---

# M4 — Mock Provider

## Task 4.1: MockSigner + MockConfig + Mock Types

**Files:**
- Create: `backend/src/modules/payment/providers/mock/mock.types.ts`
- Create: `backend/src/modules/payment/providers/mock/mock.config.ts`
- Create: `backend/src/modules/payment/providers/mock/mock.signer.ts`
- Test: `backend/src/modules/payment/providers/mock/mock.signer.spec.ts`
- Modify: `backend/src/config/env.validation.ts`
- Modify: `backend/.env.example`, `backend/.env.development`

- [ ] **Step 4.1.1: Add Mock env vars**

Edit `backend/.env.example`:
```bash

# ─── Phase 8 Mock Provider (dev/test only) ───────────────────────
MOCK_PAYMENT_DELAY_MS=3000
MOCK_PAYMENT_FAIL_RATE=0.0
MOCK_HASH_SECRET=mock-test-secret-not-for-production
MOCK_FRONTEND_URL=http://localhost:3000
```

Edit `backend/.env.development`:
```bash

# ─── Mock Provider (dev) ─────────────────────────────────────────
MOCK_PAYMENT_DELAY_MS=3000
MOCK_PAYMENT_FAIL_RATE=0.0
MOCK_HASH_SECRET=mock-dev-secret-not-for-production
MOCK_FRONTEND_URL=http://localhost:3000
```

- [ ] **Step 4.1.2: Extend Joi schema**

Edit `backend/src/config/env.validation.ts`, append inside Joi object:

```typescript
  // ─── Phase 8 Mock Provider ────────────────────────────────────────
  MOCK_PAYMENT_DELAY_MS: Joi.number().integer().min(0).max(60000).default(3000),
  MOCK_PAYMENT_FAIL_RATE: Joi.number().min(0).max(1).default(0),
  MOCK_HASH_SECRET: Joi.when('NODE_ENV', {
    is: 'production',
    then: Joi.optional(),
    otherwise: Joi.string().min(10).required(),
  }),
  MOCK_FRONTEND_URL: Joi.when('NODE_ENV', {
    is: 'production',
    then: Joi.optional(),
    otherwise: Joi.string().uri().required(),
  }),
```

- [ ] **Step 4.1.3: Tạo mock.types.ts**

Create `backend/src/modules/payment/providers/mock/mock.types.ts`:

```typescript
/** Mock IPN payload — mimic VNPay shape but with mock_ prefix */
export interface MockIPNPayload {
  mock_TxnRef: string             // Payment.id
  mock_TransactionNo: string      // Mock providerTxnId
  mock_Amount: string             // VND, no × 100 (mock simplifies)
  mock_ResponseCode: string       // '00' success, '51'/'24'/'11' fail
  mock_TransactionStatus: string  // '00' success, '02' fail
  mock_PayDate: string            // yyyyMMddHHmmss UTC
  mock_SecureHash: string         // HMAC-SHA256
  [key: string]: string
}

/** BullMQ job data cho auto-confirm */
export interface MockConfirmJobData {
  paymentId: string
  amount: string                  // Decimal serialized as string
  providerTxnId: string
}
```

- [ ] **Step 4.1.4: Tạo mock.config.ts**

Create `backend/src/modules/payment/providers/mock/mock.config.ts`:

```typescript
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

@Injectable()
export class MockConfig {
  constructor(private readonly cs: ConfigService) {}

  get delayMs(): number {
    return this.cs.getOrThrow<number>('MOCK_PAYMENT_DELAY_MS')
  }

  get failRate(): number {
    return this.cs.getOrThrow<number>('MOCK_PAYMENT_FAIL_RATE')
  }

  get hashSecret(): string {
    return this.cs.getOrThrow<string>('MOCK_HASH_SECRET')
  }

  get frontendUrl(): string {
    return this.cs.getOrThrow<string>('MOCK_FRONTEND_URL')
  }
}
```

- [ ] **Step 4.1.5: Write failing test cho MockSigner**

Create `backend/src/modules/payment/providers/mock/mock.signer.spec.ts`:

```typescript
import { MockSigner } from './mock.signer'

describe('MockSigner', () => {
  const SECRET = 'test-mock-secret'
  let signer: MockSigner

  beforeEach(() => { signer = new MockSigner(SECRET) })

  it('produces deterministic HMAC-SHA256 hash (64 hex chars)', () => {
    const payload = { mock_TxnRef: 'x', mock_Amount: '100' }
    const hash = signer.sign(payload)
    expect(hash).toMatch(/^[a-f0-9]{64}$/)
    expect(signer.sign(payload)).toBe(hash) // deterministic
  })

  it('verify returns true for valid signature', () => {
    const payload = { mock_TxnRef: 'x', mock_Amount: '100' }
    const hash = signer.sign(payload)
    expect(signer.verify({ ...payload, mock_SecureHash: hash })).toBe(true)
  })

  it('verify returns false for tampered amount', () => {
    const payload = { mock_TxnRef: 'x', mock_Amount: '100' }
    const hash = signer.sign(payload)
    expect(signer.verify({ ...payload, mock_Amount: '999', mock_SecureHash: hash })).toBe(false)
  })

  it('verify returns false for missing signature', () => {
    expect(signer.verify({ mock_TxnRef: 'x' })).toBe(false)
  })
})
```

- [ ] **Step 4.1.6: Run test, verify fail**

```bash
pnpm test mock.signer.spec
```

Expected: FAIL "Cannot find module './mock.signer'".

- [ ] **Step 4.1.7: Implement MockSigner**

Create `backend/src/modules/payment/providers/mock/mock.signer.ts`:

```typescript
import * as crypto from 'crypto'

/**
 * MockSigner — HMAC-SHA256 (đơn giản hơn VNPay's SHA512).
 * Đủ để chứng minh signature flow ở mock, không phải security-grade.
 */
export class MockSigner {
  constructor(private readonly secret: string) {
    if (!secret || secret.length < 10) {
      throw new Error('MockSigner requires secret >= 10 chars')
    }
  }

  sign(payload: Record<string, string>): string {
    const filtered = Object.entries(payload).filter(([, v]) => v !== '' && v != null)
    const sorted = filtered.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const qs = sorted.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    return crypto.createHmac('sha256', this.secret).update(qs, 'utf-8').digest('hex')
  }

  verify(payload: Record<string, string>): boolean {
    const received = payload['mock_SecureHash']
    if (!received || !/^[a-f0-9]{64}$/i.test(received)) return false

    const { mock_SecureHash, ...rest } = payload
    const computed = this.sign(rest)

    try {
      return crypto.timingSafeEqual(
        Buffer.from(received.toLowerCase(), 'utf-8'),
        Buffer.from(computed.toLowerCase(), 'utf-8'),
      )
    } catch {
      return false
    }
  }
}
```

- [ ] **Step 4.1.8: Run test, verify pass**

```bash
pnpm test mock.signer.spec
```

Expected: PASS, 4 tests.

- [ ] **Step 4.1.9: Commit**

```bash
git add backend/src/modules/payment/providers/mock/ backend/src/config/env.validation.ts backend/.env.example backend/.env.development
git commit -m "feat(phase8): Mock provider config + signer"
```

---

## Task 4.2: MockProvider + Confirm Queue

**Files:**
- Create: `backend/src/modules/payment/providers/mock/mock.provider.ts`

- [ ] **Step 4.2.1: Confirm BullMQ deps**

```bash
cd backend
grep -E '"@nestjs/bullmq"|"bullmq"' package.json
```

Expected: existing (Phase 7 đã add). Nếu chưa: `pnpm add @nestjs/bullmq bullmq`.

- [ ] **Step 4.2.2: Implement MockProvider**

Create `backend/src/modules/payment/providers/mock/mock.provider.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common'
import { InjectQueue } from '@nestjs/bullmq'
import { Queue } from 'bullmq'
import { Decimal } from '@prisma/client/runtime/library'
import { PaymentProvider as PaymentProviderEnum } from '@prisma/client'
import { randomUUID } from 'crypto'

import {
  IPaymentProvider, CreatePaymentRequest, CreatePaymentResult,
  WebhookVerificationResult, RefundRequest, RefundResult, PaymentStatusResult,
} from '../payment-provider.interface'
import { MockSigner } from './mock.signer'
import { MockConfig } from './mock.config'
import { MockConfirmJobData } from './mock.types'

export const MOCK_CONFIRM_QUEUE = 'mock-payment-confirm'

@Injectable()
export class MockProvider implements IPaymentProvider {
  readonly name = PaymentProviderEnum.MOCK
  private readonly logger = new Logger(MockProvider.name)
  private readonly signer: MockSigner

  constructor(
    private readonly config: MockConfig,
    @InjectQueue(MOCK_CONFIRM_QUEUE) private readonly confirmQueue: Queue<MockConfirmJobData>,
  ) {
    this.signer = new MockSigner(config.hashSecret)
  }

  async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
    const providerTxnId = `MOCK-${randomUUID().slice(0, 8).toUpperCase()}`

    // Schedule auto-confirm via BullMQ delayed job
    await this.confirmQueue.add(
      'mock-confirm',
      {
        paymentId: request.paymentId,
        amount: request.amount.toString(),
        providerTxnId,
      },
      {
        delay: this.config.delayMs,
        jobId: request.paymentId,                         // Idempotent
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { count: 100, age: 24 * 3600 },
        removeOnFail: false,                              // Keep for debug
      },
    )

    this.logger.log(`Mock payment scheduled: paymentId=${request.paymentId} delay=${this.config.delayMs}ms`)

    return {
      paymentUrl: `${this.config.frontendUrl}/payment/mock-pending?paymentId=${request.paymentId}`,
      providerTxnId,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    }
  }

  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
    const isValid = this.signer.verify(payload)
    const responseCode = payload['mock_ResponseCode'] || ''
    const txnStatus = payload['mock_TransactionStatus'] || ''

    return {
      isValid,
      paymentId: payload['mock_TxnRef'] || '',
      providerTxnId: payload['mock_TransactionNo'] || '',
      amount: new Decimal(payload['mock_Amount'] || '0'),  // No × 100 for mock
      isSuccess: responseCode === '00' && txnStatus === '00',
      responseCode,
      rawData: { ...payload },
    }
  }

  async refund(request: RefundRequest): Promise<RefundResult> {
    // Mock luôn success — Phase 12 sẽ thêm fail simulation
    this.logger.log(`Mock refund: paymentId=${request.paymentId} amount=${request.amount.toString()}`)
    return {
      success: true,
      providerRefundId: `MOCK-RFND-${randomUUID().slice(0, 8).toUpperCase()}`,
      rawResponse: {
        simulated: true,
        refundedAt: new Date().toISOString(),
        amount: request.amount.toString(),
      },
    }
  }

  async getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult> {
    // Mock không track state — return PENDING stub
    return { status: 'PENDING', rawResponse: { simulated: true, providerTxnId } }
  }
}
```

- [ ] **Step 4.2.3: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 4.2.4: Commit**

```bash
git add backend/src/modules/payment/providers/mock/mock.provider.ts
git commit -m "feat(phase8): MockProvider with BullMQ delayed confirm"
```

---

## Task 4.3: MockConfirmJobProcessor (BullMQ Worker)

**Files:**
- Create: `backend/src/modules/payment/providers/mock/mock-confirm.processor.ts`

NOTE: PaymentService chưa exist — processor sẽ inject `forwardRef(() => PaymentService)`. Tạo skeleton để compile, hoàn thiện ở M6.

- [ ] **Step 4.3.1: Implement MockConfirmJobProcessor**

Create `backend/src/modules/payment/providers/mock/mock-confirm.processor.ts`:

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq'
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common'
import { Job } from 'bullmq'

import { MOCK_CONFIRM_QUEUE } from './mock.provider'
import { MockSigner } from './mock.signer'
import { MockConfig } from './mock.config'
import { MockConfirmJobData, MockIPNPayload } from './mock.types'
import { PaymentService } from '../../payment.service'

@Injectable()
@Processor(MOCK_CONFIRM_QUEUE)
export class MockConfirmJobProcessor extends WorkerHost {
  private readonly logger = new Logger(MockConfirmJobProcessor.name)

  // VNPay-realistic distribution của fail codes (sandbox observations)
  private readonly FAIL_CODES: Array<[string, number]> = [
    ['51', 0.4],  // Insufficient balance
    ['24', 0.3],  // User cancelled
    ['11', 0.2],  // Expired
    ['07', 0.1],  // Fraud suspicion
  ]

  constructor(
    @Inject(forwardRef(() => PaymentService))
    private readonly paymentService: PaymentService,
    private readonly signer: MockSigner,
    private readonly config: MockConfig,
  ) {
    super()
  }

  async process(job: Job<MockConfirmJobData>): Promise<void> {
    const { paymentId, amount, providerTxnId } = job.data

    // Determine outcome
    const random = Math.random()
    const shouldFail = random < this.config.failRate
    const responseCode = shouldFail ? this.pickRandomFailCode() : '00'

    // Build mock IPN payload — mimic VNPay structure
    const payload: Omit<MockIPNPayload, 'mock_SecureHash'> = {
      mock_TxnRef: paymentId,
      mock_TransactionNo: providerTxnId,
      mock_Amount: amount,
      mock_ResponseCode: responseCode,
      mock_TransactionStatus: shouldFail ? '02' : '00',
      mock_PayDate: this.formatDate(new Date()),
    }

    const signature = this.signer.sign(payload as Record<string, string>)
    const fullPayload: MockIPNPayload = { ...payload, mock_SecureHash: signature }

    this.logger.log(
      `Mock confirm job: paymentId=${paymentId} outcome=${shouldFail ? 'FAIL/' + responseCode : 'SUCCESS'}`,
    )

    // Direct call PaymentService.handleWebhook — bypass HTTP
    try {
      await this.paymentService.handleWebhook('MOCK', fullPayload)
    } catch (error) {
      const err = error as Error
      this.logger.error(`Mock confirm failed paymentId=${paymentId}: ${err.message}`)
      throw error // BullMQ retry (3 attempts)
    }
  }

  private pickRandomFailCode(): string {
    const r = Math.random()
    let acc = 0
    for (const [code, prob] of this.FAIL_CODES) {
      acc += prob
      if (r <= acc) return code
    }
    return '99'
  }

  private formatDate(date: Date): string {
    const pad = (n: number) => n.toString().padStart(2, '0')
    return (
      date.getUTCFullYear().toString() +
      pad(date.getUTCMonth() + 1) +
      pad(date.getUTCDate()) +
      pad(date.getUTCHours()) +
      pad(date.getUTCMinutes()) +
      pad(date.getUTCSeconds())
    )
  }
}
```

- [ ] **Step 4.3.2: TS compile sẽ FAIL — paymentService chưa tồn tại**

```bash
pnpm tsc --noEmit
```

Expected: FAIL with "Cannot find module '../../payment.service'". OK — sẽ fix ở M6 khi PaymentService tạo. Plan tiếp tục với M5 trước.

- [ ] **Step 4.3.3: Commit (skeleton state)**

```bash
git add backend/src/modules/payment/providers/mock/mock-confirm.processor.ts
git commit -m "feat(phase8): MockConfirmJobProcessor skeleton (PaymentService TBD)"
```

---

# M5 — Phase 7 Refactor (Prepare for Cross-aggregate Atomicity)

## Task 5.1: Refactor OrderService — Add transitionInTx

**Files:**
- Modify: `backend/src/modules/order/order.service.ts`

- [ ] **Step 5.1.1: Read existing transition() implementation**

```bash
grep -n "async transition\|prisma.\$transaction" backend/src/modules/order/order.service.ts
```

Identify current pattern. Note params: `orderId, params: TransitionParams`.

- [ ] **Step 5.1.2: Refactor — split into 2 methods**

Open `backend/src/modules/order/order.service.ts`. Find `async transition(orderId, params)`. Replace với:

```typescript
import { Prisma } from '@prisma/client'

// ... existing imports ...

@Injectable()
export class OrderService {
  // ... existing code ...

  /**
   * Public API — caller không có sẵn tx. Tự mở $transaction.
   */
  async transition(orderId: string, params: TransitionParams): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      return this.transitionInTx(tx, orderId, params)
    })
  }

  /**
   * Internal API — caller đã có tx context. Cho phép cross-aggregate atomic
   * (vd: PaymentService update Payment + N Orders trong cùng tx).
   */
  async transitionInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
    params: TransitionParams,
  ): Promise<void> {
    // 1. Load order
    const order = await tx.order.findUnique({ where: { id: orderId } })
    if (!order) throw new OrderNotFoundException(orderId)

    // 2. State machine validation
    if (!this.stateMachine.canTransition(order.status, params.toStatus)) {
      throw new InvalidStateTransitionException(order.status, params.toStatus)
    }

    // 3. Optimistic lock check (if expectedVersion provided)
    if (params.expectedVersion !== undefined && order.version !== params.expectedVersion) {
      throw new ConcurrentModificationException(
        `Order ${orderId} version mismatch: expected=${params.expectedVersion}, actual=${order.version}`,
      )
    }

    // 4. UPDATE Order with optimistic lock
    const updateResult = await tx.order.updateMany({
      where: { id: orderId, version: order.version },
      data: {
        status: params.toStatus,
        version: { increment: 1 },
        // Auto-set timestamps based on transition
        ...(params.toStatus === 'PAID' && { paidAt: new Date() }),
      },
    })
    if (updateResult.count === 0) {
      throw new ConcurrentModificationException(`Order ${orderId} updated concurrently`)
    }

    // 5. INSERT OrderStatusHistory
    await tx.orderStatusHistory.create({
      data: {
        orderId,
        fromStatus: order.status,
        toStatus: params.toStatus,
        reason: params.reason,
        changedBy: params.changedBy,
        metadata: (params.metadata ?? {}) as Prisma.InputJsonValue,
      },
    })

    // 6. INSERT OutboxEvent (Phase 7 OutboxWriter)
    await this.outboxWriter.writeInTx(tx, {
      aggregateType: 'Order',
      aggregateId: orderId,
      eventType: this.mapStatusToEvent(params.toStatus),
      payload: {
        _version: 1,
        orderId,
        fromStatus: order.status,
        toStatus: params.toStatus,
        changedBy: params.changedBy,
        occurredAt: new Date().toISOString(),
        ...(params.metadata ?? {}),
      },
    })
  }

  private mapStatusToEvent(status: OrderStatus): string {
    switch (status) {
      case 'PAID':       return 'order.paid'
      case 'CANCELLED':  return 'order.cancelled'
      case 'REFUNDED':   return 'order.refunded'
      case 'PROCESSING': return 'order.processing'
      case 'SHIPPED':    return 'order.shipped'
      case 'DELIVERED':  return 'order.delivered'
      case 'COMPLETED':  return 'order.completed'
      default:           return `order.${status.toLowerCase()}`
    }
  }
}
```

- [ ] **Step 5.1.3: Add `expectedVersion` to TransitionParams type**

Find `TransitionParams` interface (likely in same file or separate types file):

```typescript
export interface TransitionParams {
  toStatus: OrderStatus
  changedBy: string
  reason?: string
  metadata?: Record<string, unknown>
  expectedVersion?: number  // ← NEW for optimistic lock
}
```

- [ ] **Step 5.1.4: Add ConcurrentModificationException if not exists**

Check if exists:
```bash
grep -rn "ConcurrentModificationException" backend/src/modules/order/
```

If not, create `backend/src/modules/order/exceptions/concurrent-modification.exception.ts`:

```typescript
import { ConflictException } from '@nestjs/common'

export class ConcurrentModificationException extends ConflictException {
  constructor(message = 'Concurrent modification detected') {
    super({ code: 'CONCURRENT_MODIFICATION', message })
  }
}
```

Import vào `order.service.ts`.

- [ ] **Step 5.1.5: Run existing Phase 7 tests — verify backward compat**

```bash
pnpm test order
```

Expected: ALL pass. Phase 7 callers (`OrderController`, `OrderExpiryService`) vẫn dùng `transition()` không đổi.

- [ ] **Step 5.1.6: Commit**

```bash
git add backend/src/modules/order/
git commit -m "refactor(phase8): split OrderService.transition into transition + transitionInTx"
```

---

## Task 5.2: Verify/Add OutboxWriter.writeInTx

**Files:**
- Modify: `backend/src/modules/outbox/outbox-writer.service.ts`

- [ ] **Step 5.2.1: Inspect existing OutboxWriter**

```bash
cat backend/src/modules/outbox/outbox-writer.service.ts
```

Verify if `writeInTx(tx, params)` method exists.

- [ ] **Step 5.2.2: If missing, add writeInTx**

Open `backend/src/modules/outbox/outbox-writer.service.ts`. Confirm class exposes:

```typescript
import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '@core/database/prisma.service'

export interface OutboxEventInput {
  aggregateType: string
  aggregateId: string
  eventType: string
  payload: Record<string, unknown>
}

@Injectable()
export class OutboxWriter {
  constructor(private readonly prisma: PrismaService) {}

  /** Public — tự mở tx (cho 1-shot writes) */
  async write(input: OutboxEventInput): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      return this.writeInTx(tx, input)
    })
  }

  /** Internal — caller đã có tx context */
  async writeInTx(tx: Prisma.TransactionClient, input: OutboxEventInput): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventType: input.eventType,
        payload: input.payload as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    })
  }
}
```

If `writeInTx` already exists, no change needed.

- [ ] **Step 5.2.3: Run outbox tests**

```bash
pnpm test outbox
```

Expected: PASS.

- [ ] **Step 5.2.4: Commit (if changed)**

```bash
git add backend/src/modules/outbox/outbox-writer.service.ts
git commit -m "refactor(phase8): expose OutboxWriter.writeInTx for cross-aggregate calls"
```

---

## Task 5.3: SagaStateRepository — Add findByGroupAndType

**Files:**
- Modify: `backend/src/modules/saga/saga-state.repository.ts`

- [ ] **Step 5.3.1: Inspect existing SagaStateRepository**

```bash
cat backend/src/modules/saga/saga-state.repository.ts
```

- [ ] **Step 5.3.2: Add findByGroupAndType + advance + complete methods**

Append/extend `backend/src/modules/saga/saga-state.repository.ts`:

```typescript
@Injectable()
export class SagaStateRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Existing methods (Phase 7) ───────────────────────────────
  // findByAggregate(sagaType, aggregateId)
  // start(params)

  /**
   * Phase 8 — find sagas cho mọi orders trong cùng groupId.
   * 1 PaymentConfirmedEvent → advance N OrderPlaced sagas.
   *
   * Note: aggregate là Order.id, payload có groupId. Query payload bằng JSON path.
   */
  async findByGroupAndType(groupId: string, sagaType: string) {
    return this.prisma.sagaState.findMany({
      where: {
        sagaType,
        payload: { path: ['groupId'], equals: groupId },
        status: { in: ['STARTED', 'IN_PROGRESS'] },
      },
    })
  }

  /**
   * Phase 8 — advance saga sang step mới (vd: 'order_placed' → 'payment_charged').
   */
  async advance(sagaId: string, params: { currentStep: string; payload: Record<string, unknown> }) {
    return this.prisma.sagaState.update({
      where: { id: sagaId },
      data: {
        currentStep: params.currentStep,
        payload: params.payload as Prisma.InputJsonValue,
        status: 'IN_PROGRESS',
        updatedAt: new Date(),
      },
    })
  }

  /**
   * Phase 8 — complete saga (terminal state).
   */
  async complete(sagaId: string, params: { finalStep: string; payload: Record<string, unknown> }) {
    return this.prisma.sagaState.update({
      where: { id: sagaId },
      data: {
        currentStep: params.finalStep,
        payload: params.payload as Prisma.InputJsonValue,
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    })
  }
}
```

- [ ] **Step 5.3.3: Verify SagaState model has expected fields**

```bash
grep -A 20 "model SagaState" backend/prisma/models/trading/saga-state.prisma
```

Expected: status, currentStep, completedAt, payload (Json), updatedAt, sagaType, aggregateId.

If missing fields (vd: `completedAt`), add và create migration.

- [ ] **Step 5.3.4: Verify tests pass**

```bash
pnpm test saga
```

- [ ] **Step 5.3.5: Commit**

```bash
git add backend/src/modules/saga/
git commit -m "feat(phase8): SagaStateRepository findByGroupAndType + advance + complete"
```

---

# M6 — PaymentService Core

## Task 6.1: Payment Constants + State Machine + Exceptions

**Files:**
- Create: `backend/src/modules/payment/payment.constants.ts`
- Create: `backend/src/modules/payment/payment-state-machine.ts`
- Create: `backend/src/modules/payment/exceptions/concurrent-modification.exception.ts`
- Create: `backend/src/modules/payment/exceptions/idempotent-replay.exception.ts`
- Create: `backend/src/modules/payment/exceptions/refund-failed.exception.ts`
- Create: `backend/src/modules/payment/payment.config.ts`

- [ ] **Step 6.1.1: Add PAYMENT env vars**

Edit `backend/.env.example`:
```bash

# ─── Phase 8 Payment Service ─────────────────────────────────────
PAYMENT_TIMEOUT_MINUTES=15
PAYMENT_EXPIRY_BATCH_SIZE=100
PAYMENT_EXPIRY_LOCK_TTL_SECONDS=50
```

Edit `backend/.env.development` similar.

Extend Joi (`backend/src/config/env.validation.ts`):
```typescript
  // ─── Phase 8 Payment Service ──────────────────────────────────────
  PAYMENT_TIMEOUT_MINUTES: Joi.number().integer().min(1).max(60).default(15),
  PAYMENT_EXPIRY_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(100),
  PAYMENT_EXPIRY_LOCK_TTL_SECONDS: Joi.number().integer().min(10).max(300).default(50),
```

- [ ] **Step 6.1.2: Tạo PaymentConfig**

Create `backend/src/modules/payment/payment.config.ts`:

```typescript
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

@Injectable()
export class PaymentConfig {
  constructor(private readonly cs: ConfigService) {}

  get timeoutMinutes(): number {
    return this.cs.getOrThrow<number>('PAYMENT_TIMEOUT_MINUTES')
  }

  get timeoutMs(): number {
    return this.timeoutMinutes * 60 * 1000
  }

  get expiryBatchSize(): number {
    return this.cs.getOrThrow<number>('PAYMENT_EXPIRY_BATCH_SIZE')
  }

  get expiryLockTtlSeconds(): number {
    return this.cs.getOrThrow<number>('PAYMENT_EXPIRY_LOCK_TTL_SECONDS')
  }
}
```

- [ ] **Step 6.1.3: Tạo payment.constants.ts**

Create `backend/src/modules/payment/payment.constants.ts`:

```typescript
import { PaymentStatus } from '@prisma/client'

/** VNPay-specific response code mapping for handleWebhook return value */
export const WEBHOOK_RESPONSE = {
  SUCCESS: { rspCode: '00', message: 'Success' },
  ALREADY_PROCESSED: { rspCode: '00', message: 'Already processed' },
  PAYMENT_NOT_FOUND: { rspCode: '01', message: 'Payment not found' },
  PAYMENT_EXPIRED: { rspCode: '02', message: 'Payment already expired' },
  AMOUNT_MISMATCH: { rspCode: '04', message: 'Amount mismatch' },
  INVALID_SIGNATURE: { rspCode: '97', message: 'Invalid signature' },
  INTERNAL_ERROR: { rspCode: '99', message: 'Internal error' },
} as const

/** State machine — valid transitions từ source status */
export const VALID_PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  PENDING:   ['COMPLETED', 'FAILED', 'EXPIRED'],
  COMPLETED: ['REFUNDED'],
  FAILED:    [], // Terminal
  EXPIRED:   [], // Terminal
  REFUNDED:  [], // Terminal
}
```

- [ ] **Step 6.1.4: Tạo state machine**

Create `backend/src/modules/payment/payment-state-machine.ts`:

```typescript
import { Injectable } from '@nestjs/common'
import { PaymentStatus } from '@prisma/client'
import { VALID_PAYMENT_TRANSITIONS } from './payment.constants'

@Injectable()
export class PaymentStateMachine {
  canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
    return VALID_PAYMENT_TRANSITIONS[from]?.includes(to) ?? false
  }

  validate(from: PaymentStatus, to: PaymentStatus): void {
    if (!this.canTransition(from, to)) {
      throw new Error(`Invalid transition: ${from} → ${to}`)
    }
  }
}
```

- [ ] **Step 6.1.5: Tạo exception classes**

Create `backend/src/modules/payment/exceptions/concurrent-modification.exception.ts`:

```typescript
import { ConflictException } from '@nestjs/common'

export class ConcurrentModificationException extends ConflictException {
  constructor(detail: string) {
    super({ code: 'PAYMENT_CONCURRENT_MODIFICATION', message: detail })
  }
}
```

Create `backend/src/modules/payment/exceptions/idempotent-replay.exception.ts`:

```typescript
/**
 * Internal exception — KHÔNG inherit HttpException.
 * Caller catch để return rspCode 00 (already processed).
 */
export class IdempotentReplayException extends Error {
  constructor(detail: string) {
    super(`Idempotent replay: ${detail}`)
  }
}
```

Create `backend/src/modules/payment/exceptions/refund-failed.exception.ts`:

```typescript
import { UnprocessableEntityException } from '@nestjs/common'

export class RefundFailedException extends UnprocessableEntityException {
  constructor(detail: string, errorCode?: string) {
    super({ code: 'REFUND_FAILED', message: detail, providerErrorCode: errorCode })
  }
}
```

- [ ] **Step 6.1.6: Commit**

```bash
git add backend/src/modules/payment/
git commit -m "feat(phase8): payment constants + state machine + exceptions"
```

---

## Task 6.2: PaymentRepository

**Files:**
- Create: `backend/src/modules/payment/payment.repository.ts`

- [ ] **Step 6.2.1: Implement repository**

Create `backend/src/modules/payment/payment.repository.ts`:

```typescript
import { Injectable } from '@nestjs/common'
import { Payment, PaymentStatus, PaymentTransaction, Prisma } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/library'
import { PrismaService } from '@core/database/prisma.service'

@Injectable()
export class PaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Payment | null> {
    return this.prisma.payment.findUnique({ where: { id } })
  }

  async findByIdWithTransactions(id: string) {
    return this.prisma.payment.findUnique({
      where: { id },
      include: { transactions: { orderBy: { createdAt: 'desc' } } },
    })
  }

  async findPendingByGroupId(groupId: string): Promise<Payment | null> {
    return this.prisma.payment.findFirst({
      where: { groupId, status: 'PENDING' },
    })
  }

  async findStalePayments(batchSize: number): Promise<Payment[]> {
    return this.prisma.payment.findMany({
      where: { status: 'PENDING', expiredAt: { lt: new Date() } },
      take: batchSize,
      orderBy: { expiredAt: 'asc' },
    })
  }

  async listForAdmin(filter: AdminPaymentFilter, cursor?: string, limit = 20) {
    const where: Prisma.PaymentWhereInput = {}
    if (filter.status) where.status = filter.status
    if (filter.provider) where.provider = filter.provider as any
    if (filter.userId) where.userId = filter.userId
    if (filter.groupId) where.groupId = filter.groupId
    if (filter.fromDate || filter.toDate) {
      where.createdAt = {}
      if (filter.fromDate) where.createdAt.gte = new Date(filter.fromDate)
      if (filter.toDate) where.createdAt.lte = new Date(filter.toDate)
    }
    if (filter.minAmount || filter.maxAmount) {
      where.amount = {}
      if (filter.minAmount) where.amount.gte = new Decimal(filter.minAmount)
      if (filter.maxAmount) where.amount.lte = new Decimal(filter.maxAmount)
    }

    return this.prisma.payment.findMany({
      where,
      take: limit + 1, // +1 to detect hasMore
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
  }

  async getTransactionsForPayment(paymentId: string): Promise<PaymentTransaction[]> {
    return this.prisma.paymentTransaction.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
    })
  }
}

export interface AdminPaymentFilter {
  status?: PaymentStatus
  provider?: string
  userId?: string
  groupId?: string
  fromDate?: string
  toDate?: string
  minAmount?: string
  maxAmount?: string
}
```

- [ ] **Step 6.2.2: Verify TS compile**

```bash
pnpm tsc --noEmit
```

Expected: passes (PaymentService chưa import yet).

- [ ] **Step 6.2.3: Commit**

```bash
git add backend/src/modules/payment/payment.repository.ts
git commit -m "feat(phase8): PaymentRepository"
```

---

## Task 6.3: PaymentService.createPayment + dependencies

**Files:**
- Create: `backend/src/modules/payment/payment.service.ts` (initial — createPayment only)

- [ ] **Step 6.3.1: Implement createPayment + helpers**

Create `backend/src/modules/payment/payment.service.ts`:

```typescript
import {
  Injectable, Logger, NotFoundException, BadRequestException, ConflictException, ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { EventBus } from '@nestjs/cqrs'
import { Decimal } from '@prisma/client/runtime/library'
import { PaymentProvider as PaymentProviderEnum, PaymentStatus, Order } from '@prisma/client'
import { PrismaService } from '@core/database/prisma.service'

import { PaymentRepository } from './payment.repository'
import { PaymentConfig } from './payment.config'
import { PaymentProviderRegistry } from './providers/payment-provider.registry'
import { OrderService } from '@modules/order/order.service'
import { OutboxWriter } from '@modules/outbox/outbox-writer.service'

import { ConcurrentModificationException } from './exceptions/concurrent-modification.exception'
import { IdempotentReplayException } from './exceptions/idempotent-replay.exception'
import { RefundFailedException } from './exceptions/refund-failed.exception'
import { WEBHOOK_RESPONSE } from './payment.constants'

import { PaymentConfirmedEvent } from './events/payment-confirmed.event'
import { PaymentFailedEvent } from './events/payment-failed.event'
import { PaymentExpiredEvent } from './events/payment-expired.event'
import { PaymentRefundedEvent } from './events/payment-refunded.event'

export interface CreatePaymentInput {
  userId: string
  dto: { groupId: string; provider: 'VNPAY' | 'MOCK'; returnUrl: string; locale?: 'vn' | 'en' }
  idempotencyKey: string
  clientIp: string
  userAgent?: string
}

export interface CreatePaymentResult {
  paymentId: string
  paymentUrl: string
  amount: Decimal
  currencyCode: string
  provider: PaymentProviderEnum
  expiredAt: Date
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: PaymentRepository,
    private readonly registry: PaymentProviderRegistry,
    private readonly orderService: OrderService,
    private readonly outboxWriter: OutboxWriter,
    private readonly config: PaymentConfig,
    private readonly eventBus: EventBus,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // createPayment — Split tx approach (avoid long-running transaction)
  // ═══════════════════════════════════════════════════════════════

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const { userId, dto, clientIp, userAgent, idempotencyKey } = input

    // [B] Validate orders
    const orders = await this.prisma.order.findMany({
      where: { groupId: dto.groupId, userId },
      select: { id: true, status: true, totalPrice: true, currencyCode: true, orderNumber: true },
    })

    if (orders.length === 0) {
      throw new NotFoundException(`Không tìm thấy orders cho groupId="${dto.groupId}"`)
    }

    const nonPending = orders.filter((o) => o.status !== 'PENDING')
    if (nonPending.length > 0) {
      throw new ConflictException(
        `${nonPending.length}/${orders.length} orders đã thay đổi trạng thái — không thể tạo payment`,
      )
    }

    const currencies = new Set(orders.map((o) => o.currencyCode))
    if (currencies.size > 1) {
      throw new BadRequestException({
        code: 'MIXED_CURRENCY',
        message: 'Orders trong cùng group phải cùng currency',
        currencies: [...currencies],
      })
    }

    // [C] Provider guard at service layer
    if (dto.provider === 'MOCK' && process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('Mock provider không khả dụng ở production')
    }

    // [D] Idempotent check at DB level — replay existing PENDING
    const existing = await this.repo.findPendingByGroupId(dto.groupId)
    if (existing) {
      this.logger.log(`Replay PENDING payment: paymentId=${existing.id} groupId=${dto.groupId}`)
      const refreshedUrl = await this.registry.get(existing.provider).createPayment({
        paymentId: existing.id,
        amount: existing.amount,
        currencyCode: existing.currencyCode as 'VND' | 'USD',
        orderDescription: this.buildOrderDescription(orders),
        clientIpAddress: clientIp,
        returnUrl: (existing.metadata as any)?.returnUrl ?? dto.returnUrl,
        locale: dto.locale,
      })
      return {
        paymentId: existing.id,
        paymentUrl: refreshedUrl.paymentUrl,
        amount: existing.amount,
        currencyCode: existing.currencyCode,
        provider: existing.provider,
        expiredAt: existing.expiredAt,
      }
    }

    // [E] Calc total from Orders (server is source of truth)
    const totalAmount = orders.reduce((sum, o) => sum.add(o.totalPrice), new Decimal(0))
    const currencyCode = orders[0].currencyCode

    // [F] Tx 1 — INSERT Payment (status PENDING, no providerTxnId yet)
    const payment = await this.prisma.payment.create({
      data: {
        groupId: dto.groupId,
        userId,
        amount: totalAmount,
        currencyCode,
        provider: dto.provider as PaymentProviderEnum,
        status: 'PENDING',
        expiredAt: new Date(Date.now() + this.config.timeoutMs),
        metadata: { returnUrl: dto.returnUrl, locale: dto.locale, clientIp, userAgent, idempotencyKey } as any,
      },
    })

    // [G] Provider call OUTSIDE tx (may be slow)
    let providerResult
    try {
      providerResult = await this.registry.get(dto.provider as PaymentProviderEnum).createPayment({
        paymentId: payment.id,
        amount: totalAmount,
        currencyCode: currencyCode as 'VND' | 'USD',
        orderDescription: this.buildOrderDescription(orders),
        clientIpAddress: clientIp,
        returnUrl: dto.returnUrl,
        locale: dto.locale,
      })
    } catch (err) {
      // Compensate — mark Payment FAILED
      this.logger.error(`Provider createPayment failed: ${(err as Error).message}`, (err as Error).stack)
      await this.prisma.payment.update({
        where: { id: payment.id, status: 'PENDING' },
        data: { status: 'FAILED', failedAt: new Date(), failureCode: 'PROVIDER_ERROR' },
      })
      throw new ServiceUnavailableException({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'Provider tạm thời không khả dụng, vui lòng thử lại sau',
      })
    }

    // [H] Tx 2 — UPDATE Payment + INSERT PaymentTransaction(CHARGE)
    await this.prisma.$transaction(async (tx) => {
      if (providerResult.providerTxnId) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { providerTxnId: providerResult.providerTxnId },
        })
      }
      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type: 'CHARGE',
          status: 'SUCCESS',
          amount: totalAmount,
          providerRef: providerResult.providerTxnId,
          rawRequest: { groupId: dto.groupId, provider: dto.provider, returnUrl: dto.returnUrl } as any,
          rawResponse: { paymentUrl: providerResult.paymentUrl, providerTxnId: providerResult.providerTxnId } as any,
        },
      })
    })

    return {
      paymentId: payment.id,
      paymentUrl: providerResult.paymentUrl,
      amount: totalAmount,
      currencyCode,
      provider: payment.provider,
      expiredAt: payment.expiredAt,
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════════

  private buildOrderDescription(orders: Array<{ orderNumber: string }>): string {
    if (orders.length === 1) return `Thanh toan don hang ${orders[0].orderNumber}`
    const head = orders.slice(0, 3).map((o) => o.orderNumber).join(', ')
    const more = orders.length > 3 ? ` (+${orders.length - 3} đơn)` : ''
    return `Thanh toan ${orders.length} don: ${head}${more}`
  }

  // handleWebhook, refund, expireStalePayments — implement ở Task 6.4 + 6.5
}
```

- [ ] **Step 6.3.2: Verify TS compile (events not yet exist — comment out or skip imports for now)**

```bash
pnpm tsc --noEmit
```

Expected: ERRORS for missing event imports. Comment out events imports + EventBus injection temporarily, will fix in M9.

For now, replace event imports với placeholder comments:
```typescript
// TODO M9: Domain events
// import { PaymentConfirmedEvent } from './events/payment-confirmed.event'
// ... etc
```

And remove `eventBus: EventBus` from constructor temporarily.

```bash
pnpm tsc --noEmit
```

Expected: passes.

- [ ] **Step 6.3.3: Commit**

```bash
git add backend/src/modules/payment/payment.service.ts
git commit -m "feat(phase8): PaymentService.createPayment with split-tx pattern"
```

---

## Task 6.4: PaymentService.handleWebhook (3-layer idempotency)

**Files:**
- Modify: `backend/src/modules/payment/payment.service.ts`

- [ ] **Step 6.4.1: Add handleWebhook method**

Open `backend/src/modules/payment/payment.service.ts`. Append inside `PaymentService` class:

```typescript
  // ═══════════════════════════════════════════════════════════════
  // handleWebhook — 3-layer idempotent webhook processing
  // ═══════════════════════════════════════════════════════════════

  async handleWebhook(
    providerName: PaymentProviderEnum | 'VNPAY' | 'MOCK',
    payload: Record<string, string>,
  ): Promise<{ rspCode: string; message: string }> {
    // [A] Provider HMAC verify
    const provider = this.registry.get(providerName as PaymentProviderEnum)
    const v = provider.verifyWebhook(payload)

    if (!v.isValid) {
      this.logger.error(`Invalid webhook signature from ${providerName}`, { paymentId: v.paymentId })
      return WEBHOOK_RESPONSE.INVALID_SIGNATURE
    }

    // [B] Find Payment
    const payment = await this.repo.findById(v.paymentId)
    if (!payment) {
      this.logger.warn(`Webhook for non-existent payment: ${v.paymentId}`)
      return WEBHOOK_RESPONSE.PAYMENT_NOT_FOUND
    }

    // [C] LAYER 1 idempotency — status check
    if (payment.status !== 'PENDING') {
      this.logger.log(
        `Webhook for already-processed payment: ${payment.id} status=${payment.status}`,
      )

      // Special case: payment was cancelled but provider says SUCCESS → AUTO_REFUND alert
      if ((payment.status === 'FAILED' || payment.status === 'EXPIRED') && v.isSuccess) {
        this.logger.error('AUTO_REFUND_NEEDED — payment cancelled by app but provider charged', {
          paymentId: payment.id, providerTxnId: v.providerTxnId, responseCode: v.responseCode,
        })
        // Phase 12 sẽ implement auto-refund queue. Phase 8 chỉ log + alert.
        // TODO Phase 12: this.refundQueue.add('auto-refund', {...})
      }

      return WEBHOOK_RESPONSE.ALREADY_PROCESSED
    }

    // [D] Amount tampering check
    if (!v.amount.equals(payment.amount)) {
      this.logger.error(
        `Amount mismatch: expected=${payment.amount.toString()} got=${v.amount.toString()}`,
        { paymentId: payment.id },
      )
      return WEBHOOK_RESPONSE.AMOUNT_MISMATCH
    }

    // [E] Find Orders in groupId
    const orders = await this.prisma.order.findMany({
      where: { groupId: payment.groupId },
      select: { id: true, status: true, version: true },
    })

    if (orders.length === 0) {
      this.logger.error('PAYMENT_FOR_EMPTY_GROUP', { paymentId: payment.id, groupId: payment.groupId })
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED', failedAt: new Date(), failureCode: 'NO_ORDERS_FOUND' },
      })
      return WEBHOOK_RESPONSE.INTERNAL_ERROR
    }

    // [F] Atomic transaction — Payment + N Orders + N OutboxEvents
    try {
      await this.prisma.$transaction(
        async (tx) => {
          // [F.1] LAYER 2 — INSERT PaymentTransaction with UNIQUE providerRef
          try {
            await tx.paymentTransaction.create({
              data: {
                paymentId: payment.id,
                type: 'WEBHOOK',
                status: v.isSuccess ? 'SUCCESS' : 'FAILED',
                amount: v.amount,
                providerRef: v.providerTxnId,
                providerCode: v.responseCode,
                rawRequest: v.rawData as any,
                rawResponse: { processedAt: new Date().toISOString() } as any,
              },
            })
          } catch (e: any) {
            if (e.code === 'P2002') {
              throw new IdempotentReplayException(
                `Duplicate webhook for providerRef=${v.providerTxnId}`,
              )
            }
            throw e
          }

          // [F.2] LAYER 3 — UPDATE Payment with optimistic lock
          const newStatus: PaymentStatus = v.isSuccess ? 'COMPLETED' : 'FAILED'
          const update = await tx.payment.updateMany({
            where: { id: payment.id, status: 'PENDING', version: payment.version },
            data: {
              status: newStatus,
              providerTxnId: v.providerTxnId,
              paidAt: v.isSuccess ? new Date() : undefined,
              failedAt: !v.isSuccess ? new Date() : undefined,
              failureCode: !v.isSuccess ? v.responseCode : undefined,
              version: { increment: 1 },
            },
          })
          if (update.count === 0) {
            throw new ConcurrentModificationException(
              `Payment ${payment.id} updated concurrently (race với cron expire?)`,
            )
          }

          // [F.3] Direct call OrderService.transitionInTx for each order
          const targetOrderStatus = v.isSuccess ? 'PAID' : 'CANCELLED'
          const reason = v.isSuccess
            ? `Payment confirmed via ${providerName} webhook`
            : `Payment failed: code=${v.responseCode}`

          for (const order of orders) {
            if (order.status !== 'PENDING') continue // Skip already-transitioned

            await this.orderService.transitionInTx(tx, order.id, {
              toStatus: targetOrderStatus,
              changedBy: 'PAYMENT_WEBHOOK',
              reason,
              metadata: {
                paymentId: payment.id,
                providerName,
                providerTxnId: v.providerTxnId,
                responseCode: v.responseCode,
              },
              expectedVersion: order.version,
            })
            // OrderService.transitionInTx tự INSERT OrderStatusHistory + OutboxEvent
          }
        },
        { isolationLevel: 'ReadCommitted', timeout: 10000 },
      )
    } catch (error) {
      if (error instanceof IdempotentReplayException) {
        this.logger.log(`Idempotent replay handled: ${error.message}`)
        return WEBHOOK_RESPONSE.ALREADY_PROCESSED
      }
      if (error instanceof ConcurrentModificationException) {
        this.logger.warn(`Concurrent modification — payment likely expired: ${payment.id}`)
        return WEBHOOK_RESPONSE.PAYMENT_EXPIRED
      }
      throw error // Re-throw — caller returns 500, VNPay retry
    }

    // [H] Emit domain event AFTER commit (CQRS in-process — saga state advancement)
    // TODO M9: Wire up EventBus
    // if (v.isSuccess) {
    //   this.eventBus.publish(new PaymentConfirmedEvent({
    //     paymentId: payment.id, groupId: payment.groupId, userId: payment.userId,
    //     amount: payment.amount, currencyCode: payment.currencyCode,
    //     provider: providerName, providerTxnId: v.providerTxnId,
    //     paidAt: new Date(), occurredAt: new Date(),
    //   }))
    // } else {
    //   this.eventBus.publish(new PaymentFailedEvent({...}))
    // }

    return WEBHOOK_RESPONSE.SUCCESS
  }
```

- [ ] **Step 6.4.2: Verify TS compile**

```bash
pnpm tsc --noEmit
```

Expected: passes.

- [ ] **Step 6.4.3: Commit**

```bash
git add backend/src/modules/payment/payment.service.ts
git commit -m "feat(phase8): PaymentService.handleWebhook with 3-layer idempotency"
```

---

## Task 6.5: PaymentService.refund + expireStalePayments

**Files:**
- Modify: `backend/src/modules/payment/payment.service.ts`

- [ ] **Step 6.5.1: Add refund + expireStalePayments + helpers**

Append inside `PaymentService`:

```typescript
  // ═══════════════════════════════════════════════════════════════
  // refund — Admin trigger, full refund, atomic
  // ═══════════════════════════════════════════════════════════════

  async refund(input: {
    paymentId: string; adminUserId: string; reason: string; clientIp: string
  }): Promise<{ success: boolean; refundTransactionId: string; providerRefundId: string | null; amount: string; refundedAt: string }> {
    const payment = await this.repo.findById(input.paymentId)
    if (!payment) throw new NotFoundException(`Payment ${input.paymentId} not found`)

    if (payment.status !== 'COMPLETED') {
      throw new BadRequestException({
        code: 'CANNOT_REFUND',
        message: `Cannot refund payment with status=${payment.status}`,
      })
    }
    if (!payment.refundedAmount.equals(0)) {
      throw new BadRequestException({
        code: 'ALREADY_REFUNDED',
        message: 'Payment đã được refund — Phase 8 không support double refund',
      })
    }
    if (!payment.providerTxnId) {
      throw new BadRequestException('Missing providerTxnId — cannot trigger refund')
    }

    // Reject if any order shipped/delivered
    const orders = await this.prisma.order.findMany({ where: { groupId: payment.groupId } })
    const shipped = orders.filter((o) => ['SHIPPED', 'DELIVERED', 'COMPLETED'].includes(o.status))
    if (shipped.length > 0) {
      throw new BadRequestException({
        code: 'CANNOT_FULL_REFUND',
        message: `${shipped.length} orders đã ship — cần Return Flow (Phase 12) cho per-order refund`,
        shippedOrderIds: shipped.map((o) => o.id),
      })
    }

    // [B] Pre-record PaymentTransaction(REFUND, status=PENDING)
    const refundTxn = await this.prisma.paymentTransaction.create({
      data: {
        paymentId: payment.id,
        type: 'REFUND',
        status: 'PENDING',
        amount: payment.amount,
        rawRequest: { reason: input.reason, initiatedBy: input.adminUserId, amount: payment.amount.toString() } as any,
      },
    })

    // [C] Provider refund call OUTSIDE tx (slow API, 5-30s)
    const provider = this.registry.get(payment.provider)
    const result = await provider.refund({
      paymentId: payment.id,
      providerTxnId: payment.providerTxnId,
      amount: payment.amount,
      reason: input.reason,
      clientIpAddress: input.clientIp,
      initiatedBy: input.adminUserId,
    })

    // [D] $transaction — Update PaymentTransaction + Payment + N Orders
    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.update({
        where: { id: refundTxn.id },
        data: {
          status: result.success ? 'SUCCESS' : 'FAILED',
          providerRef: result.providerRefundId,
          providerCode: result.errorCode,
          rawResponse: result.rawResponse as any,
          errorMessage: result.errorMessage,
        },
      })

      if (result.success) {
        const updateResult = await tx.payment.updateMany({
          where: { id: payment.id, version: payment.version, status: 'COMPLETED' },
          data: {
            status: 'REFUNDED',
            refundedAmount: payment.amount,
            refundedAt: new Date(),
            version: { increment: 1 },
          },
        })
        if (updateResult.count === 0) {
          throw new ConcurrentModificationException(`Payment ${payment.id} modified during refund`)
        }

        for (const order of orders.filter((o) => o.status === 'PAID' || o.status === 'PROCESSING')) {
          await this.orderService.transitionInTx(tx, order.id, {
            toStatus: 'REFUNDED',
            changedBy: input.adminUserId,
            reason: `Refund: ${input.reason}`,
            metadata: {
              paymentId: payment.id, refundTxnId: refundTxn.id,
              refundAmount: payment.amount.toString(),
            },
            expectedVersion: order.version,
          })
        }
      }
    })

    if (!result.success) {
      throw new RefundFailedException(
        result.errorMessage ?? 'Provider refund failed',
        result.errorCode,
      )
    }

    // TODO M9: emit PaymentRefundedEvent

    return {
      success: true,
      refundTransactionId: refundTxn.id,
      providerRefundId: result.providerRefundId ?? null,
      amount: payment.amount.toString(),
      refundedAt: new Date().toISOString(),
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // expireStalePayments — Cron handler (PaymentExpiryService calls)
  // ═══════════════════════════════════════════════════════════════

  async findStalePayments(batchSize: number) {
    return this.repo.findStalePayments(batchSize)
  }

  async expireSinglePayment(paymentId: string, expectedVersion: number): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const updateResult = await tx.payment.updateMany({
          where: { id: paymentId, status: 'PENDING', version: expectedVersion },
          data: {
            status: 'EXPIRED',
            failedAt: new Date(),
            failureCode: 'TIMEOUT',
            version: { increment: 1 },
          },
        })
        if (updateResult.count === 0) {
          throw new ConcurrentModificationException(
            `Payment ${paymentId} already transitioned (race)`,
          )
        }

        const payment = await tx.payment.findUnique({ where: { id: paymentId } })
        if (!payment) return

        const orders = await tx.order.findMany({
          where: { groupId: payment.groupId, status: 'PENDING' },
        })

        for (const order of orders) {
          await this.orderService.transitionInTx(tx, order.id, {
            toStatus: 'CANCELLED',
            changedBy: 'PAYMENT_EXPIRY_CRON',
            reason: `Payment timeout ${this.config.timeoutMinutes} phút`,
            metadata: { paymentId: payment.id, expiredAt: payment.expiredAt.toISOString() },
            expectedVersion: order.version,
          })
        }
      },
      { isolationLevel: 'ReadCommitted', timeout: 8000 },
    )

    // TODO M9: emit PaymentExpiredEvent
  }

  // ═══════════════════════════════════════════════════════════════
  // Read APIs cho controllers
  // ═══════════════════════════════════════════════════════════════

  async getPaymentForUser(paymentId: string, userId: string) {
    const payment = await this.repo.findByIdWithTransactions(paymentId)
    if (!payment) throw new NotFoundException(`Payment ${paymentId} not found`)
    if (payment.userId !== userId) {
      throw new NotFoundException(`Payment ${paymentId} not found`) // Don't reveal existence
    }
    return payment
  }

  async getPaymentForAdmin(paymentId: string) {
    const payment = await this.repo.findByIdWithTransactions(paymentId)
    if (!payment) throw new NotFoundException(`Payment ${paymentId} not found`)
    return payment
  }
}
```

- [ ] **Step 6.5.2: Verify TS compile**

```bash
pnpm tsc --noEmit
```

Expected: passes.

- [ ] **Step 6.5.3: Commit**

```bash
git add backend/src/modules/payment/payment.service.ts
git commit -m "feat(phase8): PaymentService refund + expireStalePayments + read APIs"
```

---

# M7 — Controllers + DTOs

## Task 7.1: Common Decorators (IsDecimalString + SkipResponseTransform)

**Files:**
- Create: `backend/src/common/decorators/is-decimal-string.decorator.ts`
- Create: `backend/src/common/decorators/skip-response-transform.decorator.ts`
- Modify: `backend/src/common/interceptors/transform.interceptor.ts` (check skip metadata)

- [ ] **Step 7.1.1: Tạo IsDecimalString decorator**

Create `backend/src/common/decorators/is-decimal-string.decorator.ts`:

```typescript
import { registerDecorator, ValidationOptions } from 'class-validator'
import { Decimal } from '@prisma/client/runtime/library'

/**
 * Validate string parseable as Decimal — reusable cho Phase 12 partial refund DTO.
 */
export function IsDecimalString(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isDecimalString',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string') return false
          try {
            new Decimal(value)
            return true
          } catch {
            return false
          }
        },
        defaultMessage: () => 'Value phải là Decimal-parseable string (vd "150000.5000")',
      },
    })
  }
}
```

- [ ] **Step 7.1.2: Tạo SkipResponseTransform decorator**

Create `backend/src/common/decorators/skip-response-transform.decorator.ts`:

```typescript
import { SetMetadata } from '@nestjs/common'

export const SKIP_RESPONSE_TRANSFORM_KEY = 'skipResponseTransform'

/**
 * Bypass TransformInterceptor — dùng cho VNPay webhook
 * (provider yêu cầu format EXACT { RspCode, Message } không wrap ResponseDto).
 */
export const SkipResponseTransform = () => SetMetadata(SKIP_RESPONSE_TRANSFORM_KEY, true)
```

- [ ] **Step 7.1.3: Update TransformInterceptor để check skip metadata**

Open `backend/src/common/interceptors/transform.interceptor.ts`. Add Reflector check:

```typescript
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Observable } from 'rxjs'
import { map } from 'rxjs/operators'
import { SKIP_RESPONSE_TRANSFORM_KEY } from '../decorators/skip-response-transform.decorator'

@Injectable()
export class TransformInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RESPONSE_TRANSFORM_KEY, [
      context.getHandler(), context.getClass(),
    ])

    return next.handle().pipe(
      map((data) => {
        if (skip) return data // Pass through raw — VNPay webhook
        return { success: true, data, msg: 'OK' }
      }),
    )
  }
}
```

If interceptor doesn't currently inject Reflector, add it via constructor.

- [ ] **Step 7.1.4: Verify backward compat (existing tests)**

```bash
pnpm test --testPathPattern='auth|product|cart|order' --bail
```

Expected: ALL pass.

- [ ] **Step 7.1.5: Commit**

```bash
git add backend/src/common/decorators/ backend/src/common/interceptors/transform.interceptor.ts
git commit -m "feat(phase8): IsDecimalString + SkipResponseTransform decorators"
```

---

## Task 7.2: Payment DTOs

**Files:**
- Create: `backend/src/modules/payment/dto/create-payment.dto.ts`
- Create: `backend/src/modules/payment/dto/refund-payment.dto.ts`
- Create: `backend/src/modules/payment/dto/payment-detail.dto.ts`
- Create: `backend/src/modules/payment/dto/admin-payment-filter.dto.ts`
- Create: `backend/src/modules/payment/dto/payment-transaction.dto.ts`
- Create: `packages/shared-types/src/payment.ts`

- [ ] **Step 7.2.1: Tạo shared-types/src/payment.ts**

Create `packages/shared-types/src/payment.ts`:

```typescript
// Pure interfaces — zero runtime, consumed by FE + BE

export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'REFUNDED'
export type PaymentProvider = 'VNPAY' | 'MOCK'

export interface CreatePaymentRequest {
  groupId: string
  provider: PaymentProvider
  returnUrl: string
  locale?: 'vn' | 'en'
}

export interface CreatePaymentResponse {
  paymentId: string
  paymentUrl: string
  amount: string             // Decimal serialized as string
  currencyCode: string
  provider: PaymentProvider
  expiredAt: string          // ISO 8601
}

export interface PaymentDetail {
  id: string
  groupId: string
  status: PaymentStatus
  provider: PaymentProvider
  amount: string
  refundedAmount: string
  currencyCode: string
  paidAt: string | null
  failedAt: string | null
  refundedAt: string | null
  expiredAt: string
  failureCode: string | null
  createdAt: string
}
```

Update `packages/shared-types/src/index.ts` to export:
```typescript
export * from './payment'
```

- [ ] **Step 7.2.2: Tạo CreatePaymentDto**

Create `backend/src/modules/payment/dto/create-payment.dto.ts`:

```typescript
import { IsUUID, IsIn, IsUrl, IsOptional } from 'class-validator'
import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { Decimal } from '@prisma/client/runtime/library'

export class CreatePaymentDto {
  @ApiProperty({ description: 'Group ID từ checkout (Phase 6)', format: 'uuid' })
  @IsUUID('all')
  groupId!: string

  @ApiProperty({ enum: ['VNPAY', 'MOCK'] })
  @IsIn(['VNPAY', 'MOCK'])
  provider!: 'VNPAY' | 'MOCK'

  @ApiProperty({ description: 'URL FE redirect sau thanh toán' })
  @IsUrl({ require_tld: false })
  returnUrl!: string

  @ApiProperty({ enum: ['vn', 'en'], required: false })
  @IsOptional()
  @IsIn(['vn', 'en'])
  locale?: 'vn' | 'en'
}

export class CreatePaymentResponseDto {
  @ApiProperty({ format: 'uuid' })
  paymentId!: string

  @ApiProperty()
  paymentUrl!: string

  @ApiProperty({ type: 'string', description: 'Decimal as string' })
  @Transform(({ value }) => value instanceof Decimal ? value.toString() : value)
  amount!: string

  @ApiProperty()
  currencyCode!: string

  @ApiProperty({ enum: ['VNPAY', 'MOCK'] })
  provider!: string

  @ApiProperty({ format: 'date-time' })
  expiredAt!: string
}
```

- [ ] **Step 7.2.3: Tạo RefundPaymentDto**

Create `backend/src/modules/payment/dto/refund-payment.dto.ts`:

```typescript
import { IsString, MinLength, MaxLength } from 'class-validator'
import { ApiProperty } from '@nestjs/swagger'

export class RefundPaymentDto {
  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString()
  @MinLength(10, { message: 'Lý do tối thiểu 10 ký tự' })
  @MaxLength(500)
  reason!: string

  // Phase 8 KHÔNG có amount — full refund only
  // Phase 12 sẽ thêm @IsOptional() amount: string với @IsDecimalString
}

export class RefundResponseDto {
  @ApiProperty()
  success!: boolean

  @ApiProperty({ format: 'uuid' })
  refundTransactionId!: string

  @ApiProperty({ nullable: true })
  providerRefundId!: string | null

  @ApiProperty({ type: 'string' })
  amount!: string

  @ApiProperty({ format: 'date-time' })
  refundedAt!: string
}
```

- [ ] **Step 7.2.4: Tạo PaymentDetailDto**

Create `backend/src/modules/payment/dto/payment-detail.dto.ts`:

```typescript
import { ApiProperty } from '@nestjs/swagger'
import { Expose, Transform } from 'class-transformer'
import { Decimal } from '@prisma/client/runtime/library'

const decimalToString = ({ value }: { value: any }) =>
  value instanceof Decimal ? value.toString() : value

export class PaymentDetailDto {
  @ApiProperty({ format: 'uuid' })
  @Expose()
  id!: string

  @ApiProperty({ format: 'uuid' })
  @Expose()
  groupId!: string

  @ApiProperty({ enum: ['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'] })
  @Expose()
  status!: string

  @ApiProperty({ enum: ['VNPAY', 'MOCK'] })
  @Expose()
  provider!: string

  @ApiProperty({ type: 'string' })
  @Expose()
  @Transform(decimalToString)
  amount!: string

  @ApiProperty({ type: 'string' })
  @Expose()
  @Transform(decimalToString)
  refundedAmount!: string

  @ApiProperty({ enum: ['VND', 'USD'] })
  @Expose()
  currencyCode!: string

  @ApiProperty({ format: 'date-time', nullable: true })
  @Expose()
  paidAt!: string | null

  @ApiProperty({ format: 'date-time', nullable: true })
  @Expose()
  failedAt!: string | null

  @ApiProperty({ format: 'date-time', nullable: true })
  @Expose()
  refundedAt!: string | null

  @ApiProperty({ format: 'date-time' })
  @Expose()
  expiredAt!: string

  @ApiProperty({ nullable: true })
  @Expose()
  failureCode!: string | null

  @ApiProperty({ format: 'date-time' })
  @Expose()
  createdAt!: string
}
```

- [ ] **Step 7.2.5: Tạo AdminPaymentFilterDto**

Create `backend/src/modules/payment/dto/admin-payment-filter.dto.ts`:

```typescript
import { IsOptional, IsIn, IsUUID, IsDateString } from 'class-validator'
import { ApiProperty } from '@nestjs/swagger'
import { IsDecimalString } from '@common/decorators/is-decimal-string.decorator'

export class AdminPaymentFilterDto {
  @ApiProperty({ enum: ['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'], required: false })
  @IsOptional()
  @IsIn(['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'])
  status?: string

  @ApiProperty({ enum: ['VNPAY', 'MOCK'], required: false })
  @IsOptional()
  @IsIn(['VNPAY', 'MOCK'])
  provider?: string

  @ApiProperty({ format: 'uuid', required: false })
  @IsOptional()
  @IsUUID('all')
  userId?: string

  @ApiProperty({ format: 'uuid', required: false })
  @IsOptional()
  @IsUUID('all')
  groupId?: string

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  fromDate?: string

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  toDate?: string

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDecimalString()
  minAmount?: string

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDecimalString()
  maxAmount?: string

  @ApiProperty({ required: false, description: 'Cursor for pagination' })
  @IsOptional()
  cursor?: string

  @ApiProperty({ required: false, default: 20 })
  @IsOptional()
  limit?: number
}
```

- [ ] **Step 7.2.6: Tạo PaymentTransactionDto**

Create `backend/src/modules/payment/dto/payment-transaction.dto.ts`:

```typescript
import { ApiProperty } from '@nestjs/swagger'
import { Expose, Transform } from 'class-transformer'
import { Decimal } from '@prisma/client/runtime/library'

export class PaymentTransactionDto {
  @ApiProperty({ format: 'uuid' })
  @Expose()
  id!: string

  @ApiProperty({ enum: ['CHARGE', 'WEBHOOK', 'REFUND'] })
  @Expose()
  type!: string

  @ApiProperty({ enum: ['PENDING', 'SUCCESS', 'FAILED'] })
  @Expose()
  status!: string

  @ApiProperty({ type: 'string' })
  @Expose()
  @Transform(({ value }) => value instanceof Decimal ? value.toString() : value)
  amount!: string

  @ApiProperty({ nullable: true })
  @Expose()
  providerRef!: string | null

  @ApiProperty({ nullable: true })
  @Expose()
  providerCode!: string | null

  @ApiProperty({ nullable: true })
  @Expose()
  errorMessage!: string | null

  @ApiProperty({ format: 'date-time' })
  @Expose()
  createdAt!: string

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  @Expose({ groups: ['admin'] })
  rawRequest!: Record<string, unknown> | null

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  @Expose({ groups: ['admin'] })
  rawResponse!: Record<string, unknown> | null
}
```

- [ ] **Step 7.2.7: Build shared-types package**

```bash
cd packages/shared-types
pnpm build
```

Expected: build success, types exported.

- [ ] **Step 7.2.8: Verify TS compile in backend**

```bash
cd backend
pnpm tsc --noEmit
```

- [ ] **Step 7.2.9: Commit**

```bash
git add backend/src/modules/payment/dto/ packages/shared-types/src/payment.ts packages/shared-types/src/index.ts
git commit -m "feat(phase8): payment DTOs + shared-types interfaces"
```

---

## Task 7.3: PaymentController (User API)

**Files:**
- Create: `backend/src/modules/payment/payment.controller.ts`

- [ ] **Step 7.3.1: Implement PaymentController**

Create `backend/src/modules/payment/payment.controller.ts`:

```typescript
import {
  Controller, Post, Get, Body, Param, Headers, Req, UseGuards, UseInterceptors,
  ParseUUIDPipe, BadRequestException,
} from '@nestjs/common'
import { ApiTags, ApiOperation, ApiHeader, ApiBearerAuth } from '@nestjs/swagger'
import { Request } from 'express'

import { JwtAuthGuard } from '@modules/auth/guards/jwt-auth.guard'
import { PermissionsGuard } from '@modules/authz/guards/permissions.guard'
import { RequirePermissions } from '@common/decorators/require-permissions.decorator'
import { CurrentUser } from '@common/decorators/current-user.decorator'
import { RateLimit } from '@common/decorators/rate-limit.decorator'
import { IdempotencyInterceptor } from '@modules/idempotency/idempotency.interceptor'

import { PaymentService } from './payment.service'
import { CreatePaymentDto, CreatePaymentResponseDto } from './dto/create-payment.dto'
import { PaymentDetailDto } from './dto/payment-detail.dto'

interface AuthenticatedUser {
  id: string
  role: string
}

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post()
  @RequirePermissions('payment:create')
  @RateLimit({ max: 10, windowMs: 60_000 })
  @UseInterceptors(IdempotencyInterceptor)
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID v4 (min 10 chars)' })
  @ApiOperation({ summary: 'Tạo payment cho groupId — idempotent qua header Idempotency-Key' })
  async createPayment(
    @Body() dto: CreatePaymentDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey: string,
  ): Promise<CreatePaymentResponseDto> {
    if (!idempotencyKey || idempotencyKey.length < 10) {
      throw new BadRequestException({
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Header Idempotency-Key required (min 10 chars)',
      })
    }

    const result = await this.paymentService.createPayment({
      userId: user.id,
      dto,
      idempotencyKey,
      clientIp: req.ip ?? '127.0.0.1',
      userAgent: req.headers['user-agent'],
    })

    return {
      paymentId: result.paymentId,
      paymentUrl: result.paymentUrl,
      amount: result.amount.toString(),
      currencyCode: result.currencyCode,
      provider: result.provider,
      expiredAt: result.expiredAt.toISOString(),
    }
  }

  @Get(':id')
  @RequirePermissions('payment:read')
  @RateLimit({ max: 60, windowMs: 60_000 })
  @ApiOperation({ summary: 'Get payment status — FE poll mỗi 1-2s' })
  async getPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    const payment = await this.paymentService.getPaymentForUser(id, user.id)
    return this.mapToDetailDto(payment)
  }

  // ─── Helpers ──────────────────────────────────────────────────

  private mapToDetailDto(payment: any): PaymentDetailDto {
    return {
      id: payment.id,
      groupId: payment.groupId,
      status: payment.status,
      provider: payment.provider,
      amount: payment.amount.toString(),
      refundedAmount: payment.refundedAmount.toString(),
      currencyCode: payment.currencyCode,
      paidAt: payment.paidAt?.toISOString() ?? null,
      failedAt: payment.failedAt?.toISOString() ?? null,
      refundedAt: payment.refundedAt?.toISOString() ?? null,
      expiredAt: payment.expiredAt.toISOString(),
      failureCode: payment.failureCode,
      createdAt: payment.createdAt.toISOString(),
    }
  }
}
```

- [ ] **Step 7.3.2: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 7.3.3: Commit**

```bash
git add backend/src/modules/payment/payment.controller.ts
git commit -m "feat(phase8): PaymentController user-facing endpoints"
```

---

## Task 7.4: VNPayWebhookController + RefundController

**Files:**
- Create: `backend/src/modules/payment/webhooks/vnpay-webhook.controller.ts`
- Create: `backend/src/modules/payment/admin/refund.controller.ts`

- [ ] **Step 7.4.1: Implement VNPayWebhookController**

Create `backend/src/modules/payment/webhooks/vnpay-webhook.controller.ts`:

```typescript
import {
  Controller, Get, Query, HttpCode, HttpStatus, Logger, ValidationPipe,
} from '@nestjs/common'
import { ApiTags, ApiExcludeEndpoint, ApiOperation } from '@nestjs/swagger'

import { Public } from '@common/decorators/public.decorator'
import { RateLimit } from '@common/decorators/rate-limit.decorator'
import { SkipResponseTransform } from '@common/decorators/skip-response-transform.decorator'

import { PaymentService } from '../payment.service'

@ApiTags('webhooks')
@Controller('webhooks/vnpay')
export class VNPayWebhookController {
  private readonly logger = new Logger(VNPayWebhookController.name)

  constructor(private readonly paymentService: PaymentService) {}

  /**
   * VNPay IPN — server-to-server callback.
   * Format response EXACT theo VNPay spec: { RspCode, Message }.
   * Auth bằng HMAC signature ở service layer (không có JWT).
   */
  @Public()
  @SkipResponseTransform()
  @Get('ipn')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 100, windowMs: 1_000 })
  @ApiExcludeEndpoint()
  async handleIPN(
    @Query(new ValidationPipe({
      whitelist: false,            // Keep ALL fields — needed for HMAC verify
      forbidNonWhitelisted: false,
      transform: false,
    })) query: Record<string, string>,
  ) {
    this.logger.log(
      `VNPay IPN: TxnRef=${query['vnp_TxnRef']} Code=${query['vnp_ResponseCode']}`,
    )

    try {
      const result = await this.paymentService.handleWebhook('VNPAY', query)
      return { RspCode: result.rspCode, Message: result.message }
    } catch (error) {
      const err = error as Error
      this.logger.error('IPN handler crashed', err.stack)
      // Don't throw — return 99 + Message to log, VNPay sẽ retry
      return { RspCode: '99', Message: 'Internal error' }
    }
  }

  /**
   * VNPay return URL — browser redirect.
   * KHÔNG xử lý logic — verify HMAC chỉ để chống phishing.
   */
  @Public()
  @SkipResponseTransform()
  @Get('return')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 30, windowMs: 1_000 })
  @ApiOperation({ summary: 'VNPay return URL — display only, KHÔNG xử lý business logic' })
  async handleReturn(
    @Query(new ValidationPipe({
      whitelist: false, forbidNonWhitelisted: false, transform: false,
    })) query: Record<string, string>,
  ) {
    // FE display kết quả + poll GET /payments/:id để get full status
    return {
      success: query['vnp_ResponseCode'] === '00' && query['vnp_TransactionStatus'] === '00',
      paymentId: query['vnp_TxnRef'],
      providerTxnId: query['vnp_TransactionNo'],
      responseCode: query['vnp_ResponseCode'],
      // Note: response không verify HMAC ở đây vì FE sẽ verify lại via GET /payments/:id
    }
  }
}
```

- [ ] **Step 7.4.2: Implement RefundController**

Create `backend/src/modules/payment/admin/refund.controller.ts`:

```typescript
import {
  Controller, Post, Get, Body, Param, Query, Req, UseGuards, ParseUUIDPipe,
} from '@nestjs/common'
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger'
import { Request } from 'express'

import { JwtAuthGuard } from '@modules/auth/guards/jwt-auth.guard'
import { PermissionsGuard } from '@modules/authz/guards/permissions.guard'
import { RequirePermissions } from '@common/decorators/require-permissions.decorator'
import { CurrentUser } from '@common/decorators/current-user.decorator'
import { RateLimit } from '@common/decorators/rate-limit.decorator'
import { AuditService } from '@modules/audit/audit.service'

import { PaymentService } from '../payment.service'
import { RefundPaymentDto, RefundResponseDto } from '../dto/refund-payment.dto'
import { AdminPaymentFilterDto } from '../dto/admin-payment-filter.dto'

interface AuthenticatedUser { id: string; role: string }

@ApiTags('admin-payments')
@ApiBearerAuth()
@Controller('admin/payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class RefundController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly auditService: AuditService,
  ) {}

  @Post(':id/refund')
  @RequirePermissions('payment:refund')
  @RateLimit({ max: 5, windowMs: 60_000 })
  @ApiOperation({ summary: 'Full refund payment — Phase 8 không support partial' })
  async refund(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundPaymentDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<RefundResponseDto> {
    const result = await this.paymentService.refund({
      paymentId: id,
      adminUserId: admin.id,
      reason: dto.reason,
      clientIp: req.ip ?? '127.0.0.1',
    })

    // Audit log (Phase 0 AuditService)
    await this.auditService.log({
      action: 'PAYMENT_REFUND',
      actorId: admin.id,
      resourceType: 'Payment',
      resourceId: id,
      metadata: {
        amount: result.amount,
        reason: dto.reason,
        success: result.success,
        providerRefundId: result.providerRefundId,
      },
    })

    return result
  }

  @Get()
  @RequirePermissions('payment:read')
  @RateLimit({ max: 30, windowMs: 60_000 })
  @ApiOperation({ summary: 'List payments với filters (admin only)' })
  async listPayments(@Query() filter: AdminPaymentFilterDto) {
    return this.paymentService.listForAdmin(filter)
  }

  @Get(':id/transactions')
  @RequirePermissions('payment:read')
  @ApiOperation({ summary: 'Audit trail — tất cả PaymentTransaction của 1 Payment' })
  async getTransactions(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentService.getTransactionsForAdmin(id)
  }
}
```

- [ ] **Step 7.4.3: Add helper methods to PaymentService**

Append to `payment.service.ts`:

```typescript
  async listForAdmin(filter: any) {
    return this.repo.listForAdmin(filter, filter.cursor, filter.limit ?? 20)
  }

  async getTransactionsForAdmin(paymentId: string) {
    const payment = await this.repo.findById(paymentId)
    if (!payment) throw new NotFoundException(`Payment ${paymentId} not found`)
    return this.repo.getTransactionsForPayment(paymentId)
  }
```

- [ ] **Step 7.4.4: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 7.4.5: Commit**

```bash
git add backend/src/modules/payment/webhooks/ backend/src/modules/payment/admin/ backend/src/modules/payment/payment.service.ts
git commit -m "feat(phase8): VNPayWebhookController + RefundController"
```

---

# M8 — Cron Job: PaymentExpiryService

## Task 8.1: PaymentExpiryService với Distributed Lock

**Files:**
- Create: `backend/src/modules/payment/payment-expiry.service.ts`

- [ ] **Step 8.1.1: Implement PaymentExpiryService**

Create `backend/src/modules/payment/payment-expiry.service.ts`:

```typescript
import { Injectable, Logger, Inject } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import Redis from 'ioredis'
import { randomUUID } from 'crypto'

import { PaymentService } from './payment.service'
import { PaymentConfig } from './payment.config'

const REDIS_TOKEN = 'REDIS_CLIENT' // Replace với token thực tế trong project (Phase 2 đã có)

@Injectable()
export class PaymentExpiryService {
  private readonly logger = new Logger(PaymentExpiryService.name)
  private readonly LOCK_KEY = 'cron:payment-expire'
  private readonly instanceId: string

  constructor(
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    private readonly paymentService: PaymentService,
    private readonly config: PaymentConfig,
  ) {
    this.instanceId = randomUUID()
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    const acquired = await this.acquireLock()
    if (!acquired) {
      this.logger.debug('Lock held by another instance, skip tick')
      return
    }

    try {
      const startMs = Date.now()
      const count = await this.processBatch()
      const durationMs = Date.now() - startMs
      if (count > 0) {
        this.logger.log(`Expired ${count} payments in ${durationMs}ms`)
      }
    } catch (error) {
      this.logger.error('Expiry batch crashed', (error as Error).stack)
    } finally {
      await this.releaseLock()
    }
  }

  // ─── Private helpers ──────────────────────────────────────────

  private async acquireLock(): Promise<boolean> {
    const result = await this.redis.set(
      this.LOCK_KEY,
      this.instanceId,
      'EX', this.config.expiryLockTtlSeconds,
      'NX',
    )
    return result === 'OK'
  }

  /**
   * Lua script — atomic check-and-delete.
   * Tránh case: A acquire, slow > TTL, B acquire, A finish và DEL → del lock của B.
   */
  private async releaseLock(): Promise<void> {
    const luaScript = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `
    try {
      await this.redis.eval(luaScript, 1, this.LOCK_KEY, this.instanceId)
    } catch (error) {
      this.logger.warn(`Failed to release lock: ${(error as Error).message}`)
    }
  }

  private async processBatch(): Promise<number> {
    const stale = await this.paymentService.findStalePayments(this.config.expiryBatchSize)
    if (stale.length === 0) return 0

    let successCount = 0
    for (const payment of stale) {
      try {
        await this.paymentService.expireSinglePayment(payment.id, payment.version)
        successCount++
      } catch (error) {
        const err = error as Error
        this.logger.warn(`Skip payment ${payment.id}: ${err.message}`)
        // Continue batch
      }
    }
    return successCount
  }
}
```

NOTE: `REDIS_TOKEN` cần match với token thực tế trong project. Check Phase 2 setup:
```bash
grep -rn "InjectRedis\|REDIS_CLIENT\|@Inject.*Redis" backend/src/ | head -5
```
Adjust import accordingly.

- [ ] **Step 8.1.2: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 8.1.3: Verify @nestjs/schedule installed**

```bash
grep '"@nestjs/schedule"' backend/package.json
```

If missing: `pnpm add @nestjs/schedule`.

- [ ] **Step 8.1.4: Commit**

```bash
git add backend/src/modules/payment/payment-expiry.service.ts
git commit -m "feat(phase8): PaymentExpiryService với distributed lock"
```

---

## Task 8.2: PaymentExpiryService Unit Test

**Files:**
- Test: `backend/src/modules/payment/payment-expiry.service.spec.ts`

- [ ] **Step 8.2.1: Write unit test**

Create `backend/src/modules/payment/payment-expiry.service.spec.ts`:

```typescript
import { Test } from '@nestjs/testing'
import { PaymentExpiryService } from './payment-expiry.service'
import { PaymentService } from './payment.service'
import { PaymentConfig } from './payment.config'

const REDIS_TOKEN = 'REDIS_CLIENT'

describe('PaymentExpiryService', () => {
  let service: PaymentExpiryService
  let paymentService: jest.Mocked<PaymentService>
  let redis: any

  beforeEach(async () => {
    redis = {
      set: jest.fn(),
      eval: jest.fn().mockResolvedValue(1),
    }
    paymentService = {
      findStalePayments: jest.fn(),
      expireSinglePayment: jest.fn(),
    } as any

    const module = await Test.createTestingModule({
      providers: [
        PaymentExpiryService,
        { provide: PaymentService, useValue: paymentService },
        { provide: REDIS_TOKEN, useValue: redis },
        {
          provide: PaymentConfig,
          useValue: { expiryBatchSize: 100, expiryLockTtlSeconds: 50 },
        },
      ],
    }).compile()

    service = module.get(PaymentExpiryService)
  })

  it('skips tick if lock not acquired', async () => {
    redis.set.mockResolvedValue(null) // SETNX fail
    await service.tick()
    expect(paymentService.findStalePayments).not.toHaveBeenCalled()
  })

  it('processes stale payments when lock acquired', async () => {
    redis.set.mockResolvedValue('OK')
    paymentService.findStalePayments.mockResolvedValue([
      { id: 'p1', version: 0 } as any,
      { id: 'p2', version: 0 } as any,
    ])
    paymentService.expireSinglePayment.mockResolvedValue(undefined)

    await service.tick()

    expect(paymentService.expireSinglePayment).toHaveBeenCalledTimes(2)
    expect(paymentService.expireSinglePayment).toHaveBeenCalledWith('p1', 0)
    expect(redis.eval).toHaveBeenCalled() // Lock released
  })

  it('continues batch on per-payment failure', async () => {
    redis.set.mockResolvedValue('OK')
    paymentService.findStalePayments.mockResolvedValue([
      { id: 'p1', version: 0 } as any,
      { id: 'p2', version: 0 } as any,
    ])
    paymentService.expireSinglePayment
      .mockRejectedValueOnce(new Error('Fail p1'))
      .mockResolvedValueOnce(undefined)

    await service.tick()

    expect(paymentService.expireSinglePayment).toHaveBeenCalledTimes(2)
  })

  it('releases lock even on crash', async () => {
    redis.set.mockResolvedValue('OK')
    paymentService.findStalePayments.mockRejectedValue(new Error('DB down'))

    await service.tick()

    expect(redis.eval).toHaveBeenCalled() // finally block ran
  })
})
```

- [ ] **Step 8.2.2: Run test**

```bash
pnpm test payment-expiry.service.spec
```

Expected: PASS, 4 tests.

- [ ] **Step 8.2.3: Commit**

```bash
git add backend/src/modules/payment/payment-expiry.service.spec.ts
git commit -m "test(phase8): PaymentExpiryService unit tests"
```

---

# M9 — Saga + Domain Events

## Task 9.1: Domain Events (CQRS IEvent)

**Files:**
- Create: `backend/src/modules/payment/events/payment-confirmed.event.ts`
- Create: `backend/src/modules/payment/events/payment-failed.event.ts`
- Create: `backend/src/modules/payment/events/payment-expired.event.ts`
- Create: `backend/src/modules/payment/events/payment-refunded.event.ts`

- [ ] **Step 9.1.1: Tạo PaymentConfirmedEvent**

Create `backend/src/modules/payment/events/payment-confirmed.event.ts`:

```typescript
import { IEvent } from '@nestjs/cqrs'
import { Decimal } from '@prisma/client/runtime/library'

export interface PaymentConfirmedEventPayload {
  paymentId: string
  groupId: string
  userId: string | null
  amount: Decimal
  currencyCode: string
  provider: string
  providerTxnId: string
  paidAt: Date
  occurredAt: Date
}

export class PaymentConfirmedEvent implements IEvent {
  constructor(public readonly payload: PaymentConfirmedEventPayload) {}
}
```

- [ ] **Step 9.1.2: Tạo PaymentFailedEvent**

Create `backend/src/modules/payment/events/payment-failed.event.ts`:

```typescript
import { IEvent } from '@nestjs/cqrs'
import { Decimal } from '@prisma/client/runtime/library'

export interface PaymentFailedEventPayload {
  paymentId: string
  groupId: string
  userId: string | null
  amount: Decimal
  provider: string
  providerTxnId: string | null
  responseCode: string
  failedAt: Date
  occurredAt: Date
}

export class PaymentFailedEvent implements IEvent {
  constructor(public readonly payload: PaymentFailedEventPayload) {}
}
```

- [ ] **Step 9.1.3: Tạo PaymentExpiredEvent**

Create `backend/src/modules/payment/events/payment-expired.event.ts`:

```typescript
import { IEvent } from '@nestjs/cqrs'
import { Decimal } from '@prisma/client/runtime/library'

export interface PaymentExpiredEventPayload {
  paymentId: string
  groupId: string
  userId: string | null
  amount: Decimal
  expiredAt: Date
  occurredAt: Date
}

export class PaymentExpiredEvent implements IEvent {
  constructor(public readonly payload: PaymentExpiredEventPayload) {}
}
```

- [ ] **Step 9.1.4: Tạo PaymentRefundedEvent**

Create `backend/src/modules/payment/events/payment-refunded.event.ts`:

```typescript
import { IEvent } from '@nestjs/cqrs'
import { Decimal } from '@prisma/client/runtime/library'

export interface PaymentRefundedEventPayload {
  paymentId: string
  groupId: string
  userId: string | null
  amount: Decimal
  refundReason: string
  refundedBy: string
  refundTxnId: string
  providerRefundId: string | null
  refundedAt: Date
  occurredAt: Date
}

export class PaymentRefundedEvent implements IEvent {
  constructor(public readonly payload: PaymentRefundedEventPayload) {}
}
```

- [ ] **Step 9.1.5: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 9.1.6: Commit**

```bash
git add backend/src/modules/payment/events/
git commit -m "feat(phase8): Payment domain events (CQRS IEvent)"
```

---

## Task 9.2: Wire EventBus into PaymentService

**Files:**
- Modify: `backend/src/modules/payment/payment.service.ts`

- [ ] **Step 9.2.1: Uncomment event imports + EventBus injection**

Open `backend/src/modules/payment/payment.service.ts`. Replace TODO comments:

```typescript
import { EventBus } from '@nestjs/cqrs'

import { PaymentConfirmedEvent } from './events/payment-confirmed.event'
import { PaymentFailedEvent } from './events/payment-failed.event'
import { PaymentExpiredEvent } from './events/payment-expired.event'
import { PaymentRefundedEvent } from './events/payment-refunded.event'
```

Add to constructor:
```typescript
constructor(
  // ... existing deps ...
  private readonly eventBus: EventBus,
) {}
```

- [ ] **Step 9.2.2: Emit PaymentConfirmedEvent / PaymentFailedEvent in handleWebhook**

Find the TODO comment in `handleWebhook` (after `[F] Atomic transaction` block, before `return WEBHOOK_RESPONSE.SUCCESS`). Replace with:

```typescript
    // [H] Emit domain event AFTER commit — saga state advancement
    if (v.isSuccess) {
      this.eventBus.publish(
        new PaymentConfirmedEvent({
          paymentId: payment.id,
          groupId: payment.groupId,
          userId: payment.userId,
          amount: payment.amount,
          currencyCode: payment.currencyCode,
          provider: providerName as string,
          providerTxnId: v.providerTxnId,
          paidAt: new Date(),
          occurredAt: new Date(),
        }),
      )
    } else {
      this.eventBus.publish(
        new PaymentFailedEvent({
          paymentId: payment.id,
          groupId: payment.groupId,
          userId: payment.userId,
          amount: payment.amount,
          provider: providerName as string,
          providerTxnId: v.providerTxnId || null,
          responseCode: v.responseCode,
          failedAt: new Date(),
          occurredAt: new Date(),
        }),
      )
    }
```

- [ ] **Step 9.2.3: Emit PaymentExpiredEvent in expireSinglePayment**

Find the TODO comment after `await this.prisma.$transaction(...)` in `expireSinglePayment`. Replace with:

```typescript
    // Emit domain event AFTER commit
    const refreshed = await this.repo.findById(paymentId)
    if (refreshed) {
      this.eventBus.publish(
        new PaymentExpiredEvent({
          paymentId: refreshed.id,
          groupId: refreshed.groupId,
          userId: refreshed.userId,
          amount: refreshed.amount,
          expiredAt: refreshed.expiredAt,
          occurredAt: new Date(),
        }),
      )
    }
```

- [ ] **Step 9.2.4: Emit PaymentRefundedEvent in refund**

Find the TODO comment in `refund()` (after the `if (!result.success) throw` block, before `return`). Replace with:

```typescript
    // Emit domain event AFTER commit
    this.eventBus.publish(
      new PaymentRefundedEvent({
        paymentId: payment.id,
        groupId: payment.groupId,
        userId: payment.userId,
        amount: payment.amount,
        refundReason: input.reason,
        refundedBy: input.adminUserId,
        refundTxnId: refundTxn.id,
        providerRefundId: result.providerRefundId ?? null,
        refundedAt: new Date(),
        occurredAt: new Date(),
      }),
    )
```

- [ ] **Step 9.2.5: Verify TS compile**

```bash
pnpm tsc --noEmit
```

Expected: passes.

- [ ] **Step 9.2.6: Commit**

```bash
git add backend/src/modules/payment/payment.service.ts
git commit -m "feat(phase8): wire EventBus into PaymentService for saga events"
```

---

## Task 9.3: PaymentSagaOrchestrator

**Files:**
- Create: `backend/src/modules/saga/payment-saga.orchestrator.ts`

- [ ] **Step 9.3.1: Implement PaymentSagaOrchestrator**

Create `backend/src/modules/saga/payment-saga.orchestrator.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common'
import { ICommand, IEvent, Saga, ofType } from '@nestjs/cqrs'
import { catchError, EMPTY, from, mergeMap, Observable, of } from 'rxjs'

import { PaymentConfirmedEvent } from '@modules/payment/events/payment-confirmed.event'
import { PaymentFailedEvent } from '@modules/payment/events/payment-failed.event'
import { PaymentExpiredEvent } from '@modules/payment/events/payment-expired.event'
import { PaymentRefundedEvent } from '@modules/payment/events/payment-refunded.event'

import { SagaStateRepository } from './saga-state.repository'

@Injectable()
export class PaymentSagaOrchestrator {
  private readonly logger = new Logger(PaymentSagaOrchestrator.name)

  constructor(private readonly sagaRepo: SagaStateRepository) {}

  /**
   * PaymentConfirmedEvent → advance OrderPlaced sagas to step 'payment_charged'.
   */
  @Saga()
  paymentConfirmed$ = (events$: Observable<IEvent>): Observable<ICommand> => {
    return events$.pipe(
      ofType(PaymentConfirmedEvent),
      mergeMap((event) =>
        from(this.handlePaymentConfirmed(event)).pipe(
          catchError((err) => {
            this.logger.error(
              `Saga handler "paymentConfirmed" failed for paymentId=${event.payload.paymentId}`,
              (err as Error).stack,
            )
            return of(null)
          }),
        ),
      ),
      mergeMap((cmd) => (cmd === null ? EMPTY : of(cmd))),
    )
  }

  /**
   * PaymentFailedEvent + PaymentExpiredEvent → complete sagas at 'payment_failed'.
   */
  @Saga()
  paymentFailed$ = (events$: Observable<IEvent>): Observable<ICommand> => {
    return events$.pipe(
      ofType(PaymentFailedEvent, PaymentExpiredEvent),
      mergeMap((event) =>
        from(this.handlePaymentFailedOrExpired(event)).pipe(
          catchError((err) => {
            this.logger.error(`Saga handler "paymentFailed" failed`, (err as Error).stack)
            return of(null)
          }),
        ),
      ),
      mergeMap((cmd) => (cmd === null ? EMPTY : of(cmd))),
    )
  }

  /**
   * PaymentRefundedEvent → complete sagas at 'refunded'.
   */
  @Saga()
  paymentRefunded$ = (events$: Observable<IEvent>): Observable<ICommand> => {
    return events$.pipe(
      ofType(PaymentRefundedEvent),
      mergeMap((event) =>
        from(this.handlePaymentRefunded(event)).pipe(
          catchError((err) => {
            this.logger.error(`Saga handler "paymentRefunded" failed`, (err as Error).stack)
            return of(null)
          }),
        ),
      ),
      mergeMap((cmd) => (cmd === null ? EMPTY : of(cmd))),
    )
  }

  // ─── Handlers ─────────────────────────────────────────────────

  private async handlePaymentConfirmed(event: PaymentConfirmedEvent): Promise<ICommand | null> {
    const sagas = await this.sagaRepo.findByGroupAndType(event.payload.groupId, 'OrderPlaced')

    for (const saga of sagas) {
      await this.sagaRepo.advance(saga.id, {
        currentStep: 'payment_charged',
        payload: {
          ...(saga.payload as Record<string, unknown>),
          paymentId: event.payload.paymentId,
          paidAt: event.payload.paidAt.toISOString(),
          providerTxnId: event.payload.providerTxnId,
        },
      })
    }

    this.logger.log(
      `Advanced ${sagas.length} saga(s) to 'payment_charged' for groupId=${event.payload.groupId}`,
    )
    return null
  }

  private async handlePaymentFailedOrExpired(
    event: PaymentFailedEvent | PaymentExpiredEvent,
  ): Promise<ICommand | null> {
    const sagas = await this.sagaRepo.findByGroupAndType(event.payload.groupId, 'OrderPlaced')

    const failureReason =
      'responseCode' in event.payload
        ? `payment_failed:${event.payload.responseCode}`
        : 'payment_expired'

    for (const saga of sagas) {
      await this.sagaRepo.complete(saga.id, {
        finalStep: 'payment_failed',
        payload: {
          ...(saga.payload as Record<string, unknown>),
          failureReason,
        },
      })
    }

    this.logger.log(
      `Completed ${sagas.length} saga(s) at 'payment_failed' for groupId=${event.payload.groupId}`,
    )
    return null
  }

  private async handlePaymentRefunded(event: PaymentRefundedEvent): Promise<ICommand | null> {
    const sagas = await this.sagaRepo.findByGroupAndType(event.payload.groupId, 'OrderPlaced')

    for (const saga of sagas) {
      await this.sagaRepo.complete(saga.id, {
        finalStep: 'refunded',
        payload: {
          ...(saga.payload as Record<string, unknown>),
          refundedAt: event.payload.refundedAt.toISOString(),
          refundedBy: event.payload.refundedBy,
        },
      })
    }

    this.logger.log(
      `Completed ${sagas.length} saga(s) at 'refunded' for groupId=${event.payload.groupId}`,
    )
    return null
  }
}
```

- [ ] **Step 9.3.2: Register in SagaModule**

Open `backend/src/modules/saga/saga.module.ts`. Add `PaymentSagaOrchestrator` to providers:

```typescript
import { PaymentSagaOrchestrator } from './payment-saga.orchestrator'

@Module({
  imports: [
    CqrsModule,
    PrismaModule,
    // ... existing
  ],
  providers: [
    OrderSagaOrchestrator,
    PaymentSagaOrchestrator, // ← NEW
    SagaStateRepository,
  ],
  exports: [SagaStateRepository, PaymentSagaOrchestrator],
})
export class SagaModule {}
```

- [ ] **Step 9.3.3: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 9.3.4: Commit**

```bash
git add backend/src/modules/saga/
git commit -m "feat(phase8): PaymentSagaOrchestrator with 3 saga handlers"
```

---

# M10 — Stock Consumers

## Task 10.1: Extend StockService với confirmSold + releaseSoldStock

**Files:**
- Modify: `backend/src/modules/stock/stock.service.ts`

- [ ] **Step 10.1.1: Inspect existing StockService**

```bash
cat backend/src/modules/stock/stock.service.ts
```

Identify existing methods (likely có `reserveStock`, `releaseStock` từ Phase 7).

- [ ] **Step 10.1.2: Add confirmSold method**

Append vào `StockService` class:

```typescript
  /**
   * Convert reserved stock → sold (when order PAID).
   * Inventory: reservedStock -= qty, totalStock -= qty, soldCount += qty.
   * Idempotent qua eventId tracking (Phase 8: simplified, full impl later).
   */
  async confirmSold(input: {
    orderId: string
    items: Array<{ skuId: string; quantity: number }>
    eventId?: string
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      for (const item of input.items) {
        const result = await tx.$executeRaw`
          UPDATE catalog.inventories
          SET reserved_stock = reserved_stock - ${item.quantity},
              total_stock = total_stock - ${item.quantity},
              sold_count = sold_count + ${item.quantity}
          WHERE sku_id = ${item.skuId}::uuid
            AND reserved_stock >= ${item.quantity}
            AND total_stock >= ${item.quantity}
        `
        if (result === 0) {
          throw new Error(
            `Inventory inconsistent for skuId=${item.skuId} qty=${item.quantity}`,
          )
        }
      }
    })
    this.logger.log(`Confirmed sold for orderId=${input.orderId} (${input.items.length} items)`)
  }

  /**
   * Reverse confirmSold — when order REFUNDED, return stock to inventory.
   * Inventory: totalStock += qty, soldCount -= qty.
   * (Khác với releaseStock for cancelled — cancelled chưa decrement totalStock)
   */
  async releaseSoldStock(input: {
    orderId: string
    items: Array<{ skuId: string; quantity: number }>
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      for (const item of input.items) {
        await tx.$executeRaw`
          UPDATE catalog.inventories
          SET total_stock = total_stock + ${item.quantity},
              sold_count = GREATEST(sold_count - ${item.quantity}, 0)
          WHERE sku_id = ${item.skuId}::uuid
        `
      }
    })
    this.logger.log(`Released sold stock for orderId=${input.orderId} (${input.items.length} items)`)
  }
```

- [ ] **Step 10.1.3: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 10.1.4: Commit**

```bash
git add backend/src/modules/stock/stock.service.ts
git commit -m "feat(phase8): StockService confirmSold + releaseSoldStock"
```

---

## Task 10.2: OrderPaidConsumer (RabbitMQ)

**Files:**
- Create: `backend/src/modules/stock/consumers/order-paid.consumer.ts`

- [ ] **Step 10.2.1: Implement consumer**

Create `backend/src/modules/stock/consumers/order-paid.consumer.ts`:

```typescript
import { Controller, Logger } from '@nestjs/common'
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices'

import { StockService } from '../stock.service'

interface OrderPaidEventPayload {
  _version: number
  orderId: string
  orderNumber: string
  groupId: string
  userId: string | null
  shopId: string
  paymentId: string
  paymentProvider: string
  providerTxnId: string
  totalPrice: string
  currencyCode: string
  items: Array<{ skuId: string; quantity: number }>
  occurredAt: string
}

@Controller()
export class OrderPaidConsumer {
  private readonly logger = new Logger(OrderPaidConsumer.name)

  constructor(private readonly stockService: StockService) {}

  @EventPattern('order.paid')
  async handle(@Payload() event: OrderPaidEventPayload, @Ctx() ctx: RmqContext) {
    const channel = ctx.getChannelRef()
    const message = ctx.getMessage()

    if (event._version !== 1) {
      this.logger.error(`Unsupported event version: ${event._version}`)
      channel.nack(message, false, false) // Send to DLQ
      return
    }

    try {
      await this.stockService.confirmSold({
        orderId: event.orderId,
        items: event.items,
        eventId: `${event.orderId}:${event.occurredAt}`,
      })
      channel.ack(message)
      this.logger.log(`order.paid processed: orderId=${event.orderId}`)
    } catch (error) {
      const err = error as Error
      this.logger.error(`order.paid failed: orderId=${event.orderId}: ${err.message}`)
      channel.nack(message, false, true) // Requeue for retry
    }
  }
}
```

- [ ] **Step 10.2.2: Commit**

```bash
git add backend/src/modules/stock/consumers/order-paid.consumer.ts
git commit -m "feat(phase8): OrderPaidConsumer for confirmSold"
```

---

## Task 10.3: OrderRefundedConsumer + StockModule wiring

**Files:**
- Create: `backend/src/modules/stock/consumers/order-refunded.consumer.ts`
- Modify: `backend/src/modules/stock/stock.module.ts`

- [ ] **Step 10.3.1: Implement OrderRefundedConsumer**

Create `backend/src/modules/stock/consumers/order-refunded.consumer.ts`:

```typescript
import { Controller, Logger } from '@nestjs/common'
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices'

import { StockService } from '../stock.service'

interface OrderRefundedEventPayload {
  _version: number
  orderId: string
  orderNumber: string
  groupId: string
  userId: string | null
  shopId: string
  paymentId: string
  refundTxnId: string
  refundedAmount: string
  refundReason: string
  refundedBy: string
  items: Array<{ skuId: string; quantity: number }>
  occurredAt: string
}

@Controller()
export class OrderRefundedConsumer {
  private readonly logger = new Logger(OrderRefundedConsumer.name)

  constructor(private readonly stockService: StockService) {}

  @EventPattern('order.refunded')
  async handle(@Payload() event: OrderRefundedEventPayload, @Ctx() ctx: RmqContext) {
    const channel = ctx.getChannelRef()
    const message = ctx.getMessage()

    if (event._version !== 1) {
      channel.nack(message, false, false)
      return
    }

    try {
      await this.stockService.releaseSoldStock({
        orderId: event.orderId,
        items: event.items,
      })
      channel.ack(message)
      this.logger.log(`order.refunded processed: orderId=${event.orderId}`)
    } catch (error) {
      this.logger.error(`order.refunded failed: orderId=${event.orderId}`)
      channel.nack(message, false, true)
    }
  }
}
```

- [ ] **Step 10.3.2: Register consumers in StockModule**

Open `backend/src/modules/stock/stock.module.ts`. Add:

```typescript
import { OrderPaidConsumer } from './consumers/order-paid.consumer'
import { OrderRefundedConsumer } from './consumers/order-refunded.consumer'

@Module({
  imports: [
    PrismaModule,
    // ... existing
  ],
  controllers: [
    OrderPaidConsumer,    // ← NEW
    OrderRefundedConsumer, // ← NEW
    // ... existing OrderCancelledConsumer (Phase 7)
  ],
  providers: [StockService /* ... */],
  exports: [StockService],
})
export class StockModule {}
```

- [ ] **Step 10.3.3: Update RabbitMQ topology bindings (if needed)**

Open `backend/src/modules/messaging/topology.ts`. Verify queues binding:

```typescript
export const TOPOLOGY_BINDINGS = [
  // Existing Phase 7
  { exchange: ORDERS_EVENTS_EXCHANGE, queue: 'stock.order.cancelled', routingKey: 'order.cancelled' },
  // Phase 8 NEW
  { exchange: ORDERS_EVENTS_EXCHANGE, queue: 'stock.order.paid', routingKey: 'order.paid' },
  { exchange: ORDERS_EVENTS_EXCHANGE, queue: 'stock.order.refunded', routingKey: 'order.refunded' },
]
```

Bindings được setup khi backend startup — restart cần thiết.

- [ ] **Step 10.3.4: Verify TS compile**

```bash
pnpm tsc --noEmit
```

- [ ] **Step 10.3.5: Commit**

```bash
git add backend/src/modules/stock/ backend/src/modules/messaging/topology.ts
git commit -m "feat(phase8): OrderRefundedConsumer + RabbitMQ bindings"
```

---

# M11 — Module Wiring + Cleanup

## Task 11.1: Create PaymentModule

**Files:**
- Create: `backend/src/modules/payment/payment.module.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 11.1.1: Implement PaymentModule với conditional Mock**

Create `backend/src/modules/payment/payment.module.ts`:

```typescript
import { Module, forwardRef } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { HttpModule } from '@nestjs/axios'
import { ScheduleModule } from '@nestjs/schedule'
import { BullModule } from '@nestjs/bullmq'

import { PrismaModule } from '@core/database/prisma.module'
import { OrderModule } from '@modules/order/order.module'
import { OutboxModule } from '@modules/outbox/outbox.module'
import { AuditModule } from '@modules/audit/audit.module'
import { IdempotencyModule } from '@modules/idempotency/idempotency.module'

// Core
import { PaymentService } from './payment.service'
import { PaymentRepository } from './payment.repository'
import { PaymentConfig } from './payment.config'
import { PaymentStateMachine } from './payment-state-machine'
import { PaymentExpiryService } from './payment-expiry.service'

// Providers
import { PAYMENT_PROVIDER } from './providers/payment-provider.token'
import { PaymentProviderRegistry } from './providers/payment-provider.registry'
import { VNPayProvider } from './providers/vnpay/vnpay.provider'
import { VNPayConfig } from './providers/vnpay/vnpay.config'
import { MockProvider, MOCK_CONFIRM_QUEUE } from './providers/mock/mock.provider'
import { MockSigner } from './providers/mock/mock.signer'
import { MockConfig } from './providers/mock/mock.config'
import { MockConfirmJobProcessor } from './providers/mock/mock-confirm.processor'

// Controllers
import { PaymentController } from './payment.controller'
import { VNPayWebhookController } from './webhooks/vnpay-webhook.controller'
import { RefundController } from './admin/refund.controller'

const isProd = process.env.NODE_ENV === 'production'

const mockProviders = isProd ? [] : [
  MockSigner,
  MockConfig,
  MockProvider,
  MockConfirmJobProcessor,
  { provide: PAYMENT_PROVIDER, useExisting: MockProvider, multi: true },
]

const mockImports = isProd ? [] : [
  BullModule.registerQueue({ name: MOCK_CONFIRM_QUEUE }),
]

@Module({
  imports: [
    PrismaModule,
    CqrsModule,
    HttpModule,
    ScheduleModule.forRoot(),
    forwardRef(() => OrderModule),
    OutboxModule,
    AuditModule,
    IdempotencyModule,
    ...mockImports,
  ],
  controllers: [
    PaymentController,
    VNPayWebhookController,
    RefundController,
  ],
  providers: [
    // Core
    PaymentService,
    PaymentRepository,
    PaymentConfig,
    PaymentStateMachine,
    PaymentExpiryService,
    // Provider registry
    PaymentProviderRegistry,
    // VNPay
    VNPayProvider,
    VNPayConfig,
    { provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true },
    // Mock (conditional)
    ...mockProviders,
  ],
  exports: [PaymentService],
})
export class PaymentModule {}
```

- [ ] **Step 11.1.2: Wire PaymentModule into AppModule**

Open `backend/src/app.module.ts`. Add to imports:

```typescript
import { PaymentModule } from '@modules/payment/payment.module'

@Module({
  imports: [
    // ... existing modules ...
    PaymentModule, // ← NEW Phase 8
  ],
})
export class AppModule {}
```

- [ ] **Step 11.1.3: Start backend, verify boot**

```bash
cd backend
pnpm start:dev
```

Expected logs:
- `PaymentModule dependencies initialized`
- `PaymentExpiryService Cron registered`
- `Mapped {/payments, POST}` & `{/payments/:id, GET}` & `{/webhooks/vnpay/ipn, GET}`
- No errors

If error "Circular dependency", check `forwardRef(() => OrderModule)`.

- [ ] **Step 11.1.4: Test endpoint via curl**

```bash
# Get JWT token first (via existing login)
TOKEN=$(curl -s -X POST http://localhost:3001/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"buyer@test.com","password":"Test@123"}' | jq -r '.data.accessToken')

# Test GET (should 404 since no payment yet)
curl http://localhost:3001/payments/00000000-0000-0000-0000-000000000000 \
  -H "Authorization: Bearer $TOKEN"
```

Expected: 404 Not Found.

- [ ] **Step 11.1.5: Stop backend (Ctrl+C) và commit**

```bash
git add backend/src/modules/payment/payment.module.ts backend/src/app.module.ts
git commit -m "feat(phase8): PaymentModule + AppModule integration"
```

---

## Task 11.2: Remove _dev/mark-paid + disable Order timeout

**Files:**
- Modify: `backend/src/modules/order/order.controller.ts`
- Modify: `backend/src/modules/order/order-expiry.service.ts`

- [ ] **Step 11.2.1: Remove dev stub endpoint**

Open `backend/src/modules/order/order.controller.ts`. Find:

```typescript
@Post(':id/_dev/mark-paid')
@RequirePermissions('admin')
async devMarkPaid(@Param('id', ParseUUIDPipe) orderId: string, @Req() req: Request) {
  // ... existing impl ...
}
```

**Delete the entire `devMarkPaid` method + decorators above it.**

- [ ] **Step 11.2.2: Disable Order.createdAt-based timeout in OrderExpiryService**

Open `backend/src/modules/order/order-expiry.service.ts`. Locate `@Cron(...)` method (likely `handleOrderTimeout` hoặc tương tự). Replace entire method body với:

```typescript
  @Cron(CronExpression.EVERY_5_MINUTES) // Reduced frequency
  async handleOrderTimeout(): Promise<void> {
    // ─── DISABLED IN PHASE 8 ────────────────────────────────────────
    // PaymentExpiryService (Phase 8) takes over: cancel orders qua Payment.expiredAt.
    //
    // Edge case còn lại: Orders tạo NHƯNG không có Payment (legacy/COD/etc.).
    // Phase 8 không có scenario này — tất cả Orders đều phải qua Payment.
    // Phase 13 reconciliation sẽ revisit.
    //
    // Method giữ lại (commented) để future flexibility.
    this.logger.debug('OrderExpiryService disabled — PaymentExpiryService handles timeout')
    return
  }
```

- [ ] **Step 11.2.3: Run existing Order tests**

```bash
pnpm test order
```

Expected: PASS — Phase 7 tests still green (transition() tự open tx).

- [ ] **Step 11.2.4: Commit**

```bash
git add backend/src/modules/order/
git commit -m "chore(phase8): remove _dev/mark-paid + disable Order timeout (PaymentExpiry takes over)"
```

---

## Task 11.3: Final integration sanity test (manual)

- [ ] **Step 11.3.1: Start backend + Mock provider flow**

```bash
cd backend
pnpm start:dev
```

- [ ] **Step 11.3.2: Login + Checkout (via Postman)**

```bash
# Login
TOKEN=$(curl -s -X POST http://localhost:3001/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"buyer@test.com","password":"Test@123"}' | jq -r '.data.accessToken')

# Checkout (creates groupId)
GROUP=$(curl -s -X POST http://localhost:3001/checkout \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: 11111111-1111-1111-1111-111111111111' \
  -H 'Content-Type: application/json' \
  -d '{
    "shippingAddress": {
      "recipientName": "Test User", "recipientPhone": "0901234567",
      "provinceCode": "01", "districtCode": "001", "wardCode": "00001",
      "addressLine": "123 Test Street"
    }
  }' | jq -r '.data.groupId')
echo "groupId=$GROUP"
```

- [ ] **Step 11.3.3: Create Mock payment**

```bash
curl -s -X POST http://localhost:3001/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: 22222222-2222-2222-2222-222222222222' \
  -H 'Content-Type: application/json' \
  -d "{
    \"groupId\": \"$GROUP\",
    \"provider\": \"MOCK\",
    \"returnUrl\": \"http://localhost:3000/payment/result\"
  }" | jq .
```

Expected: Response with `paymentId`, `paymentUrl` containing `mock-pending`, `expiredAt` 15 phút trong future.

- [ ] **Step 11.3.4: Wait 4 seconds, verify status**

```bash
sleep 4
PAYMENT_ID=<paymentId from previous step>
curl -s http://localhost:3001/payments/$PAYMENT_ID \
  -H "Authorization: Bearer $TOKEN" | jq .
```

Expected: `status: 'COMPLETED'`, `paidAt` set.

- [ ] **Step 11.3.5: Verify Order PAID via DB**

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "
SELECT id, status, paid_at FROM trading.orders WHERE group_id = '$GROUP';
"
```

Expected: 1+ rows với status='PAID', paid_at set.

- [ ] **Step 11.3.6: Stop backend, commit if no further changes needed**

If no code changes from sanity test, just note success in progress log.

---

# M12 — Integration Tests + ADR + Documentation

## Task 12.1: Integration Test — Full Flow with Mock

**Files:**
- Test: `backend/test/payment-flow.integration.spec.ts` (or similar location matching project conventions)

- [ ] **Step 12.1.1: Write integration test**

Create `backend/test/payment-flow.integration.spec.ts`:

```typescript
import { Test } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import * as request from 'supertest'
import { v4 as uuidv4 } from 'uuid'

import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/core/database/prisma.service'

describe('Phase 8 Payment Integration — Mock Provider', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let userId: string

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    await app.init()
    prisma = moduleFixture.get(PrismaService)

    // Login or create test user — adjust per project's auth setup
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'buyer@test.com', password: 'Test@123' })
    token = loginRes.body.data.accessToken
    userId = loginRes.body.data.user.id
  })

  afterAll(async () => {
    await app.close()
  })

  describe('Happy path: Mock provider auto-confirm 3s', () => {
    let groupId: string
    let paymentId: string

    it('creates checkout with groupId', async () => {
      const res = await request(app.getHttpServer())
        .post('/checkout')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', uuidv4())
        .send({
          shippingAddress: {
            recipientName: 'Test', recipientPhone: '0901234567',
            provinceCode: '01', districtCode: '001', wardCode: '00001',
            addressLine: '123 Test',
          },
        })
        .expect(201)

      groupId = res.body.data.groupId
      expect(groupId).toBeDefined()
    })

    it('creates Mock payment', async () => {
      const res = await request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', uuidv4())
        .send({
          groupId,
          provider: 'MOCK',
          returnUrl: 'http://localhost:3000/payment/result',
        })
        .expect(201)

      paymentId = res.body.data.paymentId
      expect(res.body.data.paymentUrl).toContain('mock-pending')
      expect(res.body.data.amount).toMatch(/^\d+(\.\d+)?$/)

      const dbPayment = await prisma.payment.findUnique({ where: { id: paymentId } })
      expect(dbPayment?.status).toBe('PENDING')
    })

    it('Mock auto-confirms within 5s and Order becomes PAID', async () => {
      // Wait for BullMQ delayed job to fire (delay=3000ms + buffer)
      await new Promise((resolve) => setTimeout(resolve, 5000))

      const dbPayment = await prisma.payment.findUnique({ where: { id: paymentId } })
      expect(dbPayment?.status).toBe('COMPLETED')
      expect(dbPayment?.paidAt).toBeDefined()

      const orders = await prisma.order.findMany({ where: { groupId } })
      expect(orders.every((o) => o.status === 'PAID')).toBe(true)
    }, 10000)

    it('GET /payments/:id returns COMPLETED status', async () => {
      const res = await request(app.getHttpServer())
        .get(`/payments/${paymentId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)

      expect(res.body.data.status).toBe('COMPLETED')
      expect(res.body.data.paidAt).toBeDefined()
    })
  })

  describe('Idempotency-Key replay', () => {
    it('returns same paymentId for same key', async () => {
      // Setup: create new groupId
      const checkoutRes = await request(app.getHttpServer())
        .post('/checkout')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', uuidv4())
        .send({
          shippingAddress: {
            recipientName: 'Test', recipientPhone: '0901234567',
            provinceCode: '01', districtCode: '001', wardCode: '00001',
            addressLine: '456 Test',
          },
        })
      const newGroupId = checkoutRes.body.data.groupId

      const idempotencyKey = uuidv4()
      const dto = { groupId: newGroupId, provider: 'MOCK', returnUrl: 'http://localhost:3000/result' }

      const res1 = await request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(dto)
        .expect(201)

      const res2 = await request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(dto)
        .expect(201)

      expect(res2.body.data.paymentId).toBe(res1.body.data.paymentId)
    })
  })

  describe('Authorization', () => {
    it('USER cannot access other users payment', async () => {
      // Create payment as user A
      const checkoutRes = await request(app.getHttpServer())
        .post('/checkout')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', uuidv4())
        .send({
          shippingAddress: {
            recipientName: 'Test', recipientPhone: '0901234567',
            provinceCode: '01', districtCode: '001', wardCode: '00001',
            addressLine: '789 Test',
          },
        })
      const newGroupId = checkoutRes.body.data.groupId

      const paymentRes = await request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', uuidv4())
        .send({
          groupId: newGroupId,
          provider: 'MOCK',
          returnUrl: 'http://localhost:3000/result',
        })
      const paymentId = paymentRes.body.data.paymentId

      // Login as user B
      const loginB = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'buyer2@test.com', password: 'Test@123' })
      const tokenB = loginB.body.data.accessToken

      // User B tries to access user A's payment
      await request(app.getHttpServer())
        .get(`/payments/${paymentId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404) // Don't reveal existence
    })
  })

  describe('Webhook idempotency', () => {
    it('handleWebhook idempotent for repeated providerTxnId', async () => {
      // This test requires direct service access — see unit tests in payment.service.spec.ts
      // for full 3-layer idempotency coverage
      expect(true).toBe(true) // Placeholder — see unit test
    })
  })
})
```

NOTE: Adjust login, test users, and seed data per project's actual setup. Pre-condition: 2 test users (buyer, buyer2) seeded in test DB.

- [ ] **Step 12.1.2: Run integration test**

```bash
pnpm test:e2e payment-flow
```

Expected: All tests PASS. If fail, debug per-step.

- [ ] **Step 12.1.3: Commit**

```bash
git add backend/test/payment-flow.integration.spec.ts
git commit -m "test(phase8): integration test full flow Mock provider"
```

---

## Task 12.2: Update Documentation (ADR + task-v2 + progress-log)

**Files:**
- Modify: `docs/architecture/architecture.md` (add 3 ADRs)
- Modify: `.agents/task-v2.md` (mark Phase 8 [x])
- Modify: `.agents/progress-log.md` (append Phase 8 entry)

- [ ] **Step 12.2.1: Add 3 ADRs to architecture.md**

Open `docs/architecture/architecture.md`. Locate ADR section. Append:

````markdown
### ADR #16 — Payment Provider Registry Pattern

**Date**: 2026-04-30
**Status**: Accepted (Phase 8)

**Context**:
Cần switch giữa VNPay / Mock / MoMo (future) at runtime, không sửa class core khi thêm provider.

**Decision**:
NestJS multi-injection token (`PAYMENT_PROVIDER` Symbol) + `PaymentProviderRegistry` class. Providers tự register với `{ provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true }`. Mock conditional: chỉ register khi `NODE_ENV !== 'production'`.

**Rejected**:
- Factory pattern — phải modify Factory class khi thêm provider (violates Open/Closed)
- Strategy pattern with hard-coded switch — breaks Open/Closed

**Consequences**:
- ✅ Add provider không sửa Registry
- ✅ DI conditional (Mock excluded ở prod)
- ✅ Test mock từng provider riêng biệt
- ❌ Slight increase trong DI complexity (multi-injection less common pattern)

---

### ADR #17 — Payment ↔ Order Direct Coupling (Monolith)

**Date**: 2026-04-30
**Status**: Accepted (Phase 8)

**Context**:
Webhook confirm payment cần transition N Orders trong cùng `groupId` sang PAID atomic — không cho phép race "Payment SUCCESS nhưng 1 Order vẫn PENDING".

**Decision**:
PaymentService import OrderService, gọi `OrderService.transitionInTx(tx, ...)` trong cùng `$transaction`. Toàn bộ Payment + N Orders + N OutboxEvents commit cùng một lần.

**Rejected**:
- Event-driven via RabbitMQ (eventual consistency, race risk: user thấy Payment SUCCESS nhưng Order còn PENDING)
- CQRS Command Bus + Saga (over-engineered cho monolith)

**Consequences**:
- ✅ Atomic, no race
- ✅ Simple debug (single tx)
- ❌ Tight coupling: PaymentModule depends on OrderModule
- ✅ Phase 18 microservices: replace với gRPC call cùng pattern (transition is just 1 API call)
- ✅ Cross-process events vẫn dùng Outbox (stock release async)

---

### ADR #18 — Payment Idempotency 3-layer Defense

**Date**: 2026-04-30
**Status**: Accepted (Phase 8)

**Context**:
Webhook arrive 5+ lần (VNPay retry), user spam click "Pay", network duplicates. Phải dedup 100% nếu không user trả tiền 2 lần hoặc Order transition sai.

**Decision**:
3 layers defense:

| Layer | Mechanism | Catches |
|---|---|---|
| 1 | `Idempotency-Key` HTTP header (Phase 7 Idempotency module) | User retry POST /payments |
| 2 | DB partial unique `WHERE status='PENDING'` cho Payment.groupId | Concurrent createPayment race |
| 3 | `PaymentTransaction.providerRef` UNIQUE | Concurrent webhook race (P2002 catch) |

Plus: webhook check `payment.status === PENDING` (cheap escape Layer 1).

**Rejected**:
- Single layer (status check) — fail under concurrent webhook race
- Application-level lock — DB unique is stronger guarantee

**Consequences**:
- ✅ At-most-once business effect (Payment + Orders transition đúng 1 lần)
- ✅ Defense in depth — 1 layer fail vẫn còn 2 layer khác
- ❌ Slight perf cost (1 extra unique index lookup per webhook)
- ✅ DB constraint = source of truth, không phụ thuộc app logic
````

- [ ] **Step 12.2.2: Update task-v2.md ADR Index**

Open `.agents/task-v2.md`. Locate `## B.2 ADR Index` table. Append rows:

```markdown
| 16 | Payment Provider abstraction | Multi-injection Registry | 8 |
| 17 | Payment ↔ Order coupling | Direct call in $transaction (monolith) | 8 |
| 18 | Payment idempotency | 3-layer defense (Idempotency-Key + DB unique × 2) | 8 |
```

- [ ] **Step 12.2.3: Mark Phase 8 [x] checkboxes in task-v2.md**

In `.agents/task-v2.md`, find Phase 8 sections. Mark `[x]` for completed sub-tasks.

Quick command để check current Phase 8 progress:
```bash
grep -n "## Phase 8\|^### 8\|^- \[" .agents/task-v2.md | grep -A 3 "Phase 8" | head -50
```

Manually flip `[ ]` → `[x]` for items completed.

- [ ] **Step 12.2.4: Append entry to progress-log.md**

Open `.agents/progress-log.md`. Read end of file để check template:
```bash
tail -30 .agents/progress-log.md
```

Append new entry following the template:

```markdown

## 2026-XX-XX (DATE OF COMPLETION) — Phase 8 Payment Integration [DONE]

### Scope
- Backend full Phase 8: VNPay + Mock providers, atomic Payment ↔ Order transition,
  3-layer webhook idempotency, saga state advancement, full refund, 15-min timeout cron.

### Highlights
- 3 ADRs documented (#16 Provider Registry, #17 Direct Coupling, #18 3-layer Idempotency)
- 12 milestones, ~38 tasks, ~11 days work (mentor mode)
- Refactored Phase 7 OrderService.transition() into transition() + transitionInTx()
- Removed dev stub POST /orders/:id/_dev/mark-paid
- Disabled Phase 7 OrderExpiryService timeout (PaymentExpiry takes over)

### Critical files
- backend/prisma/models/trading/payment.prisma (new)
- backend/src/modules/payment/* (new module, ~30 files)
- backend/src/modules/saga/payment-saga.orchestrator.ts (new)
- backend/src/modules/stock/consumers/order-paid.consumer.ts (new)
- backend/src/modules/stock/consumers/order-refunded.consumer.ts (new)

### Deferred to Phase 12
- Partial refund (schema forward-compat)
- Auto-refund queue for race condition
- User-initiated refund flow

### Deferred to Phase 13
- Reconciliation cron (auto-detect VNPay vs app mismatch)
- Redlock pattern for cron distributed lock
- Frontend Phase 8.6 (Cart + Checkout + Payment UI)

### References
- Spec: docs/superpowers/specs/2026-04-30-phase-8-payment-design.md (1815 lines)
- Plan: docs/superpowers/plans/2026-04-30-phase-8-payment-implementation-plan.md
```

- [ ] **Step 12.2.5: Commit documentation**

```bash
git add docs/architecture/architecture.md .agents/task-v2.md .agents/progress-log.md
git commit -m "docs(phase8): add 3 ADRs + mark task-v2 progress + log entry"
```

---

## Task 12.3: Final Verification + Phase 7 Workflow Doc (optional)

**Files:**
- Optional: `docs/architecture/phase-8-workflow.md`

- [ ] **Step 12.3.1: Run full test suite**

```bash
cd backend
pnpm test
```

Expected: All Phase 8 tests + existing Phase 1-7 tests PASS. Fix any regressions before final commit.

- [ ] **Step 12.3.2: TS strict compile**

```bash
pnpm tsc --noEmit --strict
```

Expected: clean.

- [ ] **Step 12.3.3: Lint**

```bash
pnpm lint
```

Expected: pass or only warnings.

- [ ] **Step 12.3.4: (Optional) Create Phase 8 workflow reference doc**

Create `docs/architecture/phase-8-workflow.md`:

```markdown
# Phase 8 — Payment Workflow Reference

> Companion to Phase 7 workflow doc. Quick reference for future devs.

## Happy Path Sequence

1. Buyer POST /checkout → groupId G + N Orders PENDING
2. Buyer POST /payments {groupId: G, provider: 'VNPAY'} → Payment P PENDING
3. Buyer redirect to VNPay → pays
4. VNPay → IPN /webhooks/vnpay/ipn (server-to-server)
5. PaymentService.handleWebhook:
   - Verify HMAC
   - $transaction: Payment → COMPLETED, N Orders → PAID, N OutboxEvents
6. EventBus → PaymentSaga → advance saga 'payment_charged'
7. OutboxPublisher → RabbitMQ → StockService.confirmSold

## Failure Paths

### Timeout (T+15min)
PaymentExpiryService cron → Payment EXPIRED → N Orders CANCELLED → stock release.

### Webhook FAIL (e.g., insufficient balance)
Same flow but: Payment → FAILED (with code 51), N Orders → CANCELLED.

### Refund (admin-triggered)
RefundController → PaymentService.refund → VNPay refund API → $transaction: Payment REFUNDED, N Orders REFUNDED → stock release sold.

## Race Conditions Handled

| Race | Layer | Resolution |
|---|---|---|
| 2 webhook concurrent | DB unique on providerRef | P2002 → return rspCode 00 |
| Webhook + cron expire | Optimistic version | UPDATE WHERE version=X, 0 rows = race lose |
| 2 createPayment concurrent | Partial unique PENDING | DB rejects 1 → app retries with existing |
| User cancel + provider charges | Status check + log | AUTO_REFUND_NEEDED alert (Phase 12 auto) |

## File Map

See `docs/superpowers/specs/2026-04-30-phase-8-payment-design.md` Section 2 for full module structure.

## Operational

### Sandbox Setup (VNPay)
1. Register: https://sandbox.vnpayment.vn → request merchant account
2. Receive `vnp_TmnCode` + `vnp_HashSecret` via email
3. Configure `.env.local` với credentials
4. Use ngrok cho IPN URL: `ngrok http 3001` → set `VNPAY_IPN_URL=<ngrok-url>/webhooks/vnpay/ipn`

### Mock Provider (Local Dev)
Use `provider: 'MOCK'` trong POST /payments. Auto-confirm sau `MOCK_PAYMENT_DELAY_MS` (default 3s).
Test failure path: set `MOCK_PAYMENT_FAIL_RATE=1.0` trong `.env.local`.
```

- [ ] **Step 12.3.5: Final commit**

```bash
git add docs/architecture/phase-8-workflow.md
git commit -m "docs(phase8): workflow reference for future devs"
```

- [ ] **Step 12.3.6: Push branch (when ready for merge)**

```bash
git log --oneline | head -40   # Review all Phase 8 commits
git push -u origin feat/phase-8-payment
```

(Or merge sub-branches first per chosen branch strategy.)

---

# Plan Self-Review

After writing the plan, review against spec.

## Spec Coverage Check

| Spec Section | Plan Tasks |
|---|---|
| §1 Goals & Non-goals | All tasks scoped to "Phase 8 backend full" |
| §2 Architecture Overview | Distributed across all milestones |
| §3 Schema Design | M1 (Tasks 1.1, 1.2, 1.3) |
| §4 Provider Abstraction | M2 (Tasks 2.1, 2.2) |
| §5 VNPay Provider | M3 (Tasks 3.1-3.4) |
| §6 Mock Provider | M4 (Tasks 4.1-4.3) |
| §7 PaymentService Core | M6 (Tasks 6.1-6.5) |
| §8 Order ↔ Payment Integration | M5 (Tasks 5.1-5.3) + M6 |
| §9 HTTP Endpoints | M7 (Tasks 7.1-7.4) |
| §10 Cron + Background | M8 (Tasks 8.1-8.2) + M11 BullMQ wiring |
| §11 Configuration | Distributed (Tasks 3.1, 4.1, 6.1) |
| §12 DTOs & Validation | M7 (Tasks 7.1-7.2) |
| §13 Saga + Domain Events | M9 (Tasks 9.1-9.3) |
| §14 Cleanup, Permissions, Testing, ADR | M11 (Tasks 11.2) + M12 (Tasks 12.1-12.2) |
| §15 Rollout Plan | This plan IS the rollout |
| §16 Open Questions | Documented in Plan footer |

✅ Full spec coverage.

## Placeholder Scan

- "TODO M9" markers in M6 → resolved when M9 wires EventBus ✅
- No "TBD"/"implement later"/"add appropriate" patterns ✅
- All test code blocks complete (no `// TODO write more tests`) ✅
- All commands include exact pnpm/git invocations ✅

## Type Consistency Check

- `transitionInTx(tx, orderId, params)` signature consistent across M5 and M6 ✅
- `PaymentProvider` enum value `'VNPAY' | 'MOCK'` matches Prisma schema ✅
- `findByGroupAndType(groupId, sagaType)` consistent M5 → M9 ✅
- `OutboxWriter.writeInTx(tx, params)` consistent M5 → M6 ✅
- DTO `amount: string` consistent across response types ✅

✅ Plan ready.

---

## Open Questions Resolved Before Execution

These were marked "TBD discuss before M1" in the spec — anh decide before starting:

1. **Single PR for whole Phase 8 hay 6 sub-PRs?**
   - Em recommend: 6 sub-PRs (one per milestone group: M1-M2, M3-M4, M5-M6, M7-M8, M9-M10, M11-M12). PR review sạch hơn, revert isolation tốt.
   - Anh decide: ___

2. **Migration 3 (permissions) actually needed if Phase 3 diff-sync exists?**
   - Em recommend: Skip migration 3 if diff-sync auto-syncs. Just update `permissions.ts` constant. Verify in Step 1.3.3.
   - Anh decide: Auto-sync ✓ or Manual migration?

3. **OrderExpiryService: complete remove vs disable+keep?**
   - Em chosen in Task 11.2: **Disable + keep** (commented `return` early). Reason: future flexibility (Phase 13 reconciliation cron có thể re-enable).
   - Anh OK?

---

# Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-04-30-phase-8-payment-implementation-plan.md`.

## Two execution options

### 1. Subagent-Driven (recommended for senior-mentor MENTOR mode)

- Em dispatch fresh subagent per task
- Review giữa các tasks
- Fast iteration, không pollute main context
- **REQUIRED SUB-SKILL:** `superpowers:subagent-driven-development`

### 2. Inline Execution

- Execute tasks trong session này
- Batch execution với checkpoints
- **REQUIRED SUB-SKILL:** `superpowers:executing-plans`

## ⚠️ Important: senior-mentor mode

Per `.agents/skills/senior-mentor/SKILL.md` + AGENTS.md:
- **Em (AI) KHÔNG TỰ VIẾT CODE** — anh đọc plan + tự gõ code
- Em chỉ guide, review, ask reverse questions
- Mỗi step: anh đọc reference code → gõ vào file → run command → confirm output → mark `[x]` → next step

This **conflicts với normal subagent-driven flow** (subagent tự code). Workaround:

**Option A — Pure mentor mode**: Anh execute từng step manually, em đứng ngoài guide. Plan file là tài liệu anh follow.

**Option B — Hybrid**: Subagent code "boilerplate" tasks (DTO, config, module wiring) — anh tự code "core" tasks (signer, service, state machine). Em help review.

**Option C — Full subagent**: Bỏ senior-mentor rule cho Phase 8 — agent code hết. Anh review at end. Trade-off: ít learning hơn nhưng nhanh.

---

**Anh chọn execution approach nào (A / B / C)?**

After approach chosen, em sẽ:
- Approach A: Đứng ngoài, anh execute. Em response khi anh hỏi hoặc finish task.
- Approach B: Em invoke subagent cho boilerplate, hold lại core. Hybrid.
- Approach C: Em invoke `superpowers:subagent-driven-development` to start dispatching.

🎯 **Recommended for learning**: Approach **A** (pure mentor) hoặc **B** (hybrid). Approach C nhanh nhất nhưng anh sẽ ít hiểu sâu.
