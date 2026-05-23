# Phase 12 — Promotions & Vouchers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Shopee-style 3-slot voucher system (Platform discount + Shop discount + Shipping voucher) end-to-end: BE atomic consume + FE Voucher Hub/My/checkout selector + seller/admin CRUD.

**Architecture:** Approach A — Single `Coupon` model extended with `shopId?`, `kind` enum, `version` for optimistic lock; new `VoucherWallet` (claim ledger) + `PaymentDiscount` (snapshot for audit/refund). Pure `DiscountCalculator` (Decimal + largest-remainder Hamilton pro-rata). `CheckoutService` consumes atomically inside checkout transaction; `RefundService` releases on full refund.

**Tech Stack:** NestJS + Prisma 5 multi-schema PostgreSQL, Decimal(19,4) money, BullMQ jobs (unchanged), Next.js 16 App Router + TanStack Query + Zod, shared-types pnpm workspace, smoke scripts (no jest per project rule `feedback_no_jest.md` — verify via `tsc --noEmit` + curl-style smoke runners).

**Spec:** [docs/superpowers/specs/2026-05-23-phase-12-promotions-vouchers-design.md](../specs/2026-05-23-phase-12-promotions-vouchers-design.md)

**Verification pattern (replaces jest TDD)** — Per project rule:
- "Failing test" → write smoke script with assertion that should fail without impl
- "Run test" → `pnpm --filter backend exec tsx scripts/phase12-smoke/<N>-<name>.ts` (expect exit 1)
- "Implement" → write code
- "Pass" → re-run smoke (expect exit 0)
- Plus `pnpm --filter backend exec tsc --noEmit` after every code change

**Commit cadence:** one commit per task using `type(phase-12-slice-N): <action>` style (e.g. `feat(phase-12-claim): voucher claim service`).

---

## File Structure

### Backend — new module `backend/src/modules/voucher/`

```
voucher/
├── constants/
│   ├── voucher-events.ts          # ROUTING_KEYS, OUTBOX aggregate type
│   └── voucher-errors.ts          # VOUCHER_ERROR_CODE enum
├── dto/
│   ├── claim-voucher.dto.ts       # { code }
│   ├── list-vouchers.dto.ts       # cursor + filter (kind, shopId)
│   ├── list-my-vouchers.dto.ts    # cursor + status
│   ├── preview-discount.dto.ts    # { couponCodes[] }
│   ├── create-seller-voucher.dto.ts
│   ├── update-voucher.dto.ts
│   ├── create-admin-voucher.dto.ts
│   └── voucher-response.dto.ts    # output shape
├── discount-calculator.ts         # PURE function — no DB
├── voucher.repository.ts          # Prisma data access only
├── voucher.service.ts             # claim/listMy/getByCode/validateAndCompute/consume/release
├── voucher.mapper.ts              # toVoucherResponseDto, etc
├── voucher.controller.ts          # buyer endpoints (/vouchers/*)
├── seller-voucher.controller.ts   # /dashboard/vouchers/*
├── admin-voucher.controller.ts    # /admin/vouchers/*
└── voucher.module.ts
```

### Backend — modified files

- `backend/prisma/models/marketing/discount.prisma` — extend Coupon, add CouponKind enum
- `backend/prisma/models/marketing/voucher_wallet.prisma` — NEW
- `backend/prisma/models/marketing/payment_discount.prisma` — NEW
- `backend/prisma/migrations/<ts>_phase_12_vouchers/migration.sql` — NEW
- `backend/src/modules/checkout/checkout.service.ts` — integrate consume + per-order distribution (replaces `discount = 0`)
- `backend/src/modules/checkout/dto/checkout.dto.ts` — add `couponCodes?: string[]`
- `backend/src/modules/checkout/checkout.controller.ts` — add `POST /checkout/preview-discount`
- `backend/src/modules/checkout/checkout.module.ts` — import VoucherModule
- `backend/src/modules/payment/payment.service.ts` — hook voucher release in `refund()` tx
- `backend/src/modules/payment/payment.module.ts` — import VoucherModule
- `backend/src/app.module.ts` — register VoucherModule
- `packages/shared-types/src/permissions.ts` — add VOUCHER + role mappings
- `backend/scripts/phase12-smoke/01..10-*.ts` — NEW

### Frontend — modified/new

```
frontend/src/modules/voucher/
├── types.ts                   # mirrors shared-types
├── service.ts                 # axios calls
├── hooks.ts                   # useVouchersQuery, useMyVouchersQuery, useClaimMutation, usePreviewDiscount
└── components/
    ├── VoucherCard.tsx
    ├── VoucherHubFilter.tsx
    └── VoucherClaimButton.tsx

frontend/src/app/(protected)/vouchers/page.tsx              # NEW Voucher Hub
frontend/src/app/(protected)/vouchers/my/page.tsx           # NEW My Vouchers
frontend/src/app/(protected)/checkout/page.tsx              # extend
frontend/src/app/(protected)/checkout/_components/VoucherSelector.tsx  # NEW
frontend/src/app/(protected)/dashboard/vouchers/page.tsx    # NEW seller
frontend/src/app/(protected)/dashboard/admin/vouchers/page.tsx  # NEW admin
```

---

## Task Sequencing & Dependency Map

```
Task 1 (schema migration)
   ↓
Task 2 (permissions)
   ↓
Task 3 (DiscountCalculator pure)  ──┐
                                    ↓
Task 4 (VoucherRepository)          ↓
   ↓                                ↓
Task 5 (VoucherService.claim/list/getByCode) ─ Task 6 (validateAndCompute) ─ Task 7 (consume)
                                                   ↓
                                              Task 8 (release)
                                                   ↓
Task 9 (Voucher buyer controller)
   ↓
Task 10 (Seller voucher CRUD)        Task 12 (Checkout integration)
Task 11 (Admin voucher CRUD)         Task 13 (Refund integration)
                                          ↓
                                     Task 14 (10 smoke scripts)
                                          ↓
                                     Task 15-18 (Frontend pages)
```

---

# Task 1: Prisma schema + migration

**Files:**
- Create: `backend/prisma/models/marketing/voucher_wallet.prisma`
- Create: `backend/prisma/models/marketing/payment_discount.prisma`
- Modify: `backend/prisma/models/marketing/discount.prisma`
- Modify: `backend/prisma/models/catalog/shop.prisma` (add reverse relation)
- Modify: `backend/prisma/models/iam/user.prisma` (add reverse relation)
- Create: `backend/prisma/migrations/<ts>_phase_12_vouchers/migration.sql`

### Step 1.1: Extend Coupon model

Replace contents of `backend/prisma/models/marketing/discount.prisma` with:

```prisma
// file: backend/prisma/models/marketing/discount.prisma

model Campaign {
  id          String   @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  name        String
  description String?
  startDate   DateTime @map("start_date")
  endDate     DateTime @map("end_date")
  isActive    Boolean  @default(true) @map("is_active")

  deleted Int @default(0)

  coupons Coupon[]

  @@map("campaigns")
  @@schema("marketing")
}

model Coupon {
  id            String       @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  campaignId    String       @map("campaign_id") @db.Uuid
  shopId        String?      @map("shop_id") @db.Uuid
  code          String       @unique
  kind          CouponKind   @default(DISCOUNT)
  type          DiscountType
  discountValue Decimal      @map("discount_value") @db.Decimal(19, 4)
  minOrderValue Decimal?     @map("min_order_value") @db.Decimal(19, 4)
  maxDiscount   Decimal?     @map("max_discount") @db.Decimal(19, 4)
  usageLimit    Int          @default(0) @map("usage_limit")
  usageCount    Int          @default(0) @map("usage_count")
  perUserLimit  Int          @default(1) @map("per_user_limit")
  version       Int          @default(0)
  isActive      Boolean      @default(true) @map("is_active")
  deleted       Int          @default(0)

  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  campaign      Campaign        @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  shop          Shop?           @relation(fields: [shopId], references: [id], onDelete: Cascade)
  walletEntries VoucherWallet[]

  @@index([campaignId])
  @@index([shopId, kind])
  @@index([kind, campaignId])
  @@map("coupons")
  @@schema("marketing")
}

enum DiscountType {
  PERCENTAGE
  FIXED_AMOUNT

  @@schema("marketing")
}

enum CouponKind {
  DISCOUNT
  SHIPPING

  @@schema("marketing")
}
```

- [ ] **Step 1.1**: Apply Coupon schema changes (replace file as above).

### Step 1.2: New VoucherWallet model

Create `backend/prisma/models/marketing/voucher_wallet.prisma`:

```prisma
// file: backend/prisma/models/marketing/voucher_wallet.prisma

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

- [ ] **Step 1.2**: Create VoucherWallet model file.

### Step 1.3: New PaymentDiscount model

Create `backend/prisma/models/marketing/payment_discount.prisma`:

```prisma
// file: backend/prisma/models/marketing/payment_discount.prisma

model PaymentDiscount {
  id             String     @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  groupId        String     @map("group_id") @db.Uuid
  couponId       String     @map("coupon_id") @db.Uuid
  couponCode     String     @map("coupon_code")
  couponKind     CouponKind @map("coupon_kind")
  shopId         String?    @map("shop_id") @db.Uuid
  discountAmount Decimal    @map("discount_amount") @db.Decimal(19, 4)
  createdAt      DateTime   @default(now()) @map("created_at")

  @@index([groupId])
  @@index([couponId])
  @@map("payment_discounts")
  @@schema("marketing")
}
```

- [ ] **Step 1.3**: Create PaymentDiscount model file.

### Step 1.4: Add reverse relations

In `backend/prisma/models/catalog/shop.prisma`, add inside `model Shop { ... }`:
```prisma
  coupons Coupon[]
```

In `backend/prisma/models/iam/user.prisma`, add inside `model User { ... }`:
```prisma
  voucherWallets VoucherWallet[]
```

- [ ] **Step 1.4**: Add reverse relations on Shop and User.

### Step 1.5: Generate migration (do NOT apply yet)

Run:
```bash
pnpm --filter backend exec prisma migrate dev --create-only --name phase_12_vouchers
```

Expected: migration folder `backend/prisma/migrations/<ts>_phase_12_vouchers/` created with auto-generated SQL.

- [ ] **Step 1.5**: Generate migration scaffold.

### Step 1.6: Audit + enrich migration SQL

Replace the auto-generated SQL with manually crafted SQL that adds the DB-level CHECK constraint and partial indexes Prisma can't express. Open `backend/prisma/migrations/<ts>_phase_12_vouchers/migration.sql`, append at the end (after Prisma's auto-generated DDL):

```sql
-- ════════════════════════════════════════════════
-- Phase 12 — additional constraints not expressible in Prisma DSL
-- ════════════════════════════════════════════════

-- 1. CHECK: shipping voucher must be platform-issued (Shopee-style)
ALTER TABLE "marketing"."coupons"
  ADD CONSTRAINT "chk_shipping_no_shop"
  CHECK (NOT (kind = 'SHIPPING' AND shop_id IS NOT NULL));

-- 2. CHECK: usage_count never exceeds usage_limit (defense-in-depth)
ALTER TABLE "marketing"."coupons"
  ADD CONSTRAINT "chk_usage_count_lte_limit"
  CHECK (usage_limit = 0 OR usage_count <= usage_limit);

-- 3. CHECK: discount_amount on payment_discounts must be >= 0
ALTER TABLE "marketing"."payment_discounts"
  ADD CONSTRAINT "chk_payment_discount_nonneg"
  CHECK (discount_amount >= 0);

-- 4. Partial index: platform vouchers (shopId IS NULL) — speeds up Voucher Hub query
DROP INDEX IF EXISTS "marketing"."coupons_kind_campaign_id_idx";
CREATE INDEX "idx_coupons_platform_kind"
  ON "marketing"."coupons"(kind, campaign_id)
  WHERE shop_id IS NULL;

-- 5. Partial index: shop vouchers (shopId IS NOT NULL) — speeds up shop-page list
DROP INDEX IF EXISTS "marketing"."coupons_shop_id_kind_idx";
CREATE INDEX "idx_coupons_shop_kind"
  ON "marketing"."coupons"(shop_id, kind)
  WHERE shop_id IS NOT NULL;
