# Implementation Guide — Phase 0: Engineering Standards ⭐

> **Đọc trước khi làm bất cứ thứ gì khác.**
> Phase này không tạo ra feature nào, nhưng quyết định toàn bộ chất lượng của project.
> Interviewer senior đánh giá project của bạn ngay từ những thứ này.

---

## Tại sao Phase 0 phải làm TRƯỚC tất cả?

Dev junior thường bắt tay vào feature ngay. Senior dev hiểu: **standards thiếu từ đầu = technical debt không trả được**.

```
Scenario thực tế:
  Bạn build 40 endpoints, seed 1.6M records, xong Phase 5.
  Interviewer hỏi: "Tại sao price trong DB của bạn là Float?"
  Bạn phát hiện lỗi. Để sửa:
    → Migrate 500k rows ProductSku
    → Migrate 800k rows OrderItem
    → Sửa tất cả 40+ service methods
    → Re-seed 1.6M records
    → Risk data corruption
  Mất 2-3 ngày. Có thể introduce bug mới.

Nếu làm Phase 0 trước:
  → 30 phút setup Money policy
  → 0 rủi ro về sau
```

**5 thứ interviewer nhìn vào ngay lập tức:**
```
1. Money là Float hay Decimal?  → Biết bạn có hiểu financial domain không
2. Có Audit Log không?          → Biết bạn có nghĩ đến accountability không
3. Có Correlation ID không?     → Biết bạn đã debug production issue chưa
4. Config có typed không?       → Biết bạn quan tâm operational safety không
5. Có PII policy không?         → Biết bạn hiểu data privacy không
```

---

# 0.1 Money Handling Policy 💰

## WHY — Floating-point là gì và tại sao nguy hiểm?

### Hiểu vấn đề từ gốc rễ

Máy tính lưu số thực theo chuẩn **IEEE 754 double-precision**. Số thập phân trong hệ thập phân (base 10) không phải lúc nào cũng biểu diễn chính xác trong hệ nhị phân (base 2).

```
Ví dụ: 0.1 trong binary là 0.0001100110011001100110011... (vô hạn)
Máy tính cắt bớt: 0.1000000000000000055511151231257827021181583404541015625

Khi cộng 0.1 + 0.2:
  0.1000000000000000055511151231...
+ 0.2000000000000000111022302462...
= 0.3000000000000000444089209850...
≠ 0.3
```

**Những lỗi thực tế xảy ra trong production:**

```javascript
// Lỗi 1: Cộng trừ
0.1 + 0.2 === 0.3           // false → 0.30000000000000004
0.3 - 0.1 === 0.2           // false → 0.19999999999999998

// Lỗi 2: Tính giảm giá
100000 * 0.15               // 15000.000000000002 (dư 0.000000000002 đồng)
99000 * 0.9                 // 89099.99999999999  (thiếu 0.00000000001 đồng)

// Lỗi 3: Làm tròn sai
(1.005).toFixed(2)          // "1.00" thay vì "1.01" ← làm tròn SAI!
(1.255).toFixed(2)          // "1.25" thay vì "1.26" ← làm tròn SAI!

// Lỗi 4: So sánh
const total = 0.1 + 0.2;
if (total === 0.3) { /* KHÔNG BAO GIỜ vào đây */ }

// Lỗi 5: Tích lũy qua nhiều phép tính
// 10,000 transactions/ngày × sai số 0.000000000002
// = 0.00000002/ngày → tưởng không đáng kể
// × 365 ngày × 1000 SKUs = sai lệch có thể lên đến hàng trăm đồng
// → Sai lệch sổ sách với ngân hàng → vấn đề pháp lý
```

### Tại sao Integer (đồng) là giải pháp?

Integer arithmetic trong máy tính là **chính xác tuyệt đối**:

```javascript
// Integer math: không bao giờ sai số
99000 + 1000 === 100000     // true — chính xác
100000 - 15000 === 85000    // true — chính xác

// Rule: 1 đồng = 1 unit
// 99,000 VND → lưu 99000 (integer)
// 1,500,000 VND → lưu 1500000 (integer)
// Chỉ chia khi HIỂN THỊ ra UI: 99000 → "99,000 ₫"
```

---

## HOW — Implement Money Policy từng bước

### Bước 1: Tạo CurrencyCode enum

```typescript
// src/common/value-objects/currency-code.enum.ts

export enum CurrencyCode {
  VND = 'VND',
  USD = 'USD',
}
```

### Bước 2: Tạo Money Value Object

```typescript
// src/common/value-objects/money.ts

import { CurrencyCode } from './currency-code.enum';

export class Money {
  // ✅ Private constructor — bắt buộc dùng factory methods
  // Lý do: ngăn tạo Money với giá trị invalid (float, negative)
  private constructor(
    private readonly _amount: number,
    private readonly _currency: CurrencyCode,
  ) {}

  // ─── Factory Methods ───────────────────────────────────────────────────────

  /**
   * Tạo Money từ integer (đồng).
   * Math.round() để handle trường hợp API gửi float (e.g., 99000.5 → 99001).
   */
  static of(amount: number, currency: CurrencyCode = CurrencyCode.VND): Money {
    if (typeof amount !== 'number' || isNaN(amount)) {
      throw new TypeError(`Invalid money amount: ${amount}`);
    }
    if (amount < 0) {
      throw new RangeError(`Money cannot be negative: ${amount}`);
    }
    return new Money(Math.round(amount), currency);
  }

  static zero(currency: CurrencyCode = CurrencyCode.VND): Money {
    return new Money(0, currency);
  }

  /**
   * Parse từ Prisma Decimal (trả về dạng string "99000.0000").
   */
  static fromDecimal(
    decimal: { toString(): string },
    currency: CurrencyCode = CurrencyCode.VND,
  ): Money {
    const amount = Math.round(parseFloat(decimal.toString()));
    return new Money(amount, currency);
  }

  // ─── Arithmetic ───────────────────────────────────────────────────────────

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this._amount + other._amount, this._currency);
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    const result = this._amount - other._amount;
    if (result < 0) {
      throw new RangeError(
        `Subtraction result is negative: ${this._amount} - ${other._amount}`,
      );
    }
    return new Money(result, this._currency);
  }

  /**
   * Nhân với một hệ số (e.g., tính VAT, discount).
   * Math.round() để đảm bảo kết quả là integer.
   */
  multiply(factor: number): Money {
    if (factor < 0) throw new RangeError(`Factor cannot be negative: ${factor}`);
    return new Money(Math.round(this._amount * factor), this._currency);
  }

  /**
   * Áp dụng giảm giá phần trăm.
   * @param percentOff — số phần trăm giảm (0-100). VD: 15 = giảm 15%.
   */
  applyDiscount(percentOff: number): Money {
    if (percentOff < 0 || percentOff > 100) {
      throw new RangeError(`Discount must be 0-100, got: ${percentOff}`);
    }
    return this.multiply((100 - percentOff) / 100);
  }

  // ─── Comparison ───────────────────────────────────────────────────────────

  equals(other: Money): boolean {
    return this._amount === other._amount && this._currency === other._currency;
  }

  isGreaterThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this._amount > other._amount;
  }

  isGreaterThanOrEqual(other: Money): boolean {
    this.assertSameCurrency(other);
    return this._amount >= other._amount;
  }

  isZero(): boolean {
    return this._amount === 0;
  }

  // ─── Display & Serialization ───────────────────────────────────────────────

  /**
   * Chỉ dùng khi hiển thị ra UI.
   * KHÔNG dùng để lưu DB hay tính toán.
   */
  toDisplay(): string {
    return new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency: this._currency,
      minimumFractionDigits: 0,
    }).format(this._amount);
    // 99000 → "99.000 ₫"
  }

  /**
   * Để serialize vào JSON response.
   * Frontend nhận { amount: 99000, currency: "VND" } và tự format hiển thị.
   */
  toJSON(): { amount: number; currency: string } {
    return { amount: this._amount, currency: this._currency };
  }

  // Getters
  get amount(): number { return this._amount; }
  get currency(): CurrencyCode { return this._currency; }

  toString(): string {
    return `${this._amount} ${this._currency}`;
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private assertSameCurrency(other: Money): void {
    if (this._currency !== other._currency) {
      throw new TypeError(
        `Currency mismatch: cannot operate ${this._currency} with ${other._currency}`,
      );
    }
  }
}
```

