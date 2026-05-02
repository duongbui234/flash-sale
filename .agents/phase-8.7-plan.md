# Phase 8.7 — MoMo Payment Provider Integration

> **Approach:** Subagent-driven (giống Phase 8.6).
> **Decisions:** Skip ZaloPay (defer indefinite). Use RTK Query cho providers list ở FE.
> **Credentials:** Shared sandbox MoMo (copy từ docs developers.momo.vn) — KHÔNG đăng ký merchant business.
> **E2E giới hạn:** Không có MoMo Test app trên phone → test redirect + curl-simulate IPN với signature thật.

---

## Bối cảnh hiện tại (verified)

- Registry pattern + `IPaymentProvider` interface đã sẵn ở `backend/src/modules/payment/providers/`
- Provider hiện có: `VNPayProvider` (prod) + `MockProvider` (dev only, gated bằng `NODE_ENV !== 'production'`)
- Prisma enum `PaymentProvider` ở `backend/prisma/models/trading/payment.prisma:97` → hiện chỉ `VNPAY | MOCK`
- `CreatePaymentDto` ở `backend/src/modules/payment/dto/create-payment.dto.ts` → `IsIn(['VNPAY', 'MOCK'])` cần update
- `PaymentController` ở `backend/src/modules/payment/payment.controller.ts` → có `POST /payments` + `GET /payments/:id`, **chưa có `GET /payments/providers`** (Phase 8.7 phải thêm)
- Frontend `payment` module đã tồn tại (`frontend/src/modules/payment/`) sau Phase 8.6 — cần thêm `ProviderSelector` component + RTK Query endpoint

---

## Khác biệt MoMo vs VNPay (technical reference)

| Aspect | VNPay | MoMo |
|---|---|---|
| Signature algo | HMAC-SHA512 | HMAC-SHA256 |
| Signature input | Sort alphabetical query string | Sort alphabetical raw string `accessKey=...&amount=...&...` |
| Create payment | GET với query string | POST JSON body |
| Webhook (IPN) | GET query string, response 200 + JSON | POST JSON body, response **204 No Content** |
| Refund | POST với `vnp_TransactionNo` | POST với `requestId` mới + `orderId` gốc |
| Endpoint | `sandbox.vnpayment.vn/...` | `test-payment.momo.vn/v2/gateway/api/create` |
| Order ID field | `vnp_TxnRef` | `orderId` |
| Transaction ID | `vnp_TransactionNo` | `transId` |
| `requestType` | n/a | `captureWallet` (default — QR/app), hoặc `payWithATM` |

### MoMo Sandbox Credentials (shared, từ docs)
```
MOMO_PARTNER_CODE=MOMO
MOMO_ACCESS_KEY=F8BBA842ECF85
MOMO_SECRET_KEY=K951B6PE1waDMi640xX08PD3vg6EkVlz
MOMO_ENDPOINT=https://test-payment.momo.vn/v2/gateway/api/create
MOMO_REFUND_ENDPOINT=https://test-payment.momo.vn/v2/gateway/api/refund
MOMO_QUERY_ENDPOINT=https://test-payment.momo.vn/v2/gateway/api/query
MOMO_IPN_URL=http://localhost:8000/api/v1/webhooks/momo/ipn
MOMO_REDIRECT_URL=http://localhost:3000/payment/momo-return
```

### MoMo signature algorithm (createPayment)
```
rawSignature =
  "accessKey=" + accessKey +
  "&amount=" + amount +
  "&extraData=" + extraData +
  "&ipnUrl=" + ipnUrl +
  "&orderId=" + orderId +
  "&orderInfo=" + orderInfo +
  "&partnerCode=" + partnerCode +
  "&redirectUrl=" + redirectUrl +
  "&requestId=" + requestId +
  "&requestType=" + requestType
signature = HMAC-SHA256(rawSignature, secretKey).hex
```

### MoMo IPN signature
```
rawSignature =
  "accessKey=" + accessKey +
  "&amount=" + amount +
  "&extraData=" + extraData +
  "&message=" + message +
  "&orderId=" + orderId +
  "&orderInfo=" + orderInfo +
  "&orderType=" + orderType +
  "&partnerCode=" + partnerCode +
  "&payType=" + payType +
  "&requestId=" + requestId +
  "&responseTime=" + responseTime +
  "&resultCode=" + resultCode +
  "&transId=" + transId
signature = HMAC-SHA256(rawSignature, secretKey).hex
// resultCode === 0 → success
```

