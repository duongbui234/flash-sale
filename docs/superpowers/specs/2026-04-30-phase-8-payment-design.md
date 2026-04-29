# Phase 8 — Payment Integration Design Spec

> **Status**: DRAFT — pending user review
> **Date**: 2026-04-30
> **Author**: Pair-design session với MENTOR mode (senior-mentor skill)
> **Phase**: Stage 1 → Phase 8 — Payment Integration
> **Dependencies**: Phase 6 (Cart & Checkout — DONE), Phase 7 (Order Processing & Saga — DONE)
> **Supersedes**: `.agents/implementation/impl_phase8.md` (April 13 reference, predates Phase 7 architecture)

---

## Table of Contents

1. [Goals & Non-goals](#1-goals--non-goals)
2. [Architecture Overview](#2-architecture-overview)
3. [Schema Design](#3-schema-design)
4. [Provider Abstraction](#4-provider-abstraction)
5. [VNPay Provider](#5-vnpay-provider)
6. [Mock Provider](#6-mock-provider)
7. [PaymentService — Core Business Logic](#7-paymentservice--core-business-logic)
8. [Order ↔ Payment Integration](#8-order--payment-integration)
9. [HTTP Endpoints & Controllers](#9-http-endpoints--controllers)
10. [Cron Jobs & Background Processing](#10-cron-jobs--background-processing)
11. [Configuration & Environment](#11-configuration--environment)
12. [DTOs & Validation](#12-dtos--validation)
13. [Saga & Domain Events](#13-saga--domain-events)
14. [Cleanup, Permissions, Testing, ADR](#14-cleanup-permissions-testing-adr)
15. [Rollout Plan](#15-rollout-plan)
16. [Open Questions & Future Work](#16-open-questions--future-work)

---

## 1. Goals & Non-goals

### Goals (Phase 8 scope)

- Tạo Payment record cho 1 hoặc nhiều Orders (multi-shop checkout) thông qua `groupId`
- Tích hợp VNPay sandbox như primary provider production-ready
- Mock provider cho dev/test (auto-confirm + configurable fail rate, không cần ngrok)
- Webhook (IPN) idempotent với 3-layer defense
- Payment timeout 15 phút (cron expire)
- Full refund (admin trigger only, schema forward-compat cho partial refund Phase 12)
- Atomic transition: Payment status + N Orders status + N OutboxEvents trong cùng `$transaction`
- Saga state advancement: track lifecycle `OrderPlaced → payment_charged`
- Cross-process events qua Outbox + RabbitMQ cho stock service consumers
- 3 ADR mới documented

### Non-goals (defer)

- **MoMo / ZaloPay providers** — defer Phase 8.7
- **Partial refund** — defer Phase 12 (Return Flow), schema đã forward-compat
- **Frontend UI (Cart + Checkout + Payment pages)** — defer Phase 8.6 sau khi backend stable
- **Reconciliation cron** — defer Phase 13 (Resilience)
- **Auto-refund on race** — defer Phase 12, Phase 8 chỉ alert + manual
- **Distributed lock với heartbeat (Redlock)** — defer Phase 13, Phase 8 dùng simple SETNX + TTL
- **Multi-currency (USD)** — Phase 8 reject mixed-currency groups; multi-currency support là Phase Bonus
- **Prometheus metrics instrumentation** — defer Phase 15 Observability

### Success Criteria

| # | Criterion | How verified |
|---|---|---|
| 1 | User checkout → tạo payment VNPay → redirect → IPN về → Order PAID | Integration test với Mock provider; manual E2E với VNPay sandbox |
| 2 | User pay quá 15 phút không xong → cron expire → Order CANCELLED | Integration test với short timeout (1 phút) |
| 3 | Webhook duplicate 5 lần → process 1 lần | Unit test handleWebhook với same providerTxnId |
| 4 | Admin refund full → Payment REFUNDED + Orders REFUNDED + stock release | Integration test với Mock |
| 5 | MOCK provider không khả dụng ở `NODE_ENV=production` | Unit test + manual env switch |
| 6 | Atomic: webhook fail giữa N orders → toàn bộ rollback | Integration test inject failure mid-tx |

---

## 2. Architecture Overview

### Bounded Context

`Payment` thuộc **`trading` schema** — cùng với Order, Cart. Lý do:
- Payment lifecycle gắn chặt Order, không phải standalone domain
- FK + transaction rẻ trong cùng schema
- Phase 18 microservices có thể tách thành Payment Service riêng — pattern direct call sẽ replace bằng gRPC client

### Module Structure

```
backend/src/modules/payment/
├── payment.module.ts                        # DI wiring + conditional registration
├── payment.controller.ts                    # User API: POST/GET /payments
├── payment.service.ts                       # Core business logic
├── payment.repository.ts                    # Prisma data access
├── payment.config.ts                        # Type-safe env wrapper
├── payment.constants.ts                     # Enums, error codes
├── payment-state-machine.ts                 # PaymentStatus transitions
├── payment-expiry.service.ts                # Cron job (mỗi 1 phút)
├── webhooks/
│   └── vnpay-webhook.controller.ts          # VNPay IPN + Return endpoints
├── providers/
│   ├── payment-provider.interface.ts        # IPaymentProvider contract
│   ├── payment-provider.token.ts            # PAYMENT_PROVIDER DI symbol
│   ├── payment-provider.registry.ts         # Multi-injection registry
│   ├── vnpay/
│   │   ├── vnpay.provider.ts
│   │   ├── vnpay.signer.ts                  # PURE HMAC class (testable)
│   │   ├── vnpay.config.ts                  # Type-safe ENV wrapper
│   │   ├── vnpay-response-codes.ts
│   │   └── vnpay.types.ts
│   └── mock/
│       ├── mock.provider.ts
│       ├── mock.signer.ts                   # HMAC-SHA256 (đủ cho mock)
│       ├── mock.config.ts
│       ├── mock-confirm.processor.ts        # BullMQ delayed job
│       └── mock.types.ts
├── admin/
│   └── refund.controller.ts                 # Admin: POST /admin/payments/:id/refund
├── dto/
│   ├── create-payment.dto.ts
│   ├── refund-payment.dto.ts
│   ├── payment-detail.dto.ts
│   ├── admin-payment-filter.dto.ts
│   └── payment-transaction.dto.ts
└── events/
    ├── payment-confirmed.event.ts           # CQRS IEvent
    ├── payment-failed.event.ts
    ├── payment-expired.event.ts
    └── payment-refunded.event.ts
```

### High-level Flow (Happy Path)

```
[1] POST /checkout (Phase 6)
    └→ Creates N Orders + groupId (status PENDING)

[2] POST /payments {groupId, provider, returnUrl}
    PaymentService.createPayment()
    ├→ Validate orders đều PENDING, uniform currency
    ├→ Idempotent (Idempotency-Key + DB partial unique)
    ├→ INSERT Payment {status:PENDING, expiredAt: now+15min}
    ├→ Provider.createPayment() → returns redirect URL
    ├→ INSERT PaymentTransaction(CHARGE)
    └→ Return {paymentUrl, paymentId, expiredAt}

[3] User redirect to provider page → user pays

[4] Provider IPN → POST /webhooks/{provider}/ipn
    PaymentService.handleWebhook()
    ├→ Provider.verifyWebhook(payload) — HMAC
    ├→ 3-layer idempotency check
    ├──── $transaction ATOMIC ────────────────┐
    │ • UPDATE Payment status = COMPLETED     │
    │ • INSERT PaymentTransaction(WEBHOOK)    │
    │ • foreach order in group:               │
    │     OrderService.transitionInTx(PAID)   │
    │     └→ INSERT OrderStatusHistory        │
    │     └→ INSERT OutboxEvent('order.paid') │
    └─────────────────────────────────────────┘
    ├→ Emit PaymentConfirmedEvent (CQRS — saga track)
    └→ OutboxPublisher async → RabbitMQ → StockService.confirmSold()

[5] Browser redirect to returnUrl (display only, no logic)

[FAIL PATH] Payment timeout
[T+15min] PaymentExpiryCron tick
    ├→ Find PENDING WHERE expiredAt < now()
    ├──── $transaction per payment ───────────┐
    │ • UPDATE Payment status = EXPIRED       │
    │ • foreach PENDING order in group:       │
    │     OrderService.transitionInTx(CANCELLED)│
    │     └→ INSERT OutboxEvent('order.cancelled')│
    └─────────────────────────────────────────┘
    └→ OutboxPublisher → RabbitMQ → StockService.releaseStock()
```

### Key Architectural Decisions

| Aspect | Decision | Rationale |
|---|---|---|
| **Schema namespace** | `trading.payments`, `trading.payment_transactions` | Cùng bounded context với Order |
| **FK constraints** | `Payment.userId → iam.users.id` (SetNull); `PaymentTransaction.paymentId → trading.payments.id` (Cascade); `Payment.groupId` soft-link | Phase 1.4 enforce FK ON. groupId là logical grouping, không có entity Group |
| **Payment ↔ Order coupling** | Direct call `OrderService.transitionInTx()` trong cùng `$transaction` | Atomic, monolith-appropriate. Phase 18 thay gRPC, giữ pattern |
| **Cross-process events** | Outbox + RabbitMQ cho stock release / notifications | Stock service eventually extract microservice |
| **In-process events** | CQRS EventBus + `@Saga` (Phase 7 reuse) cho saga state | Saga choreography, best-effort delivery |
| **Provider lookup** | Multi-injection Registry (token + multi: true) | Open/Closed — thêm provider không sửa Registry |
| **HMAC verification** | Tách `VNPaySigner` pure class | Testable, reusable cho refund flow |
| **Mock confirm** | BullMQ delayed job + direct call (no HTTP) | Đã có BullMQ infrastructure, tránh latency |
| **Money** | `Decimal(19,4)` mọi nơi | Phase 0 Money policy |
| **Timezone** | UTC nội bộ, VNPay convert UTC+7 trong Signer | Standard |

### Integration với Phase 7 Infrastructure

| Component | Reuse | Refactor in Phase 8 |
|---|---|---|
| `OutboxWriter` | ✅ | Verify hoặc add `writeInTx(tx, params)` method |
| `OrderStateMachine` | ✅ | No change |
| `OrderService.transition()` | ✅ | Refactor → split thành `transition()` (tự tx) + `transitionInTx(tx, ...)` |
| Saga `@Saga` decorator | ✅ | Add `PaymentSagaOrchestrator` |
| `OrderExpiryService` | ⚠️ partial deprecate | Disable `Order.createdAt + N` timeout; PaymentExpiry takes over |
| `IdempotencyKey` table | ✅ for `POST /payments` | Webhook dùng `PaymentTransaction.providerRef` UNIQUE thay vì IdempotencyKey |
| Dev stub `_dev/mark-paid` | ❌ remove | Mock provider replaces |
| RabbitMQ topology | ✅ | `order.paid` routing key đã reserved Phase 7 |
| `SagaStateRepository` | ✅ | Add `findByGroupAndType(groupId, sagaType)` |

---

## 3. Schema Design

### File mới

`backend/prisma/models/trading/payment.prisma`

### Models

```prisma
model Payment {
  id String @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid

  groupId String @map("group_id") @db.Uuid          // Soft-link Order.groupId
  userId  String? @map("user_id") @db.Uuid          // FK iam.users, SetNull on delete

  amount         Decimal @db.Decimal(19, 4)
  refundedAmount Decimal @default(0) @map("refunded_amount") @db.Decimal(19, 4)
  currencyCode   String  @default("VND") @map("currency_code")

  provider      PaymentProvider
  providerTxnId String?  @unique @map("provider_txn_id")

  status PaymentStatus @default(PENDING)

  paidAt     DateTime? @map("paid_at")
  expiredAt  DateTime  @map("expired_at")
  failedAt   DateTime? @map("failed_at")
  refundedAt DateTime? @map("refunded_at")

  metadata    Json?    // returnUrl, locale, IP, userAgent, idempotencyKey
  failureCode String?  @map("failure_code")

  version Int @default(0)   // Optimistic lock

  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  user         User?                @relation(fields: [userId], references: [id], onDelete: SetNull)
  transactions PaymentTransaction[]

  @@index([groupId])
  @@index([userId, createdAt(sort: Desc)])
  @@index([status, expiredAt])
  @@map("payments")
  @@schema("trading")
}

model PaymentTransaction {
  id        String @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  paymentId String @map("payment_id") @db.Uuid

  type   PaymentTransactionType
  status PaymentTransactionStatus
  amount Decimal @db.Decimal(19, 4)

  providerRef  String? @map("provider_ref")     // UNIQUE for webhook idempotency (when set)
  providerCode String? @map("provider_code")    // VNPay vnp_ResponseCode
  errorMessage String? @map("error_message")

  rawRequest  Json? @map("raw_request")
  rawResponse Json? @map("raw_response")

  createdAt DateTime @default(now()) @map("created_at")

  payment Payment @relation(fields: [paymentId], references: [id], onDelete: Cascade)

  @@index([paymentId, createdAt(sort: Desc)])
  @@index([providerRef])
  @@map("payment_transactions")
  @@schema("trading")
}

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
  MOCK   // Dev/test only, conditional registration

  @@schema("trading")
}

enum PaymentTransactionType {
  CHARGE
  WEBHOOK
  REFUND

  @@schema("trading")
}

enum PaymentTransactionStatus {
  PENDING   // In-flight
  SUCCESS
  FAILED

  @@schema("trading")
}
```

### Database CHECK Constraints (Migration 2 — manual SQL)

```sql
ALTER TABLE trading.payments
  ADD CONSTRAINT chk_payment_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT chk_payment_refunded_amount_nonneg CHECK (refunded_amount >= 0),
  ADD CONSTRAINT chk_payment_refunded_lte_amount CHECK (refunded_amount <= amount);

ALTER TABLE trading.payment_transactions
  ADD CONSTRAINT chk_pt_amount_positive CHECK (amount > 0);

CREATE UNIQUE INDEX uq_one_pending_payment_per_group
  ON trading.payments (group_id)
  WHERE status = 'PENDING';

COMMENT ON CONSTRAINT chk_payment_refunded_lte_amount ON trading.payments
  IS 'Phase 8: refundedAmount = 0 hoặc = amount. Phase 12 partial.';

COMMENT ON INDEX uq_one_pending_payment_per_group
  IS 'Max 1 PENDING per groupId. FAILED/EXPIRED có thể coexist (user retry).';
```

### Schema Decisions Rationale

| # | Decision | Enterprise Justification |
|---|---|---|
| 1 | Native Postgres enum | Type-safe runtime, consistent với `OrderStatus`. Cost: `ALTER TYPE ADD VALUE` raw SQL khi extend |
| 2 | `userId` nullable, SetNull | GDPR/Luật BVDLCN VN — user xoá account, payment record giữ 5 năm cho thuế |
| 3 | `groupId` soft-link (no FK) | 1:N qua logical grouping, không có entity Group để FK trỏ tới |
| 4 | Partial unique `WHERE status='PENDING'` | User retry sau fail không phải tạo groupId mới (UX). Race ở DB layer |
| 5 | Lưu `paidAt`/`failedAt`/`refundedAt` riêng | Audit clean, query "tháng này paid bao nhiêu?" trực tiếp |
| 6 | Optimistic `version` | Race webhook + cron expire (~0.001% nhưng catastrophic) |
| 7 | PaymentTransaction append-only | PCI-DSS / forensic-ready audit |
| 8 | `MOCK` ở enum + service guard | Defense in depth: DI conditional + Joi validate + service check NODE_ENV |

### Forward-Compatibility với Phase 12 (Partial Refund)

- `refundedAmount Decimal default 0` — Phase 8 set 0 hoặc = amount. Phase 12 increment dần
- `PaymentTransaction.amount` riêng cho mỗi REFUND → multi-refund tự nhiên
- Phase 12 chỉ thêm enum value `PARTIALLY_REFUNDED` (1 migration nhỏ, no breaking)

---

## 4. Provider Abstraction

### Interface Contract

`backend/src/modules/payment/providers/payment-provider.interface.ts`

```typescript
import { Decimal } from '@prisma/client/runtime/library'
import { PaymentProvider } from '@prisma/client'

// ─── Request DTOs ─────────────────────────────────────────────

export interface CreatePaymentRequest {
  paymentId: string
  amount: Decimal
  currencyCode: 'VND' | 'USD'
  orderDescription: string
  clientIpAddress: string
  returnUrl: string
  locale?: 'vn' | 'en'
}

export interface RefundRequest {
  paymentId: string
  providerTxnId: string
  amount: Decimal           // Phase 8 luôn = payment.amount
  reason: string
  clientIpAddress: string
  initiatedBy: string       // adminUserId
}

// ─── Response DTOs ────────────────────────────────────────────

export interface CreatePaymentResult {
  paymentUrl: string
  providerTxnId?: string    // VNPay không trả lúc create. Mock có
  expiresAt?: Date
}

export interface WebhookVerificationResult {
  isValid: boolean
  paymentId: string
  providerTxnId: string
  amount: Decimal
  isSuccess: boolean
  responseCode: string
  rawData: Record<string, unknown>
}

export interface RefundResult {
  success: boolean
  providerRefundId?: string
  errorCode?: string
  errorMessage?: string
  rawResponse: Record<string, unknown>
}

export interface PaymentStatusResult {
  status: 'SUCCESS' | 'FAILED' | 'PENDING'
  rawResponse: Record<string, unknown>
}

// ─── The Interface ────────────────────────────────────────────

export interface IPaymentProvider {
  readonly name: PaymentProvider

  createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>

  /** Synchronous — chỉ tính HMAC, không I/O. Fast for webhook timeout */
  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult

  refund(request: RefundRequest): Promise<RefundResult>

  /** Reconciliation cron (Phase 13) sẽ dùng */
  getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult>
}
```

### Registry Pattern (Multi-injection)

`backend/src/modules/payment/providers/payment-provider.token.ts`

```typescript
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER')
```

`backend/src/modules/payment/providers/payment-provider.registry.ts`

```typescript
@Injectable()
export class PaymentProviderRegistry {
  private readonly providers = new Map<PaymentProvider, IPaymentProvider>()

  constructor(@Inject(PAYMENT_PROVIDER) providers: IPaymentProvider[]) {
    for (const p of providers) this.providers.set(p.name, p)
  }

  get(name: PaymentProvider): IPaymentProvider {
    const provider = this.providers.get(name)
    if (!provider) {
      throw new UnsupportedPaymentProviderException(name, [...this.providers.keys()])
    }
    return provider
  }

  available(): PaymentProvider[] { return [...this.providers.keys()] }
}
```

### Module wiring (sketch)

```typescript
// payment.module.ts
const isProd = process.env.NODE_ENV === 'production'

const mockProviders = isProd ? [] : [
  MockProvider, MockSigner, MockConfirmJobProcessor, MockConfig,
  { provide: PAYMENT_PROVIDER, useExisting: MockProvider, multi: true },
]
const mockImports = isProd ? [] : [
  BullModule.registerQueue({ name: 'mock-payment-confirm' }),
]

@Module({
  imports: [
    OrderModule,
    OutboxModule,
    HttpModule,
    PrismaModule,
    ...mockImports,
  ],
  providers: [
    PaymentService, PaymentRepository, PaymentConfig,
    PaymentProviderRegistry,
    VNPayProvider, VNPaySigner, VNPayConfig,
    { provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true },
    ...mockProviders,
    PaymentSagaOrchestrator,
    PaymentExpiryService,
  ],
  controllers: [PaymentController, VNPayWebhookController, RefundController],
  exports: [PaymentService],
})
export class PaymentModule {}
```

### Registry vs Factory Trade-off

| Aspect | Factory (rejected) | Registry (chosen) |
|---|---|---|
| Add provider | Modify Factory class | Register in module — Registry auto-pickup |
| Open/Closed | ❌ | ✅ |
| Conditional load | if/else in constructor | Conditional `provide` in module — clean |
| Test mock | Mock Factory.getProvider | Mock individual providers |

---

## 5. VNPay Provider

### Module Structure

```
providers/vnpay/
├── vnpay.provider.ts          # IPaymentProvider impl
├── vnpay.signer.ts            # PURE class: HMAC-SHA512 — NO I/O
├── vnpay.config.ts            # Type-safe ENV wrapper
├── vnpay-response-codes.ts    # Map code → status + Vietnamese message
└── vnpay.types.ts             # Typed query params
```

### VNPay Flow

```
[1] App generates URL with HMAC-SHA512
    https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?
      vnp_Version=2.1.0
      vnp_Command=pay
      vnp_TmnCode=2QXUI4J4
      vnp_Amount=10000000              ← × 100 (smallest currency unit)
      vnp_CurrCode=VND
      vnp_TxnRef=<paymentId UUID>
      vnp_OrderInfo=Thanh+toan+3+don
      vnp_Locale=vn
      vnp_ReturnUrl=https://app.com/payment/result
      vnp_IpAddr=192.168.1.1
      vnp_CreateDate=20260430094530    ← UTC+7, yyyyMMddHHmmss
      vnp_ExpireDate=20260430100030    ← +15 min
      vnp_SecureHash=<hex digest>
      vnp_SecureHashType=HmacSHA512

[2] Browser redirect → VNPay page → user pays

[3] VNPay processes:
    - Server: GET IPN → merchant /webhooks/vnpay/ipn (retry 3 lần if non-200)
    - Browser: redirect → returnUrl

[4] Merchant respond IPN: { "RspCode": "00", "Message": "Success" }
```

### Critical: IPN ≠ Return URL

| | IPN | Return |
|---|---|---|
| Caller | VNPay server | Browser |
| Reliability | High (retry) | Low (user can close tab) |
| Use | **PROCESS business logic** | **DISPLAY only** |

→ Never process logic ở Return URL.

### VNPaySigner — Pure HMAC class

```typescript
class VNPaySigner {
  constructor(private readonly hashSecret: string) {}

  buildPaymentUrl(baseUrl: string, params: VNPayPaymentParams): string
  verifyHmac(payload: Record<string, string>): boolean
  buildRefundPayload(params: VNPayRefundParams): VNPayRefundParams & { vnp_SecureHash: string }
}
```

### 5 Encoding Rules (KHÔNG ĐƯỢC SAI)

```
RULE 1: Sort params by key alphabetical (a→z, case-sensitive)
RULE 2: Filter empty/null values BEFORE sign
RULE 3: URL-encode bằng encodeURIComponent (space → %20, NOT '+')
RULE 4: Concat as querystring: key1=value1&key2=value2 (no leading '?')
RULE 5: HMAC-SHA512 với key = hashSecret, output hex lowercase
```

### Verification Rule

```
1. Tách vnp_SecureHash + vnp_SecureHashType
2. Apply RULES 1-4 trên rest → recomputedHash
3. crypto.timingSafeEqual(receivedHash, recomputedHash)  // Constant-time
```

### VNPay Response Codes

```typescript
export const VNPAY_RESPONSE_CODE_MAP = {
  '00': { status: 'SUCCESS', vi: 'Giao dịch thành công', retry: false },
  '07': { status: 'FAILED',  vi: 'Trừ tiền OK, nghi vấn gian lận', retry: false, flag: 'FRAUD_REVIEW' },
  '09': { status: 'FAILED',  vi: 'Thẻ chưa đăng ký InternetBanking', retry: false },
  '10': { status: 'FAILED',  vi: 'Xác thực thẻ sai >3 lần', retry: false },
  '11': { status: 'EXPIRED', vi: 'Hết hạn chờ thanh toán', retry: true },
  '12': { status: 'FAILED',  vi: 'Thẻ bị khoá', retry: false },
  '13': { status: 'FAILED',  vi: 'Sai OTP', retry: true },
  '24': { status: 'FAILED',  vi: 'Khách huỷ giao dịch', retry: true },
  '51': { status: 'FAILED',  vi: 'Tài khoản không đủ số dư', retry: true },
  '65': { status: 'FAILED',  vi: 'Vượt hạn mức trong ngày', retry: true },
  '75': { status: 'PENDING', vi: 'Ngân hàng bảo trì', retry: true, action: 'RETRY_LATER' },
  '79': { status: 'FAILED',  vi: 'Sai mật khẩu thanh toán >số lần', retry: false },
  '99': { status: 'FAILED',  vi: 'Lỗi không xác định', retry: false, action: 'CONTACT_SUPPORT' },
} as const
```

Code `07` (fraud suspicion) → Payment vẫn COMPLETED (tiền đã trừ) + emit `payment.flagged.fraud` event → admin review.

### Critical Pitfalls

| # | Pitfall | Hậu quả | Phòng |
|---|---|---|---|
| 1 | Amount không nhân 100 | Charge sai 1/100 | `amount.mul(100).toFixed(0)` |
| 2 | Server UTC, VNPay expect UTC+7 | Timestamp lệch 7h | `formatVNDate()` convert |
| 3 | URLSearchParams encode space → '+' | Invalid HMAC | Manual encodeURIComponent |
| 4 | Sort không case-sensitive | Hash khác | Default `String.localeCompare` có locale issue |
| 5 | Không filter empty values | Sign 1 thứ, send 1 thứ → invalid | Filter `value !== ''` |
| 6 | Tin HTTP 200 = success | VNPay always 200, business code in body | Check `vnp_ResponseCode === '00'` AND `vnp_TransactionStatus === '00'` |
| 7 | Reuse `vnp_TxnRef` cho retry | VNPay reject "đã tồn tại" | Mỗi Payment record = 1 TxnRef unique |
| 8 | Production URL hard-coded | Test→prod fail | All URL từ ENV |

---

## 6. Mock Provider

### Goals

| Goal | How |
|---|---|
| Dev local không cần ngrok | Webhook tự fire qua BullMQ in-process |
| E2E test deterministic | `MOCK_PAYMENT_DELAY_MS` config (test = 0) + `MOCK_PAYMENT_FAIL_RATE` |
| Cùng code path với VNPay | Implements `IPaymentProvider` đầy đủ với HMAC verification |
| Production safety | Conditional registration `NODE_ENV !== 'production'` + service-level guard |

### Flow

```
[1] POST /payments {provider: 'MOCK', groupId, returnUrl}
    └→ MockProvider.createPayment(req)
        ├→ confirmQueue.add('mock-confirm', {paymentId, amount}, {delay: 3000, jobId: paymentId})
        └→ Return {paymentUrl: '/payment/mock-pending?paymentId=xxx', providerTxnId: 'MOCK-xxx'}

[2] FE redirect → /payment/mock-pending → poll GET /payments/:id

[3] BullMQ tick after 3s
    MockConfirmJobProcessor.process(job)
        ├→ Determine outcome based on MOCK_PAYMENT_FAIL_RATE
        ├→ Build payload + sign with HMAC-SHA256
        └→ Direct call paymentService.handleWebhook('MOCK', payload)

[4] Same flow as VNPay từ đây trở đi
```

### Mock vs VNPay Differences

| Aspect | VNPay | Mock |
|---|---|---|
| HMAC algorithm | SHA-512 | SHA-256 (đủ cho mock) |
| Webhook trigger | VNPay server | BullMQ delayed job in-process |
| Webhook transport | HTTP GET to public URL | Direct call (no HTTP) |
| HMAC secret | Real sandbox secret | `MOCK_HASH_SECRET` env |
| Refund | Call VNPay API | Always success simulated |

### Configuration

```bash
MOCK_PAYMENT_DELAY_MS=3000
MOCK_PAYMENT_FAIL_RATE=0.0
MOCK_HASH_SECRET=mock-test-secret
MOCK_FRONTEND_URL=http://localhost:3000
```

### Service-layer Guard (Defense in Depth)

```typescript
if (dto.provider === 'MOCK' && process.env.NODE_ENV === 'production') {
  throw new ForbiddenException('Mock provider không khả dụng ở production')
}
```

3 lớp bảo vệ: (1) Mock không register vào DI ở prod; (2) Joi validate `IsIn(['VNPAY'])` khi NODE_ENV=production; (3) Service throw if request still slips through.

---

## 7. PaymentService — Core Business Logic

### 4 Methods

| Method | Purpose | Caller |
|---|---|---|
| `createPayment` | Tạo payment record + provider URL | PaymentController |
| `handleWebhook` | Process IPN from provider | VNPayWebhookController, MockConfirmJobProcessor |
| `refund` | Admin trigger refund | RefundController |
| `expireStalePayments` | Cron expire timeout | PaymentExpiryService |

### Method 1: `createPayment(userId, dto, idempotencyKey, clientIp, userAgent)`

**Flow** (em chọn split-tx approach để tránh long transaction):

```
1. Idempotency-Key check (handled by IdempotencyInterceptor — Phase 7)
2. Validate orders:
   - All exist and belong to user
   - All status = PENDING
   - All same currencyCode
3. Service-level provider guard (MOCK in production reject)
4. DB-level idempotent check: existing PENDING payment for groupId?
   - If yes → replay URL with existing payment
5. Calculate totalAmount from orders (don't trust DTO)
6. $transaction Tx 1: INSERT Payment {status: PENDING, expiredAt}
7. Provider.createPayment() OUTSIDE tx (may be slow)
8. $transaction Tx 2: UPDATE Payment.providerTxnId + INSERT PaymentTransaction(CHARGE)
   On provider fail: compensation UPDATE Payment.status = FAILED
9. Return {paymentId, paymentUrl, amount, currencyCode, provider, expiredAt}
```

**Critical decisions**:
- Total tính từ Orders (server is source of truth)
- Split tx (Tx 1 → provider call → Tx 2) để tránh long-running transaction lock
- Compensation if provider fails after Tx 1

### Method 2: `handleWebhook(providerName, payload)` ⭐

**Flow**:

```
A. Provider.verifyWebhook(payload) → HMAC check
   Invalid → return rspCode 97 (don't reveal info)

B. Find Payment by paymentId from payload
   Not found → return rspCode 01

C. IDEMPOTENCY LAYER 1: status check
   If payment.status !== PENDING → return rspCode 00 (already processed)

D. Amount tampering check
   If verification.amount !== payment.amount → return rspCode 04

E. Find all Orders in groupId

F. $transaction ATOMIC:
   F.1. INSERT PaymentTransaction(WEBHOOK) with providerRef
        On P2002 (unique violation) → throw IdempotentReplayException
        IDEMPOTENCY LAYER 2: DB unique constraint
   F.2. UPDATE Payment WHERE id AND status='PENDING' AND version=X
        IDEMPOTENCY LAYER 3: optimistic lock
        On 0 rows → throw ConcurrentModificationException (race với cron)
   F.3. For each order in orders:
        OrderService.transitionInTx(tx, order.id, {
          toStatus: PAID or CANCELLED,
          changedBy: 'PAYMENT_WEBHOOK',
          metadata: { paymentId, providerTxnId, responseCode }
        })
        // transitionInTx auto: UPDATE Order, INSERT OrderStatusHistory, INSERT OutboxEvent

G. Catch handlers:
   IdempotentReplayException → return rspCode 00 (replay)
   ConcurrentModificationException → return rspCode 02 (already expired)

H. Emit PaymentConfirmedEvent (CQRS) AFTER commit
   Saga subscribes to advance step 'payment_charged'
```

**3-layer idempotency** (defense in depth):

| Layer | Mechanism | Catches |
|---|---|---|
| 1 | `payment.status !== PENDING` check | Webhook retry sau already processed |
| 2 | DB UNIQUE constraint on `providerRef` | Concurrent webhooks (race condition) |
| 3 | Optimistic lock `WHERE version=X` | Race với expire cron |

### Method 3: `refund(adminUserId, paymentId, dto, clientIp)`

**Flow**:

```
A. Validate:
   - Payment exists, status = COMPLETED
   - refundedAmount === 0 (no double refund Phase 8)
   - dto.amount === payment.amount (Phase 8 full only)
   - No order in group is SHIPPED/DELIVERED/COMPLETED (else throw — Phase 12 use Return Flow)

B. Pre-record PaymentTransaction(REFUND, status=PENDING)

C. Provider.refund() OUTSIDE tx (slow API call 5-30s)

D. $transaction:
   D.1. UPDATE PaymentTransaction(REFUND) with provider response
   D.2. If success:
        - UPDATE Payment status=REFUNDED, refundedAmount=amount, refundedAt=now()
        - For each order: OrderService.transitionInTx(REFUNDED)
                          → INSERT OutboxEvent('order.refunded')

E. AuditService.log('PAYMENT_REFUND', adminUserId, paymentId, ...)

F. If refund failed → throw RefundFailedException (caller returns 422)
```

### Method 4: `expireStalePayments()`

Called by `PaymentExpiryService` cron. Per-payment isolation.

```
A. Find PENDING WHERE expiredAt < now() LIMIT batchSize ORDER BY expiredAt ASC

B. For each payment:
   try expireSinglePayment(payment.id, payment.version)
   catch → log + continue (don't break batch)

expireSinglePayment(paymentId, expectedVersion):
  $transaction:
    1. UPDATE Payment WHERE id AND status='PENDING' AND version=expectedVersion
       SET status='EXPIRED', failedAt=now(), failureCode='TIMEOUT'
       On P2025 (no rows) → throw ConcurrentModificationException
    2. For each PENDING order in group:
       OrderService.transitionInTx(CANCELLED, changedBy='PAYMENT_EXPIRY_CRON')
       → INSERT OutboxEvent('order.cancelled')
```

---

## 8. Order ↔ Payment Integration

### 8.1 Module Dependency Graph

```
PaymentModule:
  imports: [OrderModule, OutboxModule, PrismaModule, BullModule, HttpModule]
  ↓
  PaymentService injects OrderService

OrderModule: KHÔNG import PaymentModule
  ↑
  Reacts to events qua RabbitMQ (loose coupling)
```

**Acyclic verified**:
```
PaymentService → OrderService → PrismaService (no return edge)
PaymentService → OutboxWriter
PaymentService → PaymentProviderRegistry
```

### 8.2 `OrderService` Refactor

**Phase 7 hiện tại**: `transition()` tự mở `$transaction` → not callable từ outer tx.

**Phase 8 refactor** — split into 2 versions:

```typescript
async transition(orderId, params) {
  return this.prisma.$transaction(async (tx) => {
    return this.transitionInTx(tx, orderId, params)
  })
}

async transitionInTx(tx, orderId, params) {
  // Validate state machine
  // Optimistic lock check
  // UPDATE Order
  // INSERT OrderStatusHistory
  // outboxWriter.writeInTx(tx, {...})
}
```

Backward compat preserved — Phase 7 callers (`OrderController.cancelOrder`, etc.) không đổi.

### 8.3 GroupId Edge Cases

#### Case 1: User cancel 1 order in group BEFORE payment

**Policy**: ATOMIC GROUP CANCEL — cancel 1 trong group → cancel cả group + Payment PENDING.

```typescript
async cancelOrder(orderId, userId, reason) {
  const order = await ...
  if (order.groupId) return this.cancelGroup(order.groupId, userId, reason)
  return this.transition(orderId, { toStatus: 'CANCELLED', ... })
}

async cancelGroup(groupId, userId, reason) {
  $transaction:
    // 1. Cancel Payment if PENDING
    // 2. Cancel all PENDING Orders
}
```

#### Case 2: Payment confirm AFTER user cancelled group

**Risk**: VNPay charged user, but app says cancelled → mismatch.

**Phase 8 mitigation**:
- handleWebhook detects `payment.status='FAILED'` + `verification.isSuccess=true`
- Log error `AUTO_REFUND_NEEDED`
- Send admin alert (Slack #payment-recon)
- Insert flag in metadata for manual refund

**Phase 12** sẽ implement auto-refund queue.

#### Case 3: Mixed currency in group

**Phase 8**: REJECT at createPayment validation. Multi-currency = Phase Bonus.

#### Case 4: Shop banned mid-flow

**Policy**: Payment continues normally → Order PAID. Fulfillment phase (seller can't ship) → admin manual cancel + refund (Phase 12).

#### Case 5: Empty group race

**Policy**: log error `PAYMENT_FOR_EMPTY_GROUP`, mark Payment FAILED with code `NO_ORDERS_FOUND`, return rspCode 99.

#### Case 6: Refund when some orders shipped

**Policy**: REJECT full refund if any order SHIPPED/DELIVERED/COMPLETED. Admin must use Return Flow (Phase 12).

```typescript
const shippedOrders = orders.filter(o => ['SHIPPED', 'DELIVERED', 'COMPLETED'].includes(o.status))
if (shippedOrders.length > 0) throw new BadRequestException(...)
```

### 8.4 Atomicity Summary

| Operation | Atomic boundary | Failure handling |
|---|---|---|
| `createPayment` | Tx 1: INSERT Payment. Tx 2: UPDATE + INSERT Txn after provider | Compensation: mark FAILED if provider fails |
| `handleWebhook` | Tx: Payment + N Orders + N OutboxEvents — all-or-nothing | DB rollback |
| `refund` | Tx: PaymentTxn + Payment + N Orders + N OutboxEvents (provider call OUTSIDE tx) | Provider fail marked at PaymentTransaction.status=FAILED |
| `expireStalePayments` | Per-payment tx | Per-payment isolation, batch continues |
| `cancelGroup` | Tx: Payment + N Orders | All-or-nothing |

---

## 9. HTTP Endpoints & Controllers

### 9.1 Endpoint Map

```
USER (require JWT)
  POST   /payments                           Create payment
  GET    /payments/:id                       Get payment status

WEBHOOK (Public, HMAC verified)
  GET    /webhooks/vnpay/ipn                 VNPay IPN
  GET    /webhooks/vnpay/return              VNPay browser return (display only)

ADMIN (require ADMIN role)
  POST   /admin/payments/:id/refund          Trigger refund
  GET    /admin/payments                     List payments (filter)
  GET    /admin/payments/:id/transactions    Audit trail
```

**Note**: NO `/webhooks/mock/ipn` endpoint — Mock uses direct call qua BullMQ. Reduces attack surface trên production.

### 9.2 Controllers

#### `PaymentController` — User API

```typescript
@Controller('payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
class PaymentController {
  @Post()
  @RequirePermissions('payment:create')
  @RateLimit({ max: 10, windowMs: 60_000 })
  @UseInterceptors(IdempotencyInterceptor)  // Phase 7 reuse
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  createPayment(dto, user, req, idempotencyKey)

  @Get(':id')
  @RequirePermissions('payment:read')
  getPayment(id, user)
  // Service checks ownership: payment.userId === user.id (ADMIN bypass)
}
```

#### `VNPayWebhookController` — IPN endpoint

```typescript
@Controller('webhooks/vnpay')
@Public()  // No JWT — HMAC at service layer
class VNPayWebhookController {
  @Get('ipn')
  @HttpCode(200)
  @RateLimit({ max: 100, windowMs: 1_000 })  // VNPay batch retry burst
  @ApiExcludeEndpoint()  // Hide from Swagger
  async handleIPN(@Query() query) {
    const result = await this.paymentService.handleWebhook('VNPAY', query)
    return { RspCode: result.rspCode, Message: result.message }  // EXACT VNPay format
  }

  @Get('return')
  @HttpCode(200)
  async handleReturn(@Query() query) {
    // STILL verify HMAC (anti-phishing)
    // DISPLAY only — no business logic
    return { success, paymentId, providerTxnId, responseCode }
  }
}
```

#### `RefundController` — Admin API

```typescript
@Controller('admin/payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('payment:refund')
class RefundController {
  @Post(':id/refund')
  @RateLimit({ max: 5, windowMs: 60_000 })
  refund(id, dto, admin, req)

  @Get()
  @RequirePermissions('payment:read')
  listPayments(filterDto)

  @Get(':id/transactions')
  @RequirePermissions('payment:read')
  getTransactions(id)
}
```

### 9.3 Rate Limiting Matrix

| Endpoint | Limit | Window | Reason |
|---|---|---|---|
| `POST /payments` | 10/min/user | 60s | User retry, > 10 = bot |
| `GET /payments/:id` | 60/min/user | 60s | FE poll mỗi 1s × 30s |
| `GET /webhooks/vnpay/ipn` | 100/s/IP | 1s | VNPay batch retry burst |
| `GET /webhooks/vnpay/return` | 30/s/IP | 1s | Browser redirect |
| `POST /admin/payments/:id/refund` | 5/min/admin | 60s | Refund rare |
| `GET /admin/payments` | 30/min/admin | 60s | Admin browse |

### 9.4 Response Format

#### Standard (Phase 2 ResponseDto)

```json
{ "success": true, "data": {...}, "msg": "Payment created" }
```

#### Error

```json
{
  "success": false, "data": null, "msg": "Validation failed",
  "error": { "code": "MIXED_CURRENCY", "details": {...} }
}
```

#### Webhook VNPay (EXCEPTION — VNPay-specific format)

```json
{ "RspCode": "00", "Message": "Success" }
```

→ Webhook routes need `@SkipResponseTransform()` decorator (Phase 8 NEW) to bypass `TransformInterceptor`.

### 9.5 Security

- Webhook endpoints `@Public()` — auth via HMAC, not JWT
- Return URL still verifies HMAC (anti-phishing)
- Hide webhook routes from Swagger (`@ApiExcludeEndpoint`) — security through obscurity supplement, not replacement
- Phase 16 PII sanitization for `rawRequest`/`rawResponse` audit
- Phase 16 Helmet, CORS, CSP

---

## 10. Cron Jobs & Background Processing

### 10.1 Inventory

| Job | Trigger | Frequency | Purpose | Phase 8 |
|---|---|---|---|---|
| `PaymentExpiryService` | Cron `EVERY_MINUTE` | 60s | Expire stale PENDING + cancel orders | ✅ NEW |
| `MockConfirmJobProcessor` | BullMQ delayed | Per-payment +3s | Auto-fire mock webhook | ✅ NEW (dev only) |
| `OutboxPublisher` | BullMQ repeatable | 1s | Phase 7 — publish events to RabbitMQ | ♻️ REUSE |
| `IdempotencyKeyCleanup` | Cron daily | Daily | Phase 7 — delete expired keys | ♻️ REUSE |
| `PaymentReconciliationCron` | Cron `EVERY_5_MINUTES` | 5min | Phase 13 — query VNPay status, detect anomalies | ⏸ DEFER Phase 13 |

### 10.2 PaymentExpiryService

```typescript
@Cron(CronExpression.EVERY_MINUTE)
async tick() {
  const acquired = await this.acquireDistributedLock()
  if (!acquired) return  // Another instance is running

  try {
    const count = await this.processBatch()
    if (count > 0) this.logger.log(`Expired ${count} payments`)
  } finally {
    await this.releaseLock()  // Lua script — only del if value matches instanceId
  }
}
```

**Distributed lock pattern**:
- `redis.set(LOCK_KEY, instanceId, 'EX', 50, 'NX')` — TTL 50s < interval 60s
- Lua script for atomic check-and-delete on release

**Per-payment isolation**:
- Batch fetches up to 100 stale payments
- Each payment processed in own `$transaction`
- 1 failure doesn't kill batch

### 10.3 Mock Confirm Processor

```typescript
@Processor('mock-payment-confirm')
class MockConfirmJobProcessor extends WorkerHost {
  async process(job) {
    // 1. Determine outcome (random vs failRate)
    // 2. Build payload + sign HMAC-SHA256
    // 3. Direct call: paymentService.handleWebhook('MOCK', payload)
  }
}
```

Job options:
- `delay`: from config
- `jobId: paymentId` — idempotent (1 job per payment)
- `attempts: 3`, `backoff: exponential`
- `removeOnComplete: 100 OR 24h`

### 10.4 OutboxPublisher (Phase 7 reuse)

Phase 8 emits new event types:
- `order.paid` — webhook SUCCESS
- `order.cancelled` — webhook FAILED or expiry cron
- `order.refunded` — refund SUCCESS

No code change in OutboxPublisher. New consumers:
- `OrderPaidConsumer` → `stockService.confirmSold()`
- `OrderCancelledConsumer` (Phase 7 already) → `stockService.releaseStock()`
- `OrderRefundedConsumer` → `stockService.releaseSoldStock()`

### 10.5 Reconciliation (Phase 13 — note only)

Edge case: VNPay charged user, IPN never arrived (network), cron expired Payment → mismatch.

Phase 13 will:
- Query `provider.getPaymentStatus(providerTxnId)` cho EXPIRED/FAILED payments < 1h
- If provider says SUCCESS → log anomaly + alert admin Slack
- DON'T auto-resolve — manual intervention only

---

## 11. Configuration & Environment

### 11.1 New ENV Variables

#### VNPay

```bash
VNPAY_TMN_CODE=2QXUI4J4
VNPAY_HASH_SECRET=VNPAYSANDBOX12345678901234567890ABCDEFGH
VNPAY_BASE_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
VNPAY_IPN_URL=https://your-ngrok.ngrok.io/webhooks/vnpay/ipn
VNPAY_RETURN_URL=http://localhost:3000/payment/result
VNPAY_API_TIMEOUT_MS=30000
VNPAY_LOCALE=vn
```

#### Mock

```bash
MOCK_PAYMENT_DELAY_MS=3000
MOCK_PAYMENT_FAIL_RATE=0.0
MOCK_HASH_SECRET=mock-test-secret
MOCK_FRONTEND_URL=http://localhost:3000
```

#### Payment Service

```bash
PAYMENT_TIMEOUT_MINUTES=15
PAYMENT_EXPIRY_BATCH_SIZE=100
PAYMENT_EXPIRY_LOCK_TTL_SECONDS=50
```

### 11.2 Joi Validation

Add to `backend/src/config/env.validation.ts`:

```typescript
{
  VNPAY_TMN_CODE: Joi.string().length(8).required(),
  VNPAY_HASH_SECRET: Joi.string().min(20).required(),
  VNPAY_BASE_URL: Joi.string().uri({ scheme: ['https'] }).required(),
  VNPAY_API_URL: Joi.string().uri({ scheme: ['https'] }).required(),
  VNPAY_IPN_URL: Joi.string().uri().required().custom((v, h) => {
    if (process.env.NODE_ENV === 'production' && !v.startsWith('https://')) {
      return h.error('any.invalid', { message: 'Production IPN must be HTTPS' })
    }
    return v
  }),
  VNPAY_RETURN_URL: Joi.string().uri().required(),
  VNPAY_API_TIMEOUT_MS: Joi.number().integer().min(5000).max(60000).default(30000),
  VNPAY_LOCALE: Joi.string().valid('vn', 'en').default('vn'),

  MOCK_PAYMENT_DELAY_MS: Joi.number().integer().min(0).max(60000).default(3000),
  MOCK_PAYMENT_FAIL_RATE: Joi.number().min(0).max(1).default(0),
  MOCK_HASH_SECRET: Joi.when('NODE_ENV', { is: 'production', then: Joi.optional(), otherwise: Joi.string().min(10).required() }),
  MOCK_FRONTEND_URL: Joi.when('NODE_ENV', { is: 'production', then: Joi.optional(), otherwise: Joi.string().uri().required() }),

  PAYMENT_TIMEOUT_MINUTES: Joi.number().integer().min(1).max(60).default(15),
  PAYMENT_EXPIRY_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(100),
  PAYMENT_EXPIRY_LOCK_TTL_SECONDS: Joi.number().integer().min(10).max(300).default(50),
}
```

### 11.3 Production Safety Guards

```typescript
// Run after Joi validation
const productionGuards = (env) => {
  if (env.NODE_ENV !== 'production') return
  if (env.VNPAY_BASE_URL?.includes('sandbox.vnpayment.vn')) throw new Error('Sandbox URL in production')
  if (env.VNPAY_HASH_SECRET && env.VNPAY_HASH_SECRET.length < 32) throw new Error('Hash secret too short')
  if (env.VNPAY_IPN_URL?.includes('ngrok') || env.VNPAY_IPN_URL?.includes('localhost')) throw new Error('Localhost/ngrok IPN URL')
  if (env.MOCK_PAYMENT_FAIL_RATE !== undefined) throw new Error('MOCK_* vars must not be set in production')
}
```

### 11.4 Type-safe Config Wrappers

`VNPayConfig`, `MockConfig`, `PaymentConfig` classes — wrap `ConfigService` with typed getters using `getOrThrow`. Single source of truth for ENV var names.

### 11.5 Per-Environment Files

```
.env                            # Active (gitignore)
.env.example                    # Template (committed)
.env.development                # Dev defaults (committed, no secrets)
.env.test                       # Test defaults (committed)
.env.production.example         # Prod template (committed)
```

Loading order: `.env.{NODE_ENV}.local` > `.env.{NODE_ENV}` > `.env.local` > `.env`.

### 11.6 Secret Management

| Variable | `.env.local` (dev) | `.env.development` (committed) | K8s Secrets (prod) |
|---|---|---|---|
| `VNPAY_HASH_SECRET` | Real sandbox | empty | Real prod |
| `VNPAY_TMN_CODE` | Real sandbox | empty | Real prod |
| `MOCK_*` | (default) | dev defaults | NOT SET |
| `PAYMENT_TIMEOUT_MINUTES` | (default) | 15 | 15 |

---

## 12. DTOs & Validation

### 12.1 DTO Inventory

| DTO | Direction | Purpose |
|---|---|---|
| `CreatePaymentDto` | Request | `POST /payments` body |
| `CreatePaymentResponseDto` | Response | Return from create |
| `PaymentDetailDto` | Response | `GET /payments/:id` |
| `RefundPaymentDto` | Request | Refund body |
| `RefundResponseDto` | Response | Refund return |
| `AdminPaymentFilterDto` | Query | List filters |
| `PaymentSummaryDto` | Response | List item |
| `PaymentTransactionDto` | Response | Audit trail item |
| `VNPayIPNQueryDto` | Validation | Webhook query (validation only, no transform) |

### 12.2 Key DTO Decisions

#### `CreatePaymentDto` does NOT include `amount`

```typescript
class CreatePaymentDto {
  @IsUUID('all') groupId: string
  @IsIn(['VNPAY', 'MOCK']) provider: 'VNPAY' | 'MOCK'
  @IsUrl({ require_tld: false }) returnUrl: string
  @IsOptional() @IsIn(['vn', 'en']) locale?: 'vn' | 'en'
}
```

→ Server tính `amount = sum(orders.totalPrice)` từ DB. Client không trusted.

#### Money serialized as STRING

```typescript
class CreatePaymentResponseDto {
  @Transform(({ value }) => value.toString())
  amount: string  // "150000.0000"
}
```

→ JS Number precision risk for large aggregates. Pattern matches Stripe.

#### Webhook validation `whitelist: false`

```typescript
@Get('ipn')
async handleIPN(@Query(new ValidationPipe({
  whitelist: false,            // Keep ALL fields (provider may send extras)
  forbidNonWhitelisted: false,
  transform: false,            // No transformation
})) query: Record<string, string>)
```

→ HMAC verify needs full payload. ValidationPipe defaults strip extra fields → invalid HMAC.

#### Audit fields role-gated

```typescript
class PaymentTransactionDto {
  // Public fields
  id, type, status, amount, providerRef, providerCode, errorMessage, createdAt

  @Expose({ groups: ['admin'] })
  rawRequest: Record<string, unknown> | null

  @Expose({ groups: ['admin'] })
  rawResponse: Record<string, unknown> | null
}
```

→ `payment:audit` permission required to see raw payloads.

### 12.3 Custom Decorators

```typescript
// @IsDecimalString() — validate Decimal-parseable string
function IsDecimalString(options?) {
  return (object, prop) => registerDecorator({
    name: 'isDecimalString', target: object.constructor, propertyName: prop, options,
    validator: { validate(v) { try { new Decimal(v); return true } catch { return false } } },
  })
}

// @SkipResponseTransform() — bypass TransformInterceptor for webhook routes
const SKIP_RESPONSE_TRANSFORM = 'skipResponseTransform'
function SkipResponseTransform() {
  return SetMetadata(SKIP_RESPONSE_TRANSFORM, true)
}
```

### 12.4 Shared Types với Frontend

`packages/shared-types/src/payment.ts` (NEW):

```typescript
export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'REFUNDED'
export type PaymentProvider = 'VNPAY' | 'MOCK'

export interface CreatePaymentRequest { groupId, provider, returnUrl, locale? }
export interface CreatePaymentResponse { paymentId, paymentUrl, amount, currencyCode, provider, expiredAt }
export interface PaymentDetail { id, groupId, status, provider, amount, refundedAmount, currencyCode, paidAt, failedAt, refundedAt, expiredAt, failureCode, createdAt }
```

Backend DTO classes `implements PaymentDetail`. FE: `axios.get<PaymentDetail>(...)`.

---

## 13. Saga & Domain Events

### 13.1 Two Event Mechanisms

| Aspect | CQRS EventBus | Outbox + RabbitMQ |
|---|---|---|
| Subscriber | NestJS `@Saga`, `@EventsHandler` | RabbitMQ consumers (cross-instance) |
| Delivery | Sync, in-process | Async, distributed |
| Use case | Saga state, in-process audit | Stock release, notifications |
| Reliability | Best-effort (lost on crash) | At-least-once (persistent) |
| Latency | <1ms | 100-500ms |

**Rule**: Saga state advancement → CQRS. Cross-aggregate side effects → Outbox.

### 13.2 In-process Domain Events (CQRS)

`backend/src/modules/payment/events/`:

```typescript
// payment-confirmed.event.ts
export class PaymentConfirmedEvent implements IEvent {
  constructor(public readonly payload: {
    paymentId, groupId, userId: string | null, amount: Decimal,
    currencyCode, provider, providerTxnId, paidAt: Date, occurredAt: Date,
  }) {}
}

// payment-failed.event.ts
export class PaymentFailedEvent implements IEvent {
  constructor(public readonly payload: {
    paymentId, groupId, userId, amount, provider, providerTxnId: string | null,
    responseCode, failedAt: Date, occurredAt: Date,
  }) {}
}

// payment-expired.event.ts
export class PaymentExpiredEvent implements IEvent {
  constructor(public readonly payload: {
    paymentId, groupId, userId, amount, expiredAt: Date, occurredAt: Date,
  }) {}
}

// payment-refunded.event.ts
export class PaymentRefundedEvent implements IEvent {
  constructor(public readonly payload: {
    paymentId, groupId, userId, amount, refundReason, refundedBy,
    refundTxnId, providerRefundId: string | null, refundedAt: Date, occurredAt: Date,
  }) {}
}
```

Emit AFTER commit (not in tx):
```typescript
await prisma.$transaction(async (tx) => { /* DB commit */ })
this.eventBus.publish(new PaymentConfirmedEvent({...}))
```

### 13.3 PaymentSagaOrchestrator

`backend/src/modules/saga/payment-saga.orchestrator.ts` (NEW):

```typescript
@Injectable()
export class PaymentSagaOrchestrator {
  @Saga()
  paymentConfirmed$ = (events$) => events$.pipe(
    ofType(PaymentConfirmedEvent),
    mergeMap((event) => from(this.handlePaymentConfirmed(event))),
    mergeMap((cmd) => cmd === null ? EMPTY : of(cmd)),
  )

  @Saga()
  paymentFailed$ = (events$) => events$.pipe(
    ofType(PaymentFailedEvent, PaymentExpiredEvent),
    ...
  )

  @Saga()
  paymentRefunded$ = (events$) => events$.pipe(...)

  private async handlePaymentConfirmed(event) {
    const sagas = await this.sagaRepo.findByGroupAndType(event.payload.groupId, 'OrderPlaced')
    for (const saga of sagas) {
      await this.sagaRepo.advance(saga.id, {
        currentStep: 'payment_charged',
        payload: { ...saga.payload, paymentId, paidAt, providerTxnId },
      })
    }
    return null  // No command dispatched
  }
}
```

### 13.4 Saga State Machine

```
[OrderPlaced] (Phase 7)
    │
    ▼ PaymentConfirmedEvent
[payment_charged] (Phase 8)
    │
    ▼ OrderTransitionedEvent (PROCESSING → SHIPPED → DELIVERED → COMPLETED)
[completed] ← terminal

Branches:
[OrderPlaced] → PaymentFailedEvent → [payment_failed] (terminal)
[OrderPlaced] → PaymentExpiredEvent → [payment_failed] (terminal)
[any] → PaymentRefundedEvent → [refunded] (terminal)
```

### 13.5 OutboxEvent Schema (cross-process)

| Event Type | Trigger | Consumer |
|---|---|---|
| `order.paid` | handleWebhook SUCCESS | `OrderPaidConsumer` → stockService.confirmSold |
| `order.cancelled` | handleWebhook FAILED, expire cron | `OrderCancelledConsumer` (Phase 7) → releaseStock |
| `order.refunded` | refund SUCCESS | `OrderRefundedConsumer` (NEW) → releaseSoldStock |

Payload schema with version field:

```typescript
interface OrderPaidEventPayload {
  _version: 1
  orderId, orderNumber, groupId, userId: string | null, shopId,
  paymentId, paymentProvider, providerTxnId,
  totalPrice: string, currencyCode,
  items: Array<{ skuId, quantity }>,
  occurredAt: string,
}

interface OrderCancelledEventPayload {
  _version: 1
  orderId, orderNumber, groupId, userId, shopId,
  cancelReason: 'PAYMENT_FAILED' | 'PAYMENT_EXPIRED' | 'USER_CANCELLED' | 'ADMIN_CANCELLED',
  cancelledBy, paymentId: string | null,
  items, occurredAt,
}

interface OrderRefundedEventPayload {
  _version: 1
  orderId, orderNumber, groupId, userId, shopId,
  paymentId, refundTxnId, refundedAmount: string, refundReason, refundedBy,
  items, occurredAt,
}
```

### 13.6 Stock Consumers (Phase 8 contributions)

```typescript
// order-paid.consumer.ts
@MessagePattern('order.paid')
async handle(@Payload() event: OrderPaidEventPayload) {
  if (event._version !== 1) throw new UnsupportedEventVersionException()
  await this.stockService.confirmSold({
    orderId: event.orderId,
    items: event.items,
    eventId: `${event.orderId}:${event.occurredAt}`,  // Idempotency
  })
}

// order-refunded.consumer.ts (NEW)
@MessagePattern('order.refunded')
async handle(@Payload() event: OrderRefundedEventPayload) {
  await this.stockService.releaseSoldStock({...})
}
```

### 13.7 Full Event Flow

```
PaymentService.handleWebhook(SUCCESS)
            │
   ┌────────┴────────┐
   │  $transaction   │
   │ • UPDATE Payment│
   │ • INSERT PT(WH) │
   │ • N×Order PAID  │
   │ • N×OutboxEvent │
   └────────┬────────┘
            │ commit
   ┌────────┼────────┬────────────┐
   ▼        ▼        ▼            ▼
in-process Outbox  Saga state   (Other handlers)
EventBus   Publisher
   │        │
   ▼        ▼
PaymentSaga   RabbitMQ
.handle      'orders.events'
   │            │
   ▼      ┌─────┴─────┐
saga.advance ▼            ▼
('payment_  StockConsumer NotificationConsumer (Phase 10)
charged')   .confirmSold
```

---

## 14. Cleanup, Permissions, Testing, ADR

### 14.1 Phase 7 Code Refactor List

| # | File | Change | Backward compat |
|---|---|---|---|
| 1 | `order/order.service.ts` | Split `transition()` → `transition()` + `transitionInTx(tx, ...)` | ✅ Phase 7 callers unchanged |
| 2 | `outbox/outbox-writer.service.ts` | Verify or add `writeInTx(tx, params)` | ✅ |
| 3 | `saga/saga-state.repository.ts` | Add `findByGroupAndType(groupId, sagaType)` | ✅ Additive |
| 4 | `order/order-expiry.service.ts` | Disable `Order.createdAt + N` timeout — PaymentExpiry takes over | ⚠️ Behavior change |
| 5 | `stock/stock.service.ts` | Add `confirmSold()` + `releaseSoldStock()` | ✅ Additive |
| 6 | `order/order.controller.ts` | REMOVE `POST /orders/:id/_dev/mark-paid` | ⚠️ Dev-only endpoint, low risk |

### 14.2 Permissions

```typescript
// common/constants/permissions.ts
export const PAYMENT_PERMISSIONS = {
  CREATE: 'payment:create',
  READ:   'payment:read',
  REFUND: 'payment:refund',
  AUDIT:  'payment:audit',  // Raw rawRequest/rawResponse access
} as const
```

| Role | Permissions |
|---|---|
| USER | `payment:create`, `payment:read` (own only) |
| SELLER | (none — Payment is buyer ↔ platform business) |
| ADMIN | All 4 |

`PaymentOwnershipStrategy` registered in `OwnershipStrategyRegistry` (Phase 3).

### 14.3 Database Migrations

3 migration files:

```
prisma/migrations/
├── 20260430NNNNNN_add_payment_tables/migration.sql       # Auto from Prisma
├── 20260430NNNNNN_add_payment_constraints/migration.sql  # Manual CHECK + partial unique
└── 20260430NNNNNN_seed_payment_permissions/migration.sql # Manual permissions seed
```

Phase 3 has diff-sync — if used, migration 3 may not be needed; updating `permissions.ts` constant + restart syncs DB.

### 14.4 Testing Strategy

#### Unit (Jest) — 60-100 tests

- `vnpay.signer.spec.ts` — HMAC compute/verify, encoding rules, timezone
- `vnpay.provider.spec.ts` — IPaymentProvider impl
- `mock.provider.spec.ts` — schedule job, idempotent jobId
- `mock-confirm.processor.spec.ts` — fail rate distribution
- `payment.service.spec.ts` — createPayment/handleWebhook/refund/expireStalePayments
- `payment-saga.orchestrator.spec.ts` — saga handlers
- Coverage target: 80%+ business logic, 100% payment-critical paths

#### Integration (Supertest + Mock) — 20-30 tests

- Full flow: checkout → POST /payments (Mock) → auto-confirm 3s → Order PAID
- Failed: `MOCK_PAYMENT_FAIL_RATE=1` → Order CANCELLED → stock released
- Expired: short timeout 1m + wait → cron expires → orders CANCELLED
- Idempotency-Key replay
- USER cannot access other user's payment
- Admin refund: full flow → REFUNDED everywhere
- Refund reject: order shipped
- Group cancel: cancels all orders + payment

#### E2E with VNPay Sandbox (Manual) — 5-10 cases

Documented checklist in `docs/superpowers/specs/2026-04-30-phase-8-vnpay-e2e-checklist.md`:
- Happy: NCB ATM → success → IPN → Order PAID
- Insufficient balance (51) → CANCELLED
- User cancel (24) → CANCELLED
- Expired (11) → CANCELLED
- Refund → tiền về sandbox dashboard
- Webhook retry: stop server → manual "Resend IPN"

### 14.5 ADR Documentation

Add 3 ADRs to `docs/architecture/architecture.md`:

#### ADR #16 — Payment Provider Registry Pattern

- **Context**: Switch VNPay/MoMo/Mock at runtime
- **Decision**: NestJS multi-injection token + Registry class
- **Rejected**: Factory pattern (modify class on add — violates Open/Closed)
- **Consequences**: Conditional registration, slight DI complexity
- **Status**: Phase 8

#### ADR #17 — Payment ↔ Order Direct Coupling (Monolith)

- **Context**: Webhook confirms N Orders atomic
- **Decision**: PaymentService imports OrderService, calls `transitionInTx()` in same `$transaction`
- **Rejected**: Event-driven (eventual consistency); CQRS Command Bus (over-engineered)
- **Consequences**: Tight coupling acceptable in monolith; Phase 18 microservices replace with gRPC, same pattern
- **Status**: Phase 8

#### ADR #18 — Payment Idempotency 3-layer Defense

- **Context**: VNPay retry IPN, network duplicates, user spam click
- **Decision**: 3 layers — (1) Idempotency-Key client header for `POST /payments`; (2) DB partial unique `WHERE status=PENDING` for groupId; (3) `PaymentTransaction.providerRef` UNIQUE for webhook retries
- **Rejected**: Single layer — fail under concurrent edge cases
- **Consequences**: Slight perf cost (extra index); high reliability
- **Status**: Phase 8

Update `task-v2.md` ADR Index:
```
| 16 | Payment Provider abstraction | Multi-injection Registry | 8 |
| 17 | Payment ↔ Order coupling | Direct call in $transaction (monolith) | 8 |
| 18 | Payment idempotency | 3-layer defense | 8 |
```

### 14.6 Documentation Updates

| File | Update |
|---|---|
| `task-v2.md` | Mark `[x]` Phase 8 sections; add ADR entries |
| `progress-log.md` | Append Phase 8 entry |
| `docs/architecture/architecture.md` | Add 3 ADRs + Payment data flow diagram |
| `docs/architecture/phase-8-workflow.md` | NEW workflow reference (similar Phase 7) |
| `README.md` | Add VNPay setup section in Quick Start |
| `packages/shared-types/src/payment.ts` | NEW |
| `.env.example` | Add VNPay + Mock vars |

### 14.7 Risk Mitigation

| Risk | Mitigation | Phase |
|---|---|---|
| VNPay API down | Refund retry queue + admin manual | 8 + 13 |
| Webhook never arrives | Reconciliation cron query getStatus | 13 |
| User charged but app says EXPIRED | Reconciliation + auto-refund alert | 13 |
| Distributed lock fail | Lua release + heartbeat (Redlock) | 13 |
| MOCK leak in production | 3 layers: Joi + DI conditional + service guard | 8 |
| HMAC secret leak | Vault/K8s Secrets, no committed prod env | 8 + 16 |
| Webhook DDoS | Rate limit 100/s/IP + IP whitelist (VNPay range) | 8 |
| PII in audit logs | `payment:audit` permission gate + Phase 16 sanitization | 8 + 16 |

---

## 15. Rollout Plan

### 15.1 Implementation Milestones (12 milestones)

| M | Title | Files | Verification |
|---|---|---|---|
| **M1** | Schema + Migrations | `payment.prisma`, 3 migration files | `prisma migrate status`, psql describe |
| **M2** | Provider Interface | `payment-provider.interface.ts`, `.token.ts`, `.registry.ts` | TS compile |
| **M3** | VNPay Provider | `vnpay.signer.ts` + spec, `vnpay.provider.ts`, response codes, config | Unit tests pass |
| **M4** | Mock Provider | `mock.signer.ts`, `mock.provider.ts`, `mock-confirm.processor.ts`, config | BullMQ job scheduled |
| **M5** | Phase 7 Refactor | `transitionInTx()`, `outboxWriter.writeInTx()`, `findByGroupAndType()` | Phase 7 tests still green |
| **M6** | PaymentService Core | `payment.repository.ts`, `payment-state-machine.ts`, `payment.service.ts` + spec | Unit tests pass |
| **M7** | Controllers | `payment.controller.ts`, `vnpay-webhook.controller.ts`, `refund.controller.ts` | Postman GET /payments |
| **M8** | Cron Job | `payment-expiry.service.ts` + distributed lock | Manual trigger, observe logs |
| **M9** | Saga + Domain Events | Event classes, `payment-saga.orchestrator.ts` | SagaState records advance |
| **M10** | Stock Consumer Updates | `stockService.confirmSold/releaseSoldStock`, consumer files | Inventory updates via RabbitMQ |
| **M11** | Cleanup | Remove `_dev/mark-paid`, disable Order timeout, permission seeds | No broken refs |
| **M12** | Integration Tests + ADR | `payment-flow.integration.spec.ts`, update `architecture.md`, `task-v2.md`, `progress-log.md` | All integration tests green |

### 15.2 Branch Strategy

```
master
  └── feat/phase-8-payment       (M1-M12)
       ├── feat/phase-8-schema    (M1)
       ├── feat/phase-8-providers (M2-M4)
       ├── feat/phase-8-service   (M5-M6)
       ├── feat/phase-8-api       (M7-M9)
       ├── feat/phase-8-stock     (M10)
       └── feat/phase-8-cleanup   (M11-M12)
```

Sub-branches merge into feature branch; feature merges master at end. Single PR review for whole phase or 6 sub-PRs (preference TBD by user).

### 15.3 Estimated Timeline

| Block | Milestones | Days |
|---|---|---|
| Foundation | M1-M5 | 3-4 |
| Service + API | M6-M8 | 3-4 |
| Integration | M9-M10 | 2-3 |
| Polish | M11-M12 | 2 |
| **Total** | M1-M12 | **10-13 days** |

(Mentor mode — user types code, slower than direct implementation.)

---

## 16. Open Questions & Future Work

### 16.1 Phase 8 Open Questions

| # | Question | Resolution |
|---|---|---|
| 1 | Single PR for whole Phase 8 hay 6 sub-PRs? | TBD — discuss before M1 |
| 2 | Migration 3 (permissions) actually needed if Phase 3 diff-sync exists? | Verify in M1 |
| 3 | `OrderExpiryService` complete remove hay disable+keep? | Decide in M11 |
| 4 | Frontend mock-pending page implementation? | Defer Phase 8.6 |

### 16.2 Future Work (Phase 13+)

- **Phase 13 — Reconciliation cron** (auto-detect VNPay vs app mismatch)
- **Phase 13 — Redlock pattern** for cron distributed lock (heartbeat extension)
- **Phase 12 — Partial refund** (extend schema, add `PARTIALLY_REFUNDED` status)
- **Phase 12 — Auto-refund queue** for race condition (Section 8 Case 2)
- **Phase 8.6 — Frontend** — Cart + Checkout + Payment + Success/Fail pages
- **Phase 8.7 — MoMo provider** — when needed
- **Phase 15 — Prometheus metrics** for payment operations
- **Phase 16 — PII sanitization** in audit logs
- **Phase 17 — Load test** flash-sale + payment combination

---

## Appendix A — Spec Authority

This spec **supersedes** `.agents/implementation/impl_phase8.md` (April 13). Differences:

| Aspect | Old impl_phase8.md | This spec |
|---|---|---|
| Schema FK | `relationMode = "prisma"` (soft FK) | Native FK constraints (Phase 1.4 enforced) |
| Schema namespace | No `@@schema` | `@@schema("trading")` |
| Status enum | `String` field | Native Postgres enum |
| Integration | `EventEmitter2` outside tx (eventual) | Direct `transitionInTx()` in same `$transaction` (atomic) |
| Refund | Partial supported | Phase 8 full only, schema forward-compat |
| Providers | VNPay + MoMo | VNPay + Mock (defer MoMo) |
| Outbox integration | Not used | `OutboxWriter.writeInTx()` for cross-process events |
| Distributed lock | Mentioned | Implemented (SETNX + Lua release) |
| Saga integration | Mentioned | Detailed `PaymentSagaOrchestrator` with `findByGroupAndType` |

Old doc retains reference value for VNPay HMAC details, response codes, and pitfalls.

---

## Appendix B — Glossary

| Term | Meaning |
|---|---|
| **groupId** | UUID linking N Orders to 1 Payment (multi-shop checkout) |
| **IPN** | Instant Payment Notification — server-to-server webhook from VNPay |
| **Idempotency-Key** | Client-generated header to dedupe HTTP requests |
| **providerTxnId** | Provider's transaction reference (VNPay `vnp_TransactionNo`) |
| **Outbox Pattern** | Persist events in DB tx, separate publisher reads + sends to broker |
| **Saga Choreography** | Distributed tx via events, no central coordinator |
| **HMAC-SHA512** | Hash-based MAC algorithm used by VNPay for signature |
| **Optimistic lock** | `WHERE version=X` to detect concurrent updates without holding row lock |
| **Partial unique index** | Postgres unique constraint with `WHERE` clause (only enforced on subset) |

---

**END OF SPEC**

*Reviewed by: TBD (user review pending)*
*Implementation plan: TBD (next step — invoke writing-plans skill)*
