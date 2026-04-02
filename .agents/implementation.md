# Hướng Dẫn Thực Thi Dự Án (Implementation Guide)

> **Mục đích file này:** Giải thích TẠI SAO + CÁCH LÀM + CODE PATTERN + PITFALL cho từng Phase.
> Đọc file này TRƯỚC khi bắt đầu mỗi Phase. Đọc `task.md` để track tiến độ công việc.
>
> **Quy tắc đọc:**
>
> - `task.md` → "Hôm nay làm gì? Checkbox nào chưa tick?"
> - `implementation.md` → "Tại sao làm vậy? Implement thế nào? Interview hỏi gì?"
>
> **Ký hiệu:**
>
> - 💡 WHY — lý do kỹ thuật hoặc business
> - ⚠️ PITFALL — lỗi phổ biến cần tránh
> - ✅ CORRECT — pattern đúng
> - ❌ WRONG — pattern sai, anti-pattern
> - 🔥 HOT — câu hỏi interview hay gặp nhất

---

## Yêu cầu phần mềm

| Phần mềm       | Phiên bản  | Ghi chú                                 |
| -------------- | ---------- | --------------------------------------- |
| Node.js        | ≥ 20.x LTS | Dùng `nvm use 20` để switch version     |
| Docker Desktop | Latest     | Bắt buộc cho mọi infrastructure         |
| Git            | Latest     | Conventional Commits bắt buộc           |
| VS Code        | Latest     | Extensions: Prisma, ESLint, REST Client |
| k6             | Latest     | Load test Phase 15                      |

---

# 🏗️ STAGE 1: MODULAR MONOLITH

---

# Phase 0: Engineering Standards ⭐ NỀN TẢNG

## Tại sao Phase 0 phải làm TRƯỚC tất cả?

Dev junior thường bắt tay vào feature ngay. Senior dev hiểu: **standards thiếu từ đầu = technical debt không thể trả được**. Ví dụ thực tế:

- Đã có 50 endpoints rồi mới phát hiện tiền lưu Float → phải sửa tất cả, migrate data production, risk cao
- Đã có 10k log lines rồi mới nghĩ đến Correlation ID → không trace được production issue
- Đã có 20 services rồi mới thêm Audit Log → bỏ sót hàng tháng audit history

**Interviewer nhìn vào project và đánh giá ngay:**

```
Có Money value object?    → Biết bạn hiểu financial domain
Có Audit Log?             → Biết bạn nghĩ đến accountability & compliance
Có Correlation ID?        → Biết bạn đã từng debug production incident
Có typed AppConfig?       → Biết bạn quan tâm operational safety
Có PII policy?            → Biết bạn hiểu data privacy
```

---

## 0.1 Money Handling Policy 💰

### Vấn đề gốc rễ — Floating-point arithmetic

JavaScript (và hầu hết ngôn ngữ) dùng IEEE 754 double-precision float. Số thập phân không thể biểu diễn chính xác trong hệ nhị phân:

```javascript
// Những lỗi thực tế trong production:
0.1 + 0.2 === 0.3; // false → 0.30000000000000004
100000 *
    0.15(
        // 15000.000000000002
        1.005,
    ).toFixed(2); // "1.00" thay vì "1.01" → làm tròn sai!
99000.0 * 0.9; // 89099.99999999999

// Với hàng ngàn giao dịch/ngày:
// Sai số tích lũy → sai lệch sổ sách → vấn đề pháp lý với ngân hàng
```

### Giải pháp: Integer cents + Money Value Object

**Rule toàn project:** Tiền = integer đồng. `99000` = 99,000 VND. Không bao giờ `99000.0`.

```typescript
// src/common/value-objects/money.ts

export class Money {
    // Private constructor → chỉ tạo qua factory method
    private constructor(
        private readonly _amount: number, // integer, đơn vị: đồng
        private readonly _currency: CurrencyCode,
    ) {
        // Validate ngay khi tạo
        if (!Number.isInteger(_amount)) {
            throw new Error(`Money amount must be integer, got: ${_amount}`);
        }
        if (_amount < 0) {
            throw new Error(`Money amount cannot be negative: ${_amount}`);
        }
    }

    // ✅ Factory methods
    static of(amount: number, currency: CurrencyCode = CurrencyCode.VND): Money {
        return new Money(Math.round(amount), currency); // round để handle float input từ API
    }

    static zero(currency: CurrencyCode = CurrencyCode.VND): Money {
        return new Money(0, currency);
    }

    // ✅ Arithmetic — throw nếu currency mismatch
    add(other: Money): Money {
        this.assertSameCurrency(other);
        return new Money(this._amount + other._amount, this._currency);
    }

    subtract(other: Money): Money {
        this.assertSameCurrency(other);
        const result = this._amount - other._amount;
        if (result < 0) throw new Error('Money cannot be negative after subtraction');
        return new Money(result, this._currency);
    }

    multiply(factor: number): Money {
        // Math.round để giữ integer sau multiplication
        return new Money(Math.round(this._amount * factor), this._currency);
    }

    // Discount percentage (0-100)
    applyDiscount(percentOff: number): Money {
        if (percentOff < 0 || percentOff > 100) throw new Error('Invalid discount');
        return this.multiply((100 - percentOff) / 100);
    }

    // ✅ Comparison
    isGreaterThan(other: Money): boolean {
        this.assertSameCurrency(other);
        return this._amount > other._amount;
    }

    equals(other: Money): boolean {
        return this._amount === other._amount && this._currency === other._currency;
    }

    // ✅ Display — chỉ dùng khi render UI
    toDisplay(): string {
        // 99000 → "99,000 ₫"
        return new Intl.NumberFormat('vi-VN', {
            style: 'currency',
            currency: this._currency,
        }).format(this._amount);
    }

    // ✅ Serialization — cho API response và DB
    get amount(): number {
        return this._amount;
    }
    get currency(): CurrencyCode {
        return this._currency;
    }

    toJSON(): { amount: number; currency: string } {
        return { amount: this._amount, currency: this._currency };
    }

    private assertSameCurrency(other: Money): void {
        if (this._currency !== other._currency) {
            throw new Error(`Currency mismatch: ${this._currency} vs ${other._currency}`);
        }
    }
}

export enum CurrencyCode {
    VND = 'VND',
    USD = 'USD',
}
```

**Prisma Schema — dùng Decimal:**

```prisma
// ✅ CORRECT: NUMERIC(19,4) trong PostgreSQL
model ProductSku {
  price         Decimal  @db.Decimal(19, 4)  // 19 digits total, 4 decimal places
  originalPrice Decimal  @map("original_price") @db.Decimal(19, 4)
  currencyCode  String   @default("VND") @map("currency_code")
}

// ❌ WRONG: Float có sai số
model ProductSku {
  price  Float   // NEVER dùng cái này cho tiền
}
```

**MoneyTransformPipe — tự động convert input:**

```typescript
// src/common/pipes/money-transform.pipe.ts
@Injectable()
export class MoneyTransformPipe implements PipeTransform {
    transform(value: unknown): number {
        if (typeof value === 'string') {
            const parsed = parseFloat(value);
            if (isNaN(parsed)) throw new BadRequestException('Invalid money value');
            return Math.round(parsed); // "99000.5" → 99001
        }
        if (typeof value === 'number') {
            return Math.round(value); // 99000.5 → 99001
        }
        throw new BadRequestException('Money must be a number');
    }
}
```

### ⚠️ PITFALL phổ biến

```typescript
// ❌ WRONG — tính discount với float
const discountedPrice = originalPrice * (1 - discount / 100);
// 100000 * (1 - 15/100) = 100000 * 0.85 = 84999.99999999999

// ✅ CORRECT — dùng Money value object
const discounted = Money.of(100000).applyDiscount(15);
// → 85000 (chính xác)

// ❌ WRONG — lưu price trong DB là string
price: "99000.5"

// ❌ WRONG — so sánh tiền trực tiếp
if (price1 === price2) // float comparison không reliable

// ✅ CORRECT — dùng Money.equals()
if (Money.of(price1).equals(Money.of(price2)))
```

---

## 0.2 Audit Log Infrastructure 📋

### Tại sao cần Audit Log riêng — không phải application log?

**Application Log** = kỹ sư debug kỹ thuật:

```
[ERROR] 2024-01-15 10:37:01 Database connection timeout after 5000ms
[INFO]  2024-01-15 10:37:02 Cache miss for product:123, querying DB
```

**Audit Log** = business accountability, compliance, dispute resolution:

```
WHO:   userId = "admin-456" (ADMIN)
WHAT:  product.sku.price.updated
WHICH: SKU id = "sku-789"
WHEN:  2024-01-15 10:37:01 UTC
HOW:   { oldPrice: 100000, newPrice: 50000 }  ← giảm giá 50%!
WHERE: IP 192.168.1.1, User-Agent Chrome/120
```

**Các scenario cần Audit Log:**

- Dispute: "Tôi không hề giảm giá sản phẩm đó!" → AuditLog chứng minh ai đã làm
- Compliance: GDPR yêu cầu log mọi PII access
- Forensics: Sau security incident, trace attacker đã làm gì
- Business: Boss hỏi "Tại sao doanh thu tháng này thấp?" → trace price changes

### Implementation

**Prisma Model:**

```prisma
model AuditLog {
  id            String   @id @default(uuid())
  userId        String?  @map("user_id")        // null = system action (cron, worker)
  userRole      String?  @map("user_role")       // snapshot role tại thời điểm action
  action        String                           // "product.sku.price.updated"
  entityType    String   @map("entity_type")     // "ProductSku"
  entityId      String   @map("entity_id")       // "sku-789"
  oldValue      Json?    @map("old_value")       // state TRƯỚC khi thay đổi
  newValue      Json?    @map("new_value")       // state SAU khi thay đổi
  ipAddress     String?  @map("ip_address")
  userAgent     String?  @map("user_agent")
  correlationId String?  @map("correlation_id") // trace request
  metadata      Json?                            // extra context (shopId, campaignId...)
  createdAt     DateTime @default(now()) @map("created_at")

  // Indexes cho query phổ biến
  @@index([entityType, entityId])   // "Show me all changes to SKU sku-789"
  @@index([userId, createdAt])      // "Show me all actions by admin-456"
  @@index([action, createdAt])      // "Show me all price changes this week"
  @@map("audit_logs")
}
```

**AuditService:**

```typescript
// src/modules/audit/audit.service.ts
export interface AuditEntry {
    userId?: string;
    userRole?: string;
    action: string; // Convention: "{entity}.{field}.{verb}" hoặc "{entity}.{verb}"
    entityType: string;
    entityId: string;
    oldValue?: Record<string, unknown>;
    newValue?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Ghi audit log entry.
     * Fire-and-forget: không await trong business logic để không block response.
     * Dùng try/catch để không crash app nếu audit write fail.
     */
    log(entry: AuditEntry): void {
        // Lấy context từ AsyncLocalStorage — không cần truyền tham số
        const correlationId = RequestContext.getCorrelationId();
        const ip = RequestContext.getIp();
        const userAgent = RequestContext.getUserAgent();

        // Sanitize PII khỏi values trước khi lưu
        const sanitized = this.sanitize(entry);

        // Fire-and-forget: không block response time
        this.prisma.auditLog
            .create({
                data: {
                    ...sanitized,
                    correlationId,
                    ipAddress: ip,
                    userAgent,
                    createdAt: new Date(),
                },
            })
            .catch((err) => {
                // Log error nhưng KHÔNG throw — audit failure không được crash business logic
                console.error('AuditLog write failed', { correlationId, error: err.message });
            });
    }

    private sanitize(entry: AuditEntry): AuditEntry {
        const PII_FIELDS = ['password', 'passwordHash', 'token', 'refreshToken', 'identityCard', 'cardNumber'];

        const sanitizeObject = (obj: Record<string, unknown> | undefined) => {
            if (!obj) return obj;
            return Object.fromEntries(
                Object.entries(obj).map(([k, v]) => [k, PII_FIELDS.includes(k) ? '[REDACTED]' : v]),
            );
        };

        return {
            ...entry,
            oldValue: sanitizeObject(entry.oldValue),
            newValue: sanitizeObject(entry.newValue),
        };
    }
}
```

**Append-only enforcement — PostgreSQL Row Security:**

```sql
-- Chạy trong migration — application user KHÔNG được UPDATE/DELETE
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Chỉ cho phép INSERT
CREATE POLICY audit_insert_only ON audit_logs
  FOR INSERT TO app_user WITH CHECK (true);

-- Block UPDATE và DELETE
CREATE POLICY audit_no_update ON audit_logs
  FOR UPDATE TO app_user USING (false);

CREATE POLICY audit_no_delete ON audit_logs
  FOR DELETE TO app_user USING (false);

-- Chỉ SUPERUSER mới bypass được (dùng cho migration scripts)
```

**@Audit Decorator — tự động capture:**

```typescript
// src/common/decorators/audit.decorator.ts
export function Audit(action: string): MethodDecorator {
  return function (target, propertyKey, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value;

    descriptor.value = async function (...args: unknown[]) {
      const auditService: AuditService = this.auditService; // inject qua class property
      const userId = RequestContext.getUserId();
      const userRole = RequestContext.getUserRole();

      // Execute business logic
      const result = await originalMethod.apply(this, args);

      // Ghi audit sau khi thành công
      auditService?.log({ action, userId, userRole, entityType: '...', entityId: '...' });

      return result;
    };
  };
}

// Dùng trong controller:
@Patch(':id/price')
@Audit('product.sku.price.updated')
async updateSkuPrice(@Param('id') id: string, @Body() dto: UpdatePriceDto) {
  return this.productService.updateSkuPrice(id, dto);
}
```

### ⚠️ PITFALL phổ biến

```typescript
// ❌ WRONG — log PII raw
auditService.log({
    action: 'user.login',
    newValue: { email: 'user@gmail.com', password: '123456' }, // NEVER!
});

// ✅ CORRECT — log identifier only
auditService.log({
    action: 'user.login',
    entityType: 'User',
    entityId: userId,
    metadata: { loginMethod: 'email' },
});

// ❌ WRONG — await audit log → block response
await auditService.log(entry); // Nếu audit DB slow → mọi request slow

// ✅ CORRECT — fire and forget
auditService.log(entry); // Không await, không block
```

---

## 0.3 Correlation ID & Request Tracing 🔍

### Vấn đề không có Correlation ID

```
Production incident: User báo "Tôi đặt hàng lúc 10:37 bị lỗi"
Bạn nhìn vào logs:

[10:37:01.123] INFO  User 123 started checkout
[10:37:01.145] INFO  User 456 started checkout
[10:37:01.156] ERROR Database connection timeout ← request của ai??
[10:37:01.167] INFO  Redis cache hit for product:789
[10:37:01.178] WARN  Stock insufficient for sku:abc ← request của ai??
[10:37:01.234] INFO  Order created: order-999
[10:37:01.245] ERROR Payment gateway timeout ← request của ai??

→ Không thể trace được. Phải guess. Mất hàng giờ debug.
```

**Với Correlation ID:**

```
[10:37:01.123] INFO  cid=req-abc-123 userId=123 action=checkout.start
[10:37:01.145] INFO  cid=req-def-456 userId=456 action=checkout.start
[10:37:01.156] ERROR cid=req-abc-123 error=db_timeout duration=5012ms ← user 123!
[10:37:01.178] INFO  cid=req-def-456 cache_hit=true product=789
[10:37:01.234] INFO  cid=req-def-456 action=order.created orderId=order-999
[10:37:01.245] ERROR cid=req-abc-123 error=payment_timeout ← user 123 again!

→ Filter cid=req-abc-123 → thấy toàn bộ journey của request user 123
→ Root cause: DB timeout → payment không được gọi
```

### Implementation với AsyncLocalStorage

**Tại sao AsyncLocalStorage thay vì truyền tham số?**

```typescript
// ❌ WRONG — truyền correlationId qua tham số (viral parameter)
async placeOrder(dto: CreateOrderDto, correlationId: string): Promise<Order> {
  await this.inventoryService.decrementStock(skuId, qty, correlationId);
  await this.paymentService.charge(amount, correlationId);
  // correlationId phải xuất hiện trong MỌII function signature → messy
}

// ✅ CORRECT — AsyncLocalStorage: inject một lần, access everywhere
async placeOrder(dto: CreateOrderDto): Promise<Order> {
  await this.inventoryService.decrementStock(skuId, qty);
  await this.paymentService.charge(amount);
  // Mọi service tự lấy correlationId từ context → clean code
}
```