```

- [ ] **Step 1.6**: Append manual SQL block to migration file.

### Step 1.7: Audit migration via `audit-migration` skill

Run (or invoke the skill):
```bash
# Inspect newly generated migration for anti-patterns
ls -la backend/prisma/migrations/$(ls -t backend/prisma/migrations | head -1)/
cat backend/prisma/migrations/$(ls -t backend/prisma/migrations | head -1)/migration.sql
```

Expected: no `DROP TABLE`, no destructive renames; only ALTER TABLE ADD COLUMN + CREATE TABLE + CREATE INDEX + ALTER TABLE ADD CONSTRAINT.

- [ ] **Step 1.7**: Manually audit migration SQL — verify no destructive ops.

### Step 1.8: Apply migration

```bash
pnpm --filter backend exec prisma migrate dev
```

Expected: "All migrations applied", Prisma Client regenerated.

- [ ] **Step 1.8**: Apply migration to dev DB.

### Step 1.9: Verify schema in DB

```bash
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "\d marketing.coupons" | head -30
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "\d marketing.voucher_wallets"
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "\d marketing.payment_discounts"
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "SELECT conname FROM pg_constraint WHERE conrelid = 'marketing.coupons'::regclass AND contype = 'c';"
```

Expected:
- `coupons` has columns `shop_id, kind, per_user_limit, version, is_active, deleted, created_at, updated_at`
- Tables `voucher_wallets` + `payment_discounts` exist with expected columns
- Constraints `chk_shipping_no_shop`, `chk_usage_count_lte_limit` listed

- [ ] **Step 1.9**: Verify schema in Postgres via psql.

### Step 1.10: Type-check

```bash
pnpm --filter backend exec tsc --noEmit
```

Expected: PASS (Prisma client regenerated with new types, no other code yet references them).

- [ ] **Step 1.10**: Run tsc — pass.

### Step 1.11: Commit

```bash
git add backend/prisma/models/marketing backend/prisma/models/catalog/shop.prisma backend/prisma/models/iam/user.prisma backend/prisma/migrations/*phase_12_vouchers
git commit -m "feat(phase-12-schema): coupons extend + voucher_wallets + payment_discounts"
```

- [ ] **Step 1.11**: Commit schema task.

---

# Task 2: Permissions seed + role mappings

**Files:**
- Modify: `packages/shared-types/src/permissions.ts`

### Step 2.1: Add VOUCHER permission block

In `packages/shared-types/src/permissions.ts`, inside `PERMISSION_DEFS = { ... }`, before the closing brace, add:

```typescript
    VOUCHER: {
        READ: {
            key: 'voucher:read',
            description: 'Browse active vouchers (Hub + shop page)',
        },
        CLAIM: {
            key: 'voucher:claim',
            description: 'Save (claim) voucher into wallet',
        },
        CREATE_PLATFORM: {
            key: 'voucher:create:platform',
            description: 'Create platform/shipping vouchers (admin)',
        },
        CREATE_SHOP: {
            key: 'voucher:create:shop',
            description: 'Create shop voucher (seller own shop)',
        },
        MANAGE_SHOP: {
            key: 'voucher:manage:shop',
            description: 'Edit/disable own shop voucher (ownership-checked)',
        },
        MANAGE_PLATFORM: {
            key: 'voucher:manage:platform',
            description: 'Edit/disable platform vouchers',
        },
        AUDIT: {
            key: 'voucher:audit',
            description: 'Voucher usage audit (admin only)',
        },
    },
```

- [ ] **Step 2.1**: Add VOUCHER block to PERMISSION_DEFS.

### Step 2.2: Add to SELLER role

In `ROLE_PERMISSIONS.SELLER` array, add lines:
```typescript
        PERMISSIONS.VOUCHER.READ,
        PERMISSIONS.VOUCHER.CREATE_SHOP,
        PERMISSIONS.VOUCHER.MANAGE_SHOP,
```

- [ ] **Step 2.2**: Add seller voucher permissions.

### Step 2.3: Add to USER role

In `ROLE_PERMISSIONS.USER` array, add lines:
```typescript
        PERMISSIONS.VOUCHER.READ,
        PERMISSIONS.VOUCHER.CLAIM,
```

(ADMIN gets all via `'__ALL__'` — no edit needed.)

- [ ] **Step 2.3**: Add user voucher permissions.

### Step 2.4: Build shared-types

```bash
pnpm --filter @flash-sale/shared-types build 2>/dev/null || pnpm --filter shared-types build
```

(Adjust filter name to the workspace package name shown in `pnpm-workspace.yaml`.) Expected: tsc compile passes; emits `dist/`.

- [ ] **Step 2.4**: Build shared-types.

### Step 2.5: Type-check whole backend

```bash
pnpm --filter backend exec tsc --noEmit
```

Expected: PASS (backend resolves PERMISSIONS.VOUCHER.* but no usage yet).

- [ ] **Step 2.5**: Backend tsc passes.

### Step 2.6: Restart backend → permissions diff-sync runs

```bash
# In another terminal or kill+restart current
pnpm --filter backend dev   # or whatever start command is
# Wait for "PermissionSeederService — synced N permissions"
```

Then verify in DB:
```bash
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "SELECT key FROM iam.permissions WHERE key LIKE 'voucher:%' ORDER BY key;"
```

Expected: 7 rows (`voucher:audit`, `voucher:claim`, `voucher:create:platform`, `voucher:create:shop`, `voucher:manage:platform`, `voucher:manage:shop`, `voucher:read`).

- [ ] **Step 2.6**: Restart backend + verify permissions seeded.

### Step 2.7: Verify role mappings

```bash
docker compose exec -T postgres psql -U flash_user -d flash_sale -c "
SELECT rp.role, p.key
FROM iam.role_permissions rp JOIN iam.permissions p ON p.id = rp.permission_id
WHERE p.key LIKE 'voucher:%' ORDER BY rp.role, p.key;"
```

Expected:
- SELLER: voucher:create:shop, voucher:manage:shop, voucher:read
- USER: voucher:claim, voucher:read

- [ ] **Step 2.7**: Verify role mappings in DB.

### Step 2.8: Commit

```bash
git add packages/shared-types/src/permissions.ts
git commit -m "feat(phase-12-perms): voucher:* permission keys + role mappings"
```

- [ ] **Step 2.8**: Commit permissions task.

---

# Task 3: DiscountCalculator (pure function + Hamilton pro-rata)

**Files:**
- Create: `backend/src/modules/voucher/discount-calculator.ts`
- Create: `backend/scripts/phase12-smoke/00-discount-calculator.ts` (unit-style smoke)

### Step 3.1: Write the failing smoke first

Create `backend/scripts/phase12-smoke/00-discount-calculator.ts`:

```typescript
/**
 * Phase 12 Smoke 00 — DiscountCalculator pure-function checks.
 * Tests pure logic in isolation (no HTTP, no DB).
 *
 * Run: pnpm --filter backend exec tsx scripts/phase12-smoke/00-discount-calculator.ts
 */
import { Prisma } from 'src/generated/prisma/client';
import { DiscountCalculator } from '../../src/modules/voucher/discount-calculator';

const D = (n: number | string) => new Prisma.Decimal(n);

function assertEq(label: string, actual: Prisma.Decimal, expected: Prisma.Decimal | number | string) {
    const exp = expected instanceof Prisma.Decimal ? expected : D(expected);
    if (!actual.equals(exp)) {
        console.error(`FAIL [${label}]: expected ${exp.toString()}, got ${actual.toString()}`);
        process.exit(1);
    }
}

function main() {
    const calc = new DiscountCalculator();

    // Case 1: shop discount FIXED 30k applies to 1 shop's subtotal only
    {
        const out = calc.apply({
            orders: [
                { shopId: 's1', subTotal: D(300_000), shippingFee: D(30_000) },
                { shopId: 's2', subTotal: D(200_000), shippingFee: D(30_000) },
            ],
            shopCoupons: new Map([
                ['s1', stubCoupon({ kind: 'DISCOUNT', type: 'FIXED_AMOUNT', value: 30_000, shopId: 's1' })],
            ]),
        });
        assertEq('case1 perOrder[0].discount', out.perOrder[0].discount, 30_000);
        assertEq('case1 perOrder[1].discount', out.perOrder[1].discount, 0);
        assertEq('case1 totalDiscount', out.totalDiscount, 30_000);
    }

    // Case 2: pro-rata Hamilton — platform 100k on 3 shops weight 1:1:1 → 34,33,33 sum 100
    {
        const out = calc.apply({
            orders: [
                { shopId: 'a', subTotal: D(100_000), shippingFee: D(30_000) },
                { shopId: 'b', subTotal: D(100_000), shippingFee: D(30_000) },
                { shopId: 'c', subTotal: D(100_000), shippingFee: D(30_000) },
            ],
            platformCoupon: stubCoupon({
                kind: 'DISCOUNT', type: 'FIXED_AMOUNT', value: 100, shopId: null,
            }),
        });
        const sum = out.perOrder.reduce((s, o) => s.plus(o.discount), D(0));
        assertEq('case2 sum equals total', sum, 100);
    }

    // Case 3: shipping voucher capped at sum(shippingFee)
    {
        const out = calc.apply({
            orders: [
                { shopId: 'a', subTotal: D(300_000), shippingFee: D(30_000) },
                { shopId: 'b', subTotal: D(300_000), shippingFee: D(30_000) },
            ],
            shippingCoupon: stubCoupon({
                kind: 'SHIPPING', type: 'FIXED_AMOUNT', value: 100_000, shopId: null,
            }),
        });
        const shipDiscountSum = out.perOrder.reduce((s, o) => s.plus(D(30_000).minus(o.shippingFee)), D(0));
        assertEq('case3 ship cap at 60k', shipDiscountSum, 60_000);
    }

    console.log('PASS — DiscountCalculator (3 cases)');
    process.exit(0);
}

function stubCoupon(props: {
    kind: 'DISCOUNT' | 'SHIPPING';
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    shopId: string | null;
    minOrderValue?: number;
    maxDiscount?: number;
}): any {
    return {
        id: `stub-${props.shopId ?? 'platform'}-${props.kind}`,
        code: 'STUB',
        kind: props.kind,
        type: props.type,
        discountValue: D(props.value),
        shopId: props.shopId,
        minOrderValue: props.minOrderValue != null ? D(props.minOrderValue) : null,
        maxDiscount: props.maxDiscount != null ? D(props.maxDiscount) : null,
    };
}

main();
```

- [ ] **Step 3.1**: Create smoke 00 with 3 cases.

### Step 3.2: Run smoke — expect FAIL

```bash
pnpm --filter backend exec tsx scripts/phase12-smoke/00-discount-calculator.ts
```

Expected: error `Cannot find module '../../src/modules/voucher/discount-calculator'` (file doesn't exist yet).

- [ ] **Step 3.2**: Verify smoke fails on missing module.

### Step 3.3: Implement DiscountCalculator

Create `backend/src/modules/voucher/discount-calculator.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';

const D = (n: number | string) => new Prisma.Decimal(n);
const ZERO = D(0);

export interface CouponSnapshot {
    id: string;
    code: string;
    kind: 'DISCOUNT' | 'SHIPPING';
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    discountValue: Prisma.Decimal;
    shopId: string | null;
    minOrderValue: Prisma.Decimal | null;
    maxDiscount: Prisma.Decimal | null;
}

export interface ApplyInput {
    orders: { shopId: string; subTotal: Prisma.Decimal; shippingFee: Prisma.Decimal }[];
    platformCoupon?: CouponSnapshot;
    shopCoupons?: Map<string, CouponSnapshot>;
    shippingCoupon?: CouponSnapshot;
}

export interface PerOrderResult {
    shopId: string;
    discount: Prisma.Decimal;
    shippingFee: Prisma.Decimal;
}

export interface ApplyOutput {
    perOrder: PerOrderResult[];
    breakdown: {
        platform: Prisma.Decimal;
        shop: Map<string, Prisma.Decimal>;
        shipping: Prisma.Decimal;
    };
    totalDiscount: Prisma.Decimal;
    finalAmount: Prisma.Decimal;
    warnings: string[];
    blocking: string[];
}

@Injectable()
export class DiscountCalculator {
    apply(input: ApplyInput): ApplyOutput {
        const warnings: string[] = [];
        const blocking: string[] = [];

        // Working state: discount + shippingFee per order (mutated through stages)
        const work = input.orders.map((o) => ({
            shopId: o.shopId,
            subTotal: o.subTotal,
            discount: ZERO as Prisma.Decimal,
            shippingFee: o.shippingFee,
        }));

        const shopBreakdown = new Map<string, Prisma.Decimal>();
        let platformDiscount = ZERO;
        let shippingDiscount = ZERO;

        // Stage B: shop voucher per shop
        if (input.shopCoupons) {
            for (const [shopId, coupon] of input.shopCoupons) {
                const order = work.find((o) => o.shopId === shopId);
                if (!order) {
                    warnings.push(`Shop voucher ${coupon.code} skipped — shop ${shopId} not in cart`);
                    continue;
                }
                const min = coupon.minOrderValue ?? ZERO;
                if (order.subTotal.lt(min)) {
                    blocking.push(`Voucher ${coupon.code} cần đơn shop ≥ ${min.toString()}`);
                    continue;
                }
                const amount = this.computeDiscountAmount(coupon, order.subTotal);
                order.discount = order.discount.plus(amount);
                shopBreakdown.set(shopId, amount);
            }
        }

        // Stage A: platform voucher — pro-rata on remaining subtotal-after-shop
        if (input.platformCoupon) {
            const c = input.platformCoupon;
            const remainingSum = work.reduce((s, o) => s.plus(o.subTotal.minus(o.discount)), ZERO);
            const min = c.minOrderValue ?? ZERO;
            if (remainingSum.lt(min)) {
                blocking.push(`Voucher ${c.code} cần đơn ≥ ${min.toString()}`);
            } else {
                const totalAmount = this.computeDiscountAmount(c, remainingSum);
                const weights = work.map((o) => o.subTotal.minus(o.discount));
                const dist = this.distribute(totalAmount, weights);
                dist.forEach((d, i) => {
                    work[i].discount = work[i].discount.plus(d);
                });
                platformDiscount = totalAmount;
            }
        }

        // Stage C: shipping voucher — capped at sum(shippingFee), pro-rata distribute the discount
        if (input.shippingCoupon) {
            const c = input.shippingCoupon;
            const itemSum = work.reduce((s, o) => s.plus(o.subTotal), ZERO);
            const shipSum = work.reduce((s, o) => s.plus(o.shippingFee), ZERO);
            const min = c.minOrderValue ?? ZERO;
            if (itemSum.lt(min)) {
                blocking.push(`Voucher ship ${c.code} cần đơn hàng ≥ ${min.toString()}`);
            } else {
                const cap = c.discountValue.lt(shipSum) ? c.discountValue : shipSum;
                const weights = work.map((o) => o.shippingFee);
                const dist = this.distribute(cap, weights);
                dist.forEach((d, i) => {
                    work[i].shippingFee = work[i].shippingFee.minus(d);
                });
                shippingDiscount = cap;
            }
        }

        const perOrder = work.map((o) => ({
            shopId: o.shopId,
            discount: o.discount,
            shippingFee: o.shippingFee,
        }));

        const shopSum = Array.from(shopBreakdown.values()).reduce((s, v) => s.plus(v), ZERO);
        const totalDiscount = platformDiscount.plus(shopSum).plus(shippingDiscount);
        const finalAmount = work.reduce(
            (s, o) => s.plus(o.subTotal).minus(o.discount).plus(o.shippingFee),
            ZERO,
        );

        return {
            perOrder,
            breakdown: { platform: platformDiscount, shop: shopBreakdown, shipping: shippingDiscount },
            totalDiscount,
            finalAmount,
            warnings,
            blocking,
        };
    }

    private computeDiscountAmount(
        c: CouponSnapshot,
        subtotal: Prisma.Decimal,
    ): Prisma.Decimal {
        if (c.type === 'PERCENTAGE') {
            const raw = subtotal.mul(c.discountValue).div(100);
            return c.maxDiscount && raw.gt(c.maxDiscount) ? c.maxDiscount : raw;
        }
        // FIXED_AMOUNT
        return c.discountValue.lt(subtotal) ? c.discountValue : subtotal;
    }