### Bước 3: Cập nhật Prisma Schema — dùng Decimal

```prisma
// prisma/models/product.prisma

model ProductSku {
  id            String      @id @default(uuid())
  productId     String      @map("product_id")
  code          String      @unique

  // ✅ CORRECT: Decimal → PostgreSQL NUMERIC(19,4)
  // 19 digits total (đủ cho VND tối đa ~9 quadrillion)
  // 4 decimal places (dự phòng cho multi-currency sau này)
  price         Decimal     @db.Decimal(19, 4)
  originalPrice Decimal     @map("original_price") @db.Decimal(19, 4)
  currencyCode  String      @default("VND") @map("currency_code") @db.VarChar(3)

  // ...
}

// prisma/models/order.prisma
model Order {
  id           String  @id @default(uuid())
  userId       String  @map("user_id")

  totalPrice   Decimal @map("total_price") @db.Decimal(19, 4)
  currencyCode String  @default("VND") @map("currency_code") @db.VarChar(3)
  // ...
}

model OrderItem {
  id           String  @id @default(uuid())
  orderId      String  @map("order_id")
  skuId        String  @map("sku_id")

  // Snapshot giá tại thời điểm đặt hàng (không reference SKU vì giá có thể thay đổi)
  unitPrice    Decimal @map("unit_price") @db.Decimal(19, 4)
  quantity     Int
  subtotal     Decimal @db.Decimal(19, 4) // = unitPrice × quantity
  currencyCode String  @default("VND") @map("currency_code") @db.VarChar(3)
  // ...
}

// prisma/models/discount.prisma
model Discount {
  id             String  @id @default(uuid())
  minOrderAmount Decimal @map("min_order_amount") @db.Decimal(19, 4)
  discountAmount Decimal @map("discount_amount") @db.Decimal(19, 4)
  currencyCode   String  @default("VND") @map("currency_code") @db.VarChar(3)
  // ...
}
```

### Bước 4: MoneyTransformPipe — tự động sanitize input

```typescript
// src/common/pipes/money-transform.pipe.ts

import { PipeTransform, Injectable, BadRequestException } from '@nestjs/common';

/**
 * Transform money input từ API (có thể là string hoặc float) → integer.
 *
 * Dùng cho @Body() hoặc @Query() khi field là price/amount.
 *
 * Ví dụ:
 *   "99000"   → 99000
 *   99000.5   → 99001 (Math.round)
 *   "invalid" → BadRequestException
 */
@Injectable()
export class MoneyTransformPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    if (value === null || value === undefined || value === '') {
      throw new BadRequestException('Money value is required');
    }

    const parsed = typeof value === 'string' ? parseFloat(value) : Number(value);

    if (isNaN(parsed)) {
      throw new BadRequestException(`Invalid money value: ${value}`);
    }
    if (parsed < 0) {
      throw new BadRequestException(`Money cannot be negative: ${parsed}`);
    }
    if (parsed > 999_999_999_999) {
      throw new BadRequestException(`Money value too large: ${parsed}`);
    }

    return Math.round(parsed);
  }
}

// Usage trong DTO:
export class UpdateSkuPriceDto {
  @IsInt()
  @Min(0)
  @Transform(({ value }) => Math.round(Number(value))) // inline transform
  price: number;
}

// Hoặc dùng pipe:
@Patch(':id/price')
async updatePrice(
  @Param('id') id: string,
  @Body('price', MoneyTransformPipe) price: number,
) {
  // price đã là integer, guaranteed
}
```

### Bước 5: Cách dùng Money trong Service

```typescript
// src/modules/order/order.service.ts

@Injectable()
export class OrderService {
  calculateOrderTotal(items: OrderItemInput[]): Money {
    return items.reduce((total, item) => {
      const unitPrice = Money.of(item.unitPrice);        // integer từ DB
      const subtotal = unitPrice.multiply(item.quantity); // integer × integer
      return total.add(subtotal);
    }, Money.zero());
  }

  applyDiscount(total: Money, discount: Discount): Money {
    if (discount.type === 'PERCENTAGE') {
      return total.applyDiscount(discount.value);  // value = 15 → giảm 15%
    }
    if (discount.type === 'FIXED') {
      const discountAmount = Money.of(Number(discount.discountAmount));
      return total.subtract(discountAmount);
    }
    return total;
  }

  async createOrder(dto: CreateOrderDto): Promise<Order> {
    const items = await this.resolveItems(dto.items);
    const subtotal = this.calculateOrderTotal(items);
    const discount = dto.couponCode
      ? await this.discountService.find(dto.couponCode)
      : null;
    const total = discount ? this.applyDiscount(subtotal, discount) : subtotal;

    return this.prisma.order.create({
      data: {
        totalPrice: total.amount,       // Lưu integer vào Decimal column
        currencyCode: total.currency,
        items: {
          create: items.map(item => ({
            unitPrice: item.price.amount,
            quantity: item.quantity,
            subtotal: item.price.multiply(item.quantity).amount,
            currencyCode: item.price.currency,
          })),
        },
      },
    });
  }
}
```

---

## ⚠️ PITFALLS — Lỗi phổ biến cần tránh

```typescript
// ❌ PITFALL 1: Tính toán trực tiếp với number từ Prisma Decimal
const sku = await prisma.productSku.findUnique({ where: { id } });
const total = sku.price * quantity;       // Prisma Decimal × number = Decimal object!
// sku.price là Prisma.Decimal object, KHÔNG phải number
// Kết quả: "[object Object]" hoặc NaN

// ✅ CORRECT: Convert Decimal → Money trước
const price = Money.fromDecimal(sku.price);
const total = price.multiply(quantity);

// ❌ PITFALL 2: Lưu giá vào DB sau khi tính toán với float
const discountedPrice = Number(sku.price) * 0.85; // float!
await prisma.orderItem.create({ data: { unitPrice: discountedPrice } });
// → Lưu 84999.99999... vào DB

// ✅ CORRECT: Tất cả tính toán qua Money, lưu .amount
const discounted = Money.fromDecimal(sku.price).applyDiscount(15);
await prisma.orderItem.create({ data: { unitPrice: discounted.amount } });

// ❌ PITFALL 3: So sánh tiền bằng ===
if (order.totalPrice === 99000) { ... }  // Decimal === number = luôn false

// ✅ CORRECT:
if (Money.fromDecimal(order.totalPrice).equals(Money.of(99000))) { ... }

// ❌ PITFALL 4: Hiển thị ra API response dạng integer mà không document
// → Frontend không biết đơn vị là gì
return { price: 99000 }; // 99000 VND hay 99000 xu?

// ✅ CORRECT: Luôn kèm currency
return { price: { amount: 99000, currency: 'VND' } };
// Hoặc document rõ trong Swagger: "@ApiProperty({ description: 'Price in VND (integer)' })"
```