```typescript
// src/common/context/request-context.ts
import { AsyncLocalStorage } from 'async_hooks';

interface ContextData {
    correlationId: string;
    userId?: string;
    userRole?: string;
    ip: string;
    userAgent: string;
    startTime: number;
}

const asyncLocalStorage = new AsyncLocalStorage<ContextData>();

export class RequestContext {
    static run(data: ContextData, callback: () => void): void {
        asyncLocalStorage.run(data, callback);
    }

    static get(): ContextData | undefined {
        return asyncLocalStorage.getStore();
    }

    static getCorrelationId(): string {
        return asyncLocalStorage.getStore()?.correlationId ?? 'unknown';
    }

    static getUserId(): string | undefined {
        return asyncLocalStorage.getStore()?.userId;
    }

    static getIp(): string {
        return asyncLocalStorage.getStore()?.ip ?? 'unknown';
    }

    // Dùng trong service để set userId sau khi JWT verify
    static setUserId(userId: string): void {
        const store = asyncLocalStorage.getStore();
        if (store) store.userId = userId;
    }
}
```

```typescript
// src/common/middleware/correlation-id.middleware.ts
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
    use(req: Request, res: Response, next: NextFunction): void {
        // Đọc từ header nếu có (do API Gateway forward từ upstream request)
        const correlationId = (req.headers['x-correlation-id'] as string) || `req-${randomUUID()}`;

        // Propagate vào response header (client thấy được để debug)
        res.setHeader('X-Correlation-ID', correlationId);

        // Inject vào AsyncLocalStorage — tất cả code trong request này đều access được
        RequestContext.run(
            {
                correlationId,
                ip: req.ip ?? 'unknown',
                userAgent: req.headers['user-agent'] ?? 'unknown',
                startTime: Date.now(),
            },
            next,
        );
    }
}
```

**Propagation sang RabbitMQ message:**

```typescript
// Khi publish message, đính correlationId vào header
channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(payload)), {
  headers: {
    'x-correlation-id': RequestContext.getCorrelationId(),
    'x-user-id': RequestContext.getUserId(),
  },
});

// Consumer khôi phục context từ message headers
consumer.on('message', (msg) => {
  const correlationId = msg.properties.headers['x-correlation-id'];
  RequestContext.run({ correlationId, ... }, () => {
    // Tất cả logs trong consumer có đúng correlationId
    this.processOrder(msg.content);
  });
});
```

---

## 0.4 Environment & Secret Management 🔐

### Tại sao validate env vars khi startup?

```typescript
// ❌ WRONG — không validate, lỗi âm thầm
const jwtSecret = process.env.JWT_SECRET; // undefined nếu thiếu
// App chạy bình thường... cho đến khi có request login
// User thấy lỗi 500, không có stack trace rõ ràng

// ✅ CORRECT — validate tất cả khi startup
// App CRASH ngay → deployment pipeline catch → không bao giờ reach production
```

**Joi validation schema:**

```typescript
// src/config/config.schema.ts
import Joi from 'joi';

export const configValidationSchema = Joi.object({
    // Server
    NODE_ENV: Joi.string().valid('development', 'test', 'production').required(),
    PORT: Joi.number().default(3000),

    // Database — trỏ vào PgBouncer, không phải PostgreSQL trực tiếp
    DATABASE_URL: Joi.string().uri().required().description('PostgreSQL connection string via PgBouncer'),

    // Redis
    REDIS_HOST: Joi.string().required(),
    REDIS_PORT: Joi.number().default(6379),
    REDIS_PASSWORD: Joi.string().allow('').default(''),

    // JWT — PHẢI đủ dài, đủ random
    JWT_ACCESS_SECRET: Joi.string().min(32).required().description('Min 32 chars, use: openssl rand -base64 32'),
    JWT_REFRESH_SECRET: Joi.string().min(32).required(),
    JWT_ACCESS_TTL_SECONDS: Joi.number().default(900), // 15 phút
    JWT_REFRESH_TTL_SECONDS: Joi.number().default(604800), // 7 ngày

    // MinIO
    MINIO_ENDPOINT: Joi.string().required(),
    MINIO_PORT: Joi.number().default(9000),
    MINIO_ACCESS_KEY: Joi.string().required(),
    MINIO_SECRET_KEY: Joi.string().required(),
    MINIO_BUCKET: Joi.string().default('products'),

    // RabbitMQ
    RABBITMQ_URL: Joi.string().uri().required(),

    // Payment webhook secret
    PAYMENT_WEBHOOK_SECRET: Joi.string().min(32).required(),
});
```

**AppConfig typed interface:**

```typescript
// src/config/app.config.ts
export interface AppConfig {
    nodeEnv: 'development' | 'test' | 'production';
    port: number;
    database: {
        url: string;
    };
    redis: {
        host: string;
        port: number;
        password: string;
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
        accessKey: string;
        secretKey: string;
        bucket: string;
    };
    rabbitmq: {
        url: string;
    };
    payment: {
        webhookSecret: string;
    };
}

// Factory function
export const appConfig = (): AppConfig => ({
    nodeEnv: process.env.NODE_ENV as AppConfig['nodeEnv'],
    port: parseInt(process.env.PORT ?? '3000', 10),
    database: {
        url: process.env.DATABASE_URL!,
    },
    redis: {
        host: process.env.REDIS_HOST!,
        port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
        password: process.env.REDIS_PASSWORD ?? '',
    },
    // ...
});
```

**Dùng trong service:**

```typescript
// ✅ CORRECT — inject qua ConfigService, TypeScript-safe
@Injectable()
export class AuthService {
    constructor(private readonly config: ConfigService<AppConfig>) {}

    generateToken(userId: string): string {
        // Autocomplete, type-check, không typo
        const secret = this.config.get('jwt.accessSecret', { infer: true });
        const ttl = this.config.get('jwt.accessTtlSeconds', { infer: true });
        return jwt.sign({ sub: userId }, secret, { expiresIn: ttl });
    }
}

// ❌ WRONG — process.env trực tiếp trong business code
const secret = process.env.JWT_ACCESS_SECRET; // any type, no validation
```

---

## 0.5 Data Privacy Policy (PII Handling) 🔏

### Định nghĩa PII trong project

```typescript
// src/common/constants/pii.constants.ts

// Fields nào là PII (Personally Identifiable Information)
export const PII_FIELDS = [
    'email',
    'phone',
    'fullName',
    'address',
    'identityCard', // CMND/CCCD
    'dateOfBirth',
    'bankAccount',
    'taxCode',
] as const;

// Cách anonymize từng field
export const PII_ANONYMIZERS: Record<string, (value: string, id: string) => string> = {
    email: (_, id) => `deleted_${id}@removed.invalid`,
    phone: () => '0000000000',
    fullName: () => 'Deleted User',
    address: () => '[Removed]',
    identityCard: () => '[Removed]',
};
```

**User deletion — anonymize, không hard delete:**

```typescript
// src/modules/user/user.service.ts
async deleteAccount(userId: string): Promise<void> {
  // Verify user tồn tại
  const user = await this.userRepo.findOrFail(userId);

  await this.prisma.$transaction(async (tx) => {
    // 1. Anonymize PII — giữ record, xóa data nhạy cảm
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted_${userId}@removed.invalid`,
        phone: '0000000000',
        fullName: 'Deleted User',
        address: null,
        identityCard: null,
        // Giữ nguyên: id, role, createdAt (cần cho referential integrity)
        deletedAt: new Date(),
      },
    });

    // 2. Revoke all active tokens
    await this.authService.revokeAllTokens(userId);

    // 3. Cancel pending orders
    await tx.order.updateMany({
      where: { userId, status: 'PENDING' },
      data: { status: 'CANCELLED', cancelReason: 'User account deleted' },
    });
  });

  // 4. Audit log
  this.auditService.log({
    userId,
    action: 'user.account.deleted',
    entityType: 'User',
    entityId: userId,
  });
}
```

**Partial index cho email sau anonymization:**

```sql
-- Vấn đề: Nếu 1000 users bị delete, tất cả có email = "deleted_xxx@removed.invalid"
-- UNIQUE constraint sẽ conflict!

-- ❌ WRONG:
CREATE UNIQUE INDEX ON users(email);

-- ✅ CORRECT: Partial index — chỉ enforce unique cho non-deleted users
CREATE UNIQUE INDEX users_email_unique_active
  ON users(email)
  WHERE email NOT LIKE 'deleted_%@removed.invalid';
```

## 0.6 Basic Logging (Day 1) 📝

### Tại sao logging PHẢI có từ Day 1?

Không có structured logging từ đầu:
- 12 phases debug bằng `console.log()` → mất context khi production incident
- Không có `correlationId` trong log → impossible trace request journey
- Không phân biệt được log level → tràn ngập noise, bỏ sót critical errors

### Winston Setup

```typescript
// src/common/logger/winston.config.ts
import { WinstonModule, utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';

export const createWinstonLogger = () =>
    WinstonModule.forRoot({
        transports: [
            // Console — development: pretty print, production: JSON
            new winston.transports.Console({
                format: winston.format.combine(
                    winston.format.timestamp(),
                    winston.format.ms(),
                    process.env.NODE_ENV === 'development'
                        ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true })
                        : winston.format.json(),
                ),
            }),

            // File — production only (ELK transport thêm ở Phase 13)
            ...(process.env.NODE_ENV === 'production'
                ? [
                      new winston.transports.File({
                          filename: 'logs/error.log',
                          level: 'error',
                          maxsize: 10 * 1024 * 1024, // 10MB rotation
                          maxFiles: 5,
                          format: winston.format.json(),
                      }),
                      new winston.transports.File({
                          filename: 'logs/combined.log',
                          maxsize: 50 * 1024 * 1024,
                          maxFiles: 10,
                          format: winston.format.json(),
                      }),
                  ]
                : []),
        ],
    });
```

### LoggingInterceptor — tự động log mọi request/response

```typescript
// src/common/interceptors/logging.interceptor.ts
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const request = context.switchToHttp().getRequest<Request>();
        const { method, url } = request;
        const correlationId = RequestContext.getCorrelationId();
        const userId = request['user']?.id ?? 'anonymous';
        const startTime = Date.now();

        return next.handle().pipe(
            tap({
                next: () => {
                    const duration = Date.now() - startTime;
                    const statusCode = context.switchToHttp().getResponse().statusCode;

                    this.logger.log('info', 'HTTP Request', {
                        correlationId,
                        method,
                        url,
                        statusCode,
                        duration: `${duration}ms`,
                        userId,
                        // ❌ KHÔNG log req.body (PII risk)
                    });
                },
                error: (error) => {
                    const duration = Date.now() - startTime;
                    this.logger.log('error', 'HTTP Error', {
                        correlationId,
                        method,
                        url,
                        statusCode: error.status ?? 500,
                        duration: `${duration}ms`,
                        userId,
                        error: error.message,
                        // Stack trace chỉ ở dev
                        stack: process.env.NODE_ENV !== 'production' ? error.stack : undefined,
                    });
                },
            }),
        );
    }
}
```

### Log Levels — khi nào dùng level nào

| Level | Khi nào | Ví dụ |
|---|---|---|
| `error` | Exception, crash, unrecoverable | DB connection lost, payment 500 |
| `warn` | Degraded nhưng vẫn hoạt động | Circuit Breaker OPEN, cache miss, rate limit hit |
| `info` | Business events bình thường | Order created, user login, payment success |
| `debug` | Technical details (tắt trên prod) | SQL query, Redis command, full payload |

### ⚠️ PITFALL phổ biến

```typescript
// ❌ WRONG — console.log không có structure
console.log('User logged in', user.email);

// ✅ CORRECT — structured, đúng level, có correlationId
this.logger.log('info', 'user.login.success', {
    userId: user.id,
    correlationId: RequestContext.getCorrelationId(),
    method: 'email',
});

// ❌ WRONG — log PII
this.logger.log('info', 'register', { email: 'user@gmail.com', password: '123' });

// ✅ CORRECT — mask PII, chỉ log identifiers
this.logger.log('info', 'register', { userId, emailDomain: 'gmail.com' });

// ❌ WRONG — không correlationId → impossible trace
this.logger.log('error', 'Payment failed');

// ✅ CORRECT — always include correlationId
this.logger.log('error', 'Payment failed', {
    correlationId: RequestContext.getCorrelationId(),
    orderId,
    error: err.message,
});
```

---

### ✅ Tiêu chí hoàn thành Phase 0

```
□ Money.of(99000).add(Money.of(1000)).toDisplay() → "100,000 ₫"
□ Money.of(100000).applyDiscount(15).amount === 85000 (không phải 84999.99...)
□ App crash ngay khi thiếu JWT_ACCESS_SECRET trong env
□ Mọi HTTP response có header X-Correlation-ID
□ PATCH /products/:id/skus/:skuId (price) → AuditLog có oldPrice, newPrice
□ AuditLog: không có email/password raw trong bất kỳ entry nào
□ DELETE /users/me → email = "deleted_xxx@removed.invalid", record vẫn còn
□ PostgreSQL: Row Security Policy block UPDATE/DELETE trên audit_logs
```

### ❓ Câu hỏi phỏng vấn Phase 0

**🔥 Q: "Tại sao không dùng Float cho tiền? Project bạn xử lý thế nào?"**

> Floating-point IEEE 754 không thể biểu diễn chính xác số thập phân trong binary. `0.1 + 0.2 = 0.30000000000000004`. Với hàng nghìn transactions, sai số tích lũy gây lệch sổ sách. Tôi dùng integer (đồng) + `Money` value object bọc mọi arithmetic + Prisma `Decimal` (NUMERIC 19,4) ở DB level. Chỉ convert sang string khi display UI.

**🔥 Q: "Audit Log khác Application Log như thế nào? Làm sao đảm bảo không ai xóa được?"**

> Application Log: technical debugging, rotate sau 30 ngày. Audit Log: business accountability, giữ vĩnh viễn, có structure WHO/WHAT/WHEN/BEFORE/AFTER. Enforce append-only bằng PostgreSQL Row Security Policy: `FOR UPDATE USING (false)` và `FOR DELETE USING (false)` — kể cả application DB user cũng không delete được.

**🔥 Q: "Correlation ID implement thế nào để không phải truyền qua tất cả function?"**

> Dùng Node.js `AsyncLocalStorage` — inject một lần trong middleware, tất cả code trong cùng async context đều truy cập được mà không cần truyền tham số. Propagate sang RabbitMQ message headers và gRPC metadata để trace xuyên services.

**Q: "Khi user xóa tài khoản, xử lý data thế nào? Có hard delete không?"**

> Không hard delete vì phá referential integrity (OrderItems reference userId). Anonymize PII: email → `deleted_id@removed.invalid`, phone → `0000000000`. Dùng partial unique index để nhiều deleted users không conflict với nhau.

---

# Phase 1: Foundation & Infrastructure

## Tại sao PgBouncer là bắt buộc, không phải optional?

### Vấn đề connection pool ở mức application

Prisma connection pooling hoạt động ở application level — mỗi NestJS process giữ một pool. Với PM2 cluster (4 instances) và Prisma default pool size 5:

```
Bình thường:
  4 instances × 5 connections = 20 connections → PostgreSQL OK

Flash Sale (500 req/s):
  Mỗi request giữ connection khi execute Prisma query (~10-50ms)
  500 req/s × 30ms avg = 15 connections needed/instance
  4 instances × 15 = 60 connections cùng lúc

  Nếu query slow (N+1, missing index): 500 req/s × 200ms = 100 connections/instance
  → 4 × 100 = 400 connections
  → PostgreSQL max_connections thường 100-200 → REJECT connections
  → "too many clients already" → cascade failure
```

### PgBouncer giải quyết

```
App instances (up to 1000 clients)
  ↓ kết nối tới PgBouncer (cheap, lightweight)
PgBouncer (pool 20 connections cố định)
  ↓ kết nối tới PostgreSQL
PostgreSQL (luôn nhận max 20 connections)
```

**Transaction mode — tại sao chọn mode này:**

```
Session mode:   1 app client = 1 DB connection trong suốt session
                → Không pool được nhiều, gần như không giảm connections

Transaction mode: Connection từ pool chỉ bị giữ trong duration của 1 TRANSACTION
                  → Sau COMMIT/ROLLBACK → connection trả về pool
                  → Pool 20 connections serve được 1000 app clients!

Statement mode: Chỉ cho single statements — không dùng với Prisma ($transaction sẽ fail)
```

**Hạn chế transaction mode (cần biết để không bị hỏi):**

```
❌ Không dùng được: SET session variables (SET search_path, SET lock_timeout)
❌ Không dùng được: LISTEN/NOTIFY (PostgreSQL pub/sub)
❌ Không dùng được: Advisory locks (pg_advisory_lock)
❌ Prepared statements cần config thêm: server_reset_query