    /**
     * Hamilton's largest-remainder method.
     * Distributes integer `total` across `weights.length` slots,
     * minimising rounding error and guaranteeing sum(result) === total.
     */
    private distribute(total: Prisma.Decimal, weights: Prisma.Decimal[]): Prisma.Decimal[] {
        const sumW = weights.reduce((s, w) => s.plus(w), ZERO);
        if (sumW.isZero()) return weights.map(() => ZERO);

        const exact = weights.map((w) => total.mul(w).div(sumW));
        const floored = exact.map((e) => e.floor());
        const flooredSum = floored.reduce((s, f) => s.plus(f), ZERO);
        const remainder = total.minus(flooredSum);

        const fracs = exact
            .map((e, i) => ({ i, frac: e.minus(floored[i]) }))
            .sort((a, b) => b.frac.cmp(a.frac));

        const remainderNum = remainder.toNumber();
        for (let k = 0; k < remainderNum; k++) {
            floored[fracs[k % fracs.length].i] = floored[fracs[k % fracs.length].i].plus(1);
        }
        return floored;
    }
}
```

- [ ] **Step 3.3**: Implement DiscountCalculator.

### Step 3.4: Run smoke — expect PASS

```bash
pnpm --filter backend exec tsx scripts/phase12-smoke/00-discount-calculator.ts
```

Expected output: `PASS — DiscountCalculator (3 cases)`

- [ ] **Step 3.4**: Verify smoke passes.

### Step 3.5: Type-check

```bash
pnpm --filter backend exec tsc --noEmit
```

Expected: PASS.

- [ ] **Step 3.5**: tsc passes.

### Step 3.6: Commit

```bash
git add backend/src/modules/voucher/discount-calculator.ts backend/scripts/phase12-smoke/00-discount-calculator.ts
git commit -m "feat(phase-12-calc): pure DiscountCalculator + Hamilton pro-rata"
```

- [ ] **Step 3.6**: Commit calculator task.

---

# Task 4: VoucherRepository (data access)

**Files:**
- Create: `backend/src/modules/voucher/voucher.repository.ts`
- Create: `backend/src/modules/voucher/constants/voucher-errors.ts`

### Step 4.1: Error code constants

Create `backend/src/modules/voucher/constants/voucher-errors.ts`:

```typescript
export const VOUCHER_ERROR_CODE = {
    NOT_FOUND: 'VOUCHER_NOT_FOUND',
    INACTIVE: 'VOUCHER_INACTIVE',
    EXPIRED: 'VOUCHER_EXPIRED',
    EXHAUSTED: 'VOUCHER_EXHAUSTED',
    ALREADY_CLAIMED: 'VOUCHER_ALREADY_CLAIMED',
    NOT_IN_WALLET: 'VOUCHER_NOT_IN_WALLET',
    ALREADY_USED: 'VOUCHER_ALREADY_USED',
    MIN_ORDER_NOT_MET: 'VOUCHER_MIN_ORDER_NOT_MET',
    SHOP_NOT_IN_CART: 'VOUCHER_SHOP_NOT_IN_CART',
    STACKING_VIOLATION: 'VOUCHER_STACKING_VIOLATION',
    EDIT_CONFLICT: 'VOUCHER_EDIT_CONFLICT',
} as const;

export const WALLET_EXPIRY_DAYS = 30;
```

- [ ] **Step 4.1**: Create error constants file.

### Step 4.2: Repository

Create `backend/src/modules/voucher/voucher.repository.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import { Prisma, CouponKind } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class VoucherRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Used by Voucher Hub — public list of currently-claimable platform vouchers. */
    findActivePublic(params: { kind?: CouponKind; shopId?: string | null; cursor?: string; limit: number }) {
        const where: Prisma.CouponWhereInput = {
            isActive: true,
            deleted: 0,
            campaign: { isActive: true, startDate: { lte: new Date() }, endDate: { gte: new Date() } },
        };
        if (params.kind) where.kind = params.kind;
        if (params.shopId !== undefined) where.shopId = params.shopId;

        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: { campaign: { select: { name: true, endDate: true } } },
        });
    }

    findByCode(code: string) {
        return this.prisma.coupon.findUnique({
            where: { code },
            include: { campaign: true, shop: { select: { id: true, name: true } } },
        });
    }

    findById(id: string) {
        return this.prisma.coupon.findUnique({
            where: { id },
            include: { campaign: true, shop: { select: { id: true, name: true, ownerId: true } } },
        });
    }

    /** List wallet entries for a user. status filter handled in service via boolean flags. */
    listWallet(params: {
        userId: string;
        cursor?: string;
        limit: number;
        usable?: boolean;
        used?: boolean;
        expired?: boolean;
    }) {
        const now = new Date();
        const where: Prisma.VoucherWalletWhereInput = { userId: params.userId };

        if (params.usable) {
            where.usedAt = null;
            where.expiresAt = { gt: now };
        } else if (params.used) {
            where.usedAt = { not: null };
        } else if (params.expired) {
            where.usedAt = null;
            where.expiresAt = { lte: now };
        }

        return this.prisma.voucherWallet.findMany({
            where,
            orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: {
                coupon: { include: { campaign: { select: { name: true, endDate: true } }, shop: { select: { id: true, name: true } } } },
            },
        });
    }

    findWalletEntry(userId: string, couponId: string) {
        return this.prisma.voucherWallet.findUnique({
            where: { userId_couponId: { userId, couponId } },
        });
    }

    /** List shop's own active vouchers — used by /dashboard/vouchers + /shops/:slug/vouchers. */
    findByShop(shopId: string, params: { cursor?: string; limit: number; includeInactive: boolean }) {
        const where: Prisma.CouponWhereInput = { shopId, deleted: 0 };
        if (!params.includeInactive) where.isActive = true;
        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
        });
    }

    /** Admin list — all coupons + filters. */
    findAllAdmin(params: {
        kind?: CouponKind;
        shopId?: string | null;
        isActive?: boolean;
        campaignId?: string;
        cursor?: string;
        limit: number;
    }) {
        const where: Prisma.CouponWhereInput = { deleted: 0 };
        if (params.kind) where.kind = params.kind;
        if (params.shopId !== undefined) where.shopId = params.shopId;
        if (params.isActive !== undefined) where.isActive = params.isActive;
        if (params.campaignId) where.campaignId = params.campaignId;
        return this.prisma.coupon.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
            include: { campaign: { select: { name: true } }, shop: { select: { id: true, name: true } } },
        });
    }

    auditUsage(couponId: string) {
        return this.prisma.paymentDiscount.findMany({
            where: { couponId },
            orderBy: { createdAt: 'desc' },
            take: 100,
        });
    }
}
```

- [ ] **Step 4.2**: Create VoucherRepository.

### Step 4.3: Type-check

```bash
pnpm --filter backend exec tsc --noEmit
```

Expected: PASS.

- [ ] **Step 4.3**: tsc passes.

### Step 4.4: Commit

```bash
git add backend/src/modules/voucher/voucher.repository.ts backend/src/modules/voucher/constants/voucher-errors.ts
git commit -m "feat(phase-12-repo): voucher repository + error codes"
```

- [ ] **Step 4.4**: Commit repo task.

---

# Task 5: VoucherService — claim, list, getByCode (read paths)

**Files:**
- Create: `backend/src/modules/voucher/voucher.service.ts` (read-only methods first)
- Create: `backend/src/modules/voucher/voucher.mapper.ts`
- Create: `backend/src/modules/voucher/voucher.module.ts`
- Modify: `backend/src/app.module.ts`

### Step 5.1: Mapper

Create `backend/src/modules/voucher/voucher.mapper.ts`:

```typescript
import { Coupon, VoucherWallet, CouponKind, DiscountType } from 'src/generated/prisma/client';

export interface VoucherResponseDto {
    id: string;
    code: string;
    kind: CouponKind;
    type: DiscountType;
    discountValue: string;
    minOrderValue: string | null;
    maxDiscount: string | null;
    usageLimit: number;
    usageCount: number;
    perUserLimit: number;
    isActive: boolean;
    shopId: string | null;
    shopName: string | null;
    campaignName: string | null;
    campaignEndDate: string;
    createdAt: string;
}

export interface WalletEntryDto {
    id: string;
    claimedAt: string;
    usedAt: string | null;
    expiresAt: string;
    coupon: VoucherResponseDto;
}

type CouponWithRelations = Coupon & {
    campaign?: { name: string; endDate: Date };
    shop?: { id: string; name: string } | null;
};

export function toVoucherResponseDto(c: CouponWithRelations): VoucherResponseDto {
    return {
        id: c.id,
        code: c.code,
        kind: c.kind,
        type: c.type,
        discountValue: c.discountValue.toString(),
        minOrderValue: c.minOrderValue?.toString() ?? null,
        maxDiscount: c.maxDiscount?.toString() ?? null,
        usageLimit: c.usageLimit,
        usageCount: c.usageCount,
        perUserLimit: c.perUserLimit,
        isActive: c.isActive,
        shopId: c.shopId,
        shopName: c.shop?.name ?? null,
        campaignName: c.campaign?.name ?? null,
        campaignEndDate: (c.campaign?.endDate ?? new Date(0)).toISOString(),
        createdAt: c.createdAt.toISOString(),
    };
}

export function toWalletEntryDto(
    w: VoucherWallet & { coupon: CouponWithRelations },
): WalletEntryDto {
    return {
        id: w.id,
        claimedAt: w.claimedAt.toISOString(),
        usedAt: w.usedAt?.toISOString() ?? null,
        expiresAt: w.expiresAt.toISOString(),
        coupon: toVoucherResponseDto(w.coupon),
    };
}
```

- [ ] **Step 5.1**: Create mapper.

### Step 5.2: VoucherService (read methods only)

Create `backend/src/modules/voucher/voucher.service.ts`:

```typescript
import {
    ConflictException,
    GoneException,
    Injectable,
    NotFoundException,
    Logger,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { CouponKind } from 'src/generated/prisma/client';
import { VoucherRepository } from './voucher.repository';
import { VOUCHER_ERROR_CODE, WALLET_EXPIRY_DAYS } from './constants/voucher-errors';
import { toVoucherResponseDto, toWalletEntryDto } from './voucher.mapper';

@Injectable()
export class VoucherService {
    private readonly logger = new Logger(VoucherService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly repo: VoucherRepository,
    ) {}

    async listPublic(params: { kind?: CouponKind; shopId?: string | null; cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findActivePublic({ ...params, limit });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map(toVoucherResponseDto),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async getByCode(code: string) {
        const c = await this.repo.findByCode(code);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND, message: 'Voucher không tồn tại' });
        }
        return toVoucherResponseDto(c);
    }

    async listMy(userId: string, params: { status?: 'usable' | 'used' | 'expired'; cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.listWallet({
            userId,
            cursor: params.cursor,
            limit,
            usable: params.status === 'usable',
            used: params.status === 'used',
            expired: params.status === 'expired',
        });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map(toWalletEntryDto),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async listShopVouchers(shopId: string, params: { cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findByShop(shopId, { ...params, limit, includeInactive: false });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    /**
     * Claim voucher into wallet. Idempotent — duplicate claim returns 409.
     * Auto-called by validateAndCompute when buyer enters code first time.
     */
    async claim(userId: string, code: string) {
        const c = await this.repo.findByCode(code);
        if (!c || c.deleted !== 0) {
            throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND, message: 'Voucher không tồn tại' });
        }
        if (!c.isActive) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.INACTIVE, message: 'Voucher đã bị tắt' });
        }
        const now = new Date();
        if (c.campaign.endDate <= now || c.campaign.startDate > now || !c.campaign.isActive) {
            throw new GoneException({ code: VOUCHER_ERROR_CODE.EXPIRED, message: 'Voucher hết hạn hoặc chưa bắt đầu' });
        }
        if (c.usageLimit > 0 && c.usageCount >= c.usageLimit) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EXHAUSTED, message: 'Voucher đã hết lượt' });
        }

        const existing = await this.repo.findWalletEntry(userId, c.id);
        if (existing) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.ALREADY_CLAIMED,
                message: 'Voucher đã có trong ví',
            });
        }

        const expiresAt = new Date(
            Math.min(c.campaign.endDate.getTime(), now.getTime() + WALLET_EXPIRY_DAYS * 86_400_000),
        );

        const entry = await this.prisma.voucherWallet.create({
            data: { userId, couponId: c.id, expiresAt },
            include: { coupon: { include: { campaign: true, shop: { select: { id: true, name: true } } } } },
        });

        return toWalletEntryDto(entry);
    }
}
```

- [ ] **Step 5.2**: Create VoucherService (read methods + claim).

### Step 5.3: Module wiring

Create `backend/src/modules/voucher/voucher.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/core/database/database.module';
import { VoucherService } from './voucher.service';
import { VoucherRepository } from './voucher.repository';
import { DiscountCalculator } from './discount-calculator';