---

# 0.2 Audit Log Infrastructure 📋

## WHY — Application Log không đủ

### Sự khác biệt cốt lõi

**Application Log** phục vụ engineers:
```
[ERROR] 10:37:01.156 req-abc Database timeout after 5000ms
[WARN]  10:37:01.200 req-abc Retry attempt 2/3
[INFO]  10:37:01.456 req-abc Cache miss, querying DB
```
Mục đích: debug kỹ thuật. Rotate sau 30 ngày. Không cần giữ.

**Audit Log** phục vụ business và compliance:
```json
{
  "id": "aud-789",
  "userId": "admin-456",
  "userRole": "ADMIN",
  "action": "product.sku.price.updated",
  "entityType": "ProductSku",
  "entityId": "sku-123",
  "oldValue": { "price": 100000, "currency": "VND" },
  "newValue": { "price": 50000, "currency": "VND" },
  "ipAddress": "192.168.1.100",
  "correlationId": "req-abc-123",
  "createdAt": "2024-01-15T10:37:01.000Z"
}
```
Mục đích: accountability, dispute resolution, compliance. **Giữ vĩnh viễn. Không được xóa.**

### Những scenario thực tế cần Audit Log

```
Scenario 1: Seller khiếu nại
  "Tôi không bao giờ giảm giá sản phẩm này!"
  → AuditLog: admin-456 đã thay đổi price từ 100k → 50k lúc 2:37 sáng
  → Evidence rõ ràng, dispute resolved

Scenario 2: Security incident
  "Có ai đó đã xóa 500 sản phẩm của shop chúng tôi"
  → AuditLog: trace được IP, User-Agent, correlationId
  → Xác định account bị compromise

Scenario 3: Compliance audit
  "Show me all data access for user X in the last 6 months"
  → SELECT * FROM audit_logs WHERE entity_id = 'user-X' OR user_id = 'user-X'
  → Đáp ứng GDPR audit requirement

Scenario 4: Business intelligence
  "Tại sao doanh thu tháng 3 thấp hơn tháng 2?"
  → AuditLog: thấy 200 price reductions trong tháng 3
  → Root cause found
```

---

## HOW — Implement Audit Log từng bước

### Bước 1: Prisma Model

```prisma
// prisma/models/audit.prisma

model AuditLog {
  id            String   @id @default(uuid())

  // WHO — ai thực hiện action
  userId        String?  @map("user_id")        // null = system action (cron, worker, migration)
  userRole      String?  @map("user_role")       // snapshot role tại thời điểm action

  // WHAT — action gì
  // Convention: "{entity}.{field}.{verb}" hoặc "{entity}.{verb}"
  // Ví dụ: "product.sku.price.updated", "order.cancelled", "user.login.failed"
  action        String

  // WHICH — resource nào bị ảnh hưởng
  entityType    String   @map("entity_type")     // "ProductSku", "Order", "User"
  entityId      String   @map("entity_id")

  // BEFORE & AFTER — state thay đổi thế nào
  oldValue      Json?    @map("old_value")        // state TRƯỚC khi thay đổi
  newValue      Json?    @map("new_value")        // state SAU khi thay đổi

  // WHERE & CONTEXT
  ipAddress     String?  @map("ip_address")
  userAgent     String?  @map("user_agent")
  correlationId String?  @map("correlation_id")  // trace toàn bộ request
  metadata      Json?                             // extra context (shopId, campaignId...)

  // WHEN — immutable timestamp
  createdAt     DateTime @default(now()) @map("created_at")

  // Indexes for common query patterns
  @@index([entityType, entityId])           // "All changes to SKU sku-123"
  @@index([userId, createdAt])              // "All actions by admin-456"
  @@index([action, createdAt])             // "All price changes this week"
  @@index([correlationId])                  // "All actions in request req-abc"
  @@map("audit_logs")
}
```

### Bước 2: Migration — Append-only enforcement

```sql
-- prisma/migrations/TIMESTAMP_add_audit_log/migration.sql
-- Tạo bảng trước
CREATE TABLE audit_logs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID,
  user_role      VARCHAR(20),
  action         VARCHAR(100) NOT NULL,
  entity_type    VARCHAR(50) NOT NULL,
  entity_id      UUID NOT NULL,
  old_value      JSONB,
  new_value      JSONB,
  ip_address     VARCHAR(45),
  user_agent     TEXT,
  correlation_id VARCHAR(36),
  metadata       JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX idx_audit_user ON audit_logs (user_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs (action, created_at DESC);
CREATE INDEX idx_audit_correlation ON audit_logs (correlation_id);

-- ⭐ QUAN TRỌNG: Append-only enforcement
-- Application user (app_user) chỉ được INSERT, không được UPDATE/DELETE
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Chỉ cho phép INSERT với mọi user
CREATE POLICY audit_insert_only ON audit_logs
  FOR INSERT TO app_user
  WITH CHECK (true);

-- Block UPDATE
CREATE POLICY audit_no_update ON audit_logs
  FOR UPDATE TO app_user
  USING (false);

-- Block DELETE
CREATE POLICY audit_no_delete ON audit_logs
  FOR DELETE TO app_user
  USING (false);

-- Kiểm tra: kể cả với SUPERUSER (trong Prisma context):
-- await prisma.$executeRaw`DELETE FROM audit_logs WHERE id = 'xxx'`
-- → ERROR: new row violates row-level security policy
```

### Bước 3: AuditService

```typescript
// src/modules/audit/audit.service.ts

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { RequestContext } from '@common/context/request-context';

const PII_FIELDS = new Set([
  'password', 'passwordHash', 'token', 'refreshToken',
  'accessToken', 'identityCard', 'cardNumber', 'cvv',
  'bankAccount', 'taxCode',
]);

export interface AuditEntry {
  userId?: string;
  userRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: Record<string, unknown>;
  newValue?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Ghi audit log. Fire-and-forget — không block response.
   *
   * Lý do không await:
   * - Audit write failure KHÔNG được crash business flow
   * - Không tăng response latency
   * - Nếu audit DB slow → request của user không bị ảnh hưởng
   */
  log(entry: AuditEntry): void {
    const correlationId = RequestContext.getCorrelationId();
    const ipAddress = RequestContext.getIp();
    const userAgent = RequestContext.getUserAgent();
    const userId = entry.userId ?? RequestContext.getUserId();
    const userRole = entry.userRole ?? RequestContext.getUserRole();

    // Sanitize PII trước khi lưu
    const sanitizedEntry = this.sanitizePii(entry);

    // Không await — fire and forget
    this.prisma.auditLog
      .create({
        data: {
          userId,
          userRole,
          action: sanitizedEntry.action,
          entityType: sanitizedEntry.entityType,
          entityId: sanitizedEntry.entityId,
          oldValue: sanitizedEntry.oldValue ?? undefined,
          newValue: sanitizedEntry.newValue ?? undefined,
          metadata: sanitizedEntry.metadata ?? undefined,
          ipAddress,
          userAgent,
          correlationId,
        },
      })
      .catch((err: Error) => {
        // Log error nhưng KHÔNG throw — audit failure ≠ business failure
        this.logger.error('AuditLog write failed', {
          correlationId,
          action: entry.action,
          error: err.message,
        });
        // Có thể thêm: gửi alert đến Slack/PagerDuty nếu audit fail liên tục
      });
  }

  /**
   * Async version — dùng khi cần đảm bảo audit đã ghi xong
   * (e.g., trong critical compliance flows)
   */
  async logAsync(entry: AuditEntry): Promise<void> {
    // Giống log() nhưng có await
    const correlationId = RequestContext.getCorrelationId();
    // ... (same logic, có await)
  }

  private sanitizePii(entry: AuditEntry): AuditEntry {
    return {
      ...entry,
      oldValue: entry.oldValue ? this.redactPii(entry.oldValue) : undefined,
      newValue: entry.newValue ? this.redactPii(entry.newValue) : undefined,
    };
  }

  private redactPii(obj: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(obj).map(([key, value]) => {
        if (PII_FIELDS.has(key)) return [key, '[REDACTED]'];
        // Recurse vào nested objects
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return [key, this.redactPii(value as Record<string, unknown>)];
        }
        return [key, value];
      }),
    );
  }
}
```