Workaround: Bypass PgBouncer cho những use case này (connect trực tiếp PostgreSQL)
```

**Docker Compose config:**

```yaml
# docker-compose.yml
services:
    pgbouncer:
        image: bitnami/pgbouncer:latest
        ports:
            - '5433:5432' # App kết nối 5433, không phải 5432
        environment:
            POSTGRESQL_HOST: postgres
            POSTGRESQL_PORT: 5432
            POSTGRESQL_DATABASE: flashsale
            POSTGRESQL_USERNAME: app_user
            POSTGRESQL_PASSWORD: ${DB_PASSWORD}
            PGBOUNCER_POOL_MODE: transaction
            PGBOUNCER_MAX_CLIENT_CONN: 1000 # App clients
            PGBOUNCER_DEFAULT_POOL_SIZE: 20 # DB connections
            PGBOUNCER_MIN_POOL_SIZE: 5
            PGBOUNCER_RESERVE_POOL_SIZE: 5 # Emergency reserve
            PGBOUNCER_SERVER_IDLE_TIMEOUT: 600
        depends_on:
            postgres:
                condition: service_healthy

    postgres:
        image: postgres:16-alpine
        environment:
            POSTGRES_DB: flashsale
            POSTGRES_USER: app_user
            POSTGRES_PASSWORD: ${DB_PASSWORD}
            # Tăng max_connections vì PgBouncer cần nhiều server connections
            POSTGRES_MAX_CONNECTIONS: 50
        healthcheck:
            test: ['CMD-SHELL', 'pg_isready -U app_user']
            interval: 5s
            timeout: 5s
            retries: 5
```

### Expand-Contract Migration Pattern

**Tại sao không thể DROP COLUMN trực tiếp trên production?**

```sql
-- Scenario: Rename column price → price_in_cents

-- ❌ WRONG — gây downtime:
ALTER TABLE product_skus RENAME COLUMN price TO price_in_cents;
-- Ngay lúc này: tất cả code đang query "price" → lỗi
-- Dù chỉ mất 1ms để rename, code đang chạy không biết → exception

-- ✅ CORRECT — Expand-Contract (zero downtime):
```

**Expand-Contract step by step:**

```
DEPLOY 1 — Expand (add new column, không xóa cũ):
  ALTER TABLE product_skus ADD COLUMN price_in_cents NUMERIC(19,4);
  Code: write cả price (cũ) VÀ price_in_cents (mới)
  → Backward compatible: code cũ vẫn đọc price, không lỗi

BACKFILL (có thể chạy nền, không block):
  UPDATE product_skus
  SET price_in_cents = price
  WHERE price_in_cents IS NULL;
  → Batch nhỏ để không lock table:
  UPDATE product_skus SET price_in_cents = price
  WHERE id IN (SELECT id FROM product_skus WHERE price_in_cents IS NULL LIMIT 1000);
  -- Chạy nhiều lần cho đến khi hết

DEPLOY 2 — Switch (code đọc column mới):
  Code: chỉ đọc price_in_cents, không còn đọc price
  ALTER COLUMN price_in_cents SET NOT NULL; -- safe vì đã backfill xong
  → Vẫn backward compatible: price column vẫn còn nhưng không ai dùng

DEPLOY 3 — Contract (sau 1 tuần verify):
  ALTER TABLE product_skus DROP COLUMN price;
  → Giờ mới xóa, 100% safe
```

### ⚠️ PITFALL phổ biến Phase 1

```typescript
// ❌ WRONG — không dùng path alias
import { AuditService } from '../../../common/audit/audit.service';
// → Refactor folder structure → phải sửa tất cả relative imports

// ✅ CORRECT — path alias
import { AuditService } from '@common/audit/audit.service';
// tsconfig.json: "@common/*": ["src/common/*"]

// ❌ WRONG — DATABASE_URL trỏ thẳng PostgreSQL port 5432
DATABASE_URL=postgresql://user:pass@localhost:5432/db

// ✅ CORRECT — trỏ qua PgBouncer port 5433
DATABASE_URL=postgresql://user:pass@localhost:5433/db?pgbouncer=true
# pgbouncer=true: Prisma disable prepared statements (incompatible với PgBouncer transaction mode)
```

### ✅ Tiêu chí hoàn thành Phase 1

```
□ docker compose up -d → 8+ containers healthy (kể cả PgBouncer)
□ DATABASE_URL trỏ PgBouncer port 5433
□ Prisma migrate + seed ~1.66M records thành công
□ Nginx: curl localhost/api/v1/health → NestJS response
□ PM2 cluster 2 instances chạy
□ tsconfig paths alias hoạt động (@common, @modules, @config)
□ docs/migration-strategy.md viết xong
```

### ❓ Câu hỏi phỏng vấn Phase 1

**🔥 Q: "Tại sao cần PgBouncer? Prisma tự có connection pool rồi?"**

> Prisma pool ở application level — 4 PM2 instances mỗi cái pool 5 connections = 20. Dưới Flash Sale load, query slow hơn → connections bị giữ lâu hơn → pool cạn → PostgreSQL nhận quá nhiều connections → reject. PgBouncer ở infra level: 1000 app clients → pool 20 DB connections cố định. Transaction mode: connection chỉ bị giữ trong duration transaction, sau đó trả pool → hiệu quả hơn application-level pooling.

**Q: "Deploy migration không downtime thế nào?"**

> Expand-Contract pattern: (1) Add new column nullable, (2) Backfill data cũ, (3) Deploy code switch sang column mới, (4) Drop old column sau khi verify. Không bao giờ DROP/RENAME ngay vì code đang chạy vẫn query column cũ.

**Q: "CREATE INDEX CONCURRENTLY là gì?"**

> Normal CREATE INDEX lock toàn table trong lúc build — production downtime. CONCURRENTLY build index mà không lock, queries vẫn chạy bình thường. Chậm hơn 2-3x nhưng zero downtime. Limitation: không thể dùng trong transaction.

---

## 1.6 Infrastructure Abstraction Layer (Medusa-inspired)

### Tại sao phải abstract Infrastructure?

💡 **WHY — Dependency Inversion Principle (D trong SOLID):**

```typescript
// ❌ WRONG — Business code phụ thuộc trực tiếp vào Redis:
import Redis from 'ioredis';

@Injectable()
export class ProductService {
    constructor(private redis: Redis) {} // ← Coupled!

    async getProduct(id: string) {
        const cached = await this.redis.get(`product:${id}`); // ← redis.get()
    }
}
// Vấn đề: Đổi sang Memcached? Sửa MỌI service!
// Vấn đề: Unit test? Phải mock Redis instance!

// ✅ CORRECT — Business code phụ thuộc vào Interface:
@Injectable()
export class ProductService {
    constructor(@Inject(CACHE_SERVICE) private cache: ICacheService) {}

    async getProduct(id: string) {
        const cached = await this.cache.get(`product:${id}`); // ← interface method
    }
}
// Đổi Redis → Memcached? Chỉ sửa 1 dòng ở Module registration!
// Unit test? InMemoryCacheService — zero dependency!
```

### Interface Design

```typescript
// src/core/contracts/cache.interface.ts
export const CACHE_SERVICE = Symbol('CACHE_SERVICE');

export interface ICacheService {
    get<T>(key: string): Promise<T | null>;
    set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
    del(key: string): Promise<void>;
    exists(key: string): Promise<boolean>;
    setNX(key: string, value: unknown, ttlSeconds: number): Promise<boolean>; // Distributed Lock
    incr(key: string): Promise<number>;
    decr(key: string): Promise<number>;
}
```

```typescript
// src/core/contracts/file-storage.interface.ts
export const FILE_STORAGE_SERVICE = Symbol('FILE_STORAGE_SERVICE');

export interface IFileStorageService {
    getPresignedUploadUrl(key: string, contentType: string, expiresInSeconds?: number): Promise<string>;
    getPresignedDownloadUrl(key: string, expiresInSeconds?: number): Promise<string>;
    deleteObject(key: string): Promise<void>;
    statObject(key: string): Promise<FileObjectStat | null>;
}

export interface FileObjectStat {
    size: number;
    contentType: string;
    lastModified: Date;
    etag: string;
}
```

```typescript
// src/core/contracts/queue.interface.ts
export const QUEUE_SERVICE = Symbol('QUEUE_SERVICE');

export interface IQueueService {
    publish<T>(exchange: string, routingKey: string, message: MessageEnvelope<T>): Promise<void>;
    subscribe<T>(queue: string, handler: (message: MessageEnvelope<T>) => Promise<void>): Promise<void>;
    ack(message: unknown): void;
    nack(message: unknown, requeue?: boolean): void;
}
```

```typescript
// src/core/contracts/search.interface.ts
export const SEARCH_SERVICE = Symbol('SEARCH_SERVICE');

export interface ISearchService {
    index<T>(indexName: string, id: string, document: T): Promise<void>;
    search<T>(indexName: string, query: SearchQuery): Promise<SearchResult<T>>;
    delete(indexName: string, id: string): Promise<void>;
    bulkIndex<T>(indexName: string, documents: Array<{ id: string; body: T }>): Promise<void>;
}
```

### NestJS Custom Provider Registration

```typescript
// src/core/infrastructure/infrastructure.module.ts
@Global()
@Module({
    providers: [
        {
            provide: CACHE_SERVICE,
            useClass: RedisCacheService, // Swap sang MemcachedCacheService? Chỉ sửa dòng này!
        },
        {
            provide: FILE_STORAGE_SERVICE,
            useClass: MinioStorageService, // Swap sang S3StorageService? Chỉ sửa dòng này!
        },
        {
            provide: QUEUE_SERVICE,
            useClass: RabbitMqQueueService,
        },
        {
            provide: SEARCH_SERVICE,
            useClass: ElasticsearchSearchService,
        },
    ],
    exports: [CACHE_SERVICE, FILE_STORAGE_SERVICE, QUEUE_SERVICE, SEARCH_SERVICE],
})
export class InfrastructureModule {}
```

### Adapter Implementation (Ví dụ RedisCacheService)

```typescript
// src/core/infrastructure/redis-cache.service.ts
@Injectable()
export class RedisCacheService implements ICacheService {
    private readonly client: Redis;

    constructor(private readonly configService: ConfigService<AppConfig>) {
        this.client = new Redis({
            host: this.configService.get('redis.host', { infer: true }),
            port: this.configService.get('redis.port', { infer: true }),
        });
    }

    async get<T>(key: string): Promise<T | null> {
        const value = await this.client.get(key);
        return value ? JSON.parse(value) : null;
    }

    async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
        const serialized = JSON.stringify(value);
        ttlSeconds
            ? await this.client.setex(key, ttlSeconds, serialized)
            : await this.client.set(key, serialized);
    }

    async del(key: string): Promise<void> {
        await this.client.del(key);
    }

    async exists(key: string): Promise<boolean> {
        return (await this.client.exists(key)) === 1;
    }

    async setNX(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
        const result = await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds, 'NX');
        return result === 'OK';
    }

    async incr(key: string): Promise<number> {
        return this.client.incr(key);
    }

    async decr(key: string): Promise<number> {
        return this.client.decr(key);
    }
}
```

### Testing — Zero Infrastructure

```typescript
// test/in-memory-cache.service.ts
export class InMemoryCacheService implements ICacheService {
    private store = new Map<string, { value: string; expireAt?: number }>();

    async get<T>(key: string): Promise<T | null> {
        const entry = this.store.get(key);
        if (!entry) return null;
        if (entry.expireAt && Date.now() > entry.expireAt) {
            this.store.delete(key);
            return null;
        }
        return JSON.parse(entry.value);
    }

    async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
        this.store.set(key, {
            value: JSON.stringify(value),
            expireAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined,
        });
    }

    async del(key: string): Promise<void> { this.store.delete(key); }
    async exists(key: string): Promise<boolean> { return this.store.has(key); }
    async setNX(key: string, value: unknown, ttl: number): Promise<boolean> {
        if (this.store.has(key)) return false;
        await this.set(key, value, ttl);
        return true;
    }
    async incr(key: string): Promise<number> {
        const current = await this.get<number>(key) || 0;
        await this.set(key, current + 1);
        return current + 1;
    }
    async decr(key: string): Promise<number> {
        const current = await this.get<number>(key) || 0;
        await this.set(key, current - 1);
        return current - 1;
    }
}

// Unit test — KHÔNG cần Redis chạy!
describe('ProductService', () => {
    let service: ProductService;
    beforeEach(async () => {
        const module = await Test.createTestingModule({
            providers: [
                ProductService,
                { provide: CACHE_SERVICE, useClass: InMemoryCacheService },
            ],
        }).compile();
        service = module.get(ProductService);
    });
});
```

### ❓ Câu hỏi phỏng vấn Phase 1.6

**🔥 Q: "Tại sao không dùng thẳng Redis mà phải abstract qua Interface?"**

> Dependency Inversion: high-level modules (ProductService) không nên phụ thuộc low-level modules (Redis). Cả hai nên phụ thuộc abstractions (ICacheService). Lợi ích: (1) Swap implementation zero-downtime, (2) Unit test không cần infrastructure, (3) Từng service có thể dùng cache provider khác nhau.

**🔥 Q: "Medusa.js xử lý infrastructure pluggability như thế nào?"**

> Medusa dùng Infrastructure Modules — mỗi infrastructure concern (cache, event, file, notification) là pluggable module với interface chuẩn. Đổi provider chỉ cần swap module config, không sửa business code. Đây chính là Dependency Inversion ở module level.

---

# Phase 2: API Standards & Authentication

## JWT Lifecycle — đầy đủ

### Tại sao cần cả 5 thành phần?

```
Access Token       → stateless auth, short-lived (15 phút)
Refresh Token      → long-lived (7 ngày), lưu Redis
Token Rotation     → mỗi refresh sinh cặp mới → giới hạn window of attack
Token Blocklist    → revoke access token trước hết hạn
Token Family       → detect refresh token theft
```

Thiếu bất kỳ thứ nào:

- Không có Blocklist → user bị ban vẫn dùng token 15 phút
- Không có Token Family → attacker steal refresh token → dùng mãi mãi
- Không có Rotation → refresh token compromise = compromise forever

### Implementation chi tiết

**Access Token payload:**

```typescript
interface AccessTokenPayload {
    sub: string; // userId
    role: Role; // snapshot role tại thời điểm issue
    jti: string; // JWT ID — unique per token, dùng cho blocklist
    iat: number; // issued at
    exp: number; // expiry
}

// JTI quan trọng: mỗi token có ID duy nhất
// Khi revoke: lưu JTI vào blocklist, không cần store tất cả tokens
```

**Refresh Token với Token Family:**

```typescript
interface RefreshTokenData {
    userId: string;
    familyId: string; // UUID per login session
    tokenId: string; // UUID per token
    issuedAt: number;
}