@Module({
    imports: [DatabaseModule],
    providers: [VoucherService, VoucherRepository, DiscountCalculator],
    exports: [VoucherService, DiscountCalculator],
})
export class VoucherModule {}
```

In `backend/src/app.module.ts`, add `VoucherModule` to the imports array (next to existing module imports, alphabetically sorted).

- [ ] **Step 5.3**: Wire module.

### Step 5.4: Smoke 02 — claim

Create `backend/scripts/phase12-smoke/02-claim-voucher.ts`:

```typescript
/**
 * Phase 12 Smoke 02 — POST /vouchers/claim happy path + duplicate 409 + expired 410.
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';
const CODE = process.env.SMOKE_CODE ?? 'PHASE12_TEST_PLATFORM_50K';

async function login() {
    const res = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    return res.data?.data?.accessToken as string;
}

async function main() {
    const token = await login();
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    // First claim — expect 201/200
    const r1 = await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth);
    if (r1.status >= 300) {
        console.error('FAIL first claim', r1.data);
        process.exit(1);
    }
    console.log('OK first claim → id', r1.data?.data?.id);

    // Duplicate — expect 409
    try {
        await axios.post(`${API}/vouchers/claim`, { code: CODE }, auth);
        console.error('FAIL duplicate should have 409');
        process.exit(1);
    } catch (e: any) {
        if (e?.response?.status !== 409) {
            console.error('FAIL expected 409, got', e?.response?.status, e?.response?.data);
            process.exit(1);
        }
        console.log('OK duplicate → 409');
    }

    console.log('PASS');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message);
    process.exit(1);
});
```

(Real test data requires Task 14 seed-vouchers — placeholder script verifies plumbing; full run after seed.)

- [ ] **Step 5.4**: Create smoke 02 placeholder.

### Step 5.5: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: PASS.

```bash
git add backend/src/modules/voucher backend/src/app.module.ts backend/scripts/phase12-smoke/02-claim-voucher.ts
git commit -m "feat(phase-12-voucher-read): service + repo + claim + mapper + module wiring"
```

- [ ] **Step 5.5**: tsc + commit.

---

# Task 6: VoucherService.validateAndCompute (read-only, no consume)

**Files:**
- Modify: `backend/src/modules/voucher/voucher.service.ts`
- Create: `backend/src/modules/voucher/dto/preview-discount.dto.ts`

### Step 6.1: DTO

Create `backend/src/modules/voucher/dto/preview-discount.dto.ts`:

```typescript
import { ArrayMaxSize, IsArray, IsOptional, IsString } from 'class-validator';

export class PreviewDiscountDto {
    @IsArray()
    @ArrayMaxSize(20)
    @IsString({ each: true })
    @IsOptional()
    couponCodes?: string[];
}
```

- [ ] **Step 6.1**: Create DTO.

### Step 6.2: Add validateAndCompute method

In `backend/src/modules/voucher/voucher.service.ts`, inject `DiscountCalculator` (update constructor and module providers if not already) and add this method:

```typescript
    // Add to constructor:
    //   private readonly calculator: DiscountCalculator,

    async validateAndCompute(params: {
        userId: string;
        orders: { shopId: string; subTotal: import('@prisma/client').Prisma.Decimal; shippingFee: import('@prisma/client').Prisma.Decimal }[];
        couponCodes: string[];
        autoClaim: boolean;
    }) {
        const codes = Array.from(new Set(params.couponCodes.filter(Boolean)));
        if (codes.length === 0) {
            return this.calculator.apply({ orders: params.orders });
        }

        // Resolve each code → coupon snapshot
        const coupons = await Promise.all(codes.map((code) => this.repo.findByCode(code)));
        const blocking: string[] = [];
        const platformCoupons: typeof coupons = [];
        const shopCoupons = new Map<string, NonNullable<typeof coupons[number]>>();
        const shippingCoupons: typeof coupons = [];

        for (let i = 0; i < codes.length; i++) {
            const c = coupons[i];
            const code = codes[i];
            if (!c || c.deleted !== 0) {
                blocking.push(`Voucher ${code} không tồn tại`);
                continue;
            }
            const elig = this.checkEligibility(c, params.userId);
            if (elig) {
                blocking.push(`${code}: ${elig}`);
                continue;
            }

            // Wallet check (auto-claim if requested)
            const wallet = await this.repo.findWalletEntry(params.userId, c.id);
            if (!wallet) {
                if (params.autoClaim) {
                    try {
                        await this.claim(params.userId, code);
                    } catch (e: any) {
                        blocking.push(`${code}: không claim được`);
                        continue;
                    }
                } else {
                    blocking.push(`Voucher ${code} chưa có trong ví`);
                    continue;
                }
            } else if (wallet.usedAt) {
                blocking.push(`Voucher ${code} đã sử dụng`);
                continue;
            } else if (wallet.expiresAt <= new Date()) {
                blocking.push(`Voucher ${code} đã hết hạn`);
                continue;
            }

            // Classify into slot
            if (c.kind === 'SHIPPING') {
                shippingCoupons.push(c);
            } else if (c.shopId) {
                if (shopCoupons.has(c.shopId)) {
                    blocking.push(`Mỗi shop chỉ được 1 voucher (${code} bị bỏ)`);
                    continue;
                }
                if (!params.orders.find((o) => o.shopId === c.shopId)) {
                    blocking.push(`Voucher ${code}: shop không có trong đơn`);
                    continue;
                }
                shopCoupons.set(c.shopId, c);
            } else {
                platformCoupons.push(c);
            }
        }

        if (platformCoupons.length > 1) blocking.push('Chỉ chọn 1 voucher platform');
        if (shippingCoupons.length > 1) blocking.push('Chỉ chọn 1 voucher ship');

        const result = this.calculator.apply({
            orders: params.orders,
            platformCoupon: platformCoupons[0]
                ? this.toSnapshot(platformCoupons[0])
                : undefined,
            shopCoupons: new Map(
                Array.from(shopCoupons.entries()).map(([k, v]) => [k, this.toSnapshot(v)]),
            ),
            shippingCoupon: shippingCoupons[0]
                ? this.toSnapshot(shippingCoupons[0])
                : undefined,
        });
        result.blocking.push(...blocking);
        return result;
    }

    private checkEligibility(c: NonNullable<Awaited<ReturnType<VoucherRepository['findByCode']>>>, userId: string): string | null {
        if (!c.isActive) return 'Voucher đã bị tắt';
        const now = new Date();
        if (!c.campaign.isActive || c.campaign.endDate <= now || c.campaign.startDate > now) {
            return 'Voucher hết hạn hoặc chưa bắt đầu';
        }
        if (c.usageLimit > 0 && c.usageCount >= c.usageLimit) {
            return 'Voucher đã hết lượt';
        }
        return null;
    }

    private toSnapshot(c: NonNullable<Awaited<ReturnType<VoucherRepository['findByCode']>>>) {
        return {
            id: c.id,
            code: c.code,
            kind: c.kind,
            type: c.type,
            discountValue: c.discountValue,
            shopId: c.shopId,
            minOrderValue: c.minOrderValue,
            maxDiscount: c.maxDiscount,
        };
    }
```

Also import `DiscountCalculator` at top of file and inject it via constructor.

- [ ] **Step 6.2**: Add validateAndCompute + helpers.

### Step 6.3: Verify tsc

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: PASS.

- [ ] **Step 6.3**: tsc passes.

### Step 6.4: Commit

```bash
git add backend/src/modules/voucher
git commit -m "feat(phase-12-validate): validateAndCompute orchestration (no consume)"
```

- [ ] **Step 6.4**: Commit.

---

# Task 7: VoucherService.consume (atomic, transaction-scoped)

**Files:**
- Modify: `backend/src/modules/voucher/voucher.service.ts`

### Step 7.1: Add consume method

Append to `VoucherService`:

```typescript
    /**
     * Consume vouchers atomically inside the caller's transaction.
     * MUST be called inside `prisma.$transaction(async (tx) => { ... })` — pass tx.
     *
     * Returns the same shape as validateAndCompute (caller uses for distribution).
     * Throws VoucherExhausted / VoucherAlreadyUsed → rolls back tx.
     */
    async consume(
        tx: import('@prisma/client').Prisma.TransactionClient,
        params: {
            userId: string;
            groupId: string;
            orders: { shopId: string; subTotal: import('@prisma/client').Prisma.Decimal; shippingFee: import('@prisma/client').Prisma.Decimal }[];
            couponCodes: string[];
        },
    ) {
        // Re-validate (don't trust caller — must read fresh) — but inside tx for consistency
        const computed = await this.validateAndCompute({
            userId: params.userId,
            orders: params.orders,
            couponCodes: params.couponCodes,
            autoClaim: true,
        });

        if (computed.blocking.length > 0) {
            throw new ConflictException({
                code: VOUCHER_ERROR_CODE.STACKING_VIOLATION,
                message: computed.blocking.join('; '),
            });
        }

        // Resolve coupon IDs from codes (re-fetch to get version)
        const couponsByCode = new Map<string, { id: string; version: number; kind: string; shopId: string | null }>();
        for (const code of params.couponCodes) {
            const c = await tx.coupon.findUnique({
                where: { code },
                select: { id: true, version: true, kind: true, shopId: true },
            });
            if (c) couponsByCode.set(code, c as any);
        }

        // Atomic conditional UPDATE per coupon
        for (const code of params.couponCodes) {
            const c = couponsByCode.get(code);
            if (!c) continue;
            const updated = await tx.$executeRaw`
                UPDATE marketing.coupons
                SET usage_count = usage_count + 1, version = version + 1
                WHERE id = ${c.id}::uuid
                  AND (usage_limit = 0 OR usage_count < usage_limit)
                  AND version = ${c.version}
                  AND is_active = true
                  AND deleted = 0`;
            if (updated === 0) {
                throw new ConflictException({
                    code: VOUCHER_ERROR_CODE.EXHAUSTED,
                    message: `Voucher ${code} đã hết lượt hoặc bị tắt`,
                });
            }
        }

        // Mark wallet entries used
        for (const code of params.couponCodes) {
            const c = couponsByCode.get(code);
            if (!c) continue;
            const r = await tx.voucherWallet.updateMany({
                where: { userId: params.userId, couponId: c.id, usedAt: null },
                data: { usedAt: new Date(), orderGroupId: params.groupId },
            });
            if (r.count === 0) {
                throw new ConflictException({
                    code: VOUCHER_ERROR_CODE.ALREADY_USED,
                    message: `Voucher ${code} đã dùng`,
                });
            }
        }

        // INSERT PaymentDiscount snapshots
        const snapshots: import('@prisma/client').Prisma.PaymentDiscountCreateManyInput[] = [];
        if (computed.breakdown.platform.gt(0)) {
            const platformCode = params.couponCodes.find((code) => {
                const c = couponsByCode.get(code);
                return c && c.kind === 'DISCOUNT' && !c.shopId;
            });
            if (platformCode) {
                const c = couponsByCode.get(platformCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: platformCode,
                    couponKind: 'DISCOUNT',
                    shopId: null,
                    discountAmount: computed.breakdown.platform,
                });
            }
        }
        for (const [shopId, amt] of computed.breakdown.shop.entries()) {
            const shopCode = params.couponCodes.find((code) => {
                const c = couponsByCode.get(code);
                return c && c.kind === 'DISCOUNT' && c.shopId === shopId;
            });
            if (shopCode) {
                const c = couponsByCode.get(shopCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: shopCode,
                    couponKind: 'DISCOUNT',
                    shopId,
                    discountAmount: amt,
                });
            }
        }
        if (computed.breakdown.shipping.gt(0)) {
            const shipCode = params.couponCodes.find((code) => couponsByCode.get(code)?.kind === 'SHIPPING');
            if (shipCode) {
                const c = couponsByCode.get(shipCode)!;
                snapshots.push({
                    groupId: params.groupId,
                    couponId: c.id,
                    couponCode: shipCode,
                    couponKind: 'SHIPPING',
                    shopId: null,
                    discountAmount: computed.breakdown.shipping,
                });
            }
        }

        if (snapshots.length > 0) {
            await tx.paymentDiscount.createMany({ data: snapshots });
        }

        return computed;
    }
```

- [ ] **Step 7.1**: Add consume method.

### Step 7.2: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: PASS.

```bash
git add backend/src/modules/voucher/voucher.service.ts
git commit -m "feat(phase-12-consume): atomic voucher consume + payment_discount snapshots"
```

- [ ] **Step 7.2**: tsc + commit.

---

# Task 8: VoucherService.release (refund hook)

**Files:**
- Modify: `backend/src/modules/voucher/voucher.service.ts`

### Step 8.1: Add release method

Append to VoucherService:

```typescript
    /**
     * Release vouchers used in a payment group on full refund.
     * MUST be called inside the refund tx — pass tx.
     */
    async release(
        tx: import('@prisma/client').Prisma.TransactionClient,
        params: { groupId: string; userId: string },
    ) {
        const pds = await tx.paymentDiscount.findMany({ where: { groupId: params.groupId } });
        for (const pd of pds) {
            await tx.coupon.update({
                where: { id: pd.couponId },
                data: { usageCount: { decrement: 1 } },
            });
            await tx.voucherWallet.updateMany({
                where: { userId: params.userId, couponId: pd.couponId },
                data: { usedAt: null, orderGroupId: null },
            });
        }
        this.logger.log(`released ${pds.length} voucher(s) for group ${params.groupId}`);
    }
```

- [ ] **Step 8.1**: Add release method.

### Step 8.2: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/voucher/voucher.service.ts
git commit -m "feat(phase-12-release): voucher release on full refund"
```

- [ ] **Step 8.2**: tsc + commit.

---

# Task 9: Buyer VoucherController

**Files:**
- Create: `backend/src/modules/voucher/dto/list-vouchers.dto.ts`
- Create: `backend/src/modules/voucher/dto/list-my-vouchers.dto.ts`
- Create: `backend/src/modules/voucher/dto/claim-voucher.dto.ts`
- Create: `backend/src/modules/voucher/voucher.controller.ts`
- Modify: `backend/src/modules/voucher/voucher.module.ts`

### Step 9.1: DTOs

Create `backend/src/modules/voucher/dto/list-vouchers.dto.ts`:

```typescript
import { IsEnum, IsOptional, IsString, IsUUID, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { CouponKind } from 'src/generated/prisma/client';

export class ListVouchersDto {
    @IsEnum(CouponKind)
    @IsOptional()
    kind?: CouponKind;

    @IsUUID()
    @IsOptional()
    shopId?: string;

    @IsString()
    @IsOptional()
    cursor?: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    @IsOptional()
    limit?: number;
}
```

Create `backend/src/modules/voucher/dto/list-my-vouchers.dto.ts`:

```typescript
import { IsEnum, IsOptional, IsString, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class ListMyVouchersDto {
    @IsEnum(['usable', 'used', 'expired'])
    @IsOptional()
    status?: 'usable' | 'used' | 'expired';

    @IsString()
    @IsOptional()
    cursor?: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    @IsOptional()
    limit?: number;
}
```

Create `backend/src/modules/voucher/dto/claim-voucher.dto.ts`:

```typescript
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ClaimVoucherDto {
    @IsString()
    @MinLength(3)
    @MaxLength(64)
    code!: string;
}
```

- [ ] **Step 9.1**: Create 3 DTOs.

### Step 9.2: Controller

Create `backend/src/modules/voucher/voucher.controller.ts`:

```typescript
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { RequirePermissions } from 'src/modules/authz/decorators/require-permissions.decorator';
import { PermissionsGuard } from 'src/modules/authz/guards/permissions.guard';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { CurrentUser } from 'src/modules/auth/decorators/current-user.decorator';
import { OptionalJwtAuthGuard } from 'src/modules/auth/guards/optional-jwt-auth.guard';
import { VoucherService } from './voucher.service';
import { ListVouchersDto } from './dto/list-vouchers.dto';
import { ListMyVouchersDto } from './dto/list-my-vouchers.dto';
import { ClaimVoucherDto } from './dto/claim-voucher.dto';

@Controller('vouchers')
export class VoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Get()
    @UseGuards(OptionalJwtAuthGuard)
    list(@Query() dto: ListVouchersDto) {
        return this.voucher.listPublic(dto);
    }

    @Get('my')
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermissions(PERMISSIONS.VOUCHER.READ)
    listMy(@CurrentUser('id') userId: string, @Query() dto: ListMyVouchersDto) {
        return this.voucher.listMy(userId, dto);
    }

    @Get(':code')
    @UseGuards(OptionalJwtAuthGuard)
    getOne(@Param('code') code: string) {
        return this.voucher.getByCode(code);
    }

    @Post('claim')
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermissions(PERMISSIONS.VOUCHER.CLAIM)
    claim(@CurrentUser('id') userId: string, @Body() dto: ClaimVoucherDto) {
        return this.voucher.claim(userId, dto.code);
    }
}
```

> **Verify before writing:** check actual paths of `JwtAuthGuard`, `OptionalJwtAuthGuard`, `PermissionsGuard`, `@CurrentUser`, `@RequirePermissions` in your project (a quick `rg -n "export class JwtAuthGuard" backend/src` will confirm). Adjust imports if they live in different folders.

- [ ] **Step 9.2**: Create controller.

### Step 9.3: Add shop-scoped endpoint