---

## Milestones

### M1 — Foundation: Prisma enum + DB migration
**Files:**
- `backend/prisma/models/trading/payment.prisma` — enum `PaymentProvider` thêm `MOMO`
- `backend/prisma/migrations/<timestamp>_add_momo_provider/migration.sql` — `ALTER TYPE "trading"."PaymentProvider" ADD VALUE 'MOMO'`

**Steps:**
1. Edit `payment.prisma` thêm `MOMO` value
2. Run `cd backend && npx prisma migrate dev --create-only --name add_momo_provider`
3. Review SQL — đảm bảo chỉ là `ALTER TYPE ADD VALUE`
4. Apply: `npx prisma migrate dev`
5. Regenerate client: `npx prisma generate`

**Verify:**
- `grep MOMO backend/src/generated/prisma/client/index.d.ts` → có `MOMO`
- `cd backend && npx tsc --noEmit` → no errors
- DB query: `SELECT unnest(enum_range(NULL::trading."PaymentProvider"))` → trả `VNPAY, MOCK, MOMO`

---

### M2 — MoMoConfig + env wiring
**Files:**
- `backend/src/modules/payment/providers/momo/momo.config.ts` (new)
- `backend/.env.example` — thêm 7 MOMO_* vars (giá trị shared sandbox)
- `backend/.env` — copy values từ `.env.example`

**Pattern:** Copy `vnpay.config.ts` style — `@Injectable()` class với `ConfigService.get()` + validation throw nếu missing.

**Verify:** `npm run start:dev` → boot không lỗi config.

---

### M3 — MoMoSigner (pure function)
**Files:**
- `backend/src/modules/payment/providers/momo/momo.signer.ts` (new)
- `backend/src/modules/payment/providers/momo/momo.signer.spec.ts` (new)

**API:**
```typescript
@Injectable()
export class MoMoSigner {
  signCreatePayment(payload: CreatePaymentRawPayload, secretKey: string): string;
  verifyIpnSignature(payload: IpnPayload, secretKey: string, signature: string): boolean;
  signRefund(payload: RefundRawPayload, secretKey: string): string;
  signQuery(payload: QueryRawPayload, secretKey: string): string;
}
```

**Implementation:**
- Dùng Node `crypto.createHmac('sha256', secretKey).update(rawString).digest('hex')`
- Build raw string theo spec (alphabetical key order, `&` separator, không URL encode)

**Tests (vector từ docs MoMo):**
- Given fixed payload + secret → expect fixed signature hex
- IPN verify: tampered signature → `false`

---

### M4 — MoMoProvider (implements IPaymentProvider)
**Files:**
- `backend/src/modules/payment/providers/momo/momo.types.ts` (new)
- `backend/src/modules/payment/providers/momo/momo-response-codes.ts` (new — map resultCode → message)
- `backend/src/modules/payment/providers/momo/momo.provider.ts` (new)
- `backend/src/modules/payment/providers/momo/momo.provider.spec.ts` (new)

**Class skeleton:**
```typescript
@Injectable()
export class MoMoProvider implements IPaymentProvider {
  readonly name = PaymentProvider.MOMO;

  constructor(
    private readonly config: MoMoConfig,
    private readonly signer: MoMoSigner,
    private readonly httpService: HttpService,
    private readonly logger: Logger,
  ) {}

  async createPayment(req: CreatePaymentRequest): Promise<CreatePaymentResult>;
  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult;
  async refund(req: RefundRequest): Promise<RefundResult>;
  async getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult>;
}
```

**Key implementation notes:**
- `createPayment`: build payload + sign + `httpService.post(endpoint, body)` → return `{ paymentUrl: response.payUrl, providerTxnId: response.requestId, expiresAt: now + 15min }`
- `verifyWebhook`: input là JSON body từ controller (đã parse), verify signature, check `resultCode === 0`, return parsed result
- `refund`: KHÔNG throw — catch + return `{ success: false, errorCode, errorMessage }`. `requestId` mới = UUID, `orderId` = gốc, `transId` từ payment cũ
- `getPaymentStatus`: POST `/query` với `partnerCode`, `requestId` mới, `orderId`, signature

**Tests (mock HttpService):**
- createPayment happy path → assert payload shape + signature
- verifyWebhook valid signature + resultCode=0 → `{ isValid: true, isSuccess: true }`
- verifyWebhook tampered → `isValid: false`
- refund failure (HTTP 500 từ MoMo) → return `success: false`, không throw