// Redis storage:
// refresh:token:{tokenId} → { userId, familyId, issuedAt } TTL 7 ngày
// refresh:family:{familyId} → { userId, activeTokenId } TTL 7 ngày
```

**Auth Service — đầy đủ flow:**

```typescript
@Injectable()
export class AuthService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly config: ConfigService<AppConfig>,
        private readonly auditService: AuditService,
    ) {}

    async login(email: string, password: string, ip: string): Promise<AuthTokens> {
        // 1. Brute-force check
        await this.checkBruteForce(email, ip);

        // 2. Find user
        const user = await this.prisma.user.findUnique({ where: { email } });
        if (!user) {
            await this.recordFailedAttempt(email, ip);
            throw new UnauthorizedException('Invalid credentials');
        }

        // 3. Verify password
        const isValid = await bcrypt.compare(password, user.passwordHash);
        if (!isValid) {
            await this.recordFailedAttempt(email, ip);
            throw new UnauthorizedException('Invalid credentials');
        }

        // 4. Reset brute-force counter on success
        await this.resetBruteForce(email, ip);

        // 5. Generate token pair với new family
        const familyId = randomUUID();
        const tokens = await this.generateTokenPair(user.id, user.role, familyId);

        // 6. Audit
        this.auditService.log({
            userId: user.id,
            action: 'user.login',
            entityType: 'User',
            entityId: user.id,
            metadata: { ip, userAgent: RequestContext.getUserAgent() },
        });

        return tokens;
    }

    async refresh(refreshTokenId: string): Promise<AuthTokens> {
        // 1. Tìm refresh token trong Redis
        const tokenData = await this.redis.get<RefreshTokenData>(`refresh:token:${refreshTokenId}`);

        if (!tokenData) {
            await this.handlePotentialTokenReuse(refreshTokenId);
            throw new UnauthorizedException('Invalid refresh token');
        }

        // 2. Verify token family còn active
        const familyData = await this.redis.get(`refresh:family:${tokenData.familyId}`);

        if (!familyData || familyData.activeTokenId !== refreshTokenId) {
            // Token reuse detected! Revoke entire family
            await this.revokeFamilyTokens(tokenData.familyId, tokenData.userId);
            this.auditService.log({
                userId: tokenData.userId,
                action: 'auth.token.reuse.detected',
                entityType: 'User',
                entityId: tokenData.userId,
                metadata: { familyId: tokenData.familyId, attackedTokenId: refreshTokenId },
            });
            throw new UnauthorizedException('Security violation detected. Please login again.');
        }

        // 3. Get user (check vẫn active)
        const user = await this.prisma.user.findUnique({
            where: { id: tokenData.userId },
        });
        if (!user || user.bannedAt) throw new UnauthorizedException('Account suspended');

        // 4. Rotate: generate new pair, keep same familyId
        const newTokens = await this.generateTokenPair(user.id, user.role, tokenData.familyId);

        // 5. Revoke old refresh token
        await this.redis.expire(`refresh:token:${refreshTokenId}`, 5);

        return newTokens;
    }

    private async generateTokenPair(userId: string, role: Role, familyId: string): Promise<AuthTokens> {
        const jti = randomUUID();
        const tokenId = randomUUID();

        const accessToken = this.signAccessToken({ sub: userId, role, jti });

        const refreshTokenData: RefreshTokenData = {
            userId,
            familyId,
            tokenId,
            issuedAt: Date.now(),
        };
        const ttl = this.config.get('jwt.refreshTtlSeconds', { infer: true });
        await this.redis.setex(`refresh:token:${tokenId}`, ttl, JSON.stringify(refreshTokenData));
        await this.redis.setex(`refresh:family:${familyId}`, ttl, JSON.stringify({ userId, activeTokenId: tokenId }));

        return { accessToken, refreshToken: tokenId };
    }

    async logout(userId: string, jti: string, refreshTokenId: string): Promise<void> {
        const accessTtl = this.config.get('jwt.accessTtlSeconds', { infer: true });

        await Promise.all([
            this.redis.setex(`blocklist:jti:${jti}`, accessTtl, '1'),
            this.redis.del(`refresh:token:${refreshTokenId}`),
        ]);
    }

    private async checkBruteForce(email: string, ip: string): Promise<void> {
        const emailKey = `login_attempts:email:${email}`;
        const ipKey = `login_attempts:ip:${ip}`;

        const [emailAttempts, ipAttempts] = await Promise.all([
            this.redis.get<number>(emailKey),
            this.redis.get<number>(ipKey),
        ]);

        if ((emailAttempts ?? 0) >= 5) {
            throw new TooManyRequestsException('Account temporarily locked. Try again in 15 minutes.');
        }
        if ((ipAttempts ?? 0) >= 20) {
            throw new TooManyRequestsException('Too many failed attempts from this IP.');
        }
    }

    private async recordFailedAttempt(email: string, ip: string): Promise<void> {
        const emailKey = `login_attempts:email:${email}`;
        const ipKey = `login_attempts:ip:${ip}`;
        const LOCK_TTL = 15 * 60; // 15 phút

        await Promise.all([
            this.redis.incr(emailKey).then(() => this.redis.expire(emailKey, LOCK_TTL)),
            this.redis.incr(ipKey).then(() => this.redis.expire(ipKey, 3600)),
        ]);
    }
}
```

**JwtAuthGuard với Blocklist check:**

```typescript
@Injectable()
export class JwtAuthGuard implements CanActivate {
    constructor(
        private readonly config: ConfigService<AppConfig>,
        private readonly redis: RedisService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();
        const token = this.extractToken(request);
        if (!token) throw new UnauthorizedException('No token provided');

        let payload: AccessTokenPayload;
        try {
            payload = jwt.verify(token, this.config.get('jwt.accessSecret', { infer: true })) as AccessTokenPayload;
        } catch {
            throw new UnauthorizedException('Invalid or expired token');
        }

        const isBlocked = await this.redis.exists(`blocklist:jti:${payload.jti}`);
        if (isBlocked) throw new UnauthorizedException('Token has been revoked');

        request['user'] = { id: payload.sub, role: payload.role };
        RequestContext.setUserId(payload.sub);

        return true;
    }

    private extractToken(req: Request): string | undefined {
        const [type, token] = req.headers.authorization?.split(' ') ?? [];
        return type === 'Bearer' ? token : undefined;
    }
}
```

### Sliding Window Rate Limiting

```typescript
@Injectable()
export class RateLimitGuard implements CanActivate {
    constructor(private readonly redis: RedisService) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();
        const route = request.route?.path ?? request.path;
        const config = this.getLimitConfig(route);
        const identifier = this.getIdentifier(request, config);
        const key = `ratelimit:${identifier}:${route}`;

        await this.checkLimit(key, config);
        return true;
    }

    private async checkLimit(key: string, config: { limit: number; windowMs: number }): Promise<void> {
        const now = Date.now();
        const windowStart = now - config.windowMs;

        const luaScript = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])
      local window_start = tonumber(ARGV[2])
      local limit = tonumber(ARGV[3])
      local ttl = tonumber(ARGV[4])

      redis.call('ZREMRANGEBYSCORE', key, 0, window_start)
      local count = redis.call('ZCARD', key)

      if count >= limit then
        return {count, 0}
      end

      redis.call('ZADD', key, now, now .. '-' .. math.random())
      redis.call('EXPIRE', key, ttl)

      return {count + 1, 1}
    `;

        const [count, allowed] = (await this.redis.eval(
            luaScript, 1, key,
            now.toString(), windowStart.toString(),
            config.limit.toString(), Math.ceil(config.windowMs / 1000).toString(),
        )) as [number, number];

        if (!allowed) {
            throw new TooManyRequestsException({ message: 'Rate limit exceeded', limit: config.limit, remaining: 0 });
        }
    }

    private getLimitConfig(route: string): { limit: number; windowMs: number; byUser: boolean } {
        const configs: Record<string, { limit: number; windowMs: number; byUser: boolean }> = {
            '/api/v1/auth/login': { limit: 5, windowMs: 60_000, byUser: false },
            '/api/v1/auth/register': { limit: 3, windowMs: 3600_000, byUser: false },
            '/api/v1/orders': { limit: 10, windowMs: 60_000, byUser: true },
            '/api/v1/search': { limit: 60, windowMs: 60_000, byUser: false },
        };
        return configs[route] ?? { limit: 100, windowMs: 60_000, byUser: false };
    }
}
```

### ✅ Tiêu chí hoàn thành Phase 2

```
□ Login → tokens, refresh → new pair → old token rejected
□ Logout → access token bị block trong thời gian còn lại
□ Dùng revoked refresh token → 401 + toàn bộ family revoke
□ Login sai 5 lần cùng email → "Account locked 15 minutes"
□ POST /orders 2 lần cùng Idempotency-Key → 1 response
□ Rate limit headers xuất hiện: X-RateLimit-Limit, X-RateLimit-Remaining
□ Swagger /api/docs đầy đủ với @ApiProperty examples
```

### ❓ Câu hỏi phỏng vấn Phase 2

**🔥 Q: "JWT không thể revoke ngay được. Bạn giải quyết thế nào?"**

> Thêm `jti` vào payload. Khi revoke: `SET blocklist:jti:{jti} 1 EX {remaining_ttl}`. JwtAuthGuard check Redis blocklist sau verify signature. Blocklist chỉ chứa revoked tokens → size nhỏ → O(1) check.

**🔥 Q: "Refresh token bị steal. Attacker dùng rotate được không?"**

> Có Token Family: mỗi login tạo `familyId`. Nếu attacker dùng token đã used → detect reuse → revoke TOÀN BỘ family → force logout. Không có cơ chế này → attacker dùng refresh token mãi.

**Q: "Fixed Window vs Sliding Window Rate Limiting?"**

> Fixed Window: burst vulnerability 20 req trong 2s. Sliding Window dùng Redis Sorted Set: [T-60s, T] → không bao giờ exceed. Bắt buộc cho auth endpoints.

---

# Phase 3: Authorization & Access Control ⚡ ENTERPRISE

## Flat RBAC vs Permission-based RBAC — tại sao phải nâng cấp

### Vấn đề của `@Roles('SELLER')`

```typescript
// Vấn đề 1: SELLER A có thể PATCH /products/sku-của-SELLER-B → IDOR!
// Vấn đề 2: Thêm role MODERATOR → sửa @Roles() ở MỌI endpoint
```

### Permission-based RBAC + Ownership Guard

```typescript
// ✅ CORRECT:
@Permissions('product:update')  // Role phải có permission này
@CheckOwnership('product')      // VÀ product phải thuộc shop của user
@Patch(':id')
async updateProduct(@Param('id') id: string, @Body() dto: UpdateProductDto) {
  return this.productService.update(id, dto);
}
// Thêm MODERATOR: chỉ INSERT DB, không sửa code
```

### Database Schema

```prisma
model Permission {
  id          String           @id @default(uuid())
  action      String           @unique  // "product:update", "order:read"
  description String?
  createdAt   DateTime         @default(now()) @map("created_at")
  rolePerms   RolePermission[]
  @@map("permissions")
}

model RolePermission {
  id           String     @id @default(uuid())
  role         Role
  permissionId String     @map("permission_id")
  permission   Permission @relation(fields: [permissionId], references: [id])
  @@unique([role, permissionId])
  @@map("role_permissions")
}
```

### PermissionsGuard với Redis Cache

```typescript
@Injectable()
export class PermissionsGuard implements CanActivate {
    private readonly CACHE_TTL = 5 * 60;

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
            context.getHandler(), context.getClass(),
        ]);
        if (!requiredPermissions?.length) return true;

        const { role } = context.switchToHttp().getRequest().user;
        if (role === Role.ADMIN) return true;

        const userPermissions = await this.getRolePermissions(role);
        const hasAll = requiredPermissions.every((p) => userPermissions.has(p));
        if (!hasAll) {
            const missing = requiredPermissions.filter((p) => !userPermissions.has(p));
            throw new ForbiddenException(`Missing permissions: ${missing.join(', ')}`);
        }
        return true;
    }

    private async getRolePermissions(role: Role): Promise<Set<string>> {
        const cacheKey = `permissions:role:${role}`;
        const cached = await this.redis.get<string[]>(cacheKey);
        if (cached) return new Set(cached);

        const rolePerms = await this.prisma.rolePermission.findMany({
            where: { role }, include: { permission: true },
        });
        const permissions = rolePerms.map((rp) => rp.permission.action);
        await this.redis.setex(cacheKey, this.CACHE_TTL, JSON.stringify(permissions));
        return new Set(permissions);
    }
}
```

### Ownership Guard với Strategy Pattern

```typescript
export interface OwnershipStrategy {
    check(userId: string, resourceId: string): Promise<boolean>;
}

@Injectable()
export class ProductOwnershipStrategy implements OwnershipStrategy {
    async check(userId: string, productId: string): Promise<boolean> {
        const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
        if (!shop) return false;
        const product = await this.prisma.product.findUnique({
            where: { id: productId }, select: { shopId: true },
        });
        return product?.shopId === shop.id;
    }
}

@Injectable()
export class OwnershipGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
        const resourceType = this.reflector.getAllAndOverride<string>(OWNERSHIP_KEY, [
            context.getHandler(), context.getClass(),
        ]);
        if (!resourceType) return true;

        const request = context.switchToHttp().getRequest();
        const { id: userId, role } = request.user;
        if (role === Role.ADMIN) return true;

        const resourceId = request.params.id;
        const strategy = this.strategies.get(resourceType);
        if (!strategy) throw new InternalServerErrorException(`No strategy for: ${resourceType}`);

        const isOwner = await strategy.check(userId, resourceId);
        if (!isOwner) {
            this.auditService.log({
                userId, action: 'authz.ownership.denied',
                entityType: resourceType, entityId: resourceId,
            });
            throw new ForbiddenException('You do not have access to this resource');
        }
        return true;
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 3

**🔥 Q: "IDOR là gì? Cách phòng?"**

> User A PATCH /products/product-của-B. Phòng: OwnershipGuard check `product.shopId === user.shopId`. Không dùng sequential IDs (dùng UUID). Log unauthorized access attempts.

**Q: "Tại sao tách PDP và PEP?"**

> PEP (Guard) enforce — chỉ check "có quyền không?". PDP (AuthzService) decide — query DB/cache xem role có permission không. Tách để: thêm ABAC/OPA sau này chỉ thay PDP, PEP không đổi.

---

# Phase 4: Seller Onboarding & Shop Management

## Approval Flow — State Machine

### Tại sao cần approval flow?

Marketplace (Shopee, Lazada) không cho bán hàng ngay — cần KYC (Know Your Customer):
- Xác minh danh tính, giấy phép kinh doanh
- Phòng chống gian lận (fake shops)
- Compliance pháp lý

### State Machine

```
USER ─── POST /seller/apply ──→ PENDING
                                   │
                    ADMIN reviews  │
                                   ├──→ APPROVED → $transaction: Shop + Role = SELLER
                                   ├──→ REJECTED (kèm lý do) → user nộp lại → PENDING
                                   └──→ CANCELLED (user tự hủy)
```

### Implementation — Atomic Approval

```typescript
@Injectable()
export class SellerOnboardingService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly auditService: AuditService,
        private readonly notificationGateway: NotificationGateway,
    ) {}

    async apply(userId: string, dto: SellerApplicationDto): Promise<SellerApplication> {
        const existing = await this.prisma.sellerApplication.findFirst({
            where: { userId, status: { in: ['PENDING', 'APPROVED'] } },
        });
        if (existing) {
            throw new ConflictException(
                existing.status === 'APPROVED' ? 'Already a seller' : 'Pending application exists',
            );
        }

        const app = await this.prisma.sellerApplication.create({
            data: { userId, shopName: dto.shopName, status: 'PENDING' },
        });

        this.auditService.log({
            userId, action: 'seller.application.submitted',
            entityType: 'SellerApplication', entityId: app.id,
        });
        return app;
    }

    /**
     * ADMIN approve — PHẢI atomic: status + Shop + Role
     * FOR UPDATE NOWAIT: 2 ADMINs approve cùng lúc → 1 thành công, 1 conflict
     */
    async approve(applicationId: string, adminId: string): Promise<void> {
        const result = await this.prisma.$transaction(async (tx) => {
            const [app] = await tx.$queryRaw<SellerApplication[]>`
                SELECT * FROM seller_applications
                WHERE id = ${applicationId} AND status = 'PENDING'
                FOR UPDATE NOWAIT
            `;
            if (!app) throw new ConflictException('Already processed or not found');

            await tx.sellerApplication.update({
                where: { id: applicationId },
                data: { status: 'APPROVED', reviewedBy: adminId, reviewedAt: new Date() },
            });

            const shop = await tx.shop.create({
                data: { name: app.shopName, ownerId: app.userId, status: 'ACTIVE' },
            });

            await tx.user.update({
                where: { id: app.userId },
                data: { role: 'SELLER' },
            });

            return { userId: app.userId, shopId: shop.id };
        });

        this.auditService.log({
            userId: adminId, action: 'seller.application.approved',
            entityType: 'SellerApplication', entityId: applicationId,
        });
        this.notificationGateway.notifyUser(result.userId, {
            type: 'seller.approved', message: 'Chúc mừng! Shop của bạn đã được duyệt.',
        });
    }
}
```

### ⚠️ PITFALL: Race Condition — 2 ADMINs approve cùng lúc

```typescript
// ❌ WRONG — không lock → 2 Shops, 2 lần update role
const app = await prisma.sellerApplication.findUnique({ where: { id } });
if (app.status === 'PENDING') {
    await prisma.shop.create({ ... }); // Cả 2 ADMIN đều tạo Shop!
}