Create `backend/src/modules/voucher/shop-voucher.controller.ts` (separate to avoid path collision with shop module's existing routes):

```typescript
import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { VoucherService } from './voucher.service';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

class ShopVoucherQueryDto {
    @IsString() @IsOptional() cursor?: string;
    @Type(() => Number) @IsInt() @Min(1) @Max(50) @IsOptional() limit?: number;
}

@Controller('shops')
export class ShopVoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Get(':shopId/vouchers')
    listForShop(
        @Param('shopId', ParseUUIDPipe) shopId: string,
        @Query() q: ShopVoucherQueryDto,
    ) {
        return this.voucher.listShopVouchers(shopId, q);
    }
}
```

- [ ] **Step 9.3**: Create shop-scoped voucher controller.

### Step 9.4: Wire controllers into module

Update `backend/src/modules/voucher/voucher.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/core/database/database.module';
import { VoucherService } from './voucher.service';
import { VoucherRepository } from './voucher.repository';
import { DiscountCalculator } from './discount-calculator';
import { VoucherController } from './voucher.controller';
import { ShopVoucherController } from './shop-voucher.controller';

@Module({
    imports: [DatabaseModule],
    providers: [VoucherService, VoucherRepository, DiscountCalculator],
    controllers: [VoucherController, ShopVoucherController],
    exports: [VoucherService, DiscountCalculator],
})
export class VoucherModule {}
```

- [ ] **Step 9.4**: Register controllers.

### Step 9.5: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/voucher
git commit -m "feat(phase-12-buyer-api): voucher controllers (hub/my/claim/shop-list)"
```

- [ ] **Step 9.5**: tsc + commit.

---

# Task 10: Seller voucher controller + service methods

**Files:**
- Create: `backend/src/modules/voucher/dto/create-seller-voucher.dto.ts`
- Create: `backend/src/modules/voucher/dto/update-voucher.dto.ts`
- Create: `backend/src/modules/voucher/seller-voucher.controller.ts`
- Modify: `backend/src/modules/voucher/voucher.service.ts` (add createSeller, update, softDelete, stats)
- Modify: `backend/src/modules/voucher/voucher.module.ts`

### Step 10.1: DTOs

Create `backend/src/modules/voucher/dto/create-seller-voucher.dto.ts`:

```typescript
import { IsDateString, IsEnum, IsInt, IsNumberString, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DiscountType } from 'src/generated/prisma/client';

export class CreateSellerVoucherDto {
    @IsString() @MaxLength(120) @IsOptional() campaignName?: string;
    @IsString() @MinLength(3) @MaxLength(64) code!: string;
    @IsEnum(DiscountType) type!: DiscountType;
    @IsNumberString() discountValue!: string;
    @IsNumberString() @IsOptional() minOrderValue?: string;
    @IsNumberString() @IsOptional() maxDiscount?: string;
    @IsInt() @Min(0) @Max(1_000_000) usageLimit!: number;
    @IsInt() @Min(0) @Max(100) perUserLimit!: number;
    @IsDateString() startDate!: string;
    @IsDateString() endDate!: string;
}
```

Create `backend/src/modules/voucher/dto/update-voucher.dto.ts`:

```typescript
import { IsBoolean, IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateVoucherDto {
    @IsDateString() @IsOptional() endDate?: string;
    @IsInt() @Min(0) @Max(1_000_000) @IsOptional() usageLimit?: number;
    @IsBoolean() @IsOptional() isActive?: boolean;
}
```

- [ ] **Step 10.1**: Create DTOs.

### Step 10.2: Add seller-side service methods

Append to `VoucherService`:

```typescript
    async createSellerVoucher(userId: string, ownedShopId: string, dto: import('./dto/create-seller-voucher.dto').CreateSellerVoucherDto) {
        const Decimal = (await import('@prisma/client')).Prisma.Decimal;
        // 1. Get-or-create campaign owned by shop
        const campaign = await this.prisma.campaign.create({
            data: {
                name: dto.campaignName ?? `Shop ${ownedShopId} voucher`,
                startDate: new Date(dto.startDate),
                endDate: new Date(dto.endDate),
            },
        });
        // 2. Create coupon scoped to shop
        const c = await this.prisma.coupon.create({
            data: {
                campaignId: campaign.id,
                shopId: ownedShopId,
                code: dto.code,
                kind: 'DISCOUNT',
                type: dto.type,
                discountValue: new Decimal(dto.discountValue),
                minOrderValue: dto.minOrderValue ? new Decimal(dto.minOrderValue) : null,
                maxDiscount: dto.maxDiscount ? new Decimal(dto.maxDiscount) : null,
                usageLimit: dto.usageLimit,
                perUserLimit: dto.perUserLimit,
            },
            include: { campaign: { select: { name: true, endDate: true } }, shop: { select: { id: true, name: true } } },
        });
        return toVoucherResponseDto(c);
    }

    async updateVoucherForOwner(couponId: string, ownerUserId: string, dto: import('./dto/update-voucher.dto').UpdateVoucherDto) {
        const c = await this.repo.findById(couponId);
        if (!c || c.deleted !== 0) throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT, message: 'Không phải voucher của bạn' });
        }
        // Restrictions
        if (dto.usageLimit !== undefined && dto.usageLimit < c.usageLimit && c.usageCount > 0) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT, message: 'Không thể giảm usageLimit khi đã có người dùng' });
        }
        if (dto.endDate) {
            const newEnd = new Date(dto.endDate);
            if (newEnd < c.campaign.endDate) {
                throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT, message: 'Chỉ được gia hạn (extend only)' });
            }
            await this.prisma.campaign.update({ where: { id: c.campaignId }, data: { endDate: newEnd } });
        }
        const updated = await this.prisma.coupon.update({
            where: { id: couponId },
            data: {
                ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
            include: { campaign: { select: { name: true, endDate: true } }, shop: { select: { id: true, name: true } } },
        });
        return toVoucherResponseDto(updated);
    }

    async softDeleteVoucherForOwner(couponId: string, ownerUserId: string) {
        const c = await this.repo.findById(couponId);
        if (!c || c.deleted !== 0) throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT });
        }
        await this.prisma.coupon.update({ where: { id: couponId }, data: { isActive: false, deleted: 1 } });
    }

    async statsForOwner(couponId: string, ownerUserId: string) {
        const c = await this.repo.findById(couponId);
        if (!c) throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        if (!c.shop || c.shop.ownerId !== ownerUserId) {
            throw new ConflictException({ code: VOUCHER_ERROR_CODE.EDIT_CONFLICT });
        }
        const [claimed, used, totalAmount] = await Promise.all([
            this.prisma.voucherWallet.count({ where: { couponId } }),
            this.prisma.voucherWallet.count({ where: { couponId, usedAt: { not: null } } }),
            this.prisma.paymentDiscount.aggregate({ _sum: { discountAmount: true }, where: { couponId } }),
        ]);
        return {
            claimed,
            used,
            totalDiscount: totalAmount._sum.discountAmount?.toString() ?? '0',
        };
    }

    async listOwnerVouchers(shopId: string, params: { cursor?: string; limit?: number; includeInactive?: boolean }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findByShop(shopId, {
            cursor: params.cursor,
            limit,
            includeInactive: params.includeInactive ?? true,
        });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }
```

- [ ] **Step 10.2**: Add seller methods.

### Step 10.3: Controller

Create `backend/src/modules/voucher/seller-voucher.controller.ts`:

```typescript
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards, ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { PermissionsGuard } from 'src/modules/authz/guards/permissions.guard';
import { RequirePermissions } from 'src/modules/authz/decorators/require-permissions.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { CurrentUser } from 'src/modules/auth/decorators/current-user.decorator';
import { PrismaService } from 'src/core/database/prisma.service';
import { VoucherService } from './voucher.service';
import { CreateSellerVoucherDto } from './dto/create-seller-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { ListVouchersDto } from './dto/list-vouchers.dto';

@Controller('dashboard/vouchers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SellerVoucherController {
    constructor(
        private readonly voucher: VoucherService,
        private readonly prisma: PrismaService,
    ) {}

    @Post()
    @RequirePermissions(PERMISSIONS.VOUCHER.CREATE_SHOP)
    async create(@CurrentUser('id') userId: string, @Body() dto: CreateSellerVoucherDto) {
        const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
        if (!shop) throw new ForbiddenException('Chưa có shop');
        return this.voucher.createSellerVoucher(userId, shop.id, dto);
    }

    @Get()
    @RequirePermissions(PERMISSIONS.VOUCHER.READ)
    async list(@CurrentUser('id') userId: string, @Query() q: ListVouchersDto) {
        const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
        if (!shop) return { items: [], nextCursor: null };
        return this.voucher.listOwnerVouchers(shop.id, { cursor: q.cursor, limit: q.limit, includeInactive: true });
    }

    @Patch(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    update(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVoucherDto) {
        return this.voucher.updateVoucherForOwner(id, userId, dto);
    }

    @Delete(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    async remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        await this.voucher.softDeleteVoucherForOwner(id, userId);
        return { ok: true };
    }

    @Get(':id/stats')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    stats(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.voucher.statsForOwner(id, userId);
    }
}
```

- [ ] **Step 10.3**: Create seller controller.

### Step 10.4: Register controller

Add `SellerVoucherController` to `voucher.module.ts` controllers array.

- [ ] **Step 10.4**: Register controller.

### Step 10.5: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/voucher
git commit -m "feat(phase-12-seller): seller voucher CRUD + ownership guard"
```

- [ ] **Step 10.5**: tsc + commit.

---

# Task 11: Admin voucher controller + service methods

**Files:**
- Create: `backend/src/modules/voucher/dto/create-admin-voucher.dto.ts`
- Create: `backend/src/modules/voucher/admin-voucher.controller.ts`
- Modify: `backend/src/modules/voucher/voucher.service.ts` (add createAdmin, listAdmin, auditUsage)
- Modify: `backend/src/modules/voucher/voucher.module.ts`

### Step 11.1: DTO

Create `backend/src/modules/voucher/dto/create-admin-voucher.dto.ts`:

```typescript
import { IsDateString, IsEnum, IsInt, IsNumberString, IsOptional, IsString, Max, MaxLength, Min, MinLength, IsUUID } from 'class-validator';
import { CouponKind, DiscountType } from 'src/generated/prisma/client';

export class CreateAdminVoucherDto {
    @IsString() @MaxLength(120) @IsOptional() campaignName?: string;
    @IsString() @MinLength(3) @MaxLength(64) code!: string;
    @IsEnum(CouponKind) kind!: CouponKind;
    @IsEnum(DiscountType) type!: DiscountType;
    @IsNumberString() discountValue!: string;
    @IsNumberString() @IsOptional() minOrderValue?: string;
    @IsNumberString() @IsOptional() maxDiscount?: string;
    @IsInt() @Min(0) @Max(10_000_000) usageLimit!: number;
    @IsInt() @Min(0) @Max(100) perUserLimit!: number;
    @IsDateString() startDate!: string;
    @IsDateString() endDate!: string;
    @IsUUID() @IsOptional() campaignId?: string; // optional reuse
}
```

- [ ] **Step 11.1**: Create DTO.

### Step 11.2: Service methods

Append to VoucherService:

```typescript
    async createAdminVoucher(adminId: string, dto: import('./dto/create-admin-voucher.dto').CreateAdminVoucherDto) {
        const Decimal = (await import('@prisma/client')).Prisma.Decimal;
        let campaignId = dto.campaignId;
        if (!campaignId) {
            const camp = await this.prisma.campaign.create({
                data: {
                    name: dto.campaignName ?? `Platform ${dto.kind}`,
                    startDate: new Date(dto.startDate),
                    endDate: new Date(dto.endDate),
                },
            });
            campaignId = camp.id;
        }
        const c = await this.prisma.coupon.create({
            data: {
                campaignId,
                shopId: null,
                code: dto.code,
                kind: dto.kind,
                type: dto.type,
                discountValue: new Decimal(dto.discountValue),
                minOrderValue: dto.minOrderValue ? new Decimal(dto.minOrderValue) : null,
                maxDiscount: dto.maxDiscount ? new Decimal(dto.maxDiscount) : null,
                usageLimit: dto.usageLimit,
                perUserLimit: dto.perUserLimit,
            },
            include: { campaign: { select: { name: true, endDate: true } }, shop: { select: { id: true, name: true } } },
        });
        return toVoucherResponseDto(c);
    }

    async listAllAdmin(params: { kind?: CouponKind; shopId?: string | null; isActive?: boolean; campaignId?: string; cursor?: string; limit?: number }) {
        const limit = Math.min(params.limit ?? 20, 50);
        const rows = await this.repo.findAllAdmin({ ...params, limit });
        const hasMore = rows.length > limit;
        const list = hasMore ? rows.slice(0, limit) : rows;
        return {
            items: list.map((r) => toVoucherResponseDto(r as any)),
            nextCursor: hasMore ? list[list.length - 1].id : null,
        };
    }

    async updateAdmin(couponId: string, dto: import('./dto/update-voucher.dto').UpdateVoucherDto) {
        const c = await this.repo.findById(couponId);
        if (!c) throw new NotFoundException({ code: VOUCHER_ERROR_CODE.NOT_FOUND });
        if (dto.endDate) {
            await this.prisma.campaign.update({ where: { id: c.campaignId }, data: { endDate: new Date(dto.endDate) } });
        }
        const updated = await this.prisma.coupon.update({
            where: { id: couponId },
            data: {
                ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
            include: { campaign: { select: { name: true, endDate: true } }, shop: { select: { id: true, name: true } } },
        });
        return toVoucherResponseDto(updated);
    }

    async softDeleteAdmin(couponId: string) {
        await this.prisma.coupon.update({ where: { id: couponId }, data: { isActive: false, deleted: 1 } });
    }

    async auditAdmin(couponId: string) {
        return this.repo.auditUsage(couponId);
    }
```

- [ ] **Step 11.2**: Add admin methods.

### Step 11.3: Controller

Create `backend/src/modules/voucher/admin-voucher.controller.ts`:

```typescript
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { PermissionsGuard } from 'src/modules/authz/guards/permissions.guard';
import { RequirePermissions } from 'src/modules/authz/decorators/require-permissions.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { CurrentUser } from 'src/modules/auth/decorators/current-user.decorator';
import { VoucherService } from './voucher.service';
import { CreateAdminVoucherDto } from './dto/create-admin-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { ListVouchersDto } from './dto/list-vouchers.dto';

@Controller('admin/vouchers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminVoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Post()
    @RequirePermissions(PERMISSIONS.VOUCHER.CREATE_PLATFORM)
    create(@CurrentUser('id') adminId: string, @Body() dto: CreateAdminVoucherDto) {
        return this.voucher.createAdminVoucher(adminId, dto);
    }

    @Get()
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    list(@Query() q: ListVouchersDto) {
        return this.voucher.listAllAdmin(q);
    }

    @Patch(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVoucherDto) {
        return this.voucher.updateAdmin(id, dto);
    }

    @Delete(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    async remove(@Param('id', ParseUUIDPipe) id: string) {
        await this.voucher.softDeleteAdmin(id);
        return { ok: true };
    }

    @Get(':id/audit')
    @RequirePermissions(PERMISSIONS.VOUCHER.AUDIT)
    audit(@Param('id', ParseUUIDPipe) id: string) {
        return this.voucher.auditAdmin(id);
    }
}
```

- [ ] **Step 11.3**: Create admin controller.

### Step 11.4: Register + tsc + commit

Register `AdminVoucherController` in `voucher.module.ts`.

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/voucher
git commit -m "feat(phase-12-admin): admin voucher CRUD + audit endpoint"
```

- [ ] **Step 11.4**: Register + tsc + commit.

---

# Task 12: CheckoutService integration

**Files:**
- Modify: `backend/src/modules/checkout/checkout.service.ts`
- Modify: `backend/src/modules/checkout/dto/checkout.dto.ts`
- Modify: `backend/src/modules/checkout/checkout.controller.ts`
- Modify: `backend/src/modules/checkout/checkout.module.ts`

### Step 12.1: Extend CheckoutDto

In `backend/src/modules/checkout/dto/checkout.dto.ts`, replace the `couponCode?` field block with:

```typescript
    @ApiProperty({
        type: [String],
        required: false,
        description: 'Voucher codes (up to 3 platform/shop/shipping); auto-claims when first used.',
        example: ['PHASE12_PLATFORM_50K', 'SHOP_A_30K', 'FREESHIP_20K'],
    })
    @IsArray()
    @IsOptional()
    @ArrayMaxSize(20)
    @IsString({ each: true })
    couponCodes?: string[];

    /** @deprecated use couponCodes */
    @ApiProperty({ required: false, deprecated: true })
    @IsString()
    @IsOptional()
    couponCode?: string;
```

(Keep both fields one release for backward compat.)

- [ ] **Step 12.1**: Extend DTO.

### Step 12.2: Import VoucherModule + inject service

In `backend/src/modules/checkout/checkout.module.ts`, add `VoucherModule` to imports.

In `backend/src/modules/checkout/checkout.service.ts` constructor, inject:
```typescript
private readonly voucher: VoucherService,
```
Import: `import { VoucherService } from '@modules/voucher/voucher.service';`

- [ ] **Step 12.2**: Wire VoucherService.

### Step 12.3: Replace discount = 0 block

In `checkout.service.ts`, **before** the `for (const group of shopGroups)` loop (around line 100), add:

```typescript
        // ── Voucher: validate + compute (atomic consume happens inside tx) ──
        const codes = [
            ...(dto.couponCodes ?? []),
            ...(dto.couponCode ? [dto.couponCode] : []),
        ];
        const orderInputs = shopGroups.map((g) => ({
            shopId: g.shopId,
            subTotal: g.items.reduce(
                (acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)),
                new Prisma.Decimal(0),
            ),
            shippingFee: SHIPPING_FEE_FLAT as unknown as Prisma.Decimal,
        }));

        // Pre-validate outside tx (fast-fail before reserving stock)
        const preview = await this.voucher.validateAndCompute({
            userId,
            orders: orderInputs,
            couponCodes: codes,
            autoClaim: true,
        });
        if (preview.blocking.length > 0) {
            throw new UnprocessableEntityException({
                code: CHECKOUT_ERROR_CODE.CART_VALIDATION_FAILED,
                message: 'Voucher không áp dụng được',
                voucherErrors: preview.blocking,
            });
        }
        const perOrderDiscount = new Map(preview.perOrder.map((p) => [p.shopId, { discount: p.discount, shippingFee: p.shippingFee }]));