---

### M5 — MoMoWebhookController
**Files:**
- `backend/src/modules/payment/webhooks/momo-webhook.controller.ts` (new)
- `backend/src/modules/payment/webhooks/momo-webhook.controller.spec.ts` (new)

**Route:** `POST /webhooks/momo/ipn`

**Implementation:**
```typescript
@Post('momo/ipn')
@HttpCode(204) // MoMo expects 204 No Content
async handleIpn(@Body() body: MoMoIpnPayload): Promise<void> {
  await this.paymentService.handleWebhook(PaymentProvider.MOMO, body);
}
```

**Notes:**
- Body parser default JSON OK (không cần raw body — MoMo IPN là JSON, signature tính trên field values)
- `paymentService.handleWebhook()` đã exist (Phase 8) — accept `(providerName, rawPayload)` → registry resolve provider → verify → update Payment
- Idempotent: nếu Payment đã `COMPLETED`, service skip update (existing logic)

**Tests:**
- POST với signature hợp lệ → 204
- POST với signature sai → 400 (PaymentService throws `InvalidWebhookSignatureException`)
- Replay (same orderId, status COMPLETED rồi) → 204 idempotent

---

### M6 — Module wiring
**Files:**
- `backend/src/modules/payment/payment.module.ts` — register MoMoProvider + controller
- `backend/src/modules/payment/dto/create-payment.dto.ts` — update enum

**Module changes:**
```typescript
import { MoMoProvider } from './providers/momo/momo.provider';
import { MoMoConfig } from './providers/momo/momo.config';
import { MoMoSigner } from './providers/momo/momo.signer';
import { MoMoWebhookController } from './webhooks/momo-webhook.controller';

// In providers array:
MoMoConfig,
MoMoSigner,
MoMoProvider,
{ provide: PAYMENT_PROVIDER, useExisting: MoMoProvider, multi: true } as Provider,

// In controllers array:
MoMoWebhookController,
```

**DTO changes:**
```typescript
@ApiProperty({ enum: ['VNPAY', 'MOCK', 'MOMO'] })
@IsIn(['VNPAY', 'MOCK', 'MOMO'])
provider!: 'VNPAY' | 'MOCK' | 'MOMO';
```

**Verify:**
- `payment-provider.registry.spec.ts` — update existing test để assert `MOMO` ∈ `available()`
- `tsc --noEmit` clean

---

### M7 — Add `GET /payments/providers` endpoint
**Files:**
- `backend/src/modules/payment/payment.controller.ts` — thêm route
- `backend/src/modules/payment/payment.service.ts` — thêm `listProviders()` method
- `backend/src/modules/payment/dto/payment-provider-info.dto.ts` (new)

**API:**
```
GET /payments/providers
Auth: required
Response: [
  { name: 'VNPAY', displayName: 'VNPay', logoUrl: '/logos/vnpay.svg', enabled: true },
  { name: 'MOMO', displayName: 'MoMo', logoUrl: '/logos/momo.svg', enabled: true }
]
```

**Implementation:**
- Service đọc từ `PaymentProviderRegistry.available()`
- Filter MOCK nếu `NODE_ENV === 'production'`
- displayName + logoUrl hardcode trong service (mapping theo enum) — KHÔNG cần DB
- `enabled` luôn `true` (Phase 8.7 không có toggle); để false-positive trường hợp tương lai disable provider

**Verify:**
- `curl localhost:8000/api/v1/payments/providers` (với JWT) → trả 2 entries (3 ở dev: + MOCK)

---

### M8 — Frontend: ProviderSelector + RTK Query integration
**Files (new/modified):**
- `frontend/src/modules/payment/api/payment.api.ts` — thêm `getProviders` query
- `frontend/src/modules/payment/components/ProviderSelector.tsx` (new)
- `frontend/src/modules/payment/types/payment.types.ts` — thêm `PaymentProvider` type union
- `frontend/src/app/(protected)/checkout/_components/CheckoutPaymentStep.tsx` (or whatever Phase 8.6 created) — render `ProviderSelector`
- `frontend/src/modules/payment/hooks/usePayment.ts` — pass `provider` từ selected radio xuống mutation

**RTK Query:**
```typescript
getProviders: builder.query<PaymentProviderInfo[], void>({
  query: () => '/payments/providers',
  providesTags: ['PaymentProviders'],
}),
```

