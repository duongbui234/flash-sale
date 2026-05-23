# Phase 12 — Promotions & Vouchers (Shopee-style)

> **Status**: DRAFT — awaiting user review
> **Date**: 2026-05-23
> **Depends on**: Phase 6 (Cart/Checkout), Phase 7 (Order), Phase 8 (Payment/Refund), Phase 9 (Flash Sale base price)
> **Closes**: TODO `discount = 0` in [checkout.service.ts:137](../../../backend/src/modules/checkout/checkout.service.ts#L137)
> **Estimate**: ~11 ngày
> **Architecture**: Approach A — Single `Coupon` model + flag columns + separate `VoucherWallet` + `PaymentDiscount`

---

## 1. Goal

Hỗ trợ ecosystem voucher Shopee-style:

- **3 loại coupon**: Platform DISCOUNT, Shop DISCOUNT, Platform SHIPPING
- **3-slot stacking** mỗi checkout: 1 platform + 1 shop voucher per shop + 1 shipping
- **Voucher Wallet**: claim → save → use ở checkout, hoặc nhập code auto-claim
- **Voucher Hub**: page browse + filter, shop page section, /vouchers/my
- **Seller self-service**: SELLER tạo shop voucher; ADMIN tạo platform/shipping voucher
- **Concurrency-safe**: high-throughput flash voucher (1000 mã, 5000 user grab parallel) phải atomic

Out-of-scope (defer):
- User targeting (firstOrderOnly, tier-locked, abandoned-cart) → Phase post-launch
- `perUserLimit > 1` multi-use vouchers → MVP enforce `= 1` strictly (field giữ trong schema cho future)
- Cashback / Shopee Coin reward
- Combo / Buy-X-Get-Y / Gift voucher

---

## 2. Existing State

| Item | Status |
|---|---|
| `Campaign` model | ✅ [discount.prisma](../../../backend/prisma/models/marketing/discount.prisma) |
| `Coupon` model (basic) | ✅ id, campaignId, code, type, discountValue, minOrderValue, maxDiscount, usageLimit, usageCount |
| `DiscountType` enum | ✅ PERCENTAGE, FIXED_AMOUNT |
| `couponCode?` accepted in `POST /checkout` | ✅ as metadata only |
| `discount = 0` hardcoded in CheckoutService | ⚠ awaiting Phase 12 |
| `Order.discount` field | ✅ Phase 7 |
| `Order.shippingFee` field | ✅ Phase 6 (hardcoded 30k) |
| `VoucherWallet` | ❌ |
| `PaymentDiscount` snapshot | ❌ |
| Permissions `voucher:*` | ❌ |
| Frontend voucher pages | ❌ |

---

## 3. Data Model

### 3.1 Extend `Coupon`

```prisma
model Coupon {
  id            String       @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  campaignId    String       @map("campaign_id") @db.Uuid
  shopId        String?      @map("shop_id") @db.Uuid           // NEW: null = platform-issued
  code          String       @unique
  kind          CouponKind   @default(DISCOUNT)                  // NEW
  type          DiscountType                                     // PERCENTAGE | FIXED_AMOUNT
  discountValue Decimal      @map("discount_value") @db.Decimal(19, 4)
  minOrderValue Decimal?     @map("min_order_value") @db.Decimal(19, 4)
  maxDiscount   Decimal?     @map("max_discount") @db.Decimal(19, 4)
  usageLimit    Int          @default(0) @map("usage_limit")
  usageCount    Int          @default(0) @map("usage_count")
  perUserLimit  Int          @default(1) @map("per_user_limit")  // NEW: 0 = unlimited (future)
  version       Int          @default(0)                          // NEW: optimistic lock for consume
  isActive      Boolean      @default(true) @map("is_active")     // NEW: soft-disable
  deleted       Int          @default(0)                          // NEW: soft-delete

  campaign      Campaign        @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  shop          Shop?           @relation(fields: [shopId], references: [id], onDelete: Cascade)
  walletEntries VoucherWallet[]

  @@index([shopId, kind])
  @@index([kind, campaignId])
  @@index([code]) // already unique, but explicit for clarity
  @@map("coupons")
  @@schema("marketing")
}

enum CouponKind {
  DISCOUNT
  SHIPPING
  @@schema("marketing")
}
```

**DB CHECK constraint**: `NOT (kind = 'SHIPPING' AND shop_id IS NOT NULL)` — shipping voucher chỉ platform issue (Shopee-style).

### 3.2 `VoucherWallet` (new)

```prisma
model VoucherWallet {
  id           String    @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  userId       String    @map("user_id") @db.Uuid
  couponId     String    @map("coupon_id") @db.Uuid
  claimedAt    DateTime  @default(now()) @map("claimed_at")
  usedAt       DateTime? @map("used_at")
  orderGroupId String?   @map("order_group_id") @db.Uuid
  expiresAt    DateTime  @map("expires_at")

  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)
  coupon Coupon @relation(fields: [couponId], references: [id], onDelete: Cascade)

  @@unique([userId, couponId])
  @@index([userId, usedAt, expiresAt])
  @@map("voucher_wallets")
  @@schema("marketing")
}
```

**Lifecycle**:
- `CLAIM`: INSERT wallet entry with `expiresAt = min(Coupon.campaign.endDate, claimedAt + 30 days)`
- `CONSUME` (at checkout commit): SET `usedAt = NOW()`, `orderGroupId = X`
- `RELEASE` (on refund): SET `usedAt = NULL`, `orderGroupId = NULL` (giữ entry để user reuse)
- `EXPIRY`: filter `WHERE expiresAt > NOW()` ở query layer (no cron delete — keep history)

**Why no DELETE on expire**: giữ audit trail + giảm gánh cron job.

### 3.3 `PaymentDiscount` (new — audit snapshot)

```prisma
model PaymentDiscount {
  id             String     @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  groupId        String     @map("group_id") @db.Uuid              // = Order.groupId
  couponId       String     @map("coupon_id") @db.Uuid
  couponCode     String     @map("coupon_code")                     // snapshot
  couponKind     CouponKind @map("coupon_kind")
  shopId         String?    @map("shop_id") @db.Uuid                // null = platform
  discountAmount Decimal    @map("discount_amount") @db.Decimal(19, 4)
  createdAt      DateTime   @default(now()) @map("created_at")

  @@index([groupId])
  @@index([couponId])
  @@map("payment_discounts")
  @@schema("marketing")
}
```

**Why snapshot**: nếu refund từng phần / audit / dispute → biết slot nào tính bao nhiêu, code/value snapshot tại thời điểm checkout (nếu coupon edit sau đó, lịch sử vẫn đúng).

### 3.4 Permission keys (seed via diff-sync)

| Key | Role |
|---|---|
| `voucher:read` | USER, SELLER, ADMIN |
| `voucher:claim` | USER |
| `voucher:create:platform` | ADMIN |
| `voucher:create:shop` | SELLER |
| `voucher:manage:shop` | SELLER (+ ownership: `shop.ownerId = userId`) |
| `voucher:manage:platform` | ADMIN |
| `voucher:audit` | ADMIN |

---

## 4. Discount Engine

### 4.1 Stacking rule

Mỗi checkout chấp nhận tối đa **(1 + N + 1)** voucher, trong đó N = số shop riêng biệt trong order group:

| Slot | Type | Max |
|---|---|---|
| **A** Platform discount | `shopId=null, kind=DISCOUNT` | 1 per checkout |
| **B** Shop discount | `shopId=X, kind=DISCOUNT` | 1 per shop in cart (cart 3 shop = tối đa 3 voucher slot B) |
| **C** Platform shipping | `shopId=null, kind=SHIPPING` | 1 per checkout |

Ví dụ cart 2 shop → tối đa 4 voucher (1A + 2B + 1C).

### 4.2 Apply order (deterministic)

1. **Flash sale price** is already `OrderItem.price` (Phase 9 base — không can thiệp)
2. **Shop voucher (slot B)**: trừ trực tiếp `Order.subTotal` của shop đó
3. **Platform voucher (slot A)**: tính trên `sum(orders.subTotal − shopDiscount)`, pro-rata phân bổ về `Order.discount`
4. **Shipping voucher (slot C)**: trừ trực tiếp `sum(orders.shippingFee)`, pro-rata về `Order.shippingFee` đã giảm

### 4.3 Pro-rata: largest-remainder method (Hamilton)

```ts
function distribute(total: Decimal, weights: Decimal[]): Decimal[] {
  const sum = weights.reduce((a, b) => a.plus(b), new Decimal(0));
  const exact = weights.map(w => total.mul(w).div(sum));      // float-like exact
  const floored = exact.map(e => e.floor());                   // round down to đồng
  const remainder = total.minus(floored.reduce((a, b) => a.plus(b), new Decimal(0)));
  // distribute remainder to entries with largest fractional part
  const fracs = exact.map((e, i) => ({ i, frac: e.minus(floored[i]) }))
                     .sort((a, b) => b.frac.cmp(a.frac));
  for (let k = 0; k < remainder.toNumber(); k++) floored[fracs[k].i] = floored[fracs[k].i].plus(1);
  return floored;
}
```

Verified: tổng `floored` = `total` chính xác (smoke 09).

### 4.4 Eligibility per voucher

```
1. coupon.isActive = true AND coupon.deleted = 0
2. coupon.campaign.isActive = true AND NOW() BETWEEN campaign.startDate AND endDate
3. coupon.usageLimit = 0 OR coupon.usageCount < coupon.usageLimit
4. EXISTS wallet entry WHERE userId AND couponId AND usedAt IS NULL AND expiresAt > NOW()
   (nếu nhập code lần đầu → auto-claim, INSERT wallet trước khi check)
5. Subtotal scope ≥ coupon.minOrderValue
   - Platform: subtotal = sum(orders.subTotal)
   - Shop: subtotal = shop X's subTotal
   - Shipping: subtotal = sum(orders.subTotal) (Shopee tính trên giá hàng)
6. Compute amount:
   - DISCOUNT PERCENTAGE: min(subtotal * value / 100, maxDiscount ?? Infinity)
   - DISCOUNT FIXED:      min(value, subtotal)
   - SHIPPING:            min(value, sum(orders.shippingFee))
```

### 4.5 `DiscountCalculator` (pure function)

```ts
interface ApplyInput {
  orders: { shopId: string; subTotal: Decimal; shippingFee: Decimal }[];
  platformCoupon?: Coupon;
  shopCoupons?: Map<string, Coupon>;
  shippingCoupon?: Coupon;
}

interface ApplyOutput {
  perOrder: { shopId: string; discount: Decimal; shippingFee: Decimal }[];
  breakdown: { platform: Decimal; shop: Map<string, Decimal>; shipping: Decimal };
  totalDiscount: Decimal;
  finalAmount: Decimal;
  warnings: string[];
  blocking: string[];
}
```

Pure — no DB/no side effects. Khả thi unit test thuần.

### 4.6 Atomic consume (in checkout transaction)

```sql
-- For each voucher (1 platform + N shop + 1 shipping):

-- (1) Atomic conditional UPDATE on coupon
UPDATE marketing.coupons
SET usage_count = usage_count + 1, version = version + 1
WHERE id = $couponId
  AND (usage_limit = 0 OR usage_count < usage_limit)
  AND version = $expectedVersion
  AND is_active = true AND deleted = 0
RETURNING usage_count;
-- 0 rows → throw VoucherExhausted → rollback transaction
-- Retry: re-fetch version + recompute eligibility, retry up to 3 times

-- (2) Mark wallet used
UPDATE marketing.voucher_wallets
SET used_at = NOW(), order_group_id = $groupId
WHERE user_id = $userId AND coupon_id = $couponId AND used_at IS NULL
RETURNING id;
-- 0 rows → throw VoucherAlreadyUsed → rollback

-- (3) INSERT PaymentDiscount × {1 platform + N shop + 1 shipping}

-- (4) Distribute discount to Order rows:
-- Order.discount += platformDiscount[orderIdx] + shopDiscount[orderShopId]
-- Order.shippingFee -= shippingDiscount[orderIdx]
```

**Why optimistic version vs row lock**: high-throughput flash voucher → row lock serializes toàn bộ checkout. Optimistic + retry-3 đủ; benchmark trong smoke 05.

### 4.7 Refund handling

`RefundService.refund(paymentId)`:

```typescript
// Trong tx refund:
for (const pd of paymentDiscounts) {
  await tx.coupon.update({
    where: { id: pd.couponId },
    data: { usageCount: { decrement: 1 } },
  });
  await tx.voucherWallet.update({
    where: { userId_couponId: { userId: order.userId, couponId: pd.couponId } },
    data: { usedAt: null, orderGroupId: null },
  });
}
```

**Edge cases**:
- Coupon hết hạn lúc refund → vẫn `decrement usageCount`. Wallet entry vẫn release, nhưng user không thể claim lại vì `expiresAt < NOW()`. Acceptable trade-off.
- Partial refund (chỉ 1/N order trong group) → MVP **không** release voucher (voucher tính trên cả group). Documented limitation; full refund mới release.

---

## 5. API Endpoints

### 5.1 Buyer (USER role)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/vouchers` | optional | Voucher Hub — cursor pagination, filter `kind`, `shopId` |
| GET | `/vouchers/:code` | optional | Public detail (preview discount, min order, expiry) |
| POST | `/vouchers/claim` | USER | Body `{ code }` → INSERT wallet (409 if exists or `perUserLimit` exhausted) |
| GET | `/vouchers/my` | USER | List ví, filter `status=usable\|used\|expired` |
| GET | `/shops/:shopId/vouchers` | optional | List shop's active vouchers |
| POST | `/checkout/preview-discount` | USER | Body `{ couponCodes[] }` → server đọc active cart + tính `DiscountCalculator` output. **Không consume.** Idempotent. |

### 5.2 Checkout integration

`POST /checkout` body extend:

```ts
{
  shippingAddress: ShippingAddressDto;
  couponCodes?: string[];   // NEW: ≤ 3 + N shop codes
}
```

Existing `couponCode?: string` field giữ cho 1 release (deprecation cycle).

### 5.3 Seller (SELLER role + ownership guard)

| Method | Path | Purpose |
|---|---|---|
| POST | `/dashboard/vouchers` | Body `{ campaignName?, code, type, discountValue, minOrderValue?, maxDiscount?, usageLimit, perUserLimit, startDate, endDate }`. Auto-set `shopId = ownedShop`, `kind = DISCOUNT`. |
| GET | `/dashboard/vouchers` | List own shop vouchers + status filter |
| PATCH | `/dashboard/vouchers/:id` | Edit non-critical: `endDate` (extend only), `usageLimit` (increase only), `isActive`. Refuse if `usageCount > 0` and edit changes economics. |
| DELETE | `/dashboard/vouchers/:id` | Soft-delete → `isActive=false`. Wallets giữ nguyên (user thấy "Đã hết hạn"). |
| GET | `/dashboard/vouchers/:id/stats` | Usage: claimed count, used count, total discount value |

### 5.4 Admin (ADMIN role)

| Method | Path | Purpose |
|---|---|---|
| POST | `/admin/vouchers` | Tạo platform/shipping voucher (`shopId=null`, `kind` chọn được) |
| GET | `/admin/vouchers` | List all + filter `kind, shopId, isActive, campaignId` |
| PATCH | `/admin/vouchers/:id` | Edit (same restrictions as seller) |
| DELETE | `/admin/vouchers/:id` | Soft-delete |
| GET | `/admin/vouchers/:id/audit` | Full audit: usage per user, PaymentDiscount entries |

---

## 6. Frontend Pages

| Route | Page | Components chính |
|---|---|---|
| `/vouchers` | **Voucher Hub** — banner top + tabs (Platform / Shipping / By Category) + grid với button "Lưu" | `VoucherCard`, `VoucherHubFilter`, `VoucherClaimButton` |
| `/vouchers/my` | **My Vouchers** — tabs Có thể dùng / Đã dùng / Hết hạn | `MyVouchersList` reuse `VoucherCard` |
| `/shops/:slug/vouchers` | Section trên shop page (embed) | reuse `VoucherCard` |
| `/checkout` (extend) | **VoucherSelector** modal: 3 slot pickers + manual code input + realtime `POST /checkout/preview-discount` (debounce 300ms) | `VoucherSelector`, `VoucherSlotPicker` |
| `/dashboard/vouchers` | Seller CRUD: list + create/edit form modal + stats card | `SellerVoucherForm`, `SellerVoucherList`, `SellerVoucherStats` |
| `/dashboard/admin/vouchers` | Admin CRUD (extra `kind` toggle for DISCOUNT vs SHIPPING) | `AdminVoucherForm`, `AdminVoucherList` |

**Reusable**: `VoucherCard` consumed across 4 routes.

**Shop page integration**: Phase 4 đã có shop CRUD. Verify shop page (`/shops/:slug`) đã tồn tại — nếu chưa, scope của Phase 12 chỉ embed voucher section vào page tương lai HOẶC tạo minimal shop page = Phase 12 small addition.

---

## 7. Migration Plan

Single migration `20260524_phase12_vouchers`:

```sql
-- Step 1: Coupon extend
ALTER TABLE marketing.coupons
  ADD COLUMN shop_id UUID,
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'DISCOUNT',
  ADD COLUMN per_user_limit INT NOT NULL DEFAULT 1,
  ADD COLUMN version INT NOT NULL DEFAULT 0,
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN deleted INT NOT NULL DEFAULT 0,
  ADD CONSTRAINT fk_coupon_shop FOREIGN KEY (shop_id) REFERENCES catalog.shops(id) ON DELETE CASCADE;

-- Step 2: kind enum
CREATE TYPE marketing."CouponKind" AS ENUM ('DISCOUNT', 'SHIPPING');
ALTER TABLE marketing.coupons
  ALTER COLUMN kind TYPE marketing."CouponKind" USING kind::marketing."CouponKind";

ALTER TABLE marketing.coupons
  ADD CONSTRAINT chk_shipping_no_shop CHECK (NOT (kind = 'SHIPPING' AND shop_id IS NOT NULL));

-- Step 3: indexes
CREATE INDEX idx_coupons_shop_kind ON marketing.coupons(shop_id, kind) WHERE shop_id IS NOT NULL;
CREATE INDEX idx_coupons_platform_kind ON marketing.coupons(kind, campaign_id) WHERE shop_id IS NULL;

-- Step 4: voucher_wallets
CREATE TABLE marketing.voucher_wallets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id UUID NOT NULL REFERENCES iam.users(id) ON DELETE CASCADE,
  coupon_id UUID NOT NULL REFERENCES marketing.coupons(id) ON DELETE CASCADE,
  claimed_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
  used_at TIMESTAMP(3),
  order_group_id UUID,
  expires_at TIMESTAMP(3) NOT NULL,
  UNIQUE (user_id, coupon_id)
);
CREATE INDEX idx_wallet_user_usable ON marketing.voucher_wallets(user_id, used_at, expires_at);

-- Step 5: payment_discounts
CREATE TABLE marketing.payment_discounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
  group_id UUID NOT NULL,
  coupon_id UUID NOT NULL REFERENCES marketing.coupons(id),
  coupon_code TEXT NOT NULL,
  coupon_kind marketing."CouponKind" NOT NULL,
  shop_id UUID,
  discount_amount DECIMAL(19, 4) NOT NULL CHECK (discount_amount >= 0),
  created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payment_discounts_group ON marketing.payment_discounts(group_id);
CREATE INDEX idx_payment_discounts_coupon ON marketing.payment_discounts(coupon_id);

-- Step 6: permissions seed → diff-sync runtime (no SQL needed)
```

**Backward compat**: existing Coupon rows default `kind=DISCOUNT, shopId=null, perUserLimit=1, isActive=true, deleted=0` → effectively platform discount voucher, no break.

---

## 8. Testing

Per project rule `feedback_no_jest.md` — KHÔNG jest, verify qua `tsc` + smoke scripts.

### 8.1 Backend smoke scripts (`backend/scripts/phase12-smoke/`)

| # | Script | Verifies |
|---|---|---|
| 01 | `seed-vouchers.ts` | Seed 5 platform discount + 5 shop discount + 2 shipping voucher; idempotent |
| 02 | `claim-voucher.ts` | POST `/vouchers/claim` → wallet row; duplicate → 409; expired → 410 |
| 03 | `preview-discount.ts` | POST `/checkout/preview-discount` 3-slot stack → breakdown đúng |
| 04 | `checkout-with-voucher.ts` | Full checkout → `Coupon.usageCount += 1`, wallet `usedAt` set, `PaymentDiscount × N`, `Order.discount` + `Order.shippingFee` phân bổ đúng |
| 05 | `concurrency-flash-voucher.ts` | 50 user parallel grab 10-mã voucher → đúng 10 user wins, 40 nhận `VoucherExhausted` |
| 06 | `expiry-check.ts` | Voucher expired → `/vouchers/claim` 410, `/checkout/preview-discount` reject |
| 07 | `refund-release.ts` | Refund order → `Coupon.usageCount -= 1`, wallet `usedAt = NULL` |
| 08 | `stacking-edge.ts` | Stack platform + shop A + shop B + shipping → 3+ slot, min order tính đúng scope per slot |
| 09 | `pro-rata-rounding.ts` | Discount 33.333% split 3 shop → `sum(perOrder.discount) === totalDiscount` chính xác đồng cuối |
| 10 | `seller-scope-guard.ts` | SELLER `/dashboard/vouchers` auto-set `shopId=ownedShop` + reject body `kind=SHIPPING` (DTO whitelist). ADMIN `/admin/vouchers` create với `shopId=null` OK; với `kind=SHIPPING, shopId=X` → DB CHECK constraint reject |

### 8.2 Frontend manual E2E (7 scenarios)

1. Browse `/vouchers` → "Lưu" → `/vouchers/my` thấy entry
2. Add cart → `/checkout` → `VoucherSelector` → pick 3 slot → preview realtime đúng
3. Submit checkout → order created với discount đúng + wallet `usedAt` set
4. Voucher expired → `/vouchers/my` "Hết hạn" tab disabled, không pick được ở selector
5. SELLER `/dashboard/vouchers` → create shop voucher → buyer thấy ở `/shops/:slug`
6. ADMIN refund order → `/vouchers/my` voucher quay về "Có thể dùng", usedAt = null
7. Min order không đủ → `VoucherSelector` blocking message + disable thanh toán

---

## 9. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Pro-rata rounding lệch (tổng != sum) | Largest-remainder method; smoke 09 verify |
| Race: 2 user grab voucher cuối → cả 2 win | Optimistic version + conditional `UPDATE WHERE usage_count < usage_limit RETURNING`; smoke 05 verify |
| User claim 1 voucher, refund, claim lại → unique constraint block | Refund SET `used_at = NULL` (no DELETE); wallet entry reused. Documented |
| Discount distribution sai gây audit dispute | `PaymentDiscount` snapshot lưu full breakdown — replay được |
| Flash voucher campaign viral (100k user grab cùng lúc) | Phase 12 dùng DB optimistic lock (đủ cho <1000 RPS). Nếu cần > thì Phase post-launch warm Redis như flash sale |
| Shipping voucher tạo nhầm với `shopId` | DB CHECK constraint reject (Step 2 migration) |
| Partial refund (1/N order in group) → voucher release ngược | MVP **không** release; documented limitation. Full refund mới release |
| Coupon edit thay đổi value sau khi đã có usage | `PATCH` reject if `usageCount > 0` and edit changes economics (only `endDate` extend, `usageLimit` increase, `isActive` allowed) |

---

## 10. Effort Estimate

| Sub-area | Effort |
|---|---|
| Schema migration + Prisma model + types | 0.5 ngày |
| `VoucherService` (claim, list, my, validate) | 1.5 ngày |
| `DiscountCalculator` pure logic + pro-rata | 1 ngày |
| `CheckoutService` integration (atomic consume + PaymentDiscount) | 1 ngày |
| `RefundService` voucher release hook | 0.5 ngày |
| Seller `/dashboard/vouchers` CRUD (BE + FE) | 1.5 ngày |
| Admin `/dashboard/admin/vouchers` CRUD (BE + FE) | 1 ngày |
| Buyer pages: `/vouchers`, `/vouchers/my`, `/shops/:slug/vouchers` | 1.5 ngày |
| `/checkout` VoucherSelector + preview-discount endpoint | 1 ngày |
| Smoke scripts × 10 | 1 ngày |
| Manual E2E + buffer | 0.5 ngày |
| **Total** | **~11 ngày** |

---

## 11. ADRs Created

| # | Topic | Decision |
|---|---|---|
| 19 | Coupon schema scoping | Single `Coupon` model + `shopId?` + `kind` enum (Approach A) vs polymorphism vs JSONB Policy |
| 20 | Voucher consume concurrency | Optimistic version + conditional UPDATE vs row lock vs Redis warm |
| 21 | Discount distribution | Pro-rata via largest-remainder (Hamilton) vs proportional float |
| 22 | Voucher release on refund | SET `used_at = NULL` (reuse wallet entry) vs DELETE wallet |
| 23 | Stacking apply order | Shop discount trừ trực tiếp Order.subTotal → Platform discount tính trên `sum(subTotal − shopDiscount)` rồi pro-rata về Order.discount → Shipping discount trừ trực tiếp `sum(shippingFee)` rồi pro-rata về Order.shippingFee. Min-order threshold của shipping voucher check trên item subtotal (không phải ship fee). |

---

## 12. Open Questions / Future

- **`perUserLimit > 1`**: schema giữ field, logic enforce `= 1`. Khi bật, đổi unique constraint thành (userId, couponId, claimIndex) hoặc add `usedCount` field.
- **Shop voucher cross-shop campaign**: Coupon hiện tại 1 shop. Nếu cần "1 campaign 10 voucher across 10 shops" → tạo 10 Coupon rows cùng campaignId. OK với schema.
- **Voucher targeting** (first-order, tier-locked, abandoned-cart): defer Phase post-launch. Schema sẽ thêm bảng `CouponEligibilityRule` riêng để không pollute Coupon.
- **Cashback / Shopee Coin reward**: out-of-scope, sẽ là 1 phase riêng (cần wallet/account ledger).
- **Targeted shop-voucher (chỉ áp dụng cho 1 category cụ thể trong shop)**: chưa cần — hiện shop voucher áp dụng toàn shop subtotal.