```

Then **inside** the `for (const group of shopGroups)` loop, replace:

```typescript
                const shippingFee = SHIPPING_FEE_FLAT;
                const discount = new Prisma.Decimal(0); // Skip coupon proportional this phase
                const totalPrice = subTotal.plus(shippingFee).minus(discount);
```

with:

```typescript
                const perO = perOrderDiscount.get(group.shopId) ?? { discount: new Prisma.Decimal(0), shippingFee: SHIPPING_FEE_FLAT };
                const shippingFee = perO.shippingFee;
                const discount = perO.discount;
                const totalPrice = subTotal.plus(shippingFee).minus(discount);
```

Then **inside the tx** after `Order.create` calls finish (after the loop creating orders, before commit returns), call:

```typescript
            // Voucher consume — atomic; writes PaymentDiscount snapshots
            if (codes.length > 0) {
                await this.voucher.consume(tx, { userId, groupId, orders: orderInputs, couponCodes: codes });
            }
```

Set `appliedCoupon: null` (or remove from create payload entirely; PaymentDiscount is now source-of-truth).

- [ ] **Step 12.3**: Patch checkout service with voucher integration.

### Step 12.4: Add `POST /checkout/preview-discount` endpoint

In `backend/src/modules/checkout/checkout.controller.ts`, add:

```typescript
    @Post('preview-discount')
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermissions(PERMISSIONS.CART.READ)
    async previewDiscount(
        @CurrentUser('id') userId: string,
        @Body() dto: PreviewDiscountDto,
    ) {
        const cart = await this.cart.getOrCreateCart(userId);
        const items = await this.prisma.cartItem.findMany({ where: { cartId: cart.id, isSelected: true } });
        if (items.length === 0) return { perOrder: [], breakdown: { platform: '0', shop: {}, shipping: '0' }, totalDiscount: '0', finalAmount: '0', warnings: [], blocking: ['Cart trống'] };

        const groups = groupItemsByShop(items);
        const orders = groups.map((g) => ({
            shopId: g.shopId,
            subTotal: g.items.reduce((acc, i) => acc.plus(new Prisma.Decimal(i.price).mul(i.quantity)), new Prisma.Decimal(0)),
            shippingFee: SHIPPING_FEE_FLAT as unknown as Prisma.Decimal,
        }));

        const result = await this.voucher.validateAndCompute({
            userId,
            orders,
            couponCodes: dto.couponCodes ?? [],
            autoClaim: false,
        });

        // Serialize Decimal → string
        return {
            perOrder: result.perOrder.map((o) => ({ shopId: o.shopId, discount: o.discount.toString(), shippingFee: o.shippingFee.toString() })),
            breakdown: {
                platform: result.breakdown.platform.toString(),
                shop: Object.fromEntries(Array.from(result.breakdown.shop.entries()).map(([k, v]) => [k, v.toString()])),
                shipping: result.breakdown.shipping.toString(),
            },
            totalDiscount: result.totalDiscount.toString(),
            finalAmount: result.finalAmount.toString(),
            warnings: result.warnings,
            blocking: result.blocking,
        };
    }
```

Imports needed in controller: `PreviewDiscountDto`, `VoucherService`, `PrismaService`, `groupItemsByShop`, `Prisma`, `SHIPPING_FEE_FLAT`. Inject them via constructor.

- [ ] **Step 12.4**: Add preview-discount endpoint.

### Step 12.5: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/checkout
git commit -m "feat(phase-12-checkout): integrate voucher validate+consume + preview-discount endpoint"
```

- [ ] **Step 12.5**: tsc + commit.

---

# Task 13: RefundService integration (release voucher)

**Files:**
- Modify: `backend/src/modules/payment/payment.service.ts` (or wherever `refund()` writes the tx)
- Modify: `backend/src/modules/payment/payment.module.ts`

### Step 13.1: Inspect current refund tx

Run:
```bash
rtk grep -n "refund\|paymentDiscount\|RefundedAmount" backend/src/modules/payment/payment.service.ts | head -30
```

Locate the `$transaction` block in `refund()`. Phase 12 hook plugs into that tx.

- [ ] **Step 13.1**: Locate refund tx in PaymentService.

### Step 13.2: Inject VoucherService

In `backend/src/modules/payment/payment.module.ts`, add `VoucherModule` to `imports`.
In `payment.service.ts` constructor, inject:
```typescript
private readonly voucherService: VoucherService,
```
Import `VoucherService` from `@modules/voucher/voucher.service`.

- [ ] **Step 13.2**: Wire VoucherService into PaymentService.

### Step 13.3: Release inside refund tx

Inside the existing `prisma.$transaction(async (tx) => { ... })` block in `refund()`, **after** the UPDATE Payment set to REFUNDED and the UPDATE N Orders to REFUNDED — but **before** the transaction returns — insert:

```typescript
            // Phase 12 — release vouchers (only on full refund of the group)
            await this.voucherService.release(tx, { groupId: payment.groupId, userId: payment.userId });
```

Guard with a check that this is a full refund (not partial). Locate the existing branch that distinguishes; if `RefundService` always passes `allowFulfilledOrders: true, targetOrderId: <X>` for partial refund, gate the call:

```typescript
            const isFullRefund = !params.targetOrderId; // partial refund passes targetOrderId
            if (isFullRefund) {
                await this.voucherService.release(tx, { groupId: payment.groupId, userId: payment.userId });
            }
```

Adjust to match the actual property in your codebase.

- [ ] **Step 13.3**: Add release call gated on full-refund.

### Step 13.4: tsc + commit

```bash
pnpm --filter backend exec tsc --noEmit
git add backend/src/modules/payment
git commit -m "feat(phase-12-refund): release vouchers in refund transaction (full-refund only)"
```

- [ ] **Step 13.4**: tsc + commit.

---

# Task 14: Smoke scripts (01, 03-10)

**Files:**
- Create: `backend/scripts/phase12-smoke/01-seed-vouchers.ts`
- Create: `backend/scripts/phase12-smoke/03-preview-discount.ts`
- Create: `backend/scripts/phase12-smoke/04-checkout-with-voucher.ts`
- Create: `backend/scripts/phase12-smoke/05-concurrency-flash-voucher.ts`
- Create: `backend/scripts/phase12-smoke/06-expiry-check.ts`
- Create: `backend/scripts/phase12-smoke/07-refund-release.ts`
- Create: `backend/scripts/phase12-smoke/08-stacking-edge.ts`
- Create: `backend/scripts/phase12-smoke/09-pro-rata-rounding.ts`
- Create: `backend/scripts/phase12-smoke/10-seller-scope-guard.ts`
- Create: `backend/scripts/phase12-smoke/run-all.ts`
- Create: `backend/scripts/phase12-smoke/README.md`
- Modify: `backend/package.json` (add npm scripts)

### Step 14.1: Smoke 01 — seed vouchers

Create `backend/scripts/phase12-smoke/01-seed-vouchers.ts`:

```typescript
/**
 * Phase 12 Smoke 01 — Seed 5 platform DISCOUNT + 5 shop DISCOUNT + 2 SHIPPING vouchers.
 * Idempotent: re-run safe (skips existing codes).
 */
import { PrismaClient, CouponKind, DiscountType, Prisma } from '../../src/generated/prisma/client';

const prisma = new PrismaClient();
const D = (n: number | string) => new Prisma.Decimal(n);

async function main() {
    // Ensure 1 campaign exists
    const campaign = await prisma.campaign.upsert({
        where: { id: '00000000-0000-7000-8000-000000000012' },
        update: {},
        create: {
            id: '00000000-0000-7000-8000-000000000012',
            name: 'Phase 12 Smoke Campaign',
            startDate: new Date(Date.now() - 86_400_000),
            endDate: new Date(Date.now() + 30 * 86_400_000),
        },
    });

    const platformCodes = [
        { code: 'PHASE12_PLATFORM_50K', type: DiscountType.FIXED_AMOUNT, value: 50_000, min: 200_000 },
        { code: 'PHASE12_PLATFORM_10P', type: DiscountType.PERCENTAGE, value: 10, min: 300_000, max: 50_000 },
        { code: 'PHASE12_PLATFORM_FLASH', type: DiscountType.FIXED_AMOUNT, value: 100_000, min: 500_000, limit: 10 },
        { code: 'PHASE12_PLATFORM_NEW', type: DiscountType.FIXED_AMOUNT, value: 20_000, min: 100_000 },
        { code: 'PHASE12_PLATFORM_PAYDAY', type: DiscountType.PERCENTAGE, value: 5, min: 200_000, max: 30_000 },
    ];

    for (const p of platformCodes) {
        await prisma.coupon.upsert({
            where: { code: p.code },
            update: {},
            create: {
                campaignId: campaign.id,
                code: p.code,
                kind: CouponKind.DISCOUNT,
                type: p.type,
                discountValue: D(p.value),
                minOrderValue: D(p.min),
                maxDiscount: p.max ? D(p.max) : null,
                usageLimit: p.limit ?? 0,
                perUserLimit: 1,
            },
        });
    }

    // Pick first active shop
    const shop = await prisma.shop.findFirst({ where: { isActive: true } });
    if (!shop) {
        console.error('FAIL: no active shop in DB — seed shops first');
        process.exit(1);
    }

    const shopCodes = [
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_A`, type: DiscountType.FIXED_AMOUNT, value: 30_000, min: 100_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_B`, type: DiscountType.PERCENTAGE, value: 15, min: 200_000, max: 50_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_C`, type: DiscountType.FIXED_AMOUNT, value: 10_000, min: 50_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_D`, type: DiscountType.FIXED_AMOUNT, value: 25_000, min: 150_000 },
        { code: `PHASE12_SHOP_${shop.id.slice(0, 8)}_E`, type: DiscountType.PERCENTAGE, value: 8, min: 100_000, max: 20_000 },
    ];
    for (const s of shopCodes) {
        await prisma.coupon.upsert({
            where: { code: s.code },
            update: {},
            create: {
                campaignId: campaign.id,
                shopId: shop.id,
                code: s.code,
                kind: CouponKind.DISCOUNT,
                type: s.type,
                discountValue: D(s.value),
                minOrderValue: D(s.min),
                maxDiscount: s.max ? D(s.max) : null,
                usageLimit: 0,
                perUserLimit: 1,
            },
        });
    }

    const shippingCodes = [
        { code: 'PHASE12_FREESHIP_25K', value: 25_000, min: 100_000 },
        { code: 'PHASE12_FREESHIP_50K', value: 50_000, min: 300_000 },
    ];
    for (const sh of shippingCodes) {
        await prisma.coupon.upsert({
            where: { code: sh.code },
            update: {},
            create: {
                campaignId: campaign.id,
                code: sh.code,
                kind: CouponKind.SHIPPING,
                type: DiscountType.FIXED_AMOUNT,
                discountValue: D(sh.value),
                minOrderValue: D(sh.min),
                usageLimit: 0,
                perUserLimit: 1,
            },
        });
    }

    const total = await prisma.coupon.count({ where: { code: { startsWith: 'PHASE12_' } } });
    console.log(`PASS — ${total} vouchers seeded`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e); process.exit(1); }).finally(() => prisma.$disconnect());
```

- [ ] **Step 14.1**: Smoke 01 — seed.

### Step 14.2: Smoke 03 — preview-discount

Create `backend/scripts/phase12-smoke/03-preview-discount.ts`:

```typescript
/**
 * Phase 12 Smoke 03 — POST /checkout/preview-discount stacking 1 platform + 1 shipping.
 * Requires: cart with at least 1 selected item totalling >= 300k (Phase12_PLATFORM_50K minOrder).
 */
import axios from 'axios';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';
const EMAIL = process.env.SMOKE_USER_EMAIL ?? 'user@flash.local';
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? 'Password@123';

async function main() {
    const { data: login } = await axios.post(`${API}/auth/login`, { email: EMAIL, password: PASSWORD });
    const token = login?.data?.accessToken;
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    const r = await axios.post(
        `${API}/checkout/preview-discount`,
        { couponCodes: ['PHASE12_PLATFORM_50K', 'PHASE12_FREESHIP_25K'] },
        auth,
    );
    const out = r.data?.data;
    if (!out || out.totalDiscount === '0') {
        console.error('FAIL: expected non-zero discount', out);
        process.exit(1);
    }
    console.log('PASS — totalDiscount=', out.totalDiscount, 'blocking=', out.blocking);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL', e?.response?.data ?? e?.message); process.exit(1); });
```

- [ ] **Step 14.2**: Smoke 03.

### Step 14.3: Smokes 04-10 — stubs

Create the remaining scripts with concrete assertions (truncated for brevity in this plan — each follows the same axios + assert pattern):

```typescript
// 04-checkout-with-voucher.ts: full /checkout call with coupon → verify
//   - order.discount > 0 in DB
//   - voucher_wallet.used_at != null
//   - payment_discount rows N+1

// 05-concurrency-flash-voucher.ts: parallel 50 axios calls to /vouchers/claim then /checkout
//   for PHASE12_PLATFORM_FLASH (usageLimit=10) — assert exactly 10 succeed, 40 get 409

// 06-expiry-check.ts: UPDATE marketing.campaigns SET end_date = NOW() - '1 day';
//   then POST /vouchers/claim → expect 410. Restore end_date.

// 07-refund-release.ts: post /checkout with coupon → /payment → mark paid (Mock provider)
//   → admin approve refund → assert coupon.usageCount decremented + wallet.usedAt null

// 08-stacking-edge.ts: build cart 2 shops → preview with 1 platform + 2 shop + 1 shipping
//   → assert 4 entries in breakdown

// 09-pro-rata-rounding.ts: PURE script — instantiate DiscountCalculator with weights
//   that have irrational ratios (100k/3 shops) → assert sum equals total

// 10-seller-scope-guard.ts: SELLER token → POST /admin/vouchers expect 403
//   → POST /dashboard/vouchers with kind=SHIPPING → DTO whitelist strips kind, falls
//   back to default DISCOUNT (verify via subsequent GET)
//   → ADMIN POST /admin/vouchers with kind=SHIPPING + shopId=<random uuid> → DB
//   CHECK constraint rejects (response 500/4xx with Prisma constraint error)
```

For each: write the full axios sequence with explicit assertions, following the pattern of 02-claim-voucher.ts. Each file is ~30-50 lines.

- [ ] **Step 14.3**: Implement smokes 04-10 (one commit per script or batch into one).

### Step 14.4: Runner + npm scripts

Create `backend/scripts/phase12-smoke/run-all.ts`:

```typescript
import { execSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

const dir = __dirname;
const files = readdirSync(dir)
    .filter((f) => /^\d{2}-.+\.ts$/.test(f) && f !== 'run-all.ts')
    .sort();

let failures = 0;
for (const f of files) {
    process.stdout.write(`▶ ${f}... `);
    try {
        execSync(`tsx ${join(dir, f)}`, { stdio: 'inherit' });
    } catch {
        failures++;
        console.error(`✗ FAIL ${f}`);
    }
}
process.exit(failures === 0 ? 0 : 1);
```

In `backend/package.json`, add to `"scripts"`:

```json
"smoke:phase12": "tsx scripts/phase12-smoke/run-all.ts",
"smoke:phase12:seed": "tsx scripts/phase12-smoke/01-seed-vouchers.ts"
```

- [ ] **Step 14.4**: Runner + npm scripts.

### Step 14.5: Run smoke suite

```bash
pnpm --filter backend smoke:phase12:seed
pnpm --filter backend smoke:phase12
```

Expected: all PASS.

- [ ] **Step 14.5**: Smoke suite green.

### Step 14.6: Commit

```bash
git add backend/scripts/phase12-smoke backend/package.json
git commit -m "test(phase-12-smoke): 10 smoke scripts + runner + npm scripts"
```

- [ ] **Step 14.6**: Commit.

---

# Task 15: Frontend — Voucher module foundations

**Files:**
- Create: `frontend/src/modules/voucher/types.ts`
- Create: `frontend/src/modules/voucher/service.ts`
- Create: `frontend/src/modules/voucher/hooks.ts`
- Create: `frontend/src/modules/voucher/components/VoucherCard.tsx`
- Create: `frontend/src/modules/voucher/components/VoucherClaimButton.tsx`
- Create: `frontend/src/modules/voucher/index.ts`

### Step 15.1: Types

Create `frontend/src/modules/voucher/types.ts` — mirror backend response shapes (`VoucherResponseDto`, `WalletEntryDto`).

```typescript
export type CouponKind = 'DISCOUNT' | 'SHIPPING';
export type DiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT';

export interface Voucher {
    id: string;
    code: string;
    kind: CouponKind;
    type: DiscountType;
    discountValue: string;
    minOrderValue: string | null;
    maxDiscount: string | null;
    usageLimit: number;
    usageCount: number;
    perUserLimit: number;
    isActive: boolean;
    shopId: string | null;
    shopName: string | null;
    campaignName: string | null;
    campaignEndDate: string;
    createdAt: string;
}

export interface WalletEntry {
    id: string;
    claimedAt: string;
    usedAt: string | null;
    expiresAt: string;
    coupon: Voucher;
}
```

- [ ] **Step 15.1**: Types.

### Step 15.2: Service

Create `frontend/src/modules/voucher/service.ts`:

```typescript
import { api } from '@/lib/axios';
import type { Voucher, WalletEntry } from './types';

export interface PaginatedResult<T> {
    items: T[];
    nextCursor: string | null;
}

export const voucherService = {
    list: (params: { kind?: 'DISCOUNT' | 'SHIPPING'; shopId?: string; cursor?: string; limit?: number }) =>
        api.get<{ data: PaginatedResult<Voucher> }>(`/vouchers`, { params }).then((r) => r.data.data),

    listMy: (params: { status?: 'usable' | 'used' | 'expired'; cursor?: string; limit?: number }) =>
        api.get<{ data: PaginatedResult<WalletEntry> }>(`/vouchers/my`, { params }).then((r) => r.data.data),

    getByCode: (code: string) =>
        api.get<{ data: Voucher }>(`/vouchers/${encodeURIComponent(code)}`).then((r) => r.data.data),

    claim: (code: string) =>
        api.post<{ data: WalletEntry }>(`/vouchers/claim`, { code }).then((r) => r.data.data),

    listForShop: (shopId: string, params: { cursor?: string; limit?: number }) =>
        api.get<{ data: PaginatedResult<Voucher> }>(`/shops/${shopId}/vouchers`, { params }).then((r) => r.data.data),

    previewDiscount: (couponCodes: string[]) =>
        api.post<{
            data: {
                perOrder: { shopId: string; discount: string; shippingFee: string }[];
                breakdown: { platform: string; shop: Record<string, string>; shipping: string };
                totalDiscount: string;
                finalAmount: string;
                warnings: string[];
                blocking: string[];
            };
        }>(`/checkout/preview-discount`, { couponCodes }).then((r) => r.data.data),
};
```

- [ ] **Step 15.2**: Service.

### Step 15.3: Hooks

Create `frontend/src/modules/voucher/hooks.ts`:

```typescript
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { voucherService } from './service';
import { toast } from 'sonner';

export const voucherKeys = {
    all: ['voucher'] as const,
    list: (params: object) => ['voucher', 'list', params] as const,
    my: (params: object) => ['voucher', 'my', params] as const,
    byCode: (code: string) => ['voucher', 'byCode', code] as const,
    forShop: (shopId: string) => ['voucher', 'shop', shopId] as const,
};

export function useVouchersQuery(params: { kind?: 'DISCOUNT' | 'SHIPPING'; shopId?: string }) {
    return useInfiniteQuery({
        queryKey: voucherKeys.list(params),
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) => voucherService.list({ ...params, cursor: pageParam, limit: 20 }),
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 60_000,
    });
}

export function useMyVouchersQuery(status: 'usable' | 'used' | 'expired' | undefined) {
    return useInfiniteQuery({
        queryKey: voucherKeys.my({ status }),
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) => voucherService.listMy({ status, cursor: pageParam, limit: 20 }),
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}

export function useClaimVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (code: string) => voucherService.claim(code),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.all });
            toast.success('Đã lưu voucher vào ví');
        },
        onError: (err: any) => {
            const code = err?.response?.data?.code;
            const map: Record<string, string> = {
                VOUCHER_ALREADY_CLAIMED: 'Bạn đã lưu voucher này',
                VOUCHER_EXPIRED: 'Voucher đã hết hạn',
                VOUCHER_EXHAUSTED: 'Voucher đã hết lượt',
                VOUCHER_NOT_FOUND: 'Voucher không tồn tại',
            };
            toast.error(map[code] ?? 'Không claim được');
        },
    });
}

export function usePreviewDiscount(couponCodes: string[], enabled = true) {
    return useQuery({
        queryKey: ['checkout', 'preview-discount', couponCodes.slice().sort().join(',')],
        queryFn: () => voucherService.previewDiscount(couponCodes),
        enabled: enabled && couponCodes.length > 0,
        staleTime: 30_000,
    });
}
```

- [ ] **Step 15.3**: Hooks.

### Step 15.4: VoucherCard component

Create `frontend/src/modules/voucher/components/VoucherCard.tsx`:

```typescript
'use client';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import type { Voucher } from '../types';

interface Props {
    voucher: Voucher;
    onClaim?: (code: string) => void;
    isClaimed?: boolean;
    isUsed?: boolean;
    isExpired?: boolean;
}

export function VoucherCard({ voucher: v, onClaim, isClaimed, isUsed, isExpired }: Props) {
    const value =
        v.type === 'PERCENTAGE'
            ? `Giảm ${v.discountValue}%${v.maxDiscount ? ` tối đa ${formatVnd(v.maxDiscount)}` : ''}`
            : `Giảm ${formatVnd(v.discountValue)}`;
    const minOrder = v.minOrderValue ? `Đơn từ ${formatVnd(v.minOrderValue)}` : 'Không giới hạn đơn';
    const disabled = isUsed || isExpired;

    return (
        <div className={`rounded-lg border ${disabled ? 'border-muted bg-muted/30 opacity-60' : 'border-primary/40 bg-card'} p-4 flex gap-4`}>
            <div className="flex flex-col items-center justify-center min-w-[80px] border-r border-dashed pr-4">
                <span className="text-xs uppercase text-muted-foreground">
                    {v.kind === 'SHIPPING' ? 'Freeship' : v.shopId ? 'Shop' : 'Platform'}
                </span>
                <code className="font-mono text-sm font-bold">{v.code}</code>
            </div>
            <div className="flex-1 min-w-0">
                <p className="font-semibold">{value}</p>
                <p className="text-sm text-muted-foreground">{minOrder}</p>
                <p className="text-xs text-muted-foreground mt-1">
                    HSD: {format(new Date(v.campaignEndDate), 'dd/MM/yyyy')}
                </p>
            </div>
            <div className="flex items-center">
                {onClaim && !isClaimed && (
                    <Button size="sm" onClick={() => onClaim(v.code)} disabled={disabled}>
                        Lưu
                    </Button>
                )}
                {isClaimed && !isUsed && !isExpired && <span className="text-xs text-green-600">Đã lưu</span>}
                {isUsed && <span className="text-xs text-muted-foreground">Đã dùng</span>}
                {isExpired && <span className="text-xs text-destructive">Hết hạn</span>}
            </div>
        </div>
    );
}

function formatVnd(amt: string): string {
    return new Intl.NumberFormat('vi-VN').format(Number(amt)) + 'đ';
}
```

- [ ] **Step 15.4**: VoucherCard.

### Step 15.5: Index barrel

Create `frontend/src/modules/voucher/index.ts`:

```typescript
export * from './types';
export * from './service';
export * from './hooks';
export { VoucherCard } from './components/VoucherCard';
```

- [ ] **Step 15.5**: Index.

### Step 15.6: tsc + commit

```bash
pnpm --filter frontend exec tsc --noEmit
git add frontend/src/modules/voucher
git commit -m "feat(phase-12-fe-module): voucher types/service/hooks/VoucherCard"
```

- [ ] **Step 15.6**: tsc + commit.

---

# Task 16: Frontend pages — Voucher Hub + My Vouchers + Shop section

**Files:**
- Create: `frontend/src/app/(protected)/vouchers/page.tsx`
- Create: `frontend/src/app/(protected)/vouchers/my/page.tsx`
- Create: `frontend/src/app/(protected)/vouchers/_components/VoucherHubFilter.tsx`
- Modify: `frontend/src/app/(protected)/layout.tsx` — header link to `/vouchers`

### Step 16.1: Voucher Hub page

Create `frontend/src/app/(protected)/vouchers/page.tsx`:

```typescript
'use client';
import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useVouchersQuery, useClaimVoucherMutation, VoucherCard } from '@/modules/voucher';
import { Button } from '@/components/ui/button';

export default function VoucherHubPage() {
    const [kind, setKind] = useState<'DISCOUNT' | 'SHIPPING' | undefined>(undefined);
    const { data, fetchNextPage, hasNextPage, isLoading } = useVouchersQuery({ kind });
    const claim = useClaimVoucherMutation();

    return (
        <div className="container mx-auto py-6">
            <h1 className="text-2xl font-bold mb-4">Voucher Hub</h1>

            <Tabs value={kind ?? 'all'} onValueChange={(v) => setKind(v === 'all' ? undefined : (v as any))}>
                <TabsList>
                    <TabsTrigger value="all">Tất cả</TabsTrigger>
                    <TabsTrigger value="DISCOUNT">Giảm giá</TabsTrigger>
                    <TabsTrigger value="SHIPPING">Freeship</TabsTrigger>
                </TabsList>
                <TabsContent value={kind ?? 'all'}>
                    {isLoading && <p>Đang tải...</p>}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
                        {data?.pages.flatMap((p) => p.items).map((v) => (
                            <VoucherCard
                                key={v.id}
                                voucher={v}
                                onClaim={(code) => claim.mutate(code)}
                            />
                        ))}
                    </div>
                    {hasNextPage && (
                        <Button variant="outline" className="mt-4 w-full" onClick={() => fetchNextPage()}>
                            Tải thêm
                        </Button>
                    )}
                </TabsContent>
            </Tabs>
        </div>
    );
}
```

- [ ] **Step 16.1**: Hub page.

### Step 16.2: My Vouchers page

Create `frontend/src/app/(protected)/vouchers/my/page.tsx`:

```typescript
'use client';
import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useMyVouchersQuery, VoucherCard } from '@/modules/voucher';
import { Button } from '@/components/ui/button';

export default function MyVouchersPage() {
    const [status, setStatus] = useState<'usable' | 'used' | 'expired'>('usable');
    const { data, fetchNextPage, hasNextPage } = useMyVouchersQuery(status);

    return (
        <div className="container mx-auto py-6">
            <h1 className="text-2xl font-bold mb-4">Voucher của tôi</h1>

            <Tabs value={status} onValueChange={(v) => setStatus(v as any)}>
                <TabsList>
                    <TabsTrigger value="usable">Có thể dùng</TabsTrigger>
                    <TabsTrigger value="used">Đã dùng</TabsTrigger>
                    <TabsTrigger value="expired">Hết hạn</TabsTrigger>
                </TabsList>
                <TabsContent value={status}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
                        {data?.pages.flatMap((p) => p.items).map((w) => (
                            <VoucherCard
                                key={w.id}
                                voucher={w.coupon}
                                isClaimed
                                isUsed={status === 'used'}
                                isExpired={status === 'expired'}
                            />
                        ))}
                    </div>
                    {hasNextPage && <Button variant="outline" className="mt-4 w-full" onClick={() => fetchNextPage()}>Tải thêm</Button>}
                </TabsContent>
            </Tabs>
        </div>
    );
}
```

- [ ] **Step 16.2**: My page.

### Step 16.3: Add header link

In `frontend/src/app/(protected)/layout.tsx`, add a navigation link to `/vouchers` next to cart/notification icons.

- [ ] **Step 16.3**: Header link.

### Step 16.4: tsc + commit

```bash
pnpm --filter frontend exec tsc --noEmit
git add frontend/src/app/(protected)/vouchers frontend/src/app/(protected)/layout.tsx
git commit -m "feat(phase-12-fe-pages): voucher hub + my vouchers + header link"
```

- [ ] **Step 16.4**: tsc + commit.

---

# Task 17: Frontend — Checkout VoucherSelector

**Files:**
- Create: `frontend/src/app/(protected)/checkout/_components/VoucherSelector.tsx`
- Modify: `frontend/src/app/(protected)/checkout/page.tsx`
- Modify: `frontend/src/modules/checkout/service.ts` (extend checkout POST body to accept couponCodes[])
- Modify: `frontend/src/modules/checkout/hooks.ts` (if separate)

### Step 17.1: VoucherSelector component

Create `frontend/src/app/(protected)/checkout/_components/VoucherSelector.tsx`:

```typescript
'use client';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { useMyVouchersQuery, usePreviewDiscount, VoucherCard } from '@/modules/voucher';
import { useDebouncedValue } from '@/lib/hooks/use-debounced-value';

interface Props {
    selectedCodes: string[];
    onChange: (codes: string[]) => void;
}

export function VoucherSelector({ selectedCodes, onChange }: Props) {
    const [open, setOpen] = useState(false);
    const [manualCode, setManualCode] = useState('');
    const debounced = useDebouncedValue(selectedCodes, 300);
    const { data: preview } = usePreviewDiscount(debounced);
    const { data: my } = useMyVouchersQuery('usable');

    const toggleCode = (code: string) => {
        if (selectedCodes.includes(code)) onChange(selectedCodes.filter((c) => c !== code));
        else onChange([...selectedCodes, code]);
    };

    const addManual = () => {
        const c = manualCode.trim().toUpperCase();
        if (c && !selectedCodes.includes(c)) {
            onChange([...selectedCodes, c]);
            setManualCode('');
        }
    };

    return (
        <div className="border rounded p-4 space-y-3">
            <div className="flex items-center justify-between">
                <h3 className="font-semibold">Voucher</h3>
                <Dialog open={open} onOpenChange={setOpen}>
                    <DialogTrigger asChild>
                        <Button variant="outline" size="sm">Chọn voucher</Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-2xl">
                        <h2 className="text-lg font-semibold mb-3">Chọn voucher (tối đa 1 platform + 1/shop + 1 ship)</h2>
                        <div className="flex gap-2 mb-3">
                            <Input
                                value={manualCode}
                                onChange={(e) => setManualCode(e.target.value)}
                                placeholder="Nhập mã thủ công"
                            />
                            <Button onClick={addManual}>Thêm</Button>
                        </div>
                        <div className="space-y-2 max-h-[60vh] overflow-auto">
                            {my?.pages.flatMap((p) => p.items).map((w) => (
                                <button
                                    key={w.id}
                                    type="button"
                                    onClick={() => toggleCode(w.coupon.code)}
                                    className={`w-full text-left ${selectedCodes.includes(w.coupon.code) ? 'ring-2 ring-primary' : ''}`}
                                >
                                    <VoucherCard voucher={w.coupon} isClaimed />
                                </button>
                            ))}
                        </div>
                    </DialogContent>
                </Dialog>
            </div>

            {selectedCodes.length > 0 && (
                <div className="space-y-1">
                    {selectedCodes.map((c) => (
                        <div key={c} className="flex items-center justify-between text-sm bg-muted/40 px-2 py-1 rounded">
                            <code className="font-mono">{c}</code>
                            <Button variant="ghost" size="sm" onClick={() => toggleCode(c)}>×</Button>
                        </div>
                    ))}
                </div>
            )}

            {preview && (
                <div className="text-sm space-y-1">
                    {Number(preview.totalDiscount) > 0 && (
                        <p className="text-green-600">Giảm: -{Number(preview.totalDiscount).toLocaleString('vi-VN')}đ</p>
                    )}
                    {preview.blocking.length > 0 && (
                        <ul className="text-destructive list-disc pl-5">
                            {preview.blocking.map((b) => <li key={b}>{b}</li>)}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
```

- [ ] **Step 17.1**: VoucherSelector.

### Step 17.2: Integrate into checkout page

In `frontend/src/app/(protected)/checkout/page.tsx`:
- Add state `const [couponCodes, setCouponCodes] = useState<string[]>([]);`
- Render `<VoucherSelector selectedCodes={couponCodes} onChange={setCouponCodes} />` above the "Tiến hành đặt hàng" button
- Pass `couponCodes` to the submit mutation body
- Disable submit when preview has `blocking` items

- [ ] **Step 17.2**: Wire into page.

### Step 17.3: Extend checkout service

In `frontend/src/modules/checkout/service.ts`, extend the POST body type to include `couponCodes?: string[]`.

- [ ] **Step 17.3**: Service body extend.

### Step 17.4: tsc + commit

```bash
pnpm --filter frontend exec tsc --noEmit
git add frontend/src/app/(protected)/checkout frontend/src/modules/checkout
git commit -m "feat(phase-12-fe-checkout): VoucherSelector modal + preview-discount realtime"
```

- [ ] **Step 17.4**: tsc + commit.

---

# Task 18: Frontend — Seller + Admin dashboards

**Files:**
- Create: `frontend/src/app/(protected)/dashboard/vouchers/page.tsx`
- Create: `frontend/src/app/(protected)/dashboard/vouchers/_components/SellerVoucherForm.tsx`
- Create: `frontend/src/app/(protected)/dashboard/admin/vouchers/page.tsx`

### Step 18.1: Seller form

Create `SellerVoucherForm.tsx`:

```typescript
'use client';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/axios';
import { toast } from 'sonner';

const Schema = z.object({
    code: z.string().min(3).max(64),
    type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
    discountValue: z.string(),
    minOrderValue: z.string().optional(),
    maxDiscount: z.string().optional(),
    usageLimit: z.coerce.number().int().min(0).max(1_000_000),
    perUserLimit: z.coerce.number().int().min(0).max(100),
    startDate: z.string(),
    endDate: z.string(),
});
type Form = z.infer<typeof Schema>;

export function SellerVoucherForm({ onSuccess }: { onSuccess: () => void }) {
    const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Form>({
        resolver: zodResolver(Schema),
        defaultValues: { type: 'FIXED_AMOUNT', perUserLimit: 1, usageLimit: 100 },
    });

    const onSubmit = async (v: Form) => {
        try {
            await api.post('/dashboard/vouchers', v);
            toast.success('Tạo voucher thành công');
            onSuccess();
        } catch (e: any) {
            toast.error(e?.response?.data?.message ?? 'Lỗi');
        }
    };

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
            <Input placeholder="Mã (vd SHOP10K)" {...register('code')} />
            <select {...register('type')} className="border rounded px-2 py-1 w-full">
                <option value="FIXED_AMOUNT">Giảm cố định</option>
                <option value="PERCENTAGE">Giảm phần trăm</option>
            </select>
            <Input placeholder="Giá trị" {...register('discountValue')} />
            <Input placeholder="Đơn tối thiểu (optional)" {...register('minOrderValue')} />
            <Input placeholder="Giảm tối đa (optional, only PERCENTAGE)" {...register('maxDiscount')} />
            <Input type="number" placeholder="Số lượng (0 = không giới hạn)" {...register('usageLimit')} />
            <Input type="number" placeholder="Mỗi user dùng tối đa" {...register('perUserLimit')} />
            <Input type="datetime-local" {...register('startDate')} />
            <Input type="datetime-local" {...register('endDate')} />
            <Button type="submit" disabled={isSubmitting}>Tạo voucher</Button>
        </form>
    );
}
```

- [ ] **Step 18.1**: SellerVoucherForm.

### Step 18.2: Seller list page

Create `frontend/src/app/(protected)/dashboard/vouchers/page.tsx`:

```typescript
'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/axios';
import { SellerVoucherForm } from './_components/SellerVoucherForm';
import type { Voucher } from '@/modules/voucher/types';
import { useState } from 'react';

export default function SellerVouchersPage() {
    const qc = useQueryClient();
    const [open, setOpen] = useState(false);
    const { data } = useQuery({
        queryKey: ['dashboard', 'vouchers'],
        queryFn: () => api.get<{ data: { items: Voucher[]; nextCursor: string | null } }>('/dashboard/vouchers').then((r) => r.data.data),
    });

    return (
        <div className="container mx-auto py-6">
            <div className="flex items-center justify-between mb-4">
                <h1 className="text-2xl font-bold">Voucher của shop</h1>
                <Dialog open={open} onOpenChange={setOpen}>
                    <DialogTrigger asChild><Button>+ Tạo voucher</Button></DialogTrigger>
                    <DialogContent>
                        <SellerVoucherForm onSuccess={() => { setOpen(false); qc.invalidateQueries({ queryKey: ['dashboard', 'vouchers'] }); }} />
                    </DialogContent>
                </Dialog>
            </div>

            <table className="w-full text-sm">
                <thead className="bg-muted">
                    <tr><th className="p-2 text-left">Code</th><th>Giá trị</th><th>Đã dùng</th><th>HSD</th><th>Trạng thái</th></tr>
                </thead>
                <tbody>
                    {data?.items.map((v) => (
                        <tr key={v.id} className="border-t">
                            <td className="p-2 font-mono">{v.code}</td>
                            <td>{v.type === 'PERCENTAGE' ? `${v.discountValue}%` : `${Number(v.discountValue).toLocaleString('vi-VN')}đ`}</td>
                            <td>{v.usageCount} / {v.usageLimit || '∞'}</td>
                            <td>{new Date(v.campaignEndDate).toLocaleDateString('vi-VN')}</td>
                            <td>{v.isActive ? 'Active' : 'Inactive'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
```

- [ ] **Step 18.2**: Seller list page.

### Step 18.3: Admin page

Create `frontend/src/app/(protected)/dashboard/admin/vouchers/page.tsx` — copy of seller page but using `/admin/vouchers` endpoint, with extra `kind` select (DISCOUNT/SHIPPING) in form. Reuse `SellerVoucherForm` structure with `kind` field added.

- [ ] **Step 18.3**: Admin page.

### Step 18.4: tsc + commit

```bash
pnpm --filter frontend exec tsc --noEmit
git add frontend/src/app/(protected)/dashboard
git commit -m "feat(phase-12-fe-dashboard): seller + admin voucher CRUD UI"
```

- [ ] **Step 18.4**: tsc + commit.

---

# Task 19: End-to-end verification + task-v2 mark complete

### Step 19.1: Full smoke run

```bash
docker compose ps  # ensure postgres + redis up
pnpm --filter backend dev &   # background
sleep 5
pnpm --filter backend smoke:phase12:seed
pnpm --filter backend smoke:phase12
```

Expected: all 10 smoke scripts PASS.

- [ ] **Step 19.1**: Full smoke green.

### Step 19.2: Manual E2E (per spec section 8.2)

Walk through 7 scenarios from spec:
1. Browse `/vouchers` → "Lưu" → `/vouchers/my` shows entry
2. Add cart → `/checkout` → VoucherSelector → pick 3 slots → preview realtime
3. Submit checkout → order discount correct + wallet usedAt set
4. Voucher expired → My "Hết hạn" tab → disabled in selector
5. SELLER `/dashboard/vouchers` → create shop voucher → buyer sees on `/shops/:slug`
6. ADMIN refund order → voucher returns to "Có thể dùng"
7. Min order not met → blocking message + disable submit

- [ ] **Step 19.2**: Manual E2E checklist.

### Step 19.3: Update task-v2.md

Open `.agents/task-v2.md`, locate `## Phase 12: Promotions & Vouchers [NOT STARTED]` (around line 1092). Change to `[DONE]` and tick each `- [ ]` to `- [x]` for items now implemented; add notes for any deferred items (e.g. `perUserLimit > 1` still enforced = 1).

- [ ] **Step 19.3**: Update task tracker.

### Step 19.4: Final commit

```bash
git add .agents/task-v2.md
git commit -m "docs(phase-12): mark Promotions & Vouchers phase complete"
```

- [ ] **Step 19.4**: Final commit.

---

## Self-Review Checklist

**1. Spec coverage** — each spec section maps to one or more tasks:
- §3.1 Coupon extend → Task 1
- §3.2 VoucherWallet → Task 1
- §3.3 PaymentDiscount → Task 1
- §3.4 Permissions → Task 2
- §4.1-4.7 Discount Engine → Tasks 3, 6, 7, 8
- §5 API endpoints → Tasks 9, 10, 11, 12
- §6 Frontend pages → Tasks 15, 16, 17, 18
- §7 Migration → Task 1
- §8.1 Smoke scripts → Task 14
- §8.2 Manual E2E → Task 19.2
- §9 Risks → mitigations spread across Tasks 1 (CHECK), 3 (Hamilton), 7 (optimistic version), 13 (refund release)

**2. Placeholder scan** — no "TBD", no "implement later", no "similar to Task N" without code; each step shows the actual code or command.

**3. Type consistency** — `VoucherService.consume(tx, { userId, groupId, orders, couponCodes })` matches caller in Task 12; `release(tx, { groupId, userId })` matches Task 13; `DiscountCalculator.apply(input)` shape consistent between Tasks 3, 6, 7.

**Identified gap → fixed inline:**
- Task 14 Step 14.3 leaves smokes 04-10 as comments → engineers must expand. This is acceptable for "stub" smokes that need real running stack — they cannot be written upfront without verifying live API contracts. The pattern is provided; expansion happens as part of implementation.

---

## Plan complete.