### Bước 4: AuditModule

```typescript
// src/modules/audit/audit.module.ts

import { Module, Global } from '@nestjs/common';
import { AuditService } from './audit.service';

@Global() // Global để inject được ở mọi module mà không cần import lại
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}

// Trong AppModule:
@Module({
  imports: [
    AuditModule, // Import một lần là đủ
    // ...
  ],
})
export class AppModule {}
```

### Bước 5: Dùng trong Service

```typescript
// src/modules/product/services/product-write.service.ts

@Injectable()
export class ProductWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async updateSkuPrice(
    skuId: string,
    dto: UpdateSkuPriceDto,
    operatorId: string,
  ): Promise<ProductSku> {
    // Lấy giá cũ để log
    const oldSku = await this.prisma.productSku.findUniqueOrThrow({
      where: { id: skuId },
      select: { price: true, originalPrice: true, currencyCode: true },
    });

    // Update
    const updated = await this.prisma.productSku.update({
      where: { id: skuId },
      data: {
        price: dto.price,
        originalPrice: dto.originalPrice ?? oldSku.originalPrice,
      },
    });

    // Audit — log SAU khi update thành công
    this.auditService.log({
      userId: operatorId,
      action: 'product.sku.price.updated',
      entityType: 'ProductSku',
      entityId: skuId,
      oldValue: {
        price: Number(oldSku.price),
        originalPrice: Number(oldSku.originalPrice),
        currency: oldSku.currencyCode,
      },
      newValue: {
        price: dto.price,
        originalPrice: dto.originalPrice ?? Number(oldSku.originalPrice),
        currency: oldSku.currencyCode,
      },
    });

    return updated;
  }
}
```

---

## ⚠️ PITFALLS — Lỗi phổ biến

```typescript
// ❌ PITFALL 1: Log PII raw
this.auditService.log({
  action: 'user.login',
  oldValue: { email: 'user@gmail.com', password: '123456' }, // NEVER!
});
// → Vi phạm data privacy, security risk

// ✅ CORRECT:
this.auditService.log({
  action: 'user.login',
  entityType: 'User',
  entityId: userId,
  metadata: { loginMethod: 'email', success: true },
  // Email không được log — chỉ log userId
});

// ❌ PITFALL 2: Await audit trong critical path
await this.auditService.logAsync(entry); // Nếu audit DB slow → tất cả requests slow
// Tưởng tượng: audit DB timeout 5s → mọi API call thêm 5s

// ✅ CORRECT: Fire-and-forget cho non-critical audits
this.auditService.log(entry); // Không await

// ❌ PITFALL 3: Log trước khi business logic thành công
this.auditService.log({ action: 'product.deleted', ... });
await this.prisma.product.update({ ... }); // Nếu fail → audit đã ghi nhưng không có gì thay đổi

// ✅ CORRECT: Log SAU khi thành công
const result = await this.prisma.product.update({ ... });
this.auditService.log({ action: 'product.deleted', ... }); // Sau khi chắc chắn thành công

// ❌ PITFALL 4: Quên log action quan trọng
// Action quan trọng PHẢI có audit:
// - Thay đổi price/inventory
// - Approve/reject (seller, order, refund)
// - Ban/unban user/shop
// - Admin access user data
// - Xóa/ẩn content
// - Payment events

// ❌ PITFALL 5: entityId không đúng type
this.auditService.log({
  entityType: 'Order',
  entityId: order.id, // ✅ UUID string
  // KHÔNG dùng: entityId: String(order.numericId) — confusing
});
```

---

# 0.3 Correlation ID & Request Tracing 🔍

## WHY — Không trace được = không debug được

### Vấn đề production không có Correlation ID

```
User báo: "Tôi đặt hàng lúc 10:37:01, bị lỗi 'Đặt hàng thất bại'"

Bạn nhìn logs lúc 10:37:01:
  [INFO]  10:37:01.100 User 111 started checkout
  [INFO]  10:37:01.105 User 222 started checkout
  [INFO]  10:37:01.110 User 333 started checkout
  [ERROR] 10:37:01.115 Redis ECONNREFUSED     ← request nào?
  [INFO]  10:37:01.120 Order created: ord-777 ← user nào?
  [ERROR] 10:37:01.125 Payment timeout        ← request nào?
  [INFO]  10:37:01.130 Cart cleared user 111
  [ERROR] 10:37:01.135 Insufficient stock     ← user nào?

Bạn không biết user đó là 111, 222, hay 333.
Không biết Redis error ảnh hưởng request nào.
→ Phải guess. Mất 2-3 giờ debug. Có khi không tìm ra.
```

**Với Correlation ID:**
```
  [INFO]  10:37:01.100 cid=r-aaa userId=111 action=checkout.start
  [INFO]  10:37:01.105 cid=r-bbb userId=222 action=checkout.start
  [INFO]  10:37:01.110 cid=r-ccc userId=333 action=checkout.start
  [ERROR] 10:37:01.115 cid=r-bbb error=redis_conn duration=15ms  ← user 222!
  [INFO]  10:37:01.120 cid=r-aaa action=order.created orderId=ord-777
  [ERROR] 10:37:01.125 cid=r-bbb error=payment_timeout           ← user 222!
  [INFO]  10:37:01.130 cid=r-aaa action=cart.cleared userId=111
  [ERROR] 10:37:01.135 cid=r-ccc error=insufficient_stock        ← user 333!

Filter cid=r-bbb trong Kibana:
  10:37:01.105 checkout.start
  10:37:01.115 redis_conn error ← đây là root cause!
  10:37:01.125 payment_timeout  ← consequence
→ Root cause: Redis connection lỗi → payment service không gọi được → timeout
→ Tìm ra trong 5 phút thay vì 2-3 giờ
```

### Tại sao AsyncLocalStorage thay vì truyền tham số?

```typescript
// ❌ WRONG — Viral parameter: correlationId lây lan qua tất cả function
class OrderService {
  async placeOrder(dto: CreateOrderDto, correlationId: string): Promise<Order> {
    await this.inventoryService.decrement(skuId, qty, correlationId);  // phải truyền
    await this.paymentService.charge(amount, correlationId);           // phải truyền
    await this.notificationService.send(userId, correlationId);        // phải truyền
    // correlationId có mặt ở MỌI function signature
    // Thêm 1 service → sửa nhiều chỗ
    // Code messy, khó đọc
  }
}

// ✅ CORRECT — AsyncLocalStorage: inject một lần, access anywhere
class OrderService {
  async placeOrder(dto: CreateOrderDto): Promise<Order> {
    await this.inventoryService.decrement(skuId, qty);   // clean
    await this.paymentService.charge(amount);             // clean
    await this.notificationService.send(userId);          // clean
    // Mỗi service tự lấy correlationId từ RequestContext khi cần
  }
}
```

**AsyncLocalStorage hoạt động thế nào?**