// ✅ CORRECT — FOR UPDATE NOWAIT trong $transaction
// ADMIN B nhận lỗi ngay: "could not obtain lock" → 409 Conflict
```

### ✅ Tiêu chí hoàn thành Phase 4

```
□ Apply → PENDING → Approve → User.role = SELLER + Shop tạo (atomic)
□ 2 ADMINs approve cùng lúc → 1 thành công, 1 conflict (409)
□ Reject kèm lý do → user nhận notification
□ AuditLog: mọi approve/reject có reviewedBy
```

### ❓ Câu hỏi phỏng vấn Phase 4

**🔥 Q: "2 ADMINs approve cùng 1 seller — chuyện gì xảy ra?"**

> `SELECT FOR UPDATE NOWAIT` trong `$transaction`. ADMIN đầu lock row → process. ADMIN thứ hai cố lock → lỗi ngay (NOWAIT) → 409. Không tạo 2 Shop.

**Q: "Tại sao approve phải trong $transaction?"**

> 3 operations phải atomic: status + Shop + role. Nếu create Shop fail nhưng status đã APPROVED → inconsistent state không recover được.

---

# Phase 5: Product CRUD & File Upload

## CQRS Read/Write Model — tại sao cần tách?

### Vấn đề: GET /products/:id với normalized schema

```typescript
// Hiện tại: join 5 bảng mỗi request
const product = await prisma.product.findUnique({
    where: { id },
    include: {
        attributes: { include: { values: true } },
        skus: { include: { inventory: true, images: true } },
        shop: true,
    },
});
// → 50ms query × 10,000 req/s = constant DB pressure
```

### CQRS Read Model — denormalized, cached

```typescript
interface ProductDetailView {
    id: string;
    name: string;
    description: string;
    status: string;
    shop: { id: string; name: string; logoUrl: string };
    attributes: Array<{ id: string; name: string; values: Array<{ id: string; value: string }> }>;
    skus: Array<{
        id: string;
        code: string;
        price: number;
        originalPrice: number;
        stock: number;
        attributes: Record<string, string>;
        images: string[];
        isAvailable: boolean;
    }>;
    minPrice: number;
    maxPrice: number;
    totalStock: number;
    updatedAt: string;
}
```

**ProductReadService:**

```typescript
@Injectable()
export class ProductReadService {
    private readonly CACHE_TTL = 3600;

    async getProductDetail(id: string): Promise<ProductDetailView> {
        const cacheKey = `product:detail:${id}`;
        const cached = await this.redis.get<ProductDetailView>(cacheKey);
        if (cached) return cached;

        const product = await this.buildProductView(id);
        if (!product) throw new NotFoundException(`Product ${id} not found`);

        await this.redis.setex(cacheKey, this.CACHE_TTL, JSON.stringify(product));
        return product;
    }

    async invalidateAndRebuild(productId: string): Promise<void> {
        await this.redis.del(`product:detail:${productId}`);
        this.buildAndCache(productId).catch((err) => {
            console.error('Failed to rebuild product view', { productId, error: err.message });
        });
    }

    private async buildAndCache(productId: string): Promise<void> {
        const lockKey = `lock:cache:rebuild:product:${productId}`;
        const lock = await this.redlock.tryAcquire([lockKey], 10_000);
        if (!lock) return;

        try {
            const view = await this.buildProductView(productId);
            if (view) {
                await this.redis.setex(`product:detail:${productId}`, this.CACHE_TTL, JSON.stringify(view));
            }
        } finally {
            await lock.release();
        }
    }

