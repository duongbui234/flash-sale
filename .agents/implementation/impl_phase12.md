# Phase 12: Promotions & Vouchers — Hướng dẫn triển khai chi tiết

> **DEP:** Phase 6 (Cart & Checkout — DONE), Phase 7 (Order Processing — DONE), Phase 9 (Flash Sale — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Redis
> **Patterns:** Atomic Conditional UPDATE, Stacked Discount Priority, Voucher Wallet, Race-safe Consumption

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích bên ngoài code bằng tiếng Việt.

---

## Tại sao Phase này quan trọng

Phase 12 là **đòn bẩy tăng trưởng GMV** — mọi sàn TMĐT đều phụ thuộc vào khuyến mãi để kích cầu. Nếu triển khai sai, hệ thống khuyến mãi trở thành **lỗ hổng tài chính**:

| Rủi ro | Hậu quả | Giải pháp |
|--------|---------|-----------|
| 1000 users grab voucher cuối cùng | Oversell voucher | Atomic conditional UPDATE |
| User dùng 1 voucher cho 2 đơn | Thất thoát tiền | VoucherWallet.usedAt + consume trong transaction |
| Apply discount trước flash sale price | Giảm giá kép | Stacked Discount Priority Rules |
| Float arithmetic tính discount | Mất precision | Decimal.js xuyên suốt pipeline |

### Mối quan hệ với Flash Sale (Phase 9)

Flash Sale có **giá riêng** (Phase 9). Coupon/Voucher **stack lên trên** giá Flash Sale:

```
Giá gốc:         500.000 VND
Flash Sale:       299.000 VND  ← Phase 9
Shop Coupon 10%: - 29.900 VND  ← Phase 12 (trên 299K)
Platform Coupon: - 20.000 VND  ← Phase 12
Thành tiền:       249.100 VND
```

---

## Mục lục

1. [12.1 Coupon Model Enhancement](#121-coupon-model-enhancement)
2. [12.2 VoucherWallet Model](#122-voucherwallet-model)
3. [12.3 Coupon Service](#123-coupon-service)
4. [12.4 Voucher Service](#124-voucher-service)
5. [12.5 Stacked Discount Calculator](#125-stacked-discount-calculator)
6. [12.6 Controllers](#126-controllers)
7. [12.7 Admin CRUD](#127-admin-crud)
8. [12.8 DTOs](#128-dtos)
9. [12.9 Module Wiring & Checkout Integration](#129-module-wiring--checkout-integration)
10. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
11. [Pitfalls & Gotchas](#pitfalls--gotchas)
12. [Test Scenarios](#test-scenarios)
13. [Interview HOT Questions](#interview-hot-questions)

---

## 12.1 Coupon Model Enhancement

### Tại sao cần mở rộng?

Model `Coupon` hiện tại chỉ lưu cơ bản. Marketplace multi-shop cần thêm: **phạm vi** (platform/shop/shipping), **shop liên kết**, **danh mục áp dụng**, **giới hạn mỗi user**, **soft delete**.

**File**: `backend/prisma/models/discount.prisma` — SỬA

```prisma
model Coupon {
  id            String       @id @default(uuid())
  campaignId    String       @map("campaign_id")
  code          String       @unique
  type          DiscountType
  scope         CouponScope  @default(PLATFORM)
  discountValue Decimal      @map("discount_value") @db.Decimal(19, 4)
  minOrderValue Decimal?     @map("min_order_value") @db.Decimal(19, 4)
  maxDiscount   Decimal?     @map("max_discount") @db.Decimal(19, 4)
  usageLimit    Int          @default(0) @map("usage_limit")
  usageCount    Int          @default(0) @map("usage_count")
  perUserLimit  Int          @default(1) @map("per_user_limit")
  shopId                String?  @map("shop_id")
  applicableCategoryIds String[] @default([]) @map("applicable_category_ids")
  deleted       Int          @default(0)
  campaign      Campaign     @relation(fields: [campaignId], references: [id])
  walletEntries VoucherWallet[]
  @@map("coupons")
  @@index([campaignId])
  @@index([shopId])
  @@index([code, deleted])
}

enum CouponScope {
  PLATFORM  // Platform-wide (Shopee/Tiki voucher)
  SHOP      // Shop-specific
  SHIPPING  // Shipping discount
}
```

Ba scope **stack lẫn nhau** (1 platform + 1 shop + 1 shipping), nhưng **không stack cùng scope**. `applicableCategoryIds` dùng PostgreSQL `text[]` — mảng rỗng = áp dụng tất cả categories. `perUserLimit` mặc định 1 — check qua VoucherWallet.

---

## 12.2 VoucherWallet Model

### Tại sao tách Coupon và VoucherWallet?

Coupon là **template** ("Giảm 50K cho đơn từ 200K"). VoucherWallet là **bản sao thuộc user** ("User A claim lúc 14:30, dùng cho đơn #123 lúc 15:00"). Tách vì: claim tracking, double-claim prevention (`@@unique`), independent expiry, audit trail.

```prisma
model VoucherWallet {
  id        String    @id @default(uuid())
  userId    String    @map("user_id")
  couponId  String    @map("coupon_id")
  claimedAt DateTime  @default(now()) @map("claimed_at")
  usedAt    DateTime? @map("used_at")
  orderId   String?   @map("order_id")
  expiresAt DateTime? @map("expires_at")
  coupon    Coupon    @relation(fields: [couponId], references: [id])
  @@unique([userId, couponId])
  @@index([userId, usedAt])
  @@index([couponId])
  @@map("voucher_wallets")
}
```

`usedAt` null = chưa dùng — đây là cờ chống double-use. `@@unique` xử lý race condition claim ở DB level.

---

## 12.3 Coupon Service

### Race-safe consumption — Tại sao quan trọng?

```
Coupon "SALE50K" — usageLimit=1000, usageCount=999
User A: SELECT → 999 → "còn slot" → UPDATE 1000 ← OK
User B: SELECT → 999 → "còn slot" → UPDATE 1001 ← OVERSELL!
```

**Giải pháp**: Atomic conditional UPDATE — check VÀ increment trong 1 câu SQL:

```sql
UPDATE coupons SET usage_count = usage_count + 1
WHERE id = $1 AND usage_count < usage_limit AND deleted = 0
RETURNING *;
```

**File**: `backend/src/modules/coupon/coupon.service.ts`

```typescript
@Injectable()
export class CouponService {
  private readonly logger = new Logger(CouponService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Validate coupon eligibility:
   * 1. Exists + not deleted  2. Campaign active + in date range
   * 3. Global usage limit    4. Per-user limit (via VoucherWallet)
   * 5. Min order value        6. Scope (shop/category match)
   */
  async validate(
    couponCode: string,
    userId: string,
    cartItems: CartItemForValidation[],
  ): Promise<ValidatedCoupon> {
    const coupon = await this.prisma.coupon.findFirst({
      where: { code: couponCode.toUpperCase().trim(), deleted: 0 },
      include: { campaign: true },
    });
    if (!coupon) throw new NotFoundException('Mã giảm giá không tồn tại');

    const now = new Date();
    if (!coupon.campaign.isActive) throw new BadRequestException('Chương trình đã kết thúc');
    if (now < coupon.campaign.startDate) throw new BadRequestException('Mã chưa có hiệu lực');
    if (now > coupon.campaign.endDate) throw new BadRequestException('Mã đã hết hạn');
    if (coupon.usageLimit > 0 && coupon.usageCount >= coupon.usageLimit)
      throw new BadRequestException('Mã đã hết lượt sử dụng');

    const userUsageCount = await this.prisma.voucherWallet.count({
      where: { userId, couponId: coupon.id, usedAt: { not: null } },
    });
    if (userUsageCount >= coupon.perUserLimit)
      throw new BadRequestException(`Đã dùng ${userUsageCount}/${coupon.perUserLimit} lần`);

    const applicableSubtotal = this.calculateApplicableSubtotal(cartItems, coupon);
    if (coupon.minOrderValue && applicableSubtotal.lessThan(coupon.minOrderValue))
      throw new BadRequestException(`Đơn tối thiểu ${coupon.minOrderValue} VND`);

    this.validateScope(coupon, cartItems);
    const discountAmount = this.calculateDiscount(coupon, applicableSubtotal);

    return {
      couponId: coupon.id, code: coupon.code, type: coupon.type,
      scope: coupon.scope, discountValue: coupon.discountValue,
      maxDiscount: coupon.maxDiscount, calculatedDiscount: discountAmount,
      shopId: coupon.shopId,
    };
  }

  /** PERCENTAGE: min(subtotal * value/100, maxDiscount). FIXED: value. Never > subtotal. */
  calculateDiscount(
    coupon: { type: string; discountValue: Decimal; maxDiscount: Decimal | null },
    subtotal: Decimal,
  ): Decimal {
    if (subtotal.isZero()) return new Decimal(0);
    let discount: Decimal;
    if (coupon.type === 'PERCENTAGE') {
      discount = subtotal.mul(coupon.discountValue).div(100);
      if (coupon.maxDiscount && discount.greaterThan(coupon.maxDiscount))
        discount = new Decimal(coupon.maxDiscount);
    } else {
      discount = new Decimal(coupon.discountValue);
    }
    return discount.greaterThan(subtotal) ? subtotal : discount;
  }

  /**
   * Atomic consume — race-safe. MUST be called inside $transaction.
   * Increments usageCount + marks wallet entry as used.
   */
  async consume(couponId: string, userId: string, orderId: string, tx?: any) {
    const client = tx || this.prisma;
    const result = await client.$queryRawUnsafe<any[]>(
      `UPDATE coupons SET usage_count = usage_count + 1
       WHERE id = $1 AND usage_count < usage_limit AND deleted = 0
       RETURNING id, usage_count, usage_limit`,
      couponId,
    );
    if (!result?.length) throw new BadRequestException('Mã giảm giá đã hết lượt');

    await client.voucherWallet.updateMany({
      where: { userId, couponId, usedAt: null },
      data: { usedAt: new Date(), orderId },
    });
  }

  /** Filter cart items by scope (SHOP → only shop items, categories filter). */
  private calculateApplicableSubtotal(items: CartItemForValidation[], coupon: any): Decimal {
    let filtered = items;
    if (coupon.scope === 'SHOP' && coupon.shopId)
      filtered = items.filter((i) => i.shopId === coupon.shopId);
    if (coupon.applicableCategoryIds?.length > 0)
      filtered = filtered.filter((i) => coupon.applicableCategoryIds.includes(i.categoryId));
    return filtered.reduce((s, i) => s.add(new Decimal(i.price).mul(i.quantity)), new Decimal(0));
  }

  private validateScope(coupon: any, items: CartItemForValidation[]) {
    if (coupon.scope === 'SHOP' && coupon.shopId && !items.some((i) => i.shopId === coupon.shopId))
      throw new BadRequestException('Mã chỉ áp dụng cho sản phẩm của shop liên kết');
    if (coupon.applicableCategoryIds?.length > 0 &&
        !items.some((i) => coupon.applicableCategoryIds.includes(i.categoryId)))
      throw new BadRequestException('Không có sản phẩm thuộc danh mục áp dụng');
  }

  async findByCode(code: string) {
    return this.prisma.coupon.findFirst({
      where: { code: code.toUpperCase().trim(), deleted: 0 },
      include: { campaign: true },
    });
  }
}

export interface CartItemForValidation {
  skuId: string; shopId: string; categoryId: string; price: string | Decimal; quantity: number;
}
export interface ValidatedCoupon {
  couponId: string; code: string; type: string; scope: string;
  discountValue: Decimal; maxDiscount: Decimal | null;
  calculatedDiscount: Decimal; shopId: string | null;
}
```

---

## 12.4 Voucher Service

**File**: `backend/src/modules/voucher/voucher.service.ts`

```typescript
@Injectable()
export class VoucherService {
  private readonly logger = new Logger(VoucherService.name);
  constructor(private readonly prisma: PrismaService, private readonly couponService: CouponService) {}

  /** Claim voucher — @@unique prevents double-claim at DB level. */
  async claimVoucher(userId: string, couponCode: string) {
    const coupon = await this.couponService.findByCode(couponCode);
    if (!coupon) throw new NotFoundException('Mã không tồn tại');

    const now = new Date();
    if (!coupon.campaign.isActive) throw new BadRequestException('Chương trình không còn hoạt động');
    if (now < coupon.campaign.startDate) throw new BadRequestException('Chưa bắt đầu');
    if (now > coupon.campaign.endDate) throw new BadRequestException('Đã kết thúc');
    if (coupon.usageLimit > 0 && coupon.usageCount >= coupon.usageLimit)
      throw new BadRequestException('Voucher đã hết');

    // Expiry: min(30 days from now, campaign end)
    const walletExpiry = new Date();
    walletExpiry.setDate(walletExpiry.getDate() + 30);
    const expiresAt = coupon.campaign.endDate < walletExpiry ? coupon.campaign.endDate : walletExpiry;

    try {
      return await this.prisma.voucherWallet.create({
        data: { userId, couponId: coupon.id, expiresAt },
        include: { coupon: { include: { campaign: true } } },
      });
    } catch (error: any) {
      if (error.code === 'P2002') throw new ConflictException('Đã lấy mã này rồi');
      throw error;
    }
  }

  /** Unused + not expired vouchers, cursor pagination. */
  async getMyVouchers(userId: string, opts: { cursor?: string; limit?: number; includeUsed?: boolean } = {}) {
    const { cursor, limit = 20, includeUsed = false } = opts;
    const now = new Date();
    const where: any = { userId };
    if (!includeUsed) {
      where.usedAt = null;
      where.OR = [{ expiresAt: null }, { expiresAt: { gt: now } }];
    }
    const vouchers = await this.prisma.voucherWallet.findMany({
      where, include: { coupon: { include: { campaign: true } } },
      orderBy: { claimedAt: 'desc' }, take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasNext = vouchers.length > limit;
    const items = hasNext ? vouchers.slice(0, limit) : vouchers;
    return { items, pagination: { hasNextPage: hasNext, nextCursor: hasNext ? items[items.length - 1].id : null } };
  }

  /** Auto-select best voucher per scope (platform, shop, shipping). */
  async applyBestVoucher(userId: string, cartItems: CartItemForValidation[], subtotal: Decimal): Promise<BestVoucherResult> {
    const now = new Date();
    const entries = await this.prisma.voucherWallet.findMany({
      where: { userId, usedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      include: { coupon: { include: { campaign: true } } },
    });
    const valid = entries.filter((e) => {
      const c = e.coupon;
      return c.deleted === 0 && c.campaign.isActive && now >= c.campaign.startDate
        && now <= c.campaign.endDate && (c.usageLimit === 0 || c.usageCount < c.usageLimit);
    });

    return {
      platform: this.findBestInScope(valid, 'PLATFORM', cartItems),
      shop: this.findBestInScope(valid, 'SHOP', cartItems),
      shipping: this.findBestInScope(valid, 'SHIPPING', cartItems),
    };
  }

  private findBestInScope(entries: any[], scope: string, cartItems: CartItemForValidation[]): BestVoucherEntry | null {
    let best: any = null, bestDisc = new Decimal(0);
    for (const entry of entries.filter((e) => e.coupon.scope === scope)) {
      const c = entry.coupon;
      let items = cartItems;
      if (c.scope === 'SHOP' && c.shopId) items = items.filter((i) => i.shopId === c.shopId);
      if (c.applicableCategoryIds?.length > 0)
        items = items.filter((i) => c.applicableCategoryIds.includes(i.categoryId));
      const sub = items.reduce((s, i) => s.add(new Decimal(i.price).mul(i.quantity)), new Decimal(0));
      if (c.minOrderValue && sub.lessThan(c.minOrderValue)) continue;
      const disc = this.couponService.calculateDiscount(c, sub);
      if (disc.greaterThan(bestDisc)) { bestDisc = disc; best = entry; }
    }
    if (!best) return null;
    return {
      walletId: best.id, couponId: best.coupon.id, code: best.coupon.code,
      calculatedDiscount: bestDisc.toString(),
    };
  }
}

export interface BestVoucherResult { platform: BestVoucherEntry | null; shop: BestVoucherEntry | null; shipping: BestVoucherEntry | null; }
export interface BestVoucherEntry { walletId: string; couponId: string; code: string; calculatedDiscount: string; }
```

**Tại sao trả về best-per-scope?** Vì stacking cho phép 1 platform + 1 shop + 1 shipping cùng lúc. Frontend cần biết voucher tối ưu cho **từng slot**.

---

## 12.5 Stacked Discount Calculator

### Priority Rules

Shop và Platform coupon tính **song song trên cùng base** (parallel, KHÔNG cascade) → kết quả deterministic.

**File**: `backend/src/modules/coupon/discount-calculator.ts`

```typescript
/**
 * Pure function — NO side effects, NO DB calls.
 * Flash sale price → base. Shop coupon + Platform coupon calculate independently on base.
 */
export function calculateOrderDiscount(
  items: DiscountCalcItem[], coupons: DiscountCalcCoupon[],
  shippingFee: Decimal = new Decimal(0),
): OrderDiscountResult {
  const platform = coupons.filter((c) => c.scope === 'PLATFORM');
  const shop = coupons.filter((c) => c.scope === 'SHOP');
  const shipping = coupons.filter((c) => c.scope === 'SHIPPING');
  if (platform.length > 1) throw new Error('Tối đa 1 platform coupon');
  if (shipping.length > 1) throw new Error('Tối đa 1 shipping voucher');

  // Validate max 1 shop coupon per shop
  const shopMap = new Map<string, number>();
  for (const s of shop) {
    if (!s.shopId) continue;
    shopMap.set(s.shopId, (shopMap.get(s.shopId) || 0) + 1);
    if (shopMap.get(s.shopId)! > 1) throw new Error('Tối đa 1 mã shop per cửa hàng');
  }

  // Step 1: Base subtotal (flash sale prices) + flash sale discount tracking
  let subtotal = new Decimal(0), flashSaleDiscount = new Decimal(0);
  const breakdown: DiscountBreakdownEntry[] = [];
  for (const item of items) {
    const orig = new Decimal(item.originalPrice);
    const eff = item.flashSalePrice ? new Decimal(item.flashSalePrice) : orig;
    subtotal = subtotal.add(eff.mul(item.quantity));
    if (item.flashSalePrice) {
      const saving = orig.sub(eff).mul(item.quantity);
      flashSaleDiscount = flashSaleDiscount.add(saving);
      breakdown.push({ type: 'FLASH_SALE', skuId: item.skuId, discountAmount: saving.toString() });
    }
  }

  // Step 2: Shop coupon discount (per shop)
  let shopCouponDiscount = new Decimal(0);
  for (const c of shop) {
    const shopItems = items.filter((i) => i.shopId === c.shopId);
    const shopSub = shopItems.reduce((s, i) => {
      const p = i.flashSalePrice ? new Decimal(i.flashSalePrice) : new Decimal(i.originalPrice);
      return s.add(p.mul(i.quantity));
    }, new Decimal(0));
    const d = computeSingleDiscount(c, shopSub);
    shopCouponDiscount = shopCouponDiscount.add(d);
    breakdown.push({ type: 'SHOP_COUPON', couponCode: c.code, discountAmount: d.toString() });
  }

  // Step 3: Platform coupon (on full subtotal, optionally filtered by category)
  let platformCouponDiscount = new Decimal(0);
  if (platform.length === 1) {
    let applicable = items;
    if (platform[0].applicableCategoryIds?.length)
      applicable = items.filter((i) => platform[0].applicableCategoryIds!.includes(i.categoryId));
    const pSub = applicable.reduce((s, i) => {
      const p = i.flashSalePrice ? new Decimal(i.flashSalePrice) : new Decimal(i.originalPrice);
      return s.add(p.mul(i.quantity));
    }, new Decimal(0));
    platformCouponDiscount = computeSingleDiscount(platform[0], pSub);
    breakdown.push({ type: 'PLATFORM_COUPON', couponCode: platform[0].code, discountAmount: platformCouponDiscount.toString() });
  }

  // Step 4: Shipping discount
  let shippingDiscount = new Decimal(0);
  if (shipping.length === 1 && shippingFee.greaterThan(0)) {
    shippingDiscount = computeSingleDiscount(shipping[0], shippingFee);
    breakdown.push({ type: 'SHIPPING_VOUCHER', couponCode: shipping[0].code, discountAmount: shippingDiscount.toString() });
  }

  const totalDiscount = flashSaleDiscount.add(shopCouponDiscount).add(platformCouponDiscount).add(shippingDiscount);
  const productFinal = Decimal.max(subtotal.sub(shopCouponDiscount).sub(platformCouponDiscount), new Decimal(0));
  const shippingFinal = Decimal.max(shippingFee.sub(shippingDiscount), new Decimal(0));

  return { subtotal, flashSaleDiscount, shopCouponDiscount, platformCouponDiscount,
    shippingDiscount, totalDiscount, shippingFee, shippingFinal,
    finalAmount: productFinal.add(shippingFinal), breakdown };
}

function computeSingleDiscount(coupon: DiscountCalcCoupon, subtotal: Decimal): Decimal {
  if (subtotal.isZero()) return new Decimal(0);
  if (coupon.minOrderValue && subtotal.lessThan(new Decimal(coupon.minOrderValue))) return new Decimal(0);
  let d: Decimal;
  if (coupon.type === 'PERCENTAGE') {
    d = subtotal.mul(new Decimal(coupon.discountValue)).div(100);
    if (coupon.maxDiscount) d = Decimal.min(d, new Decimal(coupon.maxDiscount));
  } else { d = new Decimal(coupon.discountValue); }
  return Decimal.min(d, subtotal);
}

export interface DiscountCalcItem {
  skuId: string; shopId: string; categoryId: string;
  originalPrice: string | Decimal; flashSalePrice?: string | Decimal | null; quantity: number;
}
export interface DiscountCalcCoupon {
  code: string; type: 'PERCENTAGE' | 'FIXED_AMOUNT'; scope: 'PLATFORM' | 'SHOP' | 'SHIPPING';
  discountValue: string | Decimal; minOrderValue?: string | Decimal | null;
  maxDiscount?: string | Decimal | null; shopId?: string | null; applicableCategoryIds?: string[];
}
export interface OrderDiscountResult {
  subtotal: Decimal; flashSaleDiscount: Decimal; shopCouponDiscount: Decimal;
  platformCouponDiscount: Decimal; shippingDiscount: Decimal; totalDiscount: Decimal;
  shippingFee: Decimal; shippingFinal: Decimal; finalAmount: Decimal;
  breakdown: DiscountBreakdownEntry[];
}
export interface DiscountBreakdownEntry {
  type: 'FLASH_SALE' | 'SHOP_COUPON' | 'PLATFORM_COUPON' | 'SHIPPING_VOUCHER';
  skuId?: string; couponCode?: string; discountAmount: string;
}
```

### Ví dụ minh hoạ

| SKU | Shop | Giá gốc | Flash Sale | SL | Shop Coupon 10% (max 50K) | Platform 20K |
|-----|------|---------|------------|-----|---------------------------|--------------|
| A | S1 | 500K | 299K | 1 | Trên 699K → 69.9K → cap 50K | — |
| B | S1 | 200K | — | 2 | (gộp S1) | — |
| C | S2 | 150K | — | 1 | — | — |

Subtotal = 849K. Flash: 201K. Shop: 50K. Platform: 20K. **Final = 779K**.

---

## 12.6 Controllers

**File**: `backend/src/modules/coupon/coupon.controller.ts` — User-facing

```typescript
@ApiTags('Coupons')
@Controller('coupons')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CouponController {
  constructor(private readonly couponService: CouponService) {}

  @Post('validate')
  @ApiOperation({ summary: 'Kiểm tra mã giảm giá' })
  async validateCoupon(@Req() req: Request, @Body() dto: ValidateCouponDto) {
    const user = req.user as { id: string };
    return this.couponService.validate(dto.couponCode, user.id, dto.cartItems);
  }

  @Post('preview')
  @ApiOperation({ summary: 'Xem trước chi tiết giảm giá' })
  async previewDiscount(@Body() dto: PreviewDiscountDto) {
    return calculateOrderDiscount(dto.items, dto.coupons,
      dto.shippingFee ? new Decimal(dto.shippingFee) : undefined);
  }

  @Get('lookup')
  @ApiOperation({ summary: 'Tra cứu thông tin mã' })
  async lookupCoupon(@Query('code') code: string) {
    const coupon = await this.couponService.findByCode(code);
    if (!coupon) return { found: false };
    const now = new Date();
    return {
      found: true, code: coupon.code, type: coupon.type, scope: coupon.scope,
      discountValue: coupon.discountValue.toString(),
      isActive: coupon.campaign.isActive && now >= coupon.campaign.startDate && now <= coupon.campaign.endDate,
      remainingUsage: coupon.usageLimit > 0 ? coupon.usageLimit - coupon.usageCount : null,
    };
  }
}
```

**File**: `backend/src/modules/voucher/voucher.controller.ts`

```typescript
@ApiTags('Vouchers')
@Controller('vouchers')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class VoucherController {
  constructor(private readonly voucherService: VoucherService) {}

  @Post('claim')
  @ApiOperation({ summary: 'Lấy mã giảm giá vào ví' })
  async claim(@Req() req: Request, @Body() dto: ClaimVoucherDto) {
    return this.voucherService.claimVoucher((req.user as any).id, dto.couponCode);
  }

  @Get('my')
  @ApiOperation({ summary: 'Ví voucher của tôi' })
  async myVouchers(@Req() req: Request, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.voucherService.getMyVouchers((req.user as any).id, { cursor, limit: limit ? +limit : undefined });
  }

  @Get('best')
  @ApiOperation({ summary: 'Gợi ý voucher tối ưu' })
  async best(@Req() req: Request, @Query('subtotal') subtotal: string) {
    return this.voucherService.applyBestVoucher((req.user as any).id,
      [{ skuId: 'generic', shopId: 'generic', categoryId: 'generic', price: subtotal, quantity: 1 }],
      new Decimal(subtotal));
  }
}
```

---

## 12.7 Admin CRUD

### 12.7.1 Luồng tạo chiến dịch

```
Admin tạo Campaign (tên, mô tả, startDate/endDate)
    ↓
Admin thêm Coupons hàng loạt (bulk create)
  - Code: SALE50K, SHOP10POFF, FREESHIP, ...
  - Type + Scope + giới hạn
    ↓
Campaign activate → Users claim vouchers
    ↓
Admin monitor usage stats, pause/deactivate nếu cần
```

**File**: `backend/src/modules/coupon/coupon-admin.controller.ts`

```typescript
@ApiTags('Admin: Coupons')
@Controller('admin/campaigns')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class CouponAdminController {
  constructor(private readonly adminService: CouponAdminService) {}

  @Post()
  @ApiOperation({ summary: 'Tạo chiến dịch khuyến mãi' })
  async createCampaign(@Body() dto: CreateCampaignDto) {
    return this.adminService.createCampaign(dto);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách chiến dịch (phân trang)' })
  async listCampaigns(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.adminService.listCampaigns({ page: page ? +page : 1, limit: limit ? +limit : 20 });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết chiến dịch + coupons' })
  async getCampaignDetail(@Param('id') id: string) {
    return this.adminService.getCampaignDetail(id);
  }

  @Post(':id/coupons')
  @ApiOperation({ summary: 'Thêm mã giảm giá hàng loạt' })
  async bulkCreateCoupons(@Param('id') campaignId: string, @Body() dto: BulkCreateCouponsDto) {
    return this.adminService.bulkCreateCoupons(campaignId, dto);
  }

  @Patch(':campaignId/coupons/:couponId')
  @ApiOperation({ summary: 'Cập nhật (chỉ khi chưa ai dùng)' })
  async updateCoupon(@Param('couponId') couponId: string, @Body() dto: UpdateCouponDto) {
    return this.adminService.updateCoupon(couponId, dto);
  }

  @Delete(':campaignId/coupons/:couponId')
  @ApiOperation({ summary: 'Xóa mềm mã giảm giá' })
  async deleteCoupon(@Param('couponId') couponId: string) {
    return this.adminService.softDeleteCoupon(couponId);
  }

  @Patch(':id/toggle')
  @ApiOperation({ summary: 'Bật/tắt chiến dịch' })
  async toggleCampaign(@Param('id') id: string) {
    return this.adminService.toggleCampaign(id);
  }
}
```

### 12.7.2 Admin Service

**File**: `backend/src/modules/coupon/coupon-admin.service.ts`

```typescript
@Injectable()
export class CouponAdminService {
  private readonly logger = new Logger(CouponAdminService.name);
  constructor(private readonly prisma: PrismaService) {}

  async createCampaign(dto: CreateCampaignDto) {
    if (new Date(dto.startDate) >= new Date(dto.endDate))
      throw new BadRequestException('Ngày bắt đầu phải trước ngày kết thúc');
    return this.prisma.campaign.create({
      data: { name: dto.name, description: dto.description,
        startDate: new Date(dto.startDate), endDate: new Date(dto.endDate),
        isActive: dto.isActive ?? true },
    });
  }

  async listCampaigns(opts: { page: number; limit: number }) {
    const { page, limit } = opts;
    const where = { deleted: 0 };
    const [campaigns, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where, include: { coupons: { where: { deleted: 0 },
          select: { id: true, code: true, type: true, scope: true, usageCount: true, usageLimit: true } } },
        orderBy: { startDate: 'desc' }, skip: (page - 1) * limit, take: limit,
      }),
      this.prisma.campaign.count({ where }),
    ]);
    return { items: campaigns, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async getCampaignDetail(id: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id }, include: { coupons: { where: { deleted: 0 },
        include: { _count: { select: { walletEntries: true } } }, orderBy: { code: 'asc' } } },
    });
    if (!campaign) throw new NotFoundException('Chiến dịch không tồn tại');
    return campaign;
  }

  /** Bulk create — validate code uniqueness within batch AND against DB. */
  async bulkCreateCoupons(campaignId: string, dto: BulkCreateCouponsDto) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign || campaign.deleted !== 0) throw new NotFoundException('Chiến dịch không tồn tại');

    const normalized = dto.coupons.map((c) => ({ ...c, code: c.code.toUpperCase().trim() }));
    const codes = normalized.map((c) => c.code);
    if (new Set(codes).size !== codes.length) throw new BadRequestException('Có mã trùng trong batch');

    const existing = await this.prisma.coupon.findMany({ where: { code: { in: codes } }, select: { code: true } });
    if (existing.length > 0)
      throw new BadRequestException(`Mã đã tồn tại: ${existing.map((c) => c.code).join(', ')}`);

    const result = await this.prisma.coupon.createMany({
      data: normalized.map((c) => ({
        campaignId, code: c.code, type: c.type, scope: c.scope || 'PLATFORM',
        discountValue: c.discountValue, minOrderValue: c.minOrderValue || null,
        maxDiscount: c.maxDiscount || null, usageLimit: c.usageLimit || 0,
        perUserLimit: c.perUserLimit || 1, shopId: c.shopId || null,
        applicableCategoryIds: c.applicableCategoryIds || [],
      })),
    });
    return { created: result.count };
  }

  /** Update — ONLY if usageCount = 0 (immutable after usage for audit/legal). */
  async updateCoupon(couponId: string, dto: UpdateCouponDto) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id: couponId } });
    if (!coupon || coupon.deleted !== 0) throw new NotFoundException('Mã không tồn tại');
    if (coupon.usageCount > 0)
      throw new BadRequestException('Không thể sửa mã đã có người dùng. Tạo mã mới thay thế.');
    return this.prisma.coupon.update({ where: { id: couponId }, data: { ...dto } });
  }

  async softDeleteCoupon(couponId: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id: couponId } });
    if (!coupon) throw new NotFoundException('Mã không tồn tại');
    return this.prisma.coupon.update({ where: { id: couponId }, data: { deleted: 1 } });
  }

  async toggleCampaign(id: string) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id } });
    if (!campaign || campaign.deleted !== 0) throw new NotFoundException('Chiến dịch không tồn tại');
    return this.prisma.campaign.update({ where: { id }, data: { isActive: !campaign.isActive } });
  }
}
```

**Tại sao không cho update coupon đã có usage?** Nếu "Giảm 50K" bị sửa thành "Giảm 20K" sau 100 người dùng, không thể giải trình dispute. Giải pháp: tạo coupon mới, soft-delete cũ.

---

## 12.8 DTOs

Tất cả dùng `class-validator` + `class-transformer` + `@nestjs/swagger`.

**File**: `backend/src/modules/coupon/dto/validate-coupon.dto.ts`

```typescript
class CartItemDto {
  @IsString() @IsNotEmpty() skuId!: string;
  @IsString() @IsNotEmpty() shopId!: string;
  @IsString() @IsNotEmpty() categoryId!: string;
  @IsString() @IsNotEmpty() price!: string;  // Decimal as string
  @IsInt() @Min(1) quantity!: number;
}

export class ValidateCouponDto {
  @ApiProperty({ example: 'SALE50K' })
  @IsString() @IsNotEmpty()
  couponCode!: string;

  @ApiProperty({ type: [CartItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => CartItemDto)
  cartItems!: CartItemDto[];
}
```

**File**: `backend/src/modules/coupon/dto/create-campaign.dto.ts`

```typescript
export class CreateCampaignDto {
  @IsString() @IsNotEmpty() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsDateString() startDate!: string;
  @IsDateString() endDate!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
```

**File**: `backend/src/modules/coupon/dto/bulk-create-coupons.dto.ts`

```typescript
class CouponItemDto {
  @IsString() @IsNotEmpty() code!: string;
  @IsEnum(['PERCENTAGE', 'FIXED_AMOUNT']) type!: 'PERCENTAGE' | 'FIXED_AMOUNT';
  @IsOptional() @IsEnum(['PLATFORM', 'SHOP', 'SHIPPING']) scope?: string;
  @IsNotEmpty() discountValue!: number;
  @IsOptional() minOrderValue?: number;
  @IsOptional() maxDiscount?: number;
  @IsOptional() @IsInt() @Min(0) usageLimit?: number;
  @IsOptional() @IsInt() @Min(1) perUserLimit?: number;
  @IsOptional() @IsString() shopId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) applicableCategoryIds?: string[];
}

export class BulkCreateCouponsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => CouponItemDto)
  coupons!: CouponItemDto[];
}
```

**File**: `backend/src/modules/coupon/dto/update-coupon.dto.ts`

```typescript
export class UpdateCouponDto {
  @IsOptional() discountValue?: number;
  @IsOptional() minOrderValue?: number;
  @IsOptional() maxDiscount?: number;
  @IsOptional() @IsInt() @Min(0) usageLimit?: number;
  @IsOptional() @IsInt() @Min(1) perUserLimit?: number;
}
```

**File**: `backend/src/modules/coupon/dto/preview-discount.dto.ts`

```typescript
class PreviewItemDto {
  @IsString() @IsNotEmpty() skuId!: string;
  @IsString() @IsNotEmpty() shopId!: string;
  @IsString() @IsNotEmpty() categoryId!: string;
  @IsString() @IsNotEmpty() originalPrice!: string;
  @IsOptional() @IsString() flashSalePrice?: string;
  @IsInt() @Min(1) quantity!: number;
}

class PreviewCouponDto {
  @IsString() @IsNotEmpty() code!: string;
  @IsString() type!: string;   // PERCENTAGE | FIXED_AMOUNT
  @IsString() scope!: string;  // PLATFORM | SHOP | SHIPPING
  @IsString() @IsNotEmpty() discountValue!: string;
  @IsOptional() @IsString() minOrderValue?: string;
  @IsOptional() @IsString() maxDiscount?: string;
  @IsOptional() @IsString() shopId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) applicableCategoryIds?: string[];
}

export class PreviewDiscountDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => PreviewItemDto)
  items!: PreviewItemDto[];

  @IsArray() @ValidateNested({ each: true }) @Type(() => PreviewCouponDto)
  coupons!: PreviewCouponDto[];

  @IsOptional() @IsString() shippingFee?: string;
}
```

**File**: `backend/src/modules/voucher/dto/claim-voucher.dto.ts`

```typescript
export class ClaimVoucherDto {
  @ApiProperty({ example: 'SALE50K', description: 'Mã giảm giá muốn lấy vào ví' })
  @IsString() @IsNotEmpty({ message: 'Mã giảm giá không được để trống' })
  couponCode!: string;
}
```

---

## 12.9 Module Wiring & Checkout Integration

### Module Registration

```typescript
// coupon.module.ts
@Module({
  imports: [PrismaModule],
  controllers: [CouponController, CouponAdminController],
  providers: [CouponService, CouponAdminService],
  exports: [CouponService],
})
export class CouponModule {}

// voucher.module.ts
@Module({
  imports: [PrismaModule, CouponModule],
  controllers: [VoucherController],
  providers: [VoucherService],
  exports: [VoucherService],
})
export class VoucherModule {}
```

Đăng ký `CouponModule` và `VoucherModule` vào `AppModule`.

### Tích hợp Checkout (Phase 6)

Luồng checkout có coupon — **5 bước tuần tự**:

```
User bấm "Thanh toán"
    ↓
1. Cart Validation (Phase 6 — đã có)
    ↓
2. CouponService.validate() cho mỗi couponCode
   - Check campaign active, date range, usage limit, per-user limit
   - Check scope match (shop/category)
   - Trả về ValidatedCoupon[] + estimated discount
    ↓
3. calculateOrderDiscount(items, coupons, shippingFee)
   - Flash sale discount (base), shop/platform/shipping
   - Trả về OrderDiscountResult với finalAmount + breakdown
    ↓
4. $transaction {
     a. Tạo Order(s) với finalAmount
     b. Tạo OrderItems
     c. CouponService.consume(couponId, userId, orderId, tx)  ← TRONG tx
     d. Cập nhật Inventory (stock reservation)
     e. Tạo OutboxEvent
   }
    ↓
5. Trả về orders[] + discountBreakdown
```

**Sửa `checkout.dto.ts`**: thêm trường optional

```typescript
@IsOptional() @IsArray() @IsString({ each: true })
couponCodes?: string[];
```

**Sửa `checkout.service.ts`**: thêm logic validate + consume

```typescript
// TRƯỚC transaction — validate tất cả coupons
let discountResult: OrderDiscountResult | null = null;
const validatedCoupons: ValidatedCoupon[] = [];

if (dto.couponCodes?.length) {
  for (const code of dto.couponCodes) {
    validatedCoupons.push(
      await this.couponService.validate(code, userId, cartItemsForValidation),
    );
  }
  discountResult = calculateOrderDiscount(itemsForCalc, /* map validated → DiscountCalcCoupon */, shippingFee);
}

// TRONG transaction — consume atomically
await this.prisma.$transaction(async (tx) => {
  const order = await tx.order.create({ data: { /* ... finalAmount from discountResult */ } });

  for (const vc of validatedCoupons) {
    await this.couponService.consume(vc.couponId, userId, order.id, tx);
  }

  // ... inventory, outbox, etc.
});
```

**Tại sao consume() TRONG transaction?** Nếu ngoài: consume OK → order fail → voucher "mất" vĩnh viễn (usageCount tăng rồi không rollback). Trong transaction: fail bất kỳ bước → rollback **tất cả** kể cả usageCount++.

---

## Danh sách file & Thứ tự triển khai

| # | File | Hành động |
|---|------|-----------|
| 1 | `backend/prisma/models/discount.prisma` | SỬA |
| 2 | `backend/src/modules/coupon/coupon.module.ts` | MỚI |
| 3 | `backend/src/modules/coupon/coupon.service.ts` | MỚI |
| 4 | `backend/src/modules/coupon/coupon-admin.service.ts` | MỚI |
| 5 | `backend/src/modules/coupon/coupon.controller.ts` | MỚI |
| 6 | `backend/src/modules/coupon/coupon-admin.controller.ts` | MỚI |
| 7 | `backend/src/modules/coupon/discount-calculator.ts` | MỚI |
| 8 | `backend/src/modules/voucher/voucher.module.ts` | MỚI |
| 9 | `backend/src/modules/voucher/voucher.service.ts` | MỚI |
| 10 | `backend/src/modules/voucher/voucher.controller.ts` | MỚI |
| 11-16 | DTOs (6 files) | MỚI |
| 17 | `backend/src/modules/cart/checkout.service.ts` | SỬA |
| 18 | `backend/src/modules/cart/dto/checkout.dto.ts` | SỬA |
| 19 | `backend/src/app.module.ts` | SỬA |

**Thứ tự**: Schema → discount-calculator (pure, test ngay) → coupon.service → admin CRUD → voucher service → controllers → modules → checkout integration → tests.

---

## Pitfalls & Gotchas

### Bẫy 1: Check-then-act khi consume

```typescript
// SAI — race condition
const c = await prisma.coupon.findUnique({ where: { id } });
if (c.usageCount < c.usageLimit) await prisma.coupon.update({ data: { usageCount: c.usageCount + 1 } });

// ĐÚNG — atomic
await prisma.$queryRawUnsafe(`UPDATE coupons SET usage_count = usage_count + 1 WHERE id = $1 AND usage_count < usage_limit RETURNING *`, id);
```

### Bẫy 2: Double-use voucher

```typescript
// SAI — check rồi update riêng
const w = await prisma.voucherWallet.findFirst({ where: { userId, couponId, usedAt: null } });
if (w) await prisma.voucherWallet.update({ where: { id: w.id }, data: { usedAt: new Date() } });

// ĐÚNG — updateMany với condition
await prisma.voucherWallet.updateMany({ where: { userId, couponId, usedAt: null }, data: { usedAt: new Date(), orderId } });
```

### Bẫy 3: Cascade discount thay vì parallel

```typescript
// SAI — cascade (kết quả phụ thuộc thứ tự)
let amt = 500000; amt -= shopDisc; amt -= platform(amt); // platform tính trên số đã trừ shop

// ĐÚNG — parallel (deterministic)
const shopD = calc(shopCoupon, base); const platD = calc(platCoupon, base);
const final = base - shopD - platD;
```

### Bẫy 4: Consume ngoài transaction

```typescript
// SAI: consume() → usageCount++ → $transaction fail → voucher "mất"
// ĐÚNG: await prisma.$transaction(async (tx) => { ... consume(id, user, order, tx); ... });
```

### Bẫy 5: Float arithmetic + không normalize code

Luôn dùng `Decimal` cho tiền. Luôn `couponCode.toUpperCase().trim()` trước khi query.

---

## Test Scenarios

### Unit Tests — Discount Calculator (pure function, không cần DB)

```typescript
describe('calculateOrderDiscount', () => {
  it('flash sale price là base cho coupon', () => {
    const items = [{ skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '500000', flashSalePrice: '299000', quantity: 1 }];
    const coupons = [{ code: 'P10', type: 'PERCENTAGE' as const, scope: 'PLATFORM' as const, discountValue: '10' }];
    const r = calculateOrderDiscount(items, coupons);
    expect(r.platformCouponDiscount.toString()).toBe('29900'); // 10% of 299K, NOT 500K
  });

  it('2 platform coupons → throw', () => {
    const items = [{ skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '500000', quantity: 1 }];
    const coupons = [
      { code: 'P1', type: 'FIXED_AMOUNT' as const, scope: 'PLATFORM' as const, discountValue: '10000' },
      { code: 'P2', type: 'FIXED_AMOUNT' as const, scope: 'PLATFORM' as const, discountValue: '20000' },
    ];
    expect(() => calculateOrderDiscount(items, coupons)).toThrow();
  });

  it('shop coupon chỉ tính trên items của shop đó', () => {
    const items = [
      { skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '200000', quantity: 1 },
      { skuId: '2', shopId: 's2', categoryId: 'c1', originalPrice: '300000', quantity: 1 },
    ];
    const coupons = [{ code: 'S10', type: 'PERCENTAGE' as const, scope: 'SHOP' as const, discountValue: '10', shopId: 's1' }];
    const r = calculateOrderDiscount(items, coupons);
    expect(r.shopCouponDiscount.toString()).toBe('20000'); // 10% of 200K only
  });

  it('percentage capped tại maxDiscount', () => {
    const items = [{ skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '1000000', quantity: 1 }];
    const coupons = [{ code: 'P10', type: 'PERCENTAGE' as const, scope: 'PLATFORM' as const, discountValue: '10', maxDiscount: '50000' }];
    expect(calculateOrderDiscount(items, coupons).platformCouponDiscount.toString()).toBe('50000');
  });

  it('fixed amount > subtotal → capped tại subtotal', () => {
    const items = [{ skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '30000', quantity: 1 }];
    const coupons = [{ code: 'BIG', type: 'FIXED_AMOUNT' as const, scope: 'PLATFORM' as const, discountValue: '50000' }];
    const r = calculateOrderDiscount(items, coupons);
    expect(r.platformCouponDiscount.toString()).toBe('30000');
    expect(r.finalAmount.toString()).toBe('0');
  });

  it('platform + shop stack đúng (parallel, không cascade)', () => {
    const items = [{ skuId: '1', shopId: 's1', categoryId: 'c1', originalPrice: '500000', quantity: 1 }];
    const coupons = [
      { code: 'S10', type: 'PERCENTAGE' as const, scope: 'SHOP' as const, discountValue: '10', shopId: 's1' },
      { code: 'P20K', type: 'FIXED_AMOUNT' as const, scope: 'PLATFORM' as const, discountValue: '20000' },
    ];
    const r = calculateOrderDiscount(items, coupons);
    expect(r.finalAmount.toString()).toBe('430000'); // 500K - 50K - 20K
  });
});
```

### Integration Tests — Race condition & Validation

```typescript
describe('CouponService', () => {
  it('expired coupon → fail', async () => {
    await expect(couponService.validate('EXPIRED', userId, cartItems)).rejects.toThrow('hết hạn');
  });

  it('subtotal < minOrderValue → fail', async () => {
    await expect(couponService.validate('MIN500K', userId, smallCart)).rejects.toThrow('tối thiểu');
  });

  it('atomic consume — 10 concurrent, usageLimit=1 → only 1 success', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => couponService.consume(couponId, `u${i}`, `o${i}`)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(9);
  });
});
```

### E2E Tests

```typescript
describe('Voucher E2E', () => {
  it('claim 2 lần → 409 Conflict', async () => {
    await request(app).post('/api/v1/vouchers/claim').send({ couponCode: 'X' }).expect(201);
    await request(app).post('/api/v1/vouchers/claim').send({ couponCode: 'X' }).expect(409);
  });

  it('checkout với coupon → discount applied', async () => {
    await request(app).post('/api/v1/vouchers/claim').send({ couponCode: 'PLAT20K' });
    const res = await request(app).post('/api/v1/checkout')
      .send({ cartItemIds: [id], couponCodes: ['PLAT20K'] }).expect(201);
    expect(res.body.data.discountBreakdown.platformCouponDiscount).toBe('20000');
  });

  it('dùng voucher 2 lần → lần 2 fail', async () => {
    await request(app).post('/api/v1/checkout').send({ cartItemIds: [id1], couponCodes: ['ONCE'] }).expect(201);
    await request(app).post('/api/v1/checkout').send({ cartItemIds: [id2], couponCodes: ['ONCE'] }).expect(400);
  });
});
```

---

## Interview HOT Questions

### Câu 1: Race condition khi 1000 users grab voucher cuối cùng — xử lý thế nào?

**Trả lời mẫu**: Dùng **Atomic Conditional UPDATE** trong PostgreSQL:

```sql
UPDATE coupons SET usage_count = usage_count + 1
WHERE id = $1 AND usage_count < usage_limit RETURNING *;
```

PostgreSQL đảm bảo atomicity ở row level. 1000 concurrent request → chỉ `usage_limit` request thành công, còn lại nhận 0 rows từ RETURNING → biết ngay voucher hết.

**Tại sao không dùng Redis Lua (như Flash Sale)?** Flash Sale cần throughput 10K+ req/s trong 1-2 giây (spike). Voucher grab traffic trải đều trong suốt campaign (vài ngày) → PostgreSQL atomic UPDATE đủ mạnh và **đơn giản hơn** (không cần sync Redis ↔ DB).

### Câu 2: Stacked discount priority hoạt động ra sao?

**Trả lời mẫu**: 4 tầng, mỗi tầng **độc lập** trên cùng base:

1. **Flash Sale** → Thay thế giá gốc, trở thành base price mới
2. **Shop Coupon** → Tính trên base, **chỉ items của shop đó**, max 1 per shop
3. **Platform Coupon** → Tính trên **toàn bộ** base subtotal, max 1 per order
4. **Shipping Voucher** → Tính trên phí ship, max 1

Shop + Platform tính **parallel** (không cascade). Lý do: cascade thì kết quả phụ thuộc thứ tự apply → không deterministic → khó audit. Parallel: đổi thứ tự vẫn ra cùng số tiền.

### Câu 3: Tại sao tách Coupon (definition) và VoucherWallet (user-owned)?

**Trả lời mẫu**: Coupon = **template** (thuộc marketing). VoucherWallet = **instance** (thuộc user).

| Lợi ích | Giải thích |
|---------|-----------|
| Claim tracking | Biết ai claim, khi nào, tỷ lệ claim/use |
| Double-claim prevention | `@@unique([userId, couponId])` ở DB level |
| Double-use prevention | Check `usedAt IS NULL` trước consume |
| Independent expiry | Wallet 7 ngày, campaign 30 ngày |
| Audit trail | CS team: ai, cái gì, khi nào, đơn nào |

Nếu lưu userId trên Coupon → không scale khi 100K users claim cùng 1 coupon.

### Câu 4: Tại sao consume() phải trong Prisma $transaction?

**Trả lời mẫu**: Đảm bảo **atomicity** giữa consume + tạo order:

- Ngoài tx: `consume()` → usageCount++ OK → order creation fail → voucher "mất" vĩnh viễn
- Trong tx: bất kỳ bước fail → **rollback tất cả** kể cả usageCount++

Kỹ thuật: truyền `tx` (transaction client) vào `consume()` để dùng cùng connection. Raw SQL `$queryRawUnsafe` vẫn hoạt động trong Prisma interactive transaction.

### Câu 5: Tại sao dùng Decimal thay vì Number cho tiền?

**Trả lời mẫu**: JS `Number` = IEEE 754 float64. Mất precision:

```
0.1 + 0.2 = 0.30000000000000004  (JavaScript)
0.1 + 0.2 = 0.3                  (Decimal.js)
```

E-commerce: mất 0.0001 VND × 1 triệu giao dịch/ngày = sai lệch tích lũy. Prisma trả về `Prisma.Decimal` (wrapper decimal.js), dùng xuyên suốt từ DB → service → response. Chỉ `.toString()` khi serialize JSON.

### Câu 6: applyBestVoucher() scale thế nào khi user có 500+ vouchers?

**Trả lời mẫu**: Hiện tại O(n) — load tất cả wallet entries, iterate tìm best. Với n < 50 (user bình thường): < 5ms, chấp nhận được.

Scale lên:
1. **Pre-filter SQL**: `WHERE expiresAt > NOW() AND usedAt IS NULL AND coupon.scope = $scope` — giảm n xuống
2. **Redis cache**: Cache kết quả, invalidate khi claim/expire
3. **Parallel**: `Promise.all([findBest('PLATFORM'), findBest('SHOP'), findBest('SHIPPING')])`

Nhưng đây là premature optimization — đo trước, optimize sau.