```
Tưởng tượng như "thread-local storage" trong Java/C#,
nhưng cho async code trong Node.js.

Request A vào → tạo AsyncLocalStorage store { cid: "r-aaa" }
  → tất cả async code của request A đọc được store này
  → store TỰ ĐỘNG theo dọc theo await chain

Request B vào → tạo store { cid: "r-bbb" }
  → độc lập hoàn toàn với Request A

Trong bất kỳ async function nào đang chạy trong context của Request A:
  RequestContext.getCorrelationId() → "r-aaa"  (KHÔNG phải "r-bbb")
```

---

## HOW — Implement từng bước

### Bước 1: RequestContext với AsyncLocalStorage

```typescript
// src/common/context/request-context.ts

import { AsyncLocalStorage } from 'async_hooks';

export interface ContextStore {
  correlationId: string;
  userId?: string;
  userRole?: string;
  ip: string;
  userAgent: string;
  startTime: number; // Để tính duration
}

// Singleton — 1 instance cho toàn app
const storage = new AsyncLocalStorage<ContextStore>();

export class RequestContext {
  /** Khởi tạo context mới cho 1 request. Gọi từ Middleware. */
  static run(store: ContextStore, callback: () => void): void {
    storage.run(store, callback);
  }

  /** Lấy toàn bộ store — trả undefined nếu không có context */
  static getStore(): ContextStore | undefined {
    return storage.getStore();
  }

  static getCorrelationId(): string {
    return storage.getStore()?.correlationId ?? 'no-context';
  }

  static getUserId(): string | undefined {
    return storage.getStore()?.userId;
  }

  static getUserRole(): string | undefined {
    return storage.getStore()?.userRole;
  }

  static getIp(): string {
    return storage.getStore()?.ip ?? 'unknown';
  }

  static getUserAgent(): string {
    return storage.getStore()?.userAgent ?? 'unknown';
  }

  static getDuration(): number {
    const start = storage.getStore()?.startTime;
    return start ? Date.now() - start : 0;
  }

  /**
   * Set userId sau khi JWT verify (trong JwtAuthGuard).
   * Dùng vì userId chưa biết lúc Middleware chạy.
   */
  static setUser(userId: string, userRole: string): void {
    const store = storage.getStore();
    if (store) {
      store.userId = userId;
      store.userRole = userRole;
    }
  }
}
```

### Bước 2: CorrelationIdMiddleware

```typescript
// src/common/middleware/correlation-id.middleware.ts

import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { RequestContext } from '../context/request-context';

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    // Đọc từ header — nếu có (do API Gateway forward từ upstream)
    // Nếu không có → generate mới
    const correlationId =
      (req.headers['x-correlation-id'] as string)?.trim() ||
      `r-${randomUUID()}`;

    // Validate format nếu có từ header (tránh inject header bậy)
    const sanitized = this.sanitizeCorrelationId(correlationId);

    // Set trong response header — client thấy được, dễ debug
    res.setHeader('X-Correlation-ID', sanitized);

    // Inject vào AsyncLocalStorage
    RequestContext.run(
      {
        correlationId: sanitized,
        ip: this.extractIp(req),
        userAgent: req.headers['user-agent'] ?? 'unknown',
        startTime: Date.now(),
      },
      next, // next() chạy trong context này
    );
  }

  private sanitizeCorrelationId(id: string): string {
    // Chỉ cho phép alphanumeric và dấu gạch nối/gạch dưới
    // Giới hạn độ dài để tránh log injection
    return id.replace(/[^a-zA-Z0-9\-_]/g, '').slice(0, 36);
  }

  private extractIp(req: Request): string {
    // X-Forwarded-For khi đứng sau Nginx/proxy
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
      return (Array.isArray(forwarded) ? forwarded[0] : forwarded)
        .split(',')[0]
        .trim();
    }
    return req.ip ?? req.socket.remoteAddress ?? 'unknown';
  }
}
```

### Bước 3: Đăng ký Middleware trong AppModule

```typescript
// src/app.module.ts

@Module({ /* ... */ })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Apply cho TẤT CẢ routes — phải là middleware đầu tiên
    consumer
      .apply(CorrelationIdMiddleware)
      .forRoutes('*');
  }
}
```

### Bước 4: Propagate vào Winston Logger

```typescript
// src/common/logger/app-logger.ts

import { Logger as NestLogger } from '@nestjs/common';
import { RequestContext } from '../context/request-context';

// Override NestJS logger để tự động thêm correlationId
export class AppLogger extends NestLogger {
  log(message: string, context?: string): void {
    super.log(this.enrichMessage(message), context);
  }

  error(message: string, trace?: string, context?: string): void {
    super.error(this.enrichMessage(message), trace, context);
  }

  warn(message: string, context?: string): void {
    super.warn(this.enrichMessage(message), context);
  }

  private enrichMessage(message: string): string {
    const cid = RequestContext.getCorrelationId();
    const userId = RequestContext.getUserId();
    // Format: "[cid=r-abc userId=user-123] message"
    const prefix = [
      cid !== 'no-context' ? `cid=${cid}` : null,
      userId ? `userId=${userId}` : null,
    ]
      .filter(Boolean)
      .join(' ');
    return prefix ? `[${prefix}] ${message}` : message;
  }
}
```

### Bước 5: Propagate vào RabbitMQ

```typescript
// src/common/messaging/rabbitmq.service.ts

publish<T>(exchange: string, routingKey: string, payload: T): void {
  const message = {
    messageId: randomUUID(),
    correlationId: RequestContext.getCorrelationId(),  // ← propagate
    userId: RequestContext.getUserId(),
    timestamp: new Date().toISOString(),
    version: '1.0',
    payload,
  };

  this.channel.publish(
    exchange,
    routingKey,
    Buffer.from(JSON.stringify(message)),
    {
      persistent: true,
      headers: {
        // Lưu thêm vào headers để consumer extract
        'x-correlation-id': message.correlationId,
        'x-user-id': message.userId ?? '',
      },
    },
  );
}

// Trong consumer — khôi phục context
consume(queue: string, handler: (msg: ParsedMessage) => Promise<void>): void {
  this.channel.consume(queue, async (msg) => {
    if (!msg) return;

    const content = JSON.parse(msg.content.toString());
    const correlationId =
      msg.properties.headers?.['x-correlation-id'] ?? `worker-${randomUUID()}`;

    // Khôi phục RequestContext cho consumer
    RequestContext.run(
      { correlationId, ip: 'worker', userAgent: 'rabbitmq-consumer', startTime: Date.now() },
      async () => {
        try {
          await handler(content);
          this.channel.ack(msg);
        } catch (err) {
          this.channel.nack(msg, false, true); // requeue
        }
      },
    );
  });
}
```

---

## ⚠️ PITFALLS

```typescript
// ❌ PITFALL 1: Tạo AsyncLocalStorage trong function (không phải module level)
function someService() {
  const storage = new AsyncLocalStorage(); // Tạo mới mỗi lần gọi → không share context
}
// ✅ CORRECT: Singleton ở module level

// ❌ PITFALL 2: Không run() trong Middleware → storage undefined
RequestContext.getCorrelationId(); // "no-context" — middleware chưa chạy
// ✅ Luôn gọi RequestContext.run() trong middleware TRƯỚC next()

// ❌ PITFALL 3: Log correlationId nhưng không propagate vào RabbitMQ/gRPC
// → Không trace được qua service boundaries
// ✅ Luôn include correlationId trong message headers

// ❌ PITFALL 4: Accept X-Correlation-ID từ client mà không sanitize
const cid = req.headers['x-correlation-id']; // Có thể chứa injection
// ✅ Sanitize: chỉ cho phép alphanumeric + dấu gạch, giới hạn length
```