**ProviderSelector component:**
- Radio group (Base UI hoặc shadcn `RadioGroup` đã install ở Phase 8.6)
- Display logo + name + (optional) "MoMo: thanh toán qua app/QR" subtitle
- Default selected: `VNPAY` (VN-first)
- Loading state: skeleton
- Error: fallback hiển thị chỉ VNPay (graceful degrade)

**CheckoutPaymentStep wiring:**
- State `selectedProvider: 'VNPAY' | 'MOMO' | 'MOCK'`
- Pass vào `createPayment` mutation
- Sau `createPayment` success → redirect `result.paymentUrl` (window.location.href)

**Logo assets:**
- `frontend/public/logos/vnpay.svg`, `frontend/public/logos/momo.svg` — placeholder OK, có thể grab từ brand kit chính thức sau

**Verify:**
- `npm run typecheck` (frontend) clean
- `npm run dev` → /checkout step "Payment" → thấy 2 radio (VNPay + MoMo)
- Click MoMo + submit → redirect tới `test-payment.momo.vn/...` (URL có `partnerCode`, `signature` query params)

---

### M9 — E2E manual test
**Steps (user-driven, không subagent):**
1. Start backend: `cd backend && npm run start:dev`
2. Start frontend: `cd frontend && npm run dev`
3. Login → /products → add to cart → /cart → /checkout → chọn MoMo → submit
4. **Expect:** Browser redirect tới `test-payment.momo.vn/...`. Vì không có MoMo Test app → manual ngắt tại đây.
5. **Simulate IPN bằng curl** với payload + signature thật:
   ```bash
   # Generate signature first using a small Node script (or use signer logic)
   curl -X POST http://localhost:8000/api/v1/webhooks/momo/ipn \
     -H "Content-Type: application/json" \
     -d '{"partnerCode":"MOMO","orderId":"<paymentId>","requestId":"...","amount":...,"orderInfo":"...","orderType":"momo_wallet","transId":...,"resultCode":0,"message":"Successful.","payType":"qr","responseTime":...,"extraData":"","signature":"<computed>"}'
   ```
6. Verify DB: `Payment.status=COMPLETED`, `OrderGroup.status=PAID`, OutboxEvent emitted
7. Regression: VNPay flow vẫn work (chọn VNPay → redirect đúng → manual confirm trên VNPay sandbox)

**Provide helper:** `backend/scripts/momo-simulate-ipn.ts` — Node script lấy paymentId làm arg, build payload + signature, gọi curl. (Optional — chỉ làm nếu test khó khăn.)

---

## Subagent dispatch strategy

### Wave 1 (sequential — foundation)
- **M1** alone (DB schema không nên parallel)

### Wave 2 (parallel — independent units)
- **M2** (MoMoConfig — chỉ đọc env)
- **M3** (MoMoSigner — pure function, no deps)

### Wave 3 (sequential — depends on M2+M3)
- **M4** (MoMoProvider — needs Config + Signer)

### Wave 4 (parallel)
- **M5** (Webhook controller)
- **M6** (Module wiring + DTO)
- **M7** (`GET /providers` endpoint)

### Wave 5 (sequential)
- **M8** (Frontend — depends on M7 endpoint shipped)

### Wave 6 (manual)
- **M9** (E2E test — user-driven)

---

## Acceptance criteria (Phase 8.7 DONE)

- [ ] Prisma enum `PaymentProvider` có `MOMO`
- [ ] `MoMoProvider` register vào DI container, `registry.get(MOMO)` resolve OK
- [ ] `POST /payments` với `provider: 'MOMO'` trả về `paymentUrl` chứa `test-payment.momo.vn`
- [ ] `POST /webhooks/momo/ipn` với signature hợp lệ → 204 + Payment status update
- [ ] `GET /payments/providers` trả VNPAY + MOMO (+ MOCK ở dev)
- [ ] Frontend checkout có radio chọn provider
- [ ] All tests pass: `npm test` (backend), `npm run typecheck` (frontend)
- [ ] Backend + Frontend TSC clean
- [ ] VNPay flow vẫn work (regression check)

## Out of scope (defer)

- ZaloPay provider — defer indefinite
- Production MoMo merchant onboarding — chỉ dùng shared sandbox
- Refund UI cho admin với MoMo (Phase 12+)
- Provider toggle/disable UI (Phase 13 admin panel)
- MoMo `payWithATM` flow (chỉ làm `captureWallet` — QR/app)