    private async buildProductView(id: string): Promise<ProductDetailView | null> {
        const product = await this.prisma.product.findUnique({
            where: { id, deletedAt: null },
            include: {
                shop: { select: { id: true, name: true, logoUrl: true } },
                attributes: { include: { values: true } },
                skus: { where: { deletedAt: null }, include: { inventory: true, images: true } },
            },
        });
        if (!product) return null;

        const skuViews = product.skus.map((sku) => ({
            id: sku.id, code: sku.code,
            price: Number(sku.price), originalPrice: Number(sku.originalPrice),
            stock: sku.inventory?.availableStock ?? 0,
            attributes: sku.attributes as Record<string, string>,
            images: sku.images.map((img) => img.url),
            isAvailable: (sku.inventory?.availableStock ?? 0) > 0 && sku.status === 'ACTIVE',
        }));
        const prices = skuViews.map((s) => s.price);

        return {
            id: product.id, name: product.name, description: product.description ?? '',
            status: product.status, shop: product.shop,
            attributes: product.attributes.map((attr) => ({
                id: attr.id, name: attr.name,
                values: attr.values.map((v) => ({ id: v.id, value: v.value })),
            })),
            skus: skuViews,
            minPrice: Math.min(...prices), maxPrice: Math.max(...prices),
            totalStock: skuViews.reduce((sum, s) => sum + s.stock, 0),
            updatedAt: product.updatedAt.toISOString(),
        };
    }
}
```

## Cursor Pagination — implementation chuẩn

```typescript
@Injectable()
export class ProductRepository {
    async findWithCursor(
        filters: ProductFilters, pagination: CursorPaginationDto,
    ): Promise<CursorPaginationResult<Product>> {
        const { limit, cursor } = pagination;
        let cursorData: { id: string; createdAt: string } | undefined;
        if (cursor) {
            try {
                cursorData = JSON.parse(Buffer.from(cursor, 'base64url').toString());
            } catch { throw new BadRequestException('Invalid cursor'); }
        }

        const products = await this.prisma.product.findMany({
            where: {
                deletedAt: null, ...filters,
                ...(cursorData && {
                    OR: [
                        { createdAt: { lt: new Date(cursorData.createdAt) } },
                        { createdAt: new Date(cursorData.createdAt), id: { lt: cursorData.id } },
                    ],
                }),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
        });

        const hasMore = products.length > limit;
        const data = hasMore ? products.slice(0, limit) : products;
        const lastItem = data[data.length - 1];
        const nextCursor = hasMore && lastItem
            ? Buffer.from(JSON.stringify({ id: lastItem.id, createdAt: lastItem.createdAt.toISOString() })).toString('base64url')
            : null;

        return { data, nextCursor, prevCursor: null, hasMore };
    }
}
```

---

# Phase 6: Search & Database Optimization

## Elasticsearch — tại sao không dùng PostgreSQL LIKE?

### Vấn đề

```sql
SELECT * FROM products WHERE name ILIKE '%áo thun nam%';
-- → Full table scan O(N), không hỗ trợ typo/synonym/ranking
```

### Elasticsearch Inverted Index

```
Document: "Áo thun nam cotton"
Inverted Index:
  "áo"     → [doc1, doc5, doc99]
  "thun"   → [doc1, doc7]
  "nam"    → [doc1, doc3, doc7]
  "cotton" → [doc1]

Search "áo thun nam": doc1 match 3/3 → highest relevance (BM25)
```

### Sync Strategy — PostgreSQL → Elasticsearch

```typescript
@Injectable()
export class ProductSearchSyncService {
    async onProductUpdated(productId: string): Promise<void> {
        const product = await this.prisma.product.findUnique({
            where: { id: productId },
            include: { skus: true, shop: true, attributes: { include: { values: true } } },
        });

        if (!product || product.deletedAt) {
            await this.elasticsearch.delete({ index: 'products', id: productId });
            return;
        }

        await this.elasticsearch.index({
            index: 'products', id: productId,
            body: {
                name: product.name, description: product.description,
                shopName: product.shop.name, status: product.status,
                minPrice: Math.min(...product.skus.map((s) => Number(s.price))),
                maxPrice: Math.max(...product.skus.map((s) => Number(s.price))),
                attributes: product.attributes.flatMap((a) => a.values.map((v) => v.value)),
                createdAt: product.createdAt, updatedAt: product.updatedAt,
            },
        });
    }
}
```

## PostgreSQL Index Types

| Index Type | Dùng khi | Ví dụ |
|---|---|---|
| **B-Tree** | `=`, `<`, `>`, `BETWEEN` | `WHERE price > 50000` |
| **Composite** | Multi-column queries | `WHERE shop_id = ? AND status = 'ACTIVE'` |
| **Partial** | Subset rows | `WHERE deleted_at IS NULL` |
| **GIN** | JSONB, Array, FTS | `WHERE tags @> '{electronics}'` |
| **Covering** | Index-only scan | `INCLUDE (name, price)` |

```sql
CREATE INDEX idx_products_shop_status ON products(shop_id, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_skus_attributes ON product_skus USING GIN(attributes);
CREATE INDEX idx_products_search ON products(name, status) INCLUDE (id, shop_id, created_at) WHERE deleted_at IS NULL;
```

## N+1 Problem

```typescript
// ❌ N+1: 1 + 100 queries
const products = await prisma.product.findMany({ take: 100 });
for (const p of products) {
    p.inventory = await prisma.inventory.findFirst({ where: { productId: p.id } });
}

// ✅ CORRECT: 1 query with include
const products = await prisma.product.findMany({
    take: 100,
    include: { skus: { include: { inventory: true } } },
});
```

### ❓ Câu hỏi phỏng vấn Phase 6

**🔥 Q: "Khi nào GIN, khi nào B-Tree?"**

> B-Tree cho scalar equality/range. GIN cho JSONB/array/full-text. GIN build chậm hơn nhưng search JSONB nhanh hơn rất nhiều.

---

# Phase 7: Flash Sale & Concurrency ⭐ CORE

## Toàn bộ Flash Sale architecture

```
5 phút trước sale:
  BullMQ delayed job → PrewarmService.prewarm(campaignId)
  → HSET flash_sale:sku:{skuId} stock 100 reserved 0
  → SET flash_sale:active:{campaignId} 1 EX {duration}

Khi Flash Sale bắt đầu:
  User click "Mua ngay":
    → POST /flash-sale/queue/{campaignId}
    → ZADD flash_sale:queue:{campaignId} {timestamp} {userId}
    → Response: { position: 247, estimatedWait: "~5 phút" }

Virtual Queue consumer (mỗi 100ms):
    → ZRANGE queue 0 49 (50 users)
    → Issue checkout token → Notify qua Socket.IO
    → ZREM queue {userId}

User nhận token, checkout:
    → POST /orders { checkoutToken, skuId, quantity }
    → Redis DECRBY stock → Publish OrderPlaced
```

### Pre-warming Service

```typescript
@Injectable()
export class FlashSalePrewarmService {
    async prewarm(campaignId: string): Promise<void> {
        const campaign = await this.prisma.campaign.findUnique({
            where: { id: campaignId },
            include: { items: { include: { sku: { include: { inventory: true } } } } },
        });
        if (!campaign) throw new NotFoundException('Campaign not found');

        const pipeline = this.redis.pipeline();
        for (const item of campaign.items) {
            const stock = item.sku.inventory?.availableStock ?? 0;
            const allocatedStock = Math.min(stock, item.quantity);
            pipeline.hset(`flash_sale:sku:${item.skuId}`, {
                stock: allocatedStock, reserved: 0, sold: 0,
                price: item.flashPrice, originalPrice: Number(item.sku.price),
            });
            pipeline.expire(`flash_sale:sku:${item.skuId}`, campaign.durationSeconds + 3600);
        }
        pipeline.set(`flash_sale:active:${campaignId}`, '1', 'EX', campaign.durationSeconds);
        await pipeline.exec();
        this.notificationGateway.broadcastFlashSaleStart(campaignId, campaign);
    }
}
```

### Virtual Queue

```typescript
@Injectable()
export class FlashSaleQueueService {
    async enqueue(campaignId: string, userId: string): Promise<QueuePosition> {
        const isActive = await this.redis.exists(`flash_sale:active:${campaignId}`);
        if (!isActive) throw new BadRequestException('Flash sale has ended');

        const hasToken = await this.redis.exists(`flash_sale:checkout:${userId}:${campaignId}`);
        if (hasToken) return { position: 0, estimatedWait: 0, status: 'ready' };

        const score = Date.now();
        await this.redis.zadd(`flash_sale:queue:${campaignId}`, 'NX', score, userId);

        const position = (await this.redis.zrank(`flash_sale:queue:${campaignId}`, userId)) ?? 0;
        return { position: position + 1, estimatedWait: Math.ceil((position / 50) * 100), status: 'queued' };
    }

    async processQueue(campaignId: string): Promise<void> {
        const userIds = await this.redis.zrange(`flash_sale:queue:${campaignId}`, 0, 49);
        if (!userIds.length) return;

        const pipeline = this.redis.pipeline();
        for (const userId of userIds) {
            const token = randomUUID();
            pipeline.setex(`flash_sale:checkout:${userId}:${campaignId}`, 300, token);
            pipeline.zrem(`flash_sale:queue:${campaignId}`, userId);
        }
        await pipeline.exec();

        for (const userId of userIds) {
            const token = await this.redis.get(`flash_sale:checkout:${userId}:${campaignId}`);
            this.notificationGateway.notifyCheckoutReady(userId, campaignId, token!);
        }
    }
}
```

### Stock Decrement — Redis DECRBY Atomic

```typescript
@Injectable()
export class FlashSaleStockService {
    async decrementStock(userId: string, campaignId: string, skuId: string, quantity: number, checkoutToken: string): Promise<DecrementResult> {
        const storedToken = await this.redis.get(`flash_sale:checkout:${userId}:${campaignId}`);
        if (storedToken !== checkoutToken) throw new BadRequestException('Invalid checkout token');

        const limitKey = `flash_sale:user:${userId}:sku:${skuId}:count`;
        const currentCount = parseInt((await this.redis.get(limitKey)) ?? '0', 10);
        if (currentCount + quantity > 2) throw new PurchaseLimitExceededException(skuId, 2);

        const luaScript = `
      local stock_key = KEYS[1]
      local quantity = tonumber(ARGV[1])
      local current = tonumber(redis.call('HGET', stock_key, 'stock'))
      if current == nil then return {-1, 'not_found'} end
      if current < quantity then return {current, 'insufficient'} end
      redis.call('HINCRBY', stock_key, 'stock', -quantity)
      redis.call('HINCRBY', stock_key, 'sold', quantity)
      return {current - quantity, 'success'}
    `;

        const [remaining, status] = (await this.redis.eval(luaScript, 1, `flash_sale:sku:${skuId}`, quantity.toString())) as [number, string];
        if (status === 'not_found') throw new NotFoundException(`SKU ${skuId} not in flash sale`);
        if (status === 'insufficient') throw new InsufficientStockException(skuId, quantity, remaining);

        await this.redis.pipeline().incrby(limitKey, quantity).expire(limitKey, 86400).exec();
        await this.redis.del(`flash_sale:checkout:${userId}:${campaignId}`);
        this.notificationGateway.broadcastStockUpdate(skuId, remaining);
        return { remaining, sold: quantity };
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 7

**🔥 Q: "Làm sao không oversell?" (Câu hỏi #1)**

> Redis DECRBY atomic — single-threaded nên không race condition. Lua script check stock >= quantity rồi decrement trong cùng 1 operation. Không cần distributed lock. ~100k ops/second.

---

# Phase 8: Order Processing & Message Queue ⭐

## Outbox Pattern — implementation chi tiết

### Vấn đề Dual Write

```typescript
// ❌ WRONG — Dual Write (không atomic):
await prisma.order.create(orderData); // OK
await rabbitmq.publish('order.placed'); // CRASH → order exists, event never sent
```

### Outbox Pattern — guarantee delivery

```typescript
await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({ data: orderData });
    await tx.outboxEvent.create({
        data: {
            aggregateId: order.id,
            eventType: 'OrderPlaced',
            payload: { orderId: order.id, userId: order.userId, items: order.items },
            correlationId: RequestContext.getCorrelationId(),
        },
    });
    return order;
});
```

**Outbox Worker:**

```typescript
@Injectable()
export class OutboxWorker implements OnModuleInit {
    onModuleInit() { this.poll(); }

    private async poll(): Promise<void> {
        while (true) {
            await this.processBatch();
            await sleep(5000);
        }
    }

    private async processBatch(): Promise<void> {
        const events = await this.prisma.$transaction(async (tx) => {
            const pending = await tx.outboxEvent.findMany({
                where: { status: 'PENDING', attempts: { lt: 3 } },
                orderBy: { createdAt: 'asc' }, take: 100,
            });
            if (!pending.length) return [];

            await tx.outboxEvent.updateMany({
                where: { id: { in: pending.map((e) => e.id) } },
                data: { status: 'IN_FLIGHT' },
            });
            return pending;
        });

        for (const event of events) {
            try {
                await this.rabbitmq.publish(event.eventType, {
                    messageId: event.id,
                    correlationId: event.correlationId,
                    timestamp: event.createdAt.toISOString(),
                    version: '1.0',
                    payload: event.payload,
                });
                await this.prisma.outboxEvent.update({
                    where: { id: event.id },
                    data: { status: 'SENT', sentAt: new Date() },
                });
            } catch (err) {
                await this.prisma.outboxEvent.update({
                    where: { id: event.id },
                    data: {
                        status: event.attempts + 1 >= 3 ? 'FAILED' : 'PENDING',
                        attempts: { increment: 1 }, lastError: err.message,
                    },
                });
            }
        }
    }
}
```

## Idempotency Service

```typescript
@Injectable()
export class IdempotencyService {
    async checkAndSet(key: string, ttlSeconds: number): Promise<{ state: IdempotencyState; cachedResult?: unknown }> {
        const redisKey = `idempotency:${key}`;
        const luaScript = `
      local key = KEYS[1]
      local ttl = tonumber(ARGV[1])
      local in_flight_value = ARGV[2]
      local existing = redis.call('GET', key)
      if existing then return existing end
      redis.call('SET', key, in_flight_value, 'EX', ttl)
      return nil
    `;

        const existing = await this.redis.eval(luaScript, 1, redisKey,
            ttlSeconds.toString(), JSON.stringify({ state: IdempotencyState.IN_FLIGHT }),
        ) as string | null;

        if (!existing) return { state: IdempotencyState.FIRST_TIME };
        const parsed = JSON.parse(existing);
        if (parsed.state === IdempotencyState.IN_FLIGHT) return { state: IdempotencyState.IN_FLIGHT };
        return { state: IdempotencyState.COMPLETED, cachedResult: parsed.result };
    }

    async saveResult(key: string, result: unknown, ttlSeconds: number): Promise<void> {
        await this.redis.setex(`idempotency:${key}`, ttlSeconds,
            JSON.stringify({ state: IdempotencyState.COMPLETED, result }));
    }

    async markFailed(key: string): Promise<void> {
        await this.redis.del(`idempotency:${key}`);
    }
}
```

## Saga Compensation Matrix

```typescript
@Injectable()
export class OrderSagaService {
    async executeSaga(input: OrderSagaInput): Promise<SagaResult> {
        const compensations: Array<() => Promise<void>> = [];

        try {
            await this.validateOrder(input);

            await this.flashSaleStockService.decrementStock(
                input.userId, input.campaignId, input.skuId, input.quantity, input.checkoutToken,
            );
            compensations.push(async () => {
                await this.redis.hincrby(`flash_sale:sku:${input.skuId}`, 'stock', input.quantity);
                await this.redis.hincrby(`flash_sale:sku:${input.skuId}`, 'sold', -input.quantity);
            });

            const order = await this.createOrderWithOutbox(input);
            compensations.push(async () => {
                await this.prisma.order.update({
                    where: { id: order.id },
                    data: { status: 'FAILED', failReason: 'Saga compensation' },
                });
            });

            return { success: true, orderId: order.id };
        } catch (err) {
            for (const compensate of [...compensations].reverse()) {
                try { await compensate(); }
                catch (compensationErr) {
                    this.logger.error('Saga compensation failed', {
                        originalError: err.message,
                        compensationError: compensationErr.message,
                        correlationId: RequestContext.getCorrelationId(),
                    });
                    await this.alertService.critical('Saga compensation failed', { input });
                }
            }
            throw err;
        }
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 8

**🔥 Q: "Dual Write problem là gì?"**

> DB write OK nhưng message broker fail → inconsistent state. Outbox pattern: ghi event vào DB CÙNG transaction → worker poll và publish → at-least-once delivery.

---

## 8.10 Workflow Engine (Medusa-inspired Durable Execution)

### Tại sao Saga thủ công không đủ?

```typescript
// ❌ Saga thủ công (Phase 8.6) — vấn đề:
// 1. Compensation logic trộn lẫn với business logic
// 2. Không persist state → crash giữa chừng = mất trạng thái
// 3. Không reuse được cho workflow khác (refund, seller payout...)
// 4. Không có hook cho extensibility (gửi email, audit...)

// ✅ Workflow Engine — giải quyết tất cả:
// 1. Mỗi step là unit độc lập: execute() + compensate()
// 2. Durable Execution: persist state vào DB sau mỗi step
// 3. Reusable: createWorkflow('refund-order').addStep(...)
// 4. Hooks: afterStep('create-order', sendEmail)
```

### Core Architecture

```typescript
// src/core/workflow/workflow-step.interface.ts
export interface IWorkflowStep<TInput = unknown, TOutput = unknown> {
    readonly name: string;
    execute(input: TInput, context: WorkflowContext): Promise<TOutput>;
    compensate?(input: TInput, context: WorkflowContext): Promise<void>;
}

// src/core/workflow/workflow-context.ts
export class WorkflowContext {
    readonly correlationId: string;
    readonly startedAt: Date;
    private _stepResults: Map<string, unknown> = new Map();
    private _metadata: Map<string, unknown> = new Map();

    constructor(correlationId: string) {
        this.correlationId = correlationId;
        this.startedAt = new Date();
    }

    addStepResult(stepName: string, result: unknown): void {
        this._stepResults.set(stepName, result);
    }

    getStepResult<T>(stepName: string): T {
        return this._stepResults.get(stepName) as T;
    }

    getAllStepResults(): Record<string, unknown> {
        return Object.fromEntries(this._stepResults);
    }

    setMeta(key: string, value: unknown): void {
        this._metadata.set(key, value);
    }
}
```

### WorkflowBuilder — Fluent API

```typescript
// src/core/workflow/workflow-builder.ts
export interface WorkflowDefinition {
    name: string;
    steps: IWorkflowStep[];
    hooks: Map<string, WorkflowHookFn[]>;
}

type WorkflowHookFn = (context: WorkflowContext) => Promise<void>;

export class WorkflowBuilder {
    private steps: IWorkflowStep[] = [];
    private hooks: Map<string, WorkflowHookFn[]> = new Map();

    constructor(private readonly name: string) {}

    addStep(step: IWorkflowStep): this {
        this.steps.push(step);
        return this;
    }

    afterStep(stepName: string, hook: WorkflowHookFn): this {
        const key = `afterStep:${stepName}`;
        const existing = this.hooks.get(key) || [];
        existing.push(hook);
        this.hooks.set(key, existing);
        return this;
    }

    build(): WorkflowDefinition {
        return {
            name: this.name,
            steps: [...this.steps],
            hooks: new Map(this.hooks),
        };
    }
}

export function createWorkflow(name: string): WorkflowBuilder {
    return new WorkflowBuilder(name);
}

// Sử dụng:
const placeOrderWorkflow = createWorkflow('place-order')
    .addStep(new ValidateOrderStep())
    .addStep(new ReserveStockStep())     // compensate: releaseStock()
    .addStep(new CreateOrderStep())      // compensate: markOrderFailed()
    .addStep(new ChargePaymentStep())    // compensate: refundPayment()
    .afterStep('create-order', async (ctx) => {
        const order = ctx.getStepResult<Order>('create-order');
        await emailService.send(order.userEmail, 'Order confirmed!');
    })
    .build();
```

### WorkflowEngine — Execution + Compensation + Persistence

```typescript
// src/core/workflow/workflow-engine.service.ts
@Injectable()
export class WorkflowEngine {
    private readonly logger = new Logger(WorkflowEngine.name);

    constructor(private readonly prisma: PrismaService) {}

    async execute<TInput>(workflow: WorkflowDefinition, input: TInput): Promise<WorkflowResult> {
        const context = new WorkflowContext(RequestContext.getCorrelationId());
        const completedSteps: IWorkflowStep[] = [];

        // Persist workflow execution start (Durable Execution)
        const execution = await this.prisma.workflowExecution.create({
            data: {
                workflowName: workflow.name,
                status: 'RUNNING',
                input: input as any,
                correlationId: context.correlationId,
            },
        });

        try {
            for (let i = 0; i < workflow.steps.length; i++) {
                const step = workflow.steps[i];
                this.logger.log(
                    `[${workflow.name}] Step ${i + 1}/${workflow.steps.length}: ${step.name}`,
                );

                // Execute with retry
                const result = await this.executeStepWithRetry(step, input, context);
                context.addStepResult(step.name, result);
                completedSteps.push(step);

                // Persist progress after EACH step
                await this.prisma.workflowExecution.update({
                    where: { id: execution.id },
                    data: {
                        currentStep: i + 1,
                        stepResults: context.getAllStepResults() as any,
                    },
                });

                // Run hooks
                await this.runHooks(workflow, step.name, context);
            }

            await this.prisma.workflowExecution.update({
                where: { id: execution.id },
                data: { status: 'COMPLETED', completedAt: new Date() },
            });

            return { success: true, executionId: execution.id, results: context.getAllStepResults() };
        } catch (error) {
            this.logger.error(`[${workflow.name}] Failed: ${error.message}`);

            // Compensate in REVERSE order
            await this.compensate(completedSteps, input, context);

            await this.prisma.workflowExecution.update({
                where: { id: execution.id },
                data: { status: 'COMPENSATED', error: error.message, completedAt: new Date() },
            });

            return { success: false, executionId: execution.id, error: error.message };
        }
    }

    private async executeStepWithRetry(
        step: IWorkflowStep, input: unknown, context: WorkflowContext,
        maxRetries = 3,
    ): Promise<unknown> {
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                return await step.execute(input, context);
            } catch (err) {
                if (attempt === maxRetries) throw err;
                const delay = Math.pow(2, attempt) * 1000; // 2s, 4s, 8s
                this.logger.warn(
                    `Step [${step.name}] failed, retry ${attempt}/${maxRetries} in ${delay}ms`,
                );
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
        }
    }

    private async compensate(
        completedSteps: IWorkflowStep[], input: unknown, context: WorkflowContext,
    ): Promise<void> {
        for (const step of [...completedSteps].reverse()) {
            if (!step.compensate) continue;
            try {
                this.logger.warn(`Compensating step: ${step.name}`);
                await step.compensate(input, context);
            } catch (compensationErr) {
                // CRITICAL: compensation failure = data inconsistency
                this.logger.error(
                    `CRITICAL: Compensation failed for ${step.name}`,
                    compensationErr,
                );
                // → Alert team immediately via Slack/PagerDuty
            }
        }
    }

    private async runHooks(
        workflow: WorkflowDefinition, stepName: string, context: WorkflowContext,
    ): Promise<void> {
        const key = `afterStep:${stepName}`;
        const hooks = workflow.hooks.get(key) || [];
        for (const hook of hooks) {
            try {
                await hook(context);
            } catch (hookErr) {
                // Hook failure should NOT fail the workflow
                this.logger.warn(`Hook failed for ${stepName}: ${hookErr.message}`);
            }
        }
    }
}
```

### Workflow Step Example (PlaceOrder)

```typescript
// src/modules/order/workflow-steps/reserve-stock.step.ts
@Injectable()
export class ReserveStockStep implements IWorkflowStep<PlaceOrderInput, ReserveResult> {
    readonly name = 'reserve-stock';

    constructor(
        @Inject(CACHE_SERVICE) private cache: ICacheService,
    ) {}

    async execute(input: PlaceOrderInput, context: WorkflowContext): Promise<ReserveResult> {
        const reserved: string[] = [];
        try {
            for (const item of input.items) {
                const remaining = await this.cache.decr(`sku:stock:${item.skuId}`);
                if (remaining < 0) {
                    await this.cache.incr(`sku:stock:${item.skuId}`);
                    throw new InsufficientStockException(item.skuId);
                }
                reserved.push(item.skuId);
            }
        } catch (err) {
            // Rollback partially reserved items
            for (const skuId of reserved) {
                await this.cache.incr(`sku:stock:${skuId}`);
            }
            throw err;
        }
        return { reservedItems: input.items };
    }

    async compensate(input: PlaceOrderInput, context: WorkflowContext): Promise<void> {
        for (const item of input.items) {
            await this.cache.incr(`sku:stock:${item.skuId}`);
        }
    }
}

// src/modules/order/workflow-steps/create-order.step.ts
@Injectable()
export class CreateOrderStep implements IWorkflowStep<PlaceOrderInput, Order> {
    readonly name = 'create-order';

    async execute(input: PlaceOrderInput, context: WorkflowContext): Promise<Order> {
        return this.prisma.$transaction(async (tx) => {
            const order = await tx.order.create({
                data: {
                    userId: input.userId,
                    status: 'PENDING',
                    totalAmount: input.totalAmount,
                },
            });
            await tx.outboxEvent.create({
                data: {
                    aggregateId: order.id,
                    eventType: 'OrderPlaced',
                    payload: { orderId: order.id, items: input.items },
                    correlationId: context.correlationId,
                },
            });
            return order;
        });
    }

    async compensate(input: PlaceOrderInput, context: WorkflowContext): Promise<void> {
        const order = context.getStepResult<Order>('create-order');
        if (order) {
            await this.prisma.order.update({
                where: { id: order.id },
                data: { status: 'FAILED', failReason: 'Workflow compensation' },
            });
        }
    }
}
```

### Recovery Worker (Durable Execution)

```typescript
// Cron job: Quét workflow bị treo (server crash giữa chừng)
@Cron('*/5 * * * *')
async recoverStuckWorkflows(): Promise<void> {
    const stuck = await this.prisma.workflowExecution.findMany({
        where: {
            status: 'RUNNING',
            startedAt: { lt: subMinutes(new Date(), 30) },
        },
    });

    for (const execution of stuck) {
        this.logger.warn(`Recovering stuck workflow: ${execution.id} (${execution.workflowName})`);
        await this.prisma.workflowExecution.update({
            where: { id: execution.id },
            data: { status: 'FAILED', error: 'Recovery: timed out after 30 minutes' },
        });
        // TODO: Auto-compensate based on currentStep and workflow definition
    }
}
```

### So sánh với Medusa Workflow Engine

| Feature | Flash Sale Engine | Medusa Workflow |
|---|---|---|
| Step-based execution | ✅ | ✅ |
| Automatic compensation | ✅ Reverse order | ✅ Reverse order |
| Durable execution (DB) | ✅ WorkflowExecution | ✅ Built-in |
| Retry per-step | ✅ Exponential backoff | ✅ |
| Hooks (extensibility) | ✅ afterStep hooks | ✅ Workflow Hooks |
| Fluent builder API | ✅ createWorkflow() | ✅ createWorkflow() |
| Type-safe steps | ✅ Generics | ✅ |
| Recovery worker | ✅ Cron-based | ✅ Built-in |

### ❓ Câu hỏi phỏng vấn Phase 8.10

**🔥 Q: "Saga pattern với Workflow Engine khác nhau thế nào?"**

> Saga là PATTERN (choreography hoặc orchestration), Workflow Engine là FRAMEWORK implement orchestration saga. Workflow Engine thêm: durable execution (persist state), retry per-step, hooks cho extensibility, và recovery mechanism cho crash giữa chừng. Medusa.js, Temporal.io, AWS Step Functions đều là workflow engines.

**🔥 Q: "Durable Execution là gì? Tại sao cần?"**

> Workflow Engine persist state vào DB sau MỖI step. Nếu server crash giữa step 3/5, khi restart có thể resume từ step 4 hoặc compensate step 3, 2, 1. Không có durable execution thì crash = mất trạng thái = data inconsistency.

**🔥 Q: "Workflow Hook dùng để làm gì?"**

> Hook cho phép inject logic vào workflow có sẵn mà không sửa workflow code. VD: afterStep('create-order') gửi email, log audit. Hook failure không fail workflow (fire-and-forget). Giống middleware pattern của Express — composable và extensible.

---

# Phase 9: Payment & Webhooks

## HMAC Webhook Verification

### Vấn đề không verify

```
Attacker: POST /webhooks/payment { status: "SUCCESS", orderId: "xxx" }
→ Server tin → mark PAID → ship hàng → không thu được tiền
```

### Implementation

```typescript
@Injectable()
export class WebhookVerificationService {
    verifyPaymentWebhook(rawBody: Buffer, signature: string): boolean {
        const secret = this.config.get('payment.webhookSecret', { infer: true });
        const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
        const received = signature.replace('sha256=', '');

        if (expected.length !== received.length) return false;
        return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
    }
}

@Post('webhooks/payment')
async handlePaymentWebhook(
    @Headers('x-signature') signature: string,
    @Headers('x-webhook-event-id') eventId: string,
    @Req() req: RawBodyRequest<Request>,
): Promise<{ received: true }> {
    if (!this.webhookService.verifyPaymentWebhook(req.rawBody!, signature)) {
        throw new UnauthorizedException('Invalid webhook signature');
    }
    const isDuplicate = await this.idempotencyService.checkAndSet(`webhook:${eventId}`, 86400);
    if (isDuplicate.state === IdempotencyState.COMPLETED) return { received: true };
    await this.paymentService.handleWebhookEvent(req.body);
    return { received: true };
}
```

### Payment State Machine + BullMQ Timeout

```
PENDING → PAID (webhook success) → SHIPPED → DELIVERED
    │                                   │
    └→ CANCELLED (timeout 30 min)       └→ REFUNDED
    └→ FAILED (webhook fail)
```

```typescript
@Processor('order-timeout')
export class OrderTimeoutProcessor {
    @Process()
    async handleTimeout(job: Job<{ orderId: string }>): Promise<void> {
        const order = await this.prisma.order.findUnique({ where: { id: job.data.orderId } });
        if (order?.status !== 'PENDING') return;

        await this.prisma.$transaction(async (tx) => {
            await tx.order.update({
                where: { id: job.data.orderId },
                data: { status: 'CANCELLED', cancelReason: 'Payment timeout' },
            });
            for (const item of order.items) {
                await this.redis.hincrby(`flash_sale:sku:${item.skuId}`, 'stock', item.quantity);
            }
        });
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 9

**🔥 Q: "Tại sao timingSafeEqual thay vì ===?"**

> `===` dừng ngay khi khác → timing attack đoán từng byte. `timingSafeEqual` constant time → không leak.

---

# Phase 10: Realtime & Notification

## Socket.IO + Redis Adapter

### Vấn đề single instance

```
PM2 Instance A: user-123 connected
PM2 Instance B: order.confirmed → user-123 KHÔNG nhận!
```

### Redis Adapter giải quyết

```
Instance B emit → Redis Pub/Sub → Instance A nhận → forward tới user-123 ✅
```

### Implementation

```typescript
@WebSocketGateway({ cors: { origin: process.env.FRONTEND_URL }, namespace: '/notifications' })
export class NotificationGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server: Server;

    handleConnection(client: Socket): void {
        const userId = this.extractUserId(client);
        if (!userId) { client.disconnect(); return; }
        client.join(`user:${userId}`);
    }

    notifyUser(userId: string, event: NotificationEvent): void {
        this.server.to(`user:${userId}`).emit(event.type, event);
    }

    broadcastStockUpdate(skuId: string, remaining: number): void {
        this.server.emit('flash_sale:stock_update', { skuId, remaining });
    }

    private extractUserId(client: Socket): string | null {
        try {
            const token = client.handshake.auth?.token;
            return jwt.verify(token, this.config.get('jwt.accessSecret')).sub;
        } catch { return null; }
    }
}

// Redis Adapter setup
const pubClient = createClient({ url: process.env.REDIS_URL });
const subClient = pubClient.duplicate();
server.adapter(createAdapter(pubClient, subClient));
```

### ❓ Câu hỏi phỏng vấn Phase 10

**🔥 Q: "Scale Socket.IO nhiều instances?"**

> Redis Adapter: emit → Redis Pub/Sub → all instances nhận. Stateless.

---

# Phase 11: Resilience Patterns

## Circuit Breaker

```typescript
export class CircuitBreaker {
    private state: CircuitState = CircuitState.CLOSED;
    private failures = 0;
    private lastFailureTime?: number;
    private halfOpenSuccesses = 0;

    constructor(private readonly name: string, private readonly config: CircuitBreakerConfig = {
        failureThreshold: 5, successThreshold: 2, timeout: 30_000, monitoringWindow: 10_000,
    }) {}

    async execute<T>(fn: () => Promise<T>, fallback?: () => Promise<T>): Promise<T> {
        if (this.state === CircuitState.OPEN) {
            if (Date.now() - (this.lastFailureTime ?? 0) > this.config.timeout) {
                this.transitionTo(CircuitState.HALF_OPEN);
            } else {
                if (fallback) return fallback();
                throw new ServiceUnavailableException(`Circuit breaker OPEN: ${this.name}`);
            }
        }

        try {
            const result = await fn();
            this.onSuccess();
            return result;
        } catch (err) {
            this.onFailure();
            if (fallback && this.state === CircuitState.OPEN) return fallback();
            throw err;
        }
    }

    private onSuccess(): void {
        this.failures = 0;
        if (this.state === CircuitState.HALF_OPEN) {
            this.halfOpenSuccesses++;
            if (this.halfOpenSuccesses >= this.config.successThreshold) this.transitionTo(CircuitState.CLOSED);
        }
    }

    private onFailure(): void {
        this.failures++;
        this.lastFailureTime = Date.now();
        if (this.failures >= this.config.failureThreshold) this.transitionTo(CircuitState.OPEN);
    }
}

// Usage: SearchService
@Injectable()
export class SearchService {
    private readonly esBreaker = new CircuitBreaker('elasticsearch');
    async search(query: string): Promise<SearchResult[]> {
        return this.esBreaker.execute(
            () => this.elasticsearch.search(query),      // Primary
            () => this.postgresSearch(query),              // Fallback
        );
    }
}
```

## Retry với Exponential Backoff + Jitter

```typescript
export async function retryWithBackoff<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
    let lastError: Error;
    for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
        try { return await fn(); }
        catch (err) {
            lastError = err as Error;
            if (options.retryOn && !options.retryOn(lastError)) throw lastError;
            if (attempt === options.maxAttempts) break;

            const exponential = options.baseDelayMs * Math.pow(2, attempt - 1);
            const capped = Math.min(exponential, options.maxDelayMs);
            const delay = options.jitter ? capped * (0.5 + Math.random() * 0.5) : capped;
            await sleep(delay);
        }
    }
    throw lastError!;
}
```

### ❓ Câu hỏi phỏng vấn Phase 11

**🔥 Q: "Service dependency chết thì sao?"**

> Circuit Breaker: fail 5 lần → OPEN → reject ngay (fail fast) → sau 30s → HALF_OPEN → thử 1 request → OK → CLOSED. Có fallback: ES down → PostgreSQL ILIKE.

---

# Phase 12: Feature Flags

```typescript
@Injectable()
export class FeatureFlagService {
    private readonly localCache = new Map<string, { value: FeatureFlagConfig; expiry: number }>();

    async isEnabled(flag: string, userId?: string): Promise<boolean> {
        const config = await this.getConfig(flag);
        if (!config) return false;

        if (userId && config.blacklist.includes(userId)) return false;
        if (userId && config.whitelist.includes(userId)) return true;

        const now = new Date();
        if (config.startAt && new Date(config.startAt) > now) return false;
        if (config.endAt && new Date(config.endAt) < now) return false;
        if (!config.enabled) return false;

        if (config.rolloutPercent < 100 && userId) {
            const hash = this.hashUserId(userId, flag);
            return hash % 100 < config.rolloutPercent;
        }
        return config.rolloutPercent > 0;
    }

    private hashUserId(userId: string, flag: string): number {
        const str = `${flag}:${userId}`;
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = (hash << 5) - hash + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash);
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 12

**Q: "Rollback feature không redeploy?"**

> Feature Flag: set `enabled: false` trong Redis → tất cả instances disable ngay (30s cache). Canary: `rolloutPercent: 10` → chỉ 10% users thấy feature mới.

---

# Phase 13: Observability — ELK + Prometheus + Grafana

## Winston → ELK Pipeline

```
NestJS (Winston JSON) → Logstash → Elasticsearch → Kibana
NestJS (prom-client)  → Prometheus (scrape /metrics) → Grafana
```

### Prometheus Metrics

```typescript
@Injectable()
export class MetricsService implements OnModuleInit {
    private httpRequestDuration: Histogram;
    private httpRequestTotal: Counter;
    private cacheHitTotal: Counter;
    private queueDepth: Gauge;

    onModuleInit(): void {
        this.httpRequestDuration = new Histogram({
            name: 'http_request_duration_seconds',
            help: 'HTTP request duration',
            labelNames: ['method', 'route', 'status_code'],
            buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
        });
        this.httpRequestTotal = new Counter({
            name: 'http_requests_total', help: 'Total HTTP requests',
            labelNames: ['method', 'route', 'status_code'],
        });
        this.cacheHitTotal = new Counter({
            name: 'cache_hit_total', help: 'Cache hit/miss',
            labelNames: ['cache_name', 'result'],
        });
    }

    recordRequest(method: string, route: string, statusCode: number, durationSec: number): void {
        this.httpRequestDuration.observe({ method, route, status_code: statusCode }, durationSec);
        this.httpRequestTotal.inc({ method, route, status_code: statusCode });
    }
}

@Controller('metrics')
export class MetricsController {
    @Get()
    async getMetrics(): Promise<string> { return register.metrics(); }
}
```

### Grafana Dashboard Panels

| Panel | PromQL | Mục đích |
|---|---|---|
| P99 Latency | `histogram_quantile(0.99, rate(http_request_duration_seconds_bucket[5m]))` | Slow endpoints |
| Error Rate | `rate(http_requests_total{status_code=~"5.."}[5m]) / rate(http_requests_total[5m])` | Alert > 5% |
| Cache Hit | `rate(cache_hit_total{result="hit"}[5m]) / rate(cache_hit_total[5m])` | Should > 90% |
| Queue Depth | `rabbitmq_queue_depth` | Alert > 1000 |

### Health Check

```typescript
@Controller('health')
export class HealthController {
    @Get()
    async check(): Promise<HealthStatus> {
        const checks = await Promise.allSettled([
            this.prisma.$queryRaw`SELECT 1`,
            this.redis.ping(),
        ]);
        const status = checks.every((c) => c.status === 'fulfilled') ? 'healthy' : 'degraded';
        return {
            status, timestamp: new Date().toISOString(),
            services: {
                postgres: checks[0].status === 'fulfilled' ? 'up' : 'down',
                redis: checks[1].status === 'fulfilled' ? 'up' : 'down',
            },
        };
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 13

**🔥 Q: "Hệ thống chậm, tìm nguyên nhân thế nào?"**

> 1. Grafana P99 spike → endpoint nào? 2. Kibana: correlationId → full journey. 3. Cache hit ratio giảm? Queue depth tăng? 4. EXPLAIN ANALYZE slow queries.

---

# Phase 14: Security & Hardening

## Helmet + CORS

```typescript
import helmet from 'helmet';
app.use(helmet());
app.enableCors({
    origin: [process.env.FRONTEND_URL], // Whitelist, KHÔNG '*'
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID', 'Idempotency-Key'],
});
```

## Mass Assignment Guard

```typescript
// ❌ WRONG
@Patch(':id')
async updateUser(@Body() body: any) {
    return this.prisma.user.update({ data: body });
    // { "role": "ADMIN" } → privilege escalation!
}

// ✅ CORRECT — DTO whitelist
@Patch(':id')
async updateUser(@Body() dto: UpdateUserDto) {
    return this.userService.update(id, dto);
}
// ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })
```

## Upload Security — Magic Bytes

```typescript
import * as fileType from 'file-type';

async validateUpload(buffer: Buffer, declaredMime: string): Promise<void> {
    const detected = await fileType.fromBuffer(buffer);
    if (!detected) throw new BadRequestException('Cannot detect file type');

    const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];
    if (!ALLOWED.includes(detected.mime)) throw new BadRequestException('File type not allowed');
    if (detected.mime !== declaredMime) {
        this.auditService.log({ action: 'upload.mime_mismatch',
            metadata: { declared: declaredMime, actual: detected.mime } });
        throw new BadRequestException('MIME type mismatch');
    }
}
```

### ❓ Câu hỏi phỏng vấn Phase 14

**🔥 Q: "Mass Assignment attack?"**

> Client gửi `role: 'ADMIN'` → server update DB → privilege escalation. Phòng: DTO whitelist + `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.

**Q: "CSRF vs XSS?"**

> XSS: inject script, steal token. CSRF: trick browser gửi cookie. Bearer token → CSRF không áp dụng. XSS phòng bằng CSP + httpOnly.

---

# Phase 15: Testing & Load Test

## Jest Mock Patterns

```typescript
const mockPrisma = {
    product: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn((fn) => fn(mockPrisma)),
};
const mockRedis = { get: jest.fn(), setex: jest.fn(), del: jest.fn(), eval: jest.fn() };

describe('Money', () => {
    it('add correctly', () => {
        expect(Money.of(99000).add(Money.of(1000)).amount).toBe(100000);
    });
    it('discount without float error', () => {
        expect(Money.of(100000).applyDiscount(15).amount).toBe(85000);
    });
    it('reject negative', () => { expect(() => Money.of(-100)).toThrow(); });
    it('currency mismatch', () => {
        expect(() => Money.of(100, CurrencyCode.VND).add(Money.of(100, CurrencyCode.USD))).toThrow();
    });
});

describe('OrderSaga', () => {
    it('compensate stock on failure', async () => {
        mockRedis.eval.mockResolvedValueOnce([99, 'success']);
        mockPrisma.order.create.mockRejectedValue(new Error('DB error'));
        await expect(sagaService.executeSaga(input)).rejects.toThrow('DB error');
        expect(mockRedis.hincrby).toHaveBeenCalledWith(
            `flash_sale:sku:${input.skuId}`, 'stock', input.quantity);
    });
});
```

## E2E Test — Supertest

```typescript
describe('Auth Flow (E2E)', () => {
    it('register → login → logout → token rejected', async () => {
        await request(app.getHttpServer())
            .post('/api/v1/auth/register')
            .send({ email: 'test@test.com', password: 'StrongP@ss1' })
            .expect(201);

        const login = await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: 'test@test.com', password: 'StrongP@ss1' })
            .expect(200);
        const { accessToken } = login.body;

        await request(app.getHttpServer())
            .post('/api/v1/auth/logout')
            .set('Authorization', `Bearer ${accessToken}`)
            .expect(200);

        await request(app.getHttpServer())
            .get('/api/v1/products')
            .set('Authorization', `Bearer ${accessToken}`)
            .expect(401);
    });
});
```

## k6 Load Test — Flash Sale

```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
    scenarios: {
        flash_sale: {
            executor: 'ramping-vus',
            stages: [
                { duration: '10s', target: 100 },
                { duration: '30s', target: 1000 },
                { duration: '10s', target: 0 },
            ],
        },
    },
    thresholds: {
        http_req_duration: ['p(99)<500'],
        http_req_failed: ['rate<0.01'],
    },
};

export default function () {
    const loginRes = http.post(`${BASE_URL}/auth/login`, JSON.stringify({
        email: `user${__VU}@test.com`, password: 'Test@123',
    }), { headers: { 'Content-Type': 'application/json' } });

    const orderRes = http.post(`${BASE_URL}/orders`, JSON.stringify({
        skuId: 'flash-sale-sku-1', quantity: 1,
    }), {
        headers: { 'Authorization': `Bearer ${loginRes.json('accessToken')}`, 'Idempotency-Key': `${__VU}-${__ITER}` },
    });

    check(orderRes, {
        'order placed or sold out': (r) => r.status === 201 || r.status === 409,
        'no oversell': (r) => r.status !== 500,
    });
    sleep(0.1);
}
```

### ❓ Câu hỏi phỏng vấn Phase 15

**🔥 Q: "Unit vs Integration vs E2E?"**

> Unit: isolated logic (Money, Saga). Integration: module + DB/Redis. E2E: full HTTP. Pyramid: nhiều unit, ít E2E. Flash Sale bắt buộc load test.

---

# Phase 16: IAM Service (gRPC) — JWT RS256

## Tại sao RS256 bắt buộc cho microservices

```
HS256 (Symmetric): Mọi service share SECRET_KEY → compromise 1 = compromise all

RS256 (Asymmetric):
  IAM signs:    RSA-SHA256(payload, PRIVATE_KEY)  ← only IAM
  Others verify: RSA-SHA256(payload, PUBLIC_KEY)   ← safe to share
  → Compromise Product Service → vẫn không forge được token
```

**JWKS Endpoint:**

```typescript
@Get('/.well-known/jwks.json')
getJwks(): JWKSResponse {
  return {
    keys: [{
      kty: 'RSA', use: 'sig', kid: 'iam-signing-key-2024',
      alg: 'RS256', n: this.publicKey.n, e: this.publicKey.e,
    }],
  };
}
```

### ❓ Câu hỏi phỏng vấn Phase 16

**🔥 Q: "HS256 vs RS256?"**

> HS256: shared secret → scale kém (N services = N nơi có secret). RS256: private key chỉ ở IAM, public key share qua JWKS → verify local, không round-trip.

---

## 16.5 Module Boundary & Link Pattern (Medusa-inspired)

### Tại sao phải tách Module Boundary ngay trong Monolith?

💡 **WHY:**

```typescript
// ❌ Hiện tại: OrderService import trực tiếp ProductService
import { ProductService } from '../product/product.service';

@Injectable()
export class OrderService {
    constructor(private productService: ProductService) {}
    // → OrderModule PHẢI import ProductModule
    // → Tách microservice? Phải sửa MỌI chỗ import + rewrite logic
}

// ✅ Module Contract: OrderService phụ thuộc Interface
@Injectable()
export class OrderService {
    constructor(
        @Inject(PRODUCT_MODULE) private productModule: IProductModuleContract,
    ) {}
    // → Monolith: IProductModuleContract = ProductModuleAdapter (in-process)
    // → Microservice: IProductModuleContract = ProductGrpcClient (remote)
    // → KHÔNG SỬA OrderService khi tách service!
}
```

### Module Contract Interface

```typescript
// src/core/contracts/modules/product-module.contract.ts
export const PRODUCT_MODULE = Symbol('PRODUCT_MODULE');

export interface IProductModuleContract {
    getProductById(id: string): Promise<ProductDTO | null>;
    getProductsByIds(ids: string[]): Promise<ProductDTO[]>;
    getSkuById(skuId: string): Promise<SkuDTO | null>;
    getSkusByProductId(productId: string): Promise<SkuDTO[]>;
    decrementStock(skuId: string, quantity: number): Promise<boolean>;
    incrementStock(skuId: string, quantity: number): Promise<void>;
}

// DTO — KHÔNG expose Prisma model ra ngoài module!
// DTO là "hợp đồng" giữa các module
export interface ProductDTO {
    id: string;
    name: string;
    slug: string;
    shopId: string;
    status: string;
}

export interface SkuDTO {
    id: string;
    productId: string;
    sku: string;
    price: string; // Decimal as string — safe serialization
    stock: number;
    attributes: Record<string, string>;
}
```

```typescript
// src/core/contracts/modules/order-module.contract.ts
export const ORDER_MODULE = Symbol('ORDER_MODULE');

export interface IOrderModuleContract {
    getOrderById(id: string): Promise<OrderDTO | null>;
    getOrdersByUserId(userId: string, cursor?: string, limit?: number): Promise<OrderDTO[]>;
    createOrder(data: CreateOrderDTO): Promise<OrderDTO>;
    updateOrderStatus(id: string, status: string): Promise<void>;
}
```

```typescript
// src/core/contracts/modules/iam-module.contract.ts
export const IAM_MODULE = Symbol('IAM_MODULE');

export interface IIAMModuleContract {
    getUserById(id: string): Promise<UserDTO | null>;
    validateToken(token: string): Promise<TokenPayload>;
    checkPermission(userId: string, resource: string, action: string): Promise<boolean>;
    getShopByOwnerId(userId: string): Promise<ShopDTO | null>;
}
```

### In-Process Implementation (Monolith Adapter)

```typescript
// src/modules/product/product-module.adapter.ts
// Wrap ProductService thành IProductModuleContract
@Injectable()
export class ProductModuleAdapter implements IProductModuleContract {
    constructor(private readonly productService: ProductService) {}

    async getProductById(id: string): Promise<ProductDTO | null> {
        const product = await this.productService.findById(id);
        return product ? this.toDTO(product) : null;
    }

    async getProductsByIds(ids: string[]): Promise<ProductDTO[]> {
        const products = await this.productService.findByIds(ids);
        return products.map(this.toDTO);
    }

    async decrementStock(skuId: string, quantity: number): Promise<boolean> {
        return this.productService.decrementStock(skuId, quantity);
    }

    async incrementStock(skuId: string, quantity: number): Promise<void> {
        await this.productService.incrementStock(skuId, quantity);
    }

    // Transform: Prisma Model → DTO (decoupling data format)
    private toDTO(product: Product): ProductDTO {
        return {
            id: product.id,
            name: product.name,
            slug: product.slug,
            shopId: product.shopId,
            status: product.status,
        };
    }
}
```

### gRPC Implementation (Microservice Adapter — Stage 3)

```typescript
// src/modules/product/product-grpc.client.ts
// Cùng Interface, khác Implementation — swap không sửa code!
@Injectable()
export class ProductGrpcClient implements IProductModuleContract {
    constructor(
        @Inject('PRODUCT_GRPC') private readonly client: ClientGrpc,
    ) {}

    async getProductById(id: string): Promise<ProductDTO | null> {
        const productService = this.client.getService<ProductGrpcService>('ProductService');
        const response = await firstValueFrom(
            productService.getProductById({ id }),
        );
        return response.product || null;
    }

    async decrementStock(skuId: string, quantity: number): Promise<boolean> {
        const productService = this.client.getService<ProductGrpcService>('ProductService');
        const response = await firstValueFrom(
            productService.decrementStock({ skuId, quantity }),
        );
        return response.success;
    }
}
```

### Module Registration — Swap Pattern

```typescript
// src/modules/product/product.module.ts
@Module({
    providers: [
        ProductService,
        ProductRepository,
        {
            provide: PRODUCT_MODULE,
            useClass: ProductModuleAdapter,  // ← Monolith: in-process
            // useClass: ProductGrpcClient,  // ← Microservice: remote gRPC
        },
    ],
    exports: [PRODUCT_MODULE], // Export Interface, KHÔNG export ProductService!
})
export class ProductModule {}
```

### DomainEventBus — Cross-module Communication

```typescript
// src/core/contracts/domain-event-bus.interface.ts
export const DOMAIN_EVENT_BUS = Symbol('DOMAIN_EVENT_BUS');

export interface IDomainEvent<T = unknown> {
    eventName: string;
    aggregateId: string;
    payload: T;
    timestamp: string;
    correlationId?: string;
}

export interface IDomainEventBus {
    emit<T>(event: IDomainEvent<T>): Promise<void>;
    on<T>(eventName: string, handler: (event: IDomainEvent<T>) => Promise<void>): void;
}

// Monolith: In-process EventEmitter
@Injectable()
export class InProcessEventBus implements IDomainEventBus {
    private emitter = new EventEmitter();

    async emit<T>(event: IDomainEvent<T>): Promise<void> {
        this.emitter.emit(event.eventName, event);
    }

    on<T>(eventName: string, handler: (event: IDomainEvent<T>) => Promise<void>): void {
        this.emitter.on(eventName, handler);
    }
}

// Microservice: RabbitMQ
@Injectable()
export class RabbitMqEventBus implements IDomainEventBus {
    async emit<T>(event: IDomainEvent<T>): Promise<void> {
        await this.channel.publish(
            'domain-events',
            event.eventName,
            Buffer.from(JSON.stringify(event)),
        );
    }

    on<T>(eventName: string, handler: (event: IDomainEvent<T>) => Promise<void>): void {
        this.channel.consume(eventName, async (msg) => {
            const event = JSON.parse(msg.content.toString());
            await handler(event);
            this.channel.ack(msg);
        });
    }
}
```

### Usage in Business Code

```typescript
// OrderService — depend on contracts only
@Injectable()
export class OrderService {
    constructor(
        @Inject(PRODUCT_MODULE) private productModule: IProductModuleContract,
        @Inject(DOMAIN_EVENT_BUS) private eventBus: IDomainEventBus,
    ) {}

    async createOrder(userId: string, items: CartItem[]): Promise<Order> {
        // Gọi Product Module qua contract
        // Monolith: in-process call (microseconds)
        // Microservice: gRPC call (milliseconds)
        // → OrderService KHÔNG BIẾT và KHÔNG CẦN BIẾT!
        for (const item of items) {
            const sku = await this.productModule.getSkuById(item.skuId);
            if (!sku) throw new NotFoundException(`SKU ${item.skuId}`);

            const reserved = await this.productModule.decrementStock(
                item.skuId, item.quantity,
            );
            if (!reserved) throw new InsufficientStockException(item.skuId);
        }

        const order = await this.orderRepo.create({ userId, items });

        // Publish domain event
        // Monolith: EventEmitter (sync, in-process)
        // Microservice: RabbitMQ (async, out-of-process)
        await this.eventBus.emit({
            eventName: 'order.placed',
            aggregateId: order.id,
            payload: { orderId: order.id, userId, items },
            timestamp: new Date().toISOString(),
        });

        return order;
    }
}
```

### Link Tables — Cross-module Data Relationships

```prisma
// prisma/models/links.prisma
// Link Tables thay thế cross-module FK trực tiếp
// Khi tách DB: xóa Link Table, dùng API call thay thế

model ProductOrderLink {
    id        String  @id @default(uuid())
    productId String  @map("product_id")
    orderId   String  @map("order_id")
    quantity  Int     @default(1)
    price     Decimal @db.Decimal(19, 4) // Snapshot price at order time
    @@unique([productId, orderId])
    @@index([orderId])
    @@map("product_order_links")
}

model UserShopLink {
    id     String @id @default(uuid())
    userId String @map("user_id")
    shopId String @map("shop_id")
    role   String @default("owner") // owner, staff, manager
    @@unique([userId, shopId])
    @@map("user_shop_links")
}
```

### Lộ trình tách Microservice (Strangler Fig Pattern)

```
Phase 1 (Monolith — hiện tại):
  IProductModuleContract → ProductModuleAdapter (in-process, Prisma query)
  IDomainEventBus        → InProcessEventBus (EventEmitter, sync)
  Data relationships     → Direct FK (join queries)

Phase 2 (Tách IAM Service):
  IIAMModuleContract     → IAMGrpcClient (gRPC call → IAM microservice)
  IDomainEventBus        → RabbitMqEventBus (cho IAM events)
  IAM data              → Separate database, gRPC API

Phase 3 (Tách Product Service):
  IProductModuleContract → ProductGrpcClient (gRPC call → Product microservice)
  Link Tables           → API calls thay thế join queries
  Product data          → Separate database

→ OrderService KHÔNG SỬA GÌ CẢ!
→ Chỉ swap provider registration trong Module
→ Đây là Strangler Fig Pattern: decompose dần, không big-bang rewrite
```

### Module Dependency Graph

```mermaid
graph TD
    A[OrderModule] -->|IProductModuleContract| B[ProductModule]
    A -->|IPaymentModuleContract| C[PaymentModule]
    B -->|IInventoryModuleContract| D[InventoryModule]
    E[CartModule] -->|IProductModuleContract| B
    F[FlashSaleModule] -->|IProductModuleContract| B
    F -->|IOrderModuleContract| A

    A -.->|DomainEvent| G((EventBus))
    B -.->|DomainEvent| G
    C -.->|DomainEvent| G

    style A fill:#ff6b6b,color:#fff
    style B fill:#4dabf7,color:#fff
    style C fill:#51cf66,color:#fff
    style G fill:#ffd43b,color:#333
```

### ❓ Câu hỏi phỏng vấn Phase 16.5

**🔥 Q: "Làm sao chuẩn bị Monolith để tách Microservice mà không rewrite?"**

> Module Contract Pattern: mỗi module expose Interface (IProductModuleContract), không expose implementation (ProductService). Cross-module communication qua DomainEventBus. Khi tách: swap in-process adapter → gRPC client tại provider registration. Business code không thay đổi. Đây là Strangler Fig Pattern.

**🔥 Q: "Medusa.js Link Modules là gì?"**

> Medusa dùng Link Modules để tạo quan hệ giữa 2 module tách rời (VD: Product ↔ Inventory). Thay vì FK trực tiếp (coupling DB), Link Table lưu mapping. Khi tách DB: xóa Link Table, thay bằng API call. Pattern này cho phép decompose dần, không cần big-bang rewrite.

**🔥 Q: "DomainEventBus khác RabbitMQ Message Queue thế nào?"**

> DomainEventBus là ABSTRACTION — có thể implement bằng EventEmitter (monolith) hoặc RabbitMQ (microservice). Business code gọi eventBus.emit() — không biết đang dùng gì. Message Queue (RabbitMQ) là IMPLEMENTATION cụ thể. Dependency Inversion: depend on abstraction, not implementation.

---

# Phase 17: API Gateway, CI/CD & Distributed Tracing

## API Gateway

```
Client → API Gateway (single URL)
  /api/v1/auth/*     → IAM Service
  /api/v1/products/* → Main Service
  /api/v1/search/*   → Search Service

Cross-cutting: routing, rate limiting, JWT pre-validation, CORS, logging
```

```yaml
# kong.yml
services:
  - name: iam-service
    url: http://iam:3001
    routes: [{ paths: ["/api/v1/auth"], strip_path: false }]
    plugins: [{ name: rate-limiting, config: { minute: 30, policy: redis } }]

  - name: main-service
    url: http://main:3000
    routes: [{ paths: ["/api/v1/products", "/api/v1/orders"], strip_path: false }]
    plugins: [{ name: jwt, config: { key_claim_name: kid } }]
```

## Distributed Tracing — Jaeger + OpenTelemetry

```typescript
import { NodeSDK } from '@opentelemetry/sdk-node';
import { JaegerExporter } from '@opentelemetry/exporter-jaeger';

const sdk = new NodeSDK({
    serviceName: 'main-service',
    traceExporter: new JaegerExporter({ endpoint: 'http://jaeger:14268/api/traces' }),
    instrumentations: [new HttpInstrumentation(), new PrismaInstrumentation()],
});
sdk.start();
```

## GitHub Actions CI/CD

```yaml
name: CI/CD Pipeline
on: { push: { branches: [main] }, pull_request: { branches: [main] } }

jobs:
  lint-and-test:
    runs-on: ubuntu-latest
    services:
      postgres: { image: 'postgres:16-alpine', env: { POSTGRES_DB: test, POSTGRES_PASSWORD: test }, ports: ['5432:5432'] }
      redis: { image: 'redis:7-alpine', ports: ['6379:6379'] }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20' }
      - run: npm ci
      - run: npx prisma generate && npx prisma migrate deploy
      - run: npm run lint
      - run: npm run test -- --coverage
      - run: npm run test:e2e
      - uses: codecov/codecov-action@v4

  build:
    needs: lint-and-test
    steps:
      - run: docker build -t flash-sale:${{ github.sha }} .
```

### ❓ Câu hỏi phỏng vấn Phase 17

**🔥 Q: "API Gateway giải quyết gì?"**

> Single entry point. Cross-cutting concerns 1 lần. Service discovery: client không biết internal URLs.

---

# 📐 Architecture Decision Records (ADR) — Template

Lưu tại `docs/adr/ADR-001-redlock-vs-db-lock.md`:

```markdown
# ADR-001: Distributed Lock cho Flash Sale Stock

## Status: Accepted (2024-01-15)

## Context
Flash Sale ~10,000 concurrent users mua cùng 1 SKU. Cần đảm bảo không oversell.

## Options Considered

### Option A: DB Pessimistic Lock (SELECT FOR UPDATE)
- Cons: 400 connections needed → PostgreSQL reject

### Option B: DB Optimistic Lock (version column)
- Cons: 90% retry → thundering herd

### Option C: Redis Redlock
- Cons: Kleppmann controversy, extra complexity

### Option D: Redis DECRBY Atomic (Selected)
- Pros: ~100k ops/s, no lock needed, Redis single-threaded

## Decision
**Option D** for Flash Sale. **Option B** for normal orders.

## Consequences
- Good: highest throughput, no contention
- Bad: eventual consistency, need reconciliation job
```

---

# Bảng tổng kết — Công nghệ × Phase × Interview Focus

| Phase | Công nghệ                                   | 🔥 Câu hỏi interview HOT nhất                           |
| ----- | ------------------------------------------- | ------------------------------------------------------- |
| 0     | Money VO, AuditLog, AsyncLocalStorage, Joi  | "Tại sao không Float?" "Làm sao trace request?"         |
| 1     | PgBouncer, Expand-Contract, Docker          | "Tại sao PgBouncer?" "Deploy migration không downtime?" |
| 2     | JWT Blocklist, Token Family, Sliding Window | "Làm sao revoke JWT?" "Refresh token bị steal?"         |
| 3     | Permission RBAC, Ownership Guard, PDP/PEP   | "IDOR là gì?" "Tại sao tách PDP và PEP?"                |
| 4     | Approval Flow, $transaction, Race condition | "2 ADMINs approve cùng lúc?"                            |
| 5     | CQRS Read Model, Cursor Pagination          | "Tại sao CQRS?" "Offset vs Cursor?"                     |
| 6     | ES Inverted Index, PostgreSQL Index types   | "Khi nào GIN, khi nào B-Tree?" "EXPLAIN ANALYZE?"       |
| 7     | Virtual Queue, DECRBY Atomic, Stampede      | "Làm sao không oversell?" (Câu #1)                      |
| 8     | Outbox, Saga, Idempotency full system       | "Dual Write problem?" "Compensation matrix?"            |
| 9     | HMAC, timingSafeEqual, BullMQ               | "Timing attack là gì?"                                  |
| 10    | Socket.IO Redis Adapter                     | "Scale Socket.IO nhiều instances?"                      |
| 11    | Circuit Breaker, Backoff+Jitter, Graceful   | "Service dependency chết thì sao?"                      |
| 12    | Feature Flags, Expand-Contract              | "Rollback feature không redeploy?"                      |
| 13    | Structured Logging, P99, PII in logs        | "Hệ thống chậm, tìm nguyên nhân?"                       |
| 14    | Helmet, Mass Assignment, Magic Bytes        | "CSRF vs XSS?" "Mass assignment?"                       |
| 15    | Jest mock, k6, Contract Testing             | "Unit vs Integration test?"                             |
| 16    | gRPC, RS256, JWKS, Pact                     | "HS256 vs RS256?" "Contract testing?"                   |
| 17    | API Gateway, Jaeger spans, GitHub Actions   | "API Gateway giải quyết gì?"                            |