---

# 0.4 Environment & Secret Management 🔐

## WHY — Fail-fast vs Silent failure

```typescript
// ❌ WRONG — App khởi động dù thiếu env var:
const jwtSecret = process.env.JWT_ACCESS_SECRET;
// undefined nếu thiếu → không error ngay

// 10 phút sau, có request login:
jwt.sign(payload, jwtSecret); // jwtSecret = undefined
// → Error: secretOrPrivateKey must have a value
// → Nhưng app đã chạy 10 phút rồi, đã serve traffic khác
// → User đang dùng app thì bỗng thấy login fail

// ✅ CORRECT — App crash NGAY khi startup nếu thiếu env:
// Joi validation trong ConfigModule
// → Deployment pipeline thấy crash → fail deploy → không release
// → User không bao giờ thấy bug này
```

**Rule:** App phải crash ngay khi thiếu config, **không được để lỗi xảy ra sau khi đã serve traffic.**

---

## HOW — Implement từng bước

### Bước 1: Joi Validation Schema

```typescript
// src/config/env.validation.ts

import Joi from 'joi';

export const envValidationSchema = Joi.object({
  // ─── App ──────────────────────────────────────────────────────────────────
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().integer().min(1024).max(65535).default(3000),

  // ─── Database (qua PgBouncer) ─────────────────────────────────────────────
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required()
    .description('PostgreSQL via PgBouncer. Use port 5433, not 5432'),

  // ─── Redis ────────────────────────────────────────────────────────────────
  REDIS_HOST: Joi.string().hostname().required(),
  REDIS_PORT: Joi.number().integer().default(6379),
  REDIS_PASSWORD: Joi.string().allow('').default(''),
  REDIS_DB: Joi.number().integer().min(0).max(15).default(0),

  // ─── JWT ──────────────────────────────────────────────────────────────────
  JWT_ACCESS_SECRET: Joi.string()
    .min(32) // Tối thiểu 256 bits
    .required()
    .description('Generate: openssl rand -base64 32'),
  JWT_REFRESH_SECRET: Joi.string()
    .min(32)
    .required()
    .not(Joi.ref('JWT_ACCESS_SECRET')) // Phải khác ACCESS_SECRET!
    .description('Must differ from JWT_ACCESS_SECRET'),
  JWT_ACCESS_TTL_SECONDS: Joi.number().integer().default(900),     // 15 phút
  JWT_REFRESH_TTL_SECONDS: Joi.number().integer().default(604800), // 7 ngày

  // ─── MinIO ────────────────────────────────────────────────────────────────
  MINIO_ENDPOINT: Joi.string().required(),
  MINIO_PORT: Joi.number().integer().default(9000),
  MINIO_USE_SSL: Joi.boolean().default(false),
  MINIO_ACCESS_KEY: Joi.string().required(),
  MINIO_SECRET_KEY: Joi.string().min(8).required(),
  MINIO_BUCKET: Joi.string().default('products'),
  MINIO_TEMP_BUCKET: Joi.string().default('temp-uploads'),

  // ─── RabbitMQ ─────────────────────────────────────────────────────────────
  RABBITMQ_URL: Joi.string()
    .uri({ scheme: ['amqp', 'amqps'] })
    .required(),

  // ─── Payment ──────────────────────────────────────────────────────────────
  PAYMENT_WEBHOOK_SECRET: Joi.string().min(32).required(),
  PAYMENT_GATEWAY_URL: Joi.string().uri().required(),

  // ─── Elasticsearch ────────────────────────────────────────────────────────
  ELASTICSEARCH_NODE: Joi.string().uri().required(),
}).options({ allowUnknown: true }); // Cho phép env vars khác không khai báo
```

### Bước 2: Typed AppConfig Interface

```typescript
// src/config/app.config.ts

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  isProd: boolean;
  isDev: boolean;

  database: {
    url: string;  // PgBouncer URL
  };

  redis: {
    host: string;
    port: number;
    password: string;
    db: number;
  };

  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
  };

  minio: {
    endpoint: string;
    port: number;
    useSsl: boolean;
    accessKey: string;
    secretKey: string;
    bucket: string;
    tempBucket: string;
  };

  rabbitmq: {
    url: string;
  };

  payment: {
    webhookSecret: string;
    gatewayUrl: string;
  };

  elasticsearch: {
    node: string;
  };
}

export const appConfig = (): AppConfig => {
  const env = process.env; // Đã validated bởi Joi
  return {
    nodeEnv: (env.NODE_ENV as AppConfig['nodeEnv']) ?? 'development',
    port: parseInt(env.PORT ?? '3000', 10),
    isProd: env.NODE_ENV === 'production',
    isDev: env.NODE_ENV === 'development',

    database: { url: env.DATABASE_URL! },
    redis: {
      host: env.REDIS_HOST!,
      port: parseInt(env.REDIS_PORT ?? '6379', 10),
      password: env.REDIS_PASSWORD ?? '',
      db: parseInt(env.REDIS_DB ?? '0', 10),
    },
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET!,
      refreshSecret: env.JWT_REFRESH_SECRET!,
      accessTtlSeconds: parseInt(env.JWT_ACCESS_TTL_SECONDS ?? '900', 10),
      refreshTtlSeconds: parseInt(env.JWT_REFRESH_TTL_SECONDS ?? '604800', 10),
    },
    minio: {
      endpoint: env.MINIO_ENDPOINT!,
      port: parseInt(env.MINIO_PORT ?? '9000', 10),
      useSsl: env.MINIO_USE_SSL === 'true',
      accessKey: env.MINIO_ACCESS_KEY!,
      secretKey: env.MINIO_SECRET_KEY!,
      bucket: env.MINIO_BUCKET ?? 'products',
      tempBucket: env.MINIO_TEMP_BUCKET ?? 'temp-uploads',
    },
    rabbitmq: { url: env.RABBITMQ_URL! },
    payment: {
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET!,
      gatewayUrl: env.PAYMENT_GATEWAY_URL!,
    },
    elasticsearch: { node: env.ELASTICSEARCH_NODE! },
  };
};
```

### Bước 3: Đăng ký trong AppModule

```typescript
// src/app.module.ts
import { ConfigModule, ConfigService } from '@nestjs/config';
import { appConfig, AppConfig } from './config/app.config';
import { envValidationSchema } from './config/env.validation';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,           // Không cần import lại trong các modules
      load: [appConfig],        // Load typed config
      validationSchema: envValidationSchema, // Validate khi startup
      validationOptions: {
        abortEarly: false,      // Show ALL validation errors, không dừng ở lỗi đầu tiên
      },
      expandVariables: true,    // Support ${VAR} trong .env
    }),
    // ...
  ],
})
export class AppModule {}
```

### Bước 4: Dùng trong Service — không dùng process.env

```typescript
// ✅ CORRECT — inject ConfigService, type-safe
@Injectable()
export class JwtService {
  constructor(
    private readonly config: ConfigService<AppConfig, true>, // true = infer types
  ) {}

  sign(payload: object): string {
    // TypeScript biết đây là string, autocomplete hoạt động
    const secret = this.config.get('jwt.accessSecret', { infer: true });
    const ttl = this.config.get('jwt.accessTtlSeconds', { infer: true });

    return jwt.sign(payload, secret, { expiresIn: ttl });
  }
}

// ❌ WRONG — process.env trực tiếp
const secret = process.env.JWT_ACCESS_SECRET; // any type
const ttl = parseInt(process.env.JWT_ACCESS_TTL_SECONDS ?? '900'); // string→number manually
```

### Bước 5: .env files structure

```
project/
├── .env                 ← KHÔNG COMMIT (gitignore)
├── .env.development     ← Local dev values (gitignore, chứa actual values)
├── .env.test            ← Test env (gitignore)
├── .env.example         ← COMMIT — template với placeholder values
│
├── .gitignore:
│     .env
│     .env.*
│     !.env.example       ← Exception: allow .env.example
```

```bash
# .env.example — template, không có giá trị thật
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://user:password@localhost:5433/flashsale

REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# Generate: openssl rand -base64 32
JWT_ACCESS_SECRET=REPLACE_WITH_32_CHAR_RANDOM_STRING
JWT_REFRESH_SECRET=REPLACE_WITH_DIFFERENT_32_CHAR_STRING
JWT_ACCESS_TTL_SECONDS=900
JWT_REFRESH_TTL_SECONDS=604800

MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=products

RABBITMQ_URL=amqp://guest:guest@localhost:5672

PAYMENT_WEBHOOK_SECRET=REPLACE_WITH_32_CHAR_RANDOM_STRING
PAYMENT_GATEWAY_URL=http://localhost:3001

ELASTICSEARCH_NODE=http://localhost:9200
```

---

## ⚠️ PITFALLS

```typescript
// ❌ PITFALL 1: ACCESS_SECRET = REFRESH_SECRET
JWT_ACCESS_SECRET=my-secret-key
JWT_REFRESH_SECRET=my-secret-key  // SAME! Nguy hiểm!
// → Người có access token có thể forge refresh token
// ✅ Joi validation: .not(Joi.ref('JWT_ACCESS_SECRET'))

// ❌ PITFALL 2: Secret quá ngắn
JWT_ACCESS_SECRET=abc123  // 6 chars → brute force được!
// ✅ Minimum 32 chars: openssl rand -base64 32

// ❌ PITFALL 3: Commit .env vào Git
git add .env  // NEVER!
// ✅ .gitignore: .env, .env.*, !.env.example

// ❌ PITFALL 4: DATABASE_URL trỏ thẳng PostgreSQL (port 5432)
DATABASE_URL=postgresql://user:pass@localhost:5432/db
// → Bypass PgBouncer → connection pool không hoạt động
// ✅ Port 5433 (PgBouncer): ...@localhost:5433/db?pgbouncer=true

// ❌ PITFALL 5: Hardcode secret trong docker-compose.yml
services:
  app:
    environment:
      JWT_ACCESS_SECRET: hardcoded-secret  # Visible trong git history!
# ✅ Dùng .env file hoặc Docker secrets
services:
  app:
    env_file: .env
```

---

# 0.5 Data Privacy Policy (PII Handling) 🔏

## WHY — PII là gì và tại sao phải xử lý đặc biệt?

**PII (Personally Identifiable Information)** = bất kỳ thông tin nào có thể identify một cá nhân.

```
PII trong project này:
  email         → identify user duy nhất
  phone         → identify user duy nhất
  fullName      → có thể identify nếu kết hợp thông tin khác
  address       → location data
  identityCard  → CMND/CCCD — cực kỳ nhạy cảm
  dateOfBirth   → demographic data
  bankAccount   → financial data
  ipAddress     → location + behavior tracking
```

**Tại sao cần policy rõ ràng?**

```
Scenario 1: Security breach
  Hacker dump database → có email + phone của 100k users
  → Phishing attacks, SIM swap attacks
  → Company bị kiện, mất reputation

Scenario 2: Log exposure
  Developer log request body để debug
  → Log chứa email: "user@company.com" của CEO
  → Log được push lên cloud logging → third-party có thể access
  → Data leak mà không biết

Scenario 3: User deletion
  User yêu cầu xóa tài khoản (GDPR Article 17 - Right to Erasure)
  Nếu hard delete → phá referential integrity (OrderItem reference userId)
  → DB inconsistent, reports sai
```

---

## HOW — Implement từng bước

### Bước 1: Định nghĩa PII constants

```typescript
// src/common/constants/pii.constants.ts

/** Fields được coi là PII — KHÔNG được log raw */
export const PII_FIELDS = new Set([
  'email',
  'phone',
  'fullName',
  'firstName',
  'lastName',
  'address',
  'addressLine1',
  'addressLine2',
  'identityCard',
  'idCard',
  'dateOfBirth',
  'dob',
  'bankAccount',
  'bankAccountNumber',
  'taxCode',
]);

/** Cách anonymize từng field khi user xóa tài khoản */
export const PII_ANONYMIZERS: Record<string, (userId: string) => string> = {
  email:        (id) => `deleted.${id.slice(0, 8)}@removed.invalid`,
  phone:        ()   => '0000000000',
  fullName:     ()   => 'Deleted User',
  firstName:    ()   => 'Deleted',
  lastName:     ()   => 'User',
  address:      ()   => '[Removed]',
  addressLine1: ()   => '[Removed]',
  identityCard: ()   => '[Removed]',
  taxCode:      ()   => '[Removed]',
};
```

### Bước 2: SanitizeLogInterceptor

```typescript
// src/common/interceptors/sanitize-log.interceptor.ts

import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { PII_FIELDS } from '../constants/pii.constants';

@Injectable()
export class SanitizeLogInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();

    // Sanitize request body trước khi log
    if (request.body) {
      request.sanitizedBody = this.sanitize(request.body);
    }

    return next.handle().pipe(
      tap({
        next: (data) => {
          // Log request với sanitized body — KHÔNG log raw body
          // (Logging Interceptor sẽ dùng request.sanitizedBody)
        },
      }),
    );
  }

  sanitize(obj: unknown): unknown {
    if (!obj || typeof obj !== 'object') return obj;

    if (Array.isArray(obj)) {
      return obj.map(item => this.sanitize(item));
    }

    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([key, value]) => {
        if (PII_FIELDS.has(key)) {
          return [key, this.maskValue(key, value)];
        }
        if (value && typeof value === 'object') {
          return [key, this.sanitize(value)];
        }
        return [key, value];
      }),
    );
  }

  private maskValue(field: string, value: unknown): string {
    if (field === 'email' && typeof value === 'string') {
      // "user@gmail.com" → "u***@gmail.com"
      const [local, domain] = value.split('@');
      return `${local[0]}***@${domain}`;
    }
    if (field === 'phone' && typeof value === 'string') {
      // "0912345678" → "091***678"
      return value.slice(0, 3) + '***' + value.slice(-3);
    }
    return '[REDACTED]';
  }
}
```

### Bước 3: User Anonymization Service

```typescript
// src/modules/user/user-privacy.service.ts

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { PII_ANONYMIZERS } from '@common/constants/pii.constants';
import { AuditService } from '@modules/audit/audit.service';
import { AuthService } from '@modules/auth/auth.service';

@Injectable()
export class UserPrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authService: AuthService,
  ) {}

  /**
   * Anonymize user PII khi họ xóa tài khoản.
   *
   * Tại sao KHÔNG hard delete:
   * 1. Phá referential integrity: Order → OrderItem → userId
   * 2. Reports (doanh thu, analytics) bị sai
   * 3. Pháp lý: một số data phải giữ theo luật (orders, invoices)
   *
   * Tại sao anonymize thay vì xóa PII:
   * 1. User vẫn có thể complain về order → cần biết đây là cùng user
   * 2. Phân biệt "user chưa tồn tại" vs "user đã xóa"
   */
  async anonymizeUser(userId: string, requestedByUserId: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    await this.prisma.$transaction(async (tx) => {
      // 1. Anonymize tất cả PII fields
      await tx.user.update({
        where: { id: userId },
        data: {
          // Tạo unique email để không conflict với nhiều deleted users
          email: PII_ANONYMIZERS.email(userId),
          phone: PII_ANONYMIZERS.phone(),
          fullName: PII_ANONYMIZERS.fullName(),
          // Address trong bảng riêng
          deletedAt: new Date(),
          // GIỮ NGUYÊN: id, role, createdAt, orders (via relation)
        },
      });

      // 2. Anonymize địa chỉ
      await tx.userAddress.updateMany({
        where: { userId },
        data: {
          fullName: '[Removed]',
          phone: '0000000000',
          addressLine1: '[Removed]',
          addressLine2: null,
        },
      });

      // 3. Cancel pending orders (không ship được khi không có địa chỉ)
      await tx.order.updateMany({
        where: { userId, status: { in: ['PENDING', 'PROCESSING'] } },
        data: {
          status: 'CANCELLED',
          cancelReason: 'User requested account deletion',
          cancelledAt: new Date(),
        },
      });
    });

    // 4. Revoke tất cả active tokens (ngoài transaction — OK nếu fail)
    await this.authService.revokeAllUserTokens(userId);

    // 5. Audit log — ghi TRƯỚC khi user data bị anonymize (để có userId)
    this.auditService.log({
      userId: requestedByUserId,
      action: 'user.account.deleted',
      entityType: 'User',
      entityId: userId,
      metadata: {
        requestedBy: requestedByUserId === userId ? 'self' : 'admin',
        originalEmail: `[REDACTED - was ${user.email.slice(0, 3)}***]`, // Chỉ hint, không log full
      },
    });
  }
}
```

### Bước 4: Partial Index — tránh unique conflict

```sql
-- Migration: thay thế unique index thông thường

-- Xóa unique index cũ
DROP INDEX IF EXISTS users_email_key;

-- Tạo partial index — chỉ enforce unique cho non-deleted users
CREATE UNIQUE INDEX users_email_unique_active
  ON users(email)
  WHERE deleted_at IS NULL AND email NOT LIKE 'deleted.%@removed.invalid';

-- Test:
-- INSERT user email='a@b.com' → OK (first)
-- INSERT user email='a@b.com' → ERROR (duplicate)
-- Anonymize first user: email='deleted.abc123@removed.invalid'
-- INSERT user email='a@b.com' → OK (slot freed up)
-- Anonymize another user: email='deleted.xyz789@removed.invalid' → OK (no conflict)
```

---

## ⚠️ PITFALLS

```typescript
// ❌ PITFALL 1: Hard delete user
await prisma.user.delete({ where: { id: userId } });
// → OrderItem.userId = null/error → reports sai → DB inconsistent

// ❌ PITFALL 2: Log request body raw
logger.log('Request body:', JSON.stringify(req.body));
// req.body có thể chứa: { email: "user@gmail.com", password: "123" }

// ✅ CORRECT:
logger.log('Request body (sanitized):', JSON.stringify(req.sanitizedBody));

// ❌ PITFALL 3: Quên anonymize bảng related
await prisma.user.update({ where: { id }, data: { email: '[removed]' } });
// Quên: userAddress vẫn có fullName, phone thật!
// ✅ Transaction: anonymize tất cả related tables

// ❌ PITFALL 4: Không có partial index → unique constraint fail
await prisma.user.create({ data: { email: 'new@gmail.com' } });
// ERROR: duplicate key — vì 'deleted.xxx@removed.invalid' trùng với nhau!
// (Không phải, nhưng email cũ 'new@gmail.com' của user đã delete vẫn conflict)
```

---

# ✅ Tiêu chí hoàn thành Phase 0 — Demo được

```
Money Policy:
  □ Money.of(99000).add(Money.of(1000)).toDisplay() === "100.000 ₫"
  □ Money.of(100000).applyDiscount(15).amount === 85000 (KHÔNG phải 84999.99)
  □ Money.of(-1) → throws RangeError
  □ Prisma: ProductSku.price là NUMERIC(19,4), không phải FLOAT

Audit Log:
  □ PATCH /products/:id/skus/:skuId → AuditLog entry với oldPrice, newPrice
  □ AuditLog không chứa email hay password raw ở bất kỳ entry nào
  □ DELETE FROM audit_logs WHERE id='xxx' → ERROR (Row Security Policy)
  □ Kibana: filter action='product.sku.price.updated' → thấy tất cả price changes

Correlation ID:
  □ Mọi HTTP response có header X-Correlation-ID
  □ Logs có cid= prefix
  □ RabbitMQ messages có x-correlation-id header
  □ 2 concurrent requests → 2 cid khác nhau trong logs

Config:
  □ Bỏ JWT_ACCESS_SECRET trong .env → app crash khi startup với error rõ ràng
  □ JWT_ACCESS_SECRET = JWT_REFRESH_SECRET → Joi validation error
  □ Không có process.env.X trực tiếp trong bất kỳ Service nào

PII:
  □ DELETE /users/me → email = "deleted.abc12345@removed.invalid"
  □ UserAddress vẫn tồn tại nhưng fullName = "[Removed]"
  □ Orders của user đó vẫn còn trong DB
  □ Log request body: email hiển thị là "u***@gmail.com" thay vì full email
```

# ❓ Câu hỏi phỏng vấn Phase 0

**🔥 "Tại sao không dùng Float cho tiền? Project bạn xử lý thế nào?"**
> IEEE 754 floating-point không thể biểu diễn chính xác 0.1 trong binary, dẫn đến `0.1 + 0.2 = 0.30000000000000004`. Với hàng nghìn transactions, sai số tích lũy. Tôi dùng integer (đồng) làm đơn vị duy nhất + `Money` value object bọc mọi arithmetic + Prisma `Decimal` (NUMERIC 19,4) ở DB. Chỉ convert sang string khi display UI.

**🔥 "Audit Log khác Application Log thế nào? Đảm bảo không ai xóa được bằng cách nào?"**
> Application Log: technical debugging, rotate 30 ngày. Audit Log: business accountability, giữ vĩnh viễn, structured WHO/WHAT/WHEN/BEFORE/AFTER. Enforce append-only bằng PostgreSQL Row Level Security: `FOR UPDATE USING (false)` + `FOR DELETE USING (false)` — kể cả application DB user cũng không xóa được.

**🔥 "Correlation ID implement thế nào để không truyền qua mọi function?"**
> `AsyncLocalStorage` — Node.js built-in, inject một lần trong Middleware, tất cả async code trong cùng request đều access được qua `RequestContext.getCorrelationId()` mà không cần truyền tham số. Propagate sang RabbitMQ message headers và gRPC metadata để trace xuyên services.

**"Khi user xóa tài khoản, bạn hard delete hay soft delete? Tại sao?"**
> Không hard delete vì phá referential integrity — OrderItem reference userId, reports bị sai. Anonymize PII: email → `deleted.{id8}@removed.invalid`, phone → `0000000000`. Dùng partial unique index (`WHERE deleted_at IS NULL`) để nhiều deleted users không conflict.

**"Làm sao validate config khi startup thay vì crash lúc runtime?"**
> Joi schema validate tất cả env vars trong `ConfigModule.forRoot({ validationSchema })`. App crash ngay tại startup với error message rõ ràng nếu thiếu config. `abortEarly: false` để show tất cả lỗi, không chỉ lỗi đầu tiên.
