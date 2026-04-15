# Phase 16: Security Hardening

> **DEP:** Phase 0 (Helmet, Trust Proxy — DONE), Phase 2 (Auth — DONE), Phase 3 (RBAC — DONE), Phase 8 (Rate Limiting — DONE)
> **Stack:** NestJS, PostgreSQL 16, Redis 7, Nginx, Prisma
> **Patterns:** Defense in Depth, Double-Submit Cookie, Input Sanitization, PII Masking, IDOR Prevention, SAST Pipeline
> **Stage:** Stage 2 — Production Hardening

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [16.1 Security Headers — Helmet Refinement](#161-security-headers--helmet-refinement)
2. [16.2 CSRF Protection — Double-Submit Cookie](#162-csrf-protection--double-submit-cookie)
3. [16.3 Input Sanitization — XSS Prevention](#163-input-sanitization--xss-prevention)
4. [16.4 PII Handling — GDPR Compliance](#164-pii-handling--gdpr-compliance)
5. [16.5 IDOR Audit — Ownership Guard Mở Rộng](#165-idor-audit--ownership-guard-mở-rộng)
6. [16.6 SAST trong CI/CD](#166-sast-trong-cicd)
7. [16.7 Additional Hardening](#167-additional-hardening)
8. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
9. [Pitfalls & Gotchas](#pitfalls--gotchas)
10. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

### Tại sao cần Phase Security Hardening riêng?

Các phase trước đã triển khai security cơ bản:

| Đã có (Phase trước) | Còn thiếu (Phase 16) |
|---|---|
| Helmet mặc định (Phase 0) | CSP custom, HSTS preload, Permissions-Policy |
| bcrypt password hashing (Phase 2) | CSRF protection cho cookie-based auth |
| JWT HS256 auth (Phase 2) | Input sanitization (XSS prevention) |
| Rate limiting + brute-force (Phase 8) | PII handling (GDPR-like compliance) |
| @CheckOwnership Product, Shop (Phase 4-5) | IDOR audit toàn diện (Order, Cart, Review, File) |

Code review Phase 0-5 đã fix 8/8 CRITICAL. Các HIGH còn lại xử lý ở Phase 16:

| ID | Vấn đề | Xử lý |
|---|---|---|
| H-03 | JWT HS256 weak secret | Defer → Phase 18 (microservices cần RS256) |
| H-04 | Thiếu CSRF protection | **16.2** — Double-submit cookie |
| H-10 | File upload GC | **16.7** — File ownership IDOR check |

### Nguyên tắc "Defense in Depth"

Security là **nhiều lớp chồng nhau**. Nếu một lớp bị bypass, lớp tiếp theo vẫn bảo vệ:

- **Lớp 1 — Nginx:** Security headers, rate limit, WAF
- **Lớp 2 — NestJS:** CSRF, input validation, authz guards
- **Lớp 3 — Database:** FK constraints, CHECK constraints

Kẻ tấn công phải vượt qua **tất cả** các lớp — không chỉ một. Đó là lý do mỗi section trong Phase 16 đều quan trọng dù có vẻ "trùng lặp" với phase trước.

---

## 16.1 Security Headers — Helmet Refinement

### 16.1.1 Tại sao Helmet mặc định chưa đủ?

`app.use(helmet())` không tham số chỉ bật header mặc định. Vấn đề cụ thể:

| Header | Giá trị mặc định | Vấn đề |
|---|---|---|
| Content-Security-Policy | `default-src 'self'` | Quá strict — block ảnh từ CDN/MinIO, block WebSocket |
| Strict-Transport-Security | `max-age=15552000` | Thiếu `includeSubDomains` và `preload` |
| Referrer-Policy | `no-referrer` | Quá strict — analytics mất referrer info |
| Permissions-Policy | **Không set** | Browser vẫn cho phép geolocation, camera |

### 16.1.2 Custom Helmet Configuration

**File:** `backend/src/main.ts` — SỬA phần helmet

```typescript
import helmet from 'helmet';

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', process.env.CDN_DOMAIN || 'https://*.minio-cdn.local'],
        connectSrc: ["'self'", process.env.WS_DOMAIN || 'wss://*.flash-sale.local'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"],
        ...(process.env.NODE_ENV === 'production' ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: {
      maxAge: 31536000, // 1 year — minimum cho preload submission
      includeSubDomains: true,
      preload: true,
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }),
);
```

**Giải thích CSP directives quan trọng:**
- `img-src CDN` — product images lưu trên MinIO, served qua CDN domain
- `connect-src WSS` — WebSocket cho real-time notification (Phase 10)
- `object-src 'none'` — block Flash/Java plugin (attack vector cổ điển)
- `frame-ancestors 'none'` — chống clickjacking (bổ sung X-Frame-Options)
- `base-uri 'self'` — chống `<base>` tag injection redirect

### 16.1.3 Nginx Security Headers bổ sung

**File:** `nginx/security-headers.conf` — TẠO MỚI

```nginx
# Vô hiệu hóa các browser API không cần thiết
add_header Permissions-Policy "geolocation=(), microphone=(), camera=(), payment=(), usb=()" always;
add_header X-DNS-Prefetch-Control "off" always;
add_header X-Permitted-Cross-Domain-Policies "none" always;
add_header Cross-Origin-Embedder-Policy "require-corp" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Resource-Policy "same-origin" always;

# Ẩn thông tin server
proxy_hide_header X-Powered-By;
server_tokens off;
```

Include trong server block: `include /etc/nginx/security-headers.conf;`

### 16.1.4 Kiểm tra Security Headers

Sau khi deploy, kiểm tra bằng:

```bash
# curl kiểm tra response headers
curl -I https://flash-sale.example.com/api/health

# Online tools: securityheaders.com, Mozilla Observatory
# Target: grade A+ trên cả hai tool
```

Kỳ vọng kết quả:

| Header | Giá trị | Grade |
|---|---|---|
| Content-Security-Policy | custom directives | A |
| Strict-Transport-Security | max-age=31536000; includeSubDomains; preload | A |
| X-Content-Type-Options | nosniff | A |
| Referrer-Policy | strict-origin-when-cross-origin | A |
| Permissions-Policy | geolocation=(), ... | A |

---

## 16.2 CSRF Protection — Double-Submit Cookie

### 16.2.1 Tại sao cần CSRF khi đã có SameSite cookie?

`sameSite: 'strict'` (đã fix Phase 0) ngăn cross-site request, nhưng không bullet-proof:

| Kịch bản | SameSite bảo vệ? | Giải thích |
|---|---|---|
| Attacker từ domain khác hoàn toàn | Có | Cookie không gửi cross-site |
| Attacker từ subdomain (sub.flash-sale.com) | **Không** | SameSite coi subdomain là same-site |
| Browser cũ không hỗ trợ SameSite | **Không** | IE 11, Android WebView cũ |

**Kết luận:** SameSite là lớp phòng thủ tốt nhưng cần thêm CSRF token làm lớp thứ 2 (Defense in Depth).

### 16.2.2 So sánh pattern CSRF

| Pattern | Stateless? | SPA-friendly? | Chọn? |
|---|---|---|---|
| Synchronizer Token | Không (cần session) | Không | |
| **Double-Submit Cookie** | **Có** | **Có** | **Chọn** |
| Custom Header check | Có | Có | Yếu nếu CORS misconfigured |

### 16.2.3 Cách hoạt động

1. Server generate random token → set cookie `XSRF-TOKEN` (httpOnly: **false** — JS cần đọc)
2. Client đọc cookie, gửi qua header `X-XSRF-TOKEN`
3. Server compare cookie value === header value (timing-safe)
4. Attacker **không đọc được cookie cross-origin** (Same-Origin Policy) → không gửi được header đúng

### 16.2.4 Implementation

**File:** `backend/src/core/security/csrf.service.ts` — TẠO MỚI

```typescript
import { Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import * as crypto from 'crypto';

@Injectable()
export class CsrfService {
  private readonly COOKIE_NAME = 'XSRF-TOKEN';
  private readonly HEADER_NAME = 'x-xsrf-token';

  generateToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  setTokenCookie(res: Response, token: string): void {
    res.cookie(this.COOKIE_NAME, token, {
      httpOnly: false, // JS needs to read this cookie
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }

  /** Timing-safe comparison to prevent timing side-channel attacks */
  validate(req: Request): boolean {
    const cookieToken = req.cookies?.[this.COOKIE_NAME];
    const headerToken = req.headers[this.HEADER_NAME] as string | undefined;

    if (!cookieToken || !headerToken) return false;
    if (cookieToken.length !== headerToken.length) return false;

    try {
      return crypto.timingSafeEqual(
        Buffer.from(cookieToken, 'utf-8'),
        Buffer.from(headerToken, 'utf-8'),
      );
    } catch {
      return false;
    }
  }
}
```

**Tại sao `timingSafeEqual`?** Phép `===` return false ngay khi gặp byte sai đầu tiên — attacker đo thời gian response để đoán từng byte. `timingSafeEqual` luôn so toàn bộ → thời gian hằng số.

**File:** `backend/src/core/security/csrf.guard.ts` — TẠO MỚI

```typescript
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { CsrfService } from './csrf.service';
import { SKIP_CSRF_KEY } from './decorators/skip-csrf.decorator';

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly csrfService: CsrfService, private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    // Safe methods (RFC 7231) don't modify state
    if (/^(GET|HEAD|OPTIONS)$/.test(request.method)) return true;

    // @SkipCsrf decorator — webhooks, health checks
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    if (!this.csrfService.validate(request)) {
      throw new ForbiddenException('CSRF token không hợp lệ. Vui lòng refresh trang và thử lại.');
    }
    return true;
  }
}
```

**File:** `backend/src/core/security/decorators/skip-csrf.decorator.ts` — TẠO MỚI

```typescript
import { SetMetadata } from '@nestjs/common';
export const SKIP_CSRF_KEY = 'skipCsrf';
/** Skip CSRF for webhooks (POST from external services, no browser cookie) */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF_KEY, true);
```

**File:** `backend/src/core/security/csrf.module.ts` — TẠO MỚI

```typescript
import { Module, Global } from '@nestjs/common';
import { CsrfService } from './csrf.service';
import { CsrfGuard } from './csrf.guard';

@Global()
@Module({
  providers: [CsrfService, CsrfGuard],
  exports: [CsrfService, CsrfGuard],
})
export class CsrfModule {}
```

**Đăng ký:** `main.ts` thêm `app.useGlobalGuards(app.get(CsrfGuard))`. CSRF token endpoint thêm vào `auth.controller.ts`:

```typescript
@Get('csrf-token')
getCsrfToken(@Res({ passthrough: true }) res: Response) {
  const token = this.csrfService.generateToken();
  this.csrfService.setTokenCookie(res, token);
  return { message: 'CSRF token set' };
}
```

Webhooks phải @SkipCsrf vì request đến từ payment gateway, không có browser cookie:

```typescript
@Controller('webhooks')
@SkipCsrf()
export class WebhookController {
  @Post('payment')
  handlePayment(@Body() body: PaymentWebhookDto) {
    // Webhook có riêng signature verification, không cần CSRF
  }
}
```

### 16.2.5 Frontend Integration (Next.js)

```typescript
// 1. Gọi GET /auth/csrf-token khi app khởi tạo
await fetch('/api/auth/csrf-token', { credentials: 'include' });

// 2. Đọc cookie và thêm header cho mọi mutating request
function getCsrfToken(): string {
  const match = document.cookie.match(/XSRF-TOKEN=([^;]+)/);
  return match ? match[1] : '';
}

// 3. Axios global interceptor
axios.interceptors.request.use((config) => {
  if (['post', 'put', 'patch', 'delete'].includes(config.method!)) {
    config.headers['X-XSRF-TOKEN'] = getCsrfToken();
  }
  return config;
});
```

---

## 16.3 Input Sanitization — XSS Prevention

### 16.3.1 Tại sao sanitize khi SAVE, không khi display?

XSS payload lưu trong DB → leak qua API (mobile app, admin panel, third-party). Sanitize ở client = "dập lửa mỗi lần nhìn thấy". Sanitize ở server = "ngăn lửa bùng từ đầu".

### 16.3.2 HtmlSanitizerService

```bash
npm install sanitize-html && npm install -D @types/sanitize-html
```

**File:** `backend/src/core/security/html-sanitizer.service.ts` — TẠO MỚI

```typescript
import { Injectable } from '@nestjs/common';
import * as sanitizeHtml from 'sanitize-html';

@Injectable()
export class HtmlSanitizerService {
  /** Rich-text: cho phép formatting tags, block script/iframe/event handlers */
  sanitizeRichText(input: string): string {
    if (!input) return input;
    return sanitizeHtml(input, {
      allowedTags: ['p', 'br', 'b', 'i', 'em', 'strong', 'u', 'ul', 'ol', 'li',
                     'a', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code'],
      allowedAttributes: { a: ['href', 'title', 'target', 'rel'] },
      allowedSchemes: ['http', 'https', 'mailto'],
      transformTags: {
        a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
      },
      disallowedTagsMode: 'discard',
    });
  }

  /** Plain-text: strip ALL HTML tags */
  sanitizePlainText(input: string): string {
    if (!input) return input;
    return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} }).trim();
  }
}
```

### 16.3.3 DTO Decorators

**File:** `backend/src/core/security/decorators/sanitize-html.decorator.ts` — TẠO MỚI

```typescript
import { Transform } from 'class-transformer';
import * as sanitizeHtml from 'sanitize-html';

/** Decorator: sanitize rich-text HTML (cho description fields) */
export function SanitizeRichText(): PropertyDecorator {
  return Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    return sanitizeHtml(value, {
      allowedTags: ['p', 'br', 'b', 'i', 'em', 'strong', 'u', 'ul', 'ol', 'li',
                     'a', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code'],
      allowedAttributes: { a: ['href', 'title', 'target', 'rel'] },
      allowedSchemes: ['http', 'https', 'mailto'],
    });
  });
}

/** Decorator: strip ALL HTML (cho name, title fields) */
export function SanitizePlainText(): PropertyDecorator {
  return Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    return sanitizeHtml(value, { allowedTags: [], allowedAttributes: {} }).trim();
  });
}
```

### 16.3.4 Áp dụng vào DTOs

```typescript
// CreateProductDto
@SanitizePlainText()  name!: string;
@SanitizeRichText()   description?: string;

// UpdateShopDto
@SanitizePlainText()  name?: string;
@SanitizeRichText()   description?: string;

// CreateReviewDto
@SanitizePlainText()  comment!: string;  // Reviews là plain text
```

### 16.3.5 SQL Injection Audit

Prisma ORM dùng parameterized queries by default — safe. Chỉ cần audit `$queryRaw`:

```typescript
// ❌ SQL injection — string concatenation
await prisma.$queryRawUnsafe(`SELECT * FROM products WHERE name LIKE '%${input}%'`);

// ✅ Safe — tagged template literal (Prisma auto-parameterize)
await prisma.$queryRaw`SELECT * FROM products WHERE name LIKE ${'%' + input + '%'}`;
```

**Quy tắc:** KHÔNG BAO GIỜ dùng `$queryRawUnsafe` trừ khi input đã validate bằng whitelist.

**Audit command:** Tìm tất cả raw query trong codebase:

```bash
grep -rn '\$queryRaw\|queryRawUnsafe\|\$executeRaw\|executeRawUnsafe' backend/src/
# Mỗi kết quả kiểm tra: tagged template literal? hay string concatenation?
```

---

## 16.4 PII Handling — GDPR Compliance

### 16.4.0 Tại sao cần xử lý PII đặc biệt?

**PII (Personally Identifiable Information)** là dữ liệu có thể nhận dạng cá nhân: email, số điện thoại, địa chỉ, số thẻ.

| Yêu cầu pháp lý | Hệ quả vi phạm |
|---|---|
| Không lưu PII không cần thiết | Phạt tới 4% doanh thu toàn cầu (GDPR) |
| Xóa PII khi user yêu cầu ("Right to be Forgotten") | Kiện tụng + mất uy tín |
| Không lưu PII trong logs | Log bị leak = data breach notification bắt buộc |

### 16.4.1 PII Sanitizer cho Logging

Email, phone, card number **không được xuất hiện** trong log files. Winston format tự động mask:

**File:** `backend/src/core/security/pii-sanitizer.ts` — TẠO MỚI

```typescript
import { Format } from 'logform';
import { format } from 'winston';

const PII_FIELD_NAMES = new Set([
  'email', 'phone', 'phoneNumber', 'address', 'firstName', 'lastName',
  'fullName', 'cardNumber', 'cvv', 'bankAccount', 'identityNumber',
]);

const PII_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /[\w.+-]+@[\w.-]+\.\w{2,}/g, replacement: '***@***.***' },
  { regex: /\b0\d{9,10}\b/g, replacement: '***PHONE***' },
  { regex: /\+\d{1,3}\d{9,11}\b/g, replacement: '***PHONE***' },
  { regex: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{1,7}\b/g, replacement: '***CARD***' },
];

function maskPiiFields(obj: unknown, depth = 0): unknown {
  if (depth > 10) return obj;
  if (typeof obj === 'string') return maskPiiInString(obj);
  if (Array.isArray(obj)) return obj.map((item) => maskPiiFields(item, depth + 1));
  if (obj && typeof obj === 'object') {
    const record = obj as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      record[key] = PII_FIELD_NAMES.has(key) ? '***REDACTED***' : maskPiiFields(record[key], depth + 1);
    }
    return record;
  }
  return obj;
}

function maskPiiInString(text: string): string {
  let result = text;
  for (const { regex, replacement } of PII_PATTERNS) result = result.replace(regex, replacement);
  return result;
}

/** Winston format — insert BEFORE json() in transport pipeline */
export const piiSanitizer = format((info) => {
  if (typeof info.message === 'string') info.message = maskPiiInString(info.message);
  maskPiiFields(info);
  return info;
}) as () => Format;
```

Tích hợp: `format: format.combine(piiSanitizer(), format.timestamp(), format.json())`

### 16.4.2 User Account Anonymization — "Right to be Forgotten"

Khi user yêu cầu xóa tài khoản, ta phải cân bằng hai yêu cầu mâu thuẫn:
- **GDPR:** Xóa tất cả PII — user không thể nhận dạng được nữa
- **Luật kế toán:** Giữ financial records (orders, payments) 5-10 năm

**Giải pháp:** Anonymize PII (email → deleted-xxx@anonymous.invalid) nhưng giữ linkage userId → orders. Order history tồn tại nhưng không ai biết thuộc về ai.

**File:** `backend/src/modules/user/user.service.ts` — SỬA thêm method

```typescript
async anonymizeAccount(userId: string): Promise<void> {
  await this.prisma.$transaction(async (tx) => {
    // 1. Blank PII fields — keep userId for financial record linkage
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@anonymous.invalid`,
        phone: null, firstName: 'Deleted', lastName: 'User',
        avatarUrl: null, deleted: 1, deletedAt: new Date(),
      },
    });
    // 2. Invalidate ALL sessions (force logout)
    await tx.session.deleteMany({ where: { userId } });
    // 3. Delete shipping addresses (PII)
    await tx.shippingAddress.deleteMany({ where: { userId } });
    // 4. Audit (without PII)
    await tx.auditLog.create({
      data: {
        action: 'USER_ANONYMIZED', entityType: 'User', entityId: userId,
        performedBy: userId, metadata: { reason: 'user_requested_deletion' },
      },
    });
  });
}
```

### 16.4.3 AuditLog PII Denylist

**File:** `backend/src/modules/audit/audit.service.ts` — SỬA

```typescript
private readonly PII_DENYLIST = new Set([
  'email', 'phone', 'firstName', 'lastName', 'address', 'cardNumber', 'password', 'refreshToken',
]);

private sanitizeChangeDiff(diff: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(diff)) {
    sanitized[key] = this.PII_DENYLIST.has(key) ? '***REDACTED***' : value;
  }
  return sanitized;
}
```

### 16.4.4 IP Address — Hash thay vì lưu raw

```typescript
import * as crypto from 'crypto';

/** HMAC hash: correlate patterns without storing raw IP (GDPR compliant) */
function hashIp(ip: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(ip).digest('hex').substring(0, 16);
}

/** Truncate: 192.168.1.100 → 192.168.0.0 (geographic info, not individual) */
function truncateIp(ip: string): string {
  const parts = ip.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.0.0` : 'unknown';
}
```

---

## 16.5 IDOR Audit — Ownership Guard Mở Rộng

### 16.5.1 IDOR là gì và tại sao nguy hiểm?

**IDOR (Insecure Direct Object Reference):** User A thay UUID trong URL → access resource của User B.

```
# User A có order abc-123
GET /api/orders/abc-123 → 200 OK (đúng, order của mình)

# User A đổi UUID → xem order User B
GET /api/orders/xyz-789 → 200 OK (SAI! Thấy order người khác)
```

OWASP Top 10 A01:2021 — Broken Access Control. Hậu quả:
- Xem thông tin đơn hàng người khác (privacy violation — email, SĐT, địa chỉ)
- Hủy đơn hàng người khác (data integrity)
- Xóa review người khác (content manipulation)
- Download file riêng tư người khác (data breach)

### 16.5.2 Audit Checklist

| Endpoint | Guard hiện tại | Cần thêm | Nguy hiểm |
|---|---|---|---|
| `GET /orders/:id` | AuthGuard | **OrderOwnership** | Cao |
| `PATCH /orders/:id/cancel` | AuthGuard | **OrderOwnership** | Cao |
| `DELETE /cart/items/:id` | AuthGuard | **CartItemOwnership** | Trung bình |
| `DELETE /reviews/:id` | AuthGuard | **ReviewOwnership** | Trung bình |
| `PATCH /reviews/:id` | AuthGuard | **ReviewOwnership** | Trung bình |
| `GET /files/:id` | AuthGuard | **FileOwnership** | Cao |
| `DELETE /shipping-addresses/:id` | AuthGuard | **AddressOwnership** | Trung bình |
| `PATCH /products/:id` | @CheckOwnership('product') | OK — đã có | — |
| `PATCH /shops/:id` | @CheckOwnership('shop') | OK — đã có | — |

### 16.5.3 OrderOwnershipStrategy

**File:** `backend/src/modules/authz/strategies/ownership/order-ownership.strategy.ts` — TẠO MỚI

```typescript
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { OwnershipStrategy } from '../ownership-strategy.interface';

@Injectable()
export class OrderOwnershipStrategy implements OwnershipStrategy {
  constructor(private readonly prisma: PrismaService) {}

  /** Buyer owns order. Seller of the shop also has access (to fulfill/manage). */
  async checkOwnership(orderId: string, userId: string): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true, shop: { select: { ownerId: true } } },
    });
    if (!order) return false;
    return order.userId === userId || order.shop?.ownerId === userId;
  }
}
```

### 16.5.4 CartItemOwnershipStrategy

**File:** `backend/src/modules/authz/strategies/ownership/cart-item-ownership.strategy.ts` — TẠO MỚI

```typescript
@Injectable()
export class CartItemOwnershipStrategy implements OwnershipStrategy {
  constructor(private readonly prisma: PrismaService) {}

  async checkOwnership(cartItemId: string, userId: string): Promise<boolean> {
    const item = await this.prisma.cartItem.findUnique({
      where: { id: cartItemId },
      select: { cart: { select: { userId: true } } },
    });
    if (!item) return false;
    return item.cart.userId === userId;
  }
}
```

### 16.5.5 ReviewOwnershipStrategy

**File:** `backend/src/modules/authz/strategies/ownership/review-ownership.strategy.ts` — TẠO MỚI

```typescript
@Injectable()
export class ReviewOwnershipStrategy implements OwnershipStrategy {
  constructor(private readonly prisma: PrismaService) {}

  async checkOwnership(reviewId: string, userId: string): Promise<boolean> {
    const review = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { userId: true },
    });
    if (!review) return false;
    return review.userId === userId;
  }
}
```

### 16.5.6 FileOwnershipStrategy

**File:** `backend/src/modules/authz/strategies/ownership/file-ownership.strategy.ts` — TẠO MỚI

```typescript
@Injectable()
export class FileOwnershipStrategy implements OwnershipStrategy {
  constructor(private readonly prisma: PrismaService) {}

  async checkOwnership(fileId: string, userId: string): Promise<boolean> {
    const file = await this.prisma.fileReference.findUnique({
      where: { id: fileId },
      select: { uploadedBy: true },
    });
    if (!file) return false;
    return file.uploadedBy === userId;
  }
}
```

### 16.5.7 Đăng ký và áp dụng

**File:** `backend/src/modules/authz/authz.module.ts` — SỬA

```typescript
{ provide: 'OWNERSHIP_STRATEGY_order', useClass: OrderOwnershipStrategy },
{ provide: 'OWNERSHIP_STRATEGY_cartItem', useClass: CartItemOwnershipStrategy },
{ provide: 'OWNERSHIP_STRATEGY_review', useClass: ReviewOwnershipStrategy },
{ provide: 'OWNERSHIP_STRATEGY_file', useClass: FileOwnershipStrategy },
```

Áp dụng `@CheckOwnership` vào controllers:

**File:** `backend/src/modules/order/order.controller.ts` — SỬA

```typescript
@Controller('orders')
@UseGuards(AuthGuard)
export class OrderController {
  @Get(':id')
  @CheckOwnership('order')    // Buyer hoặc seller của shop
  findOne(@Param('id') id: string) {
    return this.orderService.findOne(id);
  }

  @Patch(':id/cancel')
  @CheckOwnership('order')    // Chỉ buyer hủy được
  cancel(@Param('id') id: string) {
    return this.orderService.cancel(id);
  }
}
```

**File:** `backend/src/modules/product-review/review.controller.ts` — SỬA

```typescript
@Patch(':id')
@CheckOwnership('review')    // Chỉ tác giả sửa/xóa
update(@Param('id') id: string, @Body() dto: UpdateReviewDto) { ... }

@Delete(':id')
@CheckOwnership('review')
remove(@Param('id') id: string) { ... }
```

Tương tự cho cart items và files — tất cả endpoint có `:id` param đều phải có ownership check hoặc role-based check.

---

## 16.6 SAST trong CI/CD

### 16.6.1 Tại sao cần tự động hóa?

Manual code review **không scale**. Developer có thể vô tình commit `.env` chứa DB password, import package có known CVE, hoặc viết pattern dính SQL injection mà reviewer bỏ sót. SAST chạy **mỗi lần push/PR** → phát hiện sớm, fix rẻ.

### 16.6.2 Bốn tầng scanning

| Tầng | Tool | Phát hiện | Khi nào |
|---|---|---|---|
| Dependency audit | `npm audit` | Known CVE trong node_modules | Mỗi PR |
| Secret scanning | `gitleaks` | API keys, passwords commit vào git | Mỗi push |
| SCA | `snyk` | Deep dependency + license compliance | Mỗi PR |
| SAST | `semgrep` | Code patterns nguy hiểm (SQLi, path traversal) | Mỗi PR |

### 16.6.3 GitHub Actions Workflow

**File:** `.github/workflows/security.yml` — TẠO MỚI

```yaml
name: Security Scan
on:
  pull_request:
    branches: [master, main, develop]
  push:
    branches: [master, main]
  schedule:
    - cron: '0 6 * * 1'  # Weekly Monday 6 AM UTC

concurrency:
  group: security-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read
  security-events: write

jobs:
  dependency-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci --ignore-scripts
        working-directory: backend
      - run: npm audit --production --audit-level=high
        working-directory: backend

  secret-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: gitleaks/gitleaks-action@v2
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITLEAKS_CONFIG: .gitleaks.toml

  snyk-scan:
    runs-on: ubuntu-latest
    if: ${{ secrets.SNYK_TOKEN != '' }}
    steps:
      - uses: actions/checkout@v4
      - uses: snyk/actions/node@master
        with:
          args: --severity-threshold=high --file=backend/package.json
        env:
          SNYK_TOKEN: ${{ secrets.SNYK_TOKEN }}

  semgrep:
    runs-on: ubuntu-latest
    container: { image: semgrep/semgrep }
    steps:
      - uses: actions/checkout@v4
      - run: |
          semgrep ci \
            --config=auto --config=p/typescript --config=p/nodejs \
            --config=p/owasp-top-ten --sarif --output=semgrep.sarif \
            --exclude='node_modules' --exclude='dist' --exclude='*.spec.ts'
        env:
          SEMGREP_APP_TOKEN: ${{ secrets.SEMGREP_APP_TOKEN }}
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with: { sarif_file: semgrep.sarif }
```

### 16.6.4 Gitleaks Config

**File:** `.gitleaks.toml` — TẠO MỚI

```toml
title = "Flash Sale Gitleaks Config"
[extend]
useDefault = true
[allowlist]
  paths = ['''\.spec\.ts$''', '''package-lock\.json$''', '''\.md$''', '''prisma/generated/.*''']
```

### 16.6.5 Pre-commit Hook (Local)

Ngoài CI, developer nên có local check trước khi commit:

**File:** `.husky/pre-commit` — SỬA thêm

```bash
#!/usr/bin/env sh
. "$(dirname -- "$0")/_/husky.sh"
npx lint-staged
npx gitleaks protect --staged --verbose  # Check secrets in staged files
```

---

## 16.7 Additional Hardening

### 16.7.1 File Download — Force attachment

User upload HTML/SVG chứa JavaScript → nếu serve inline → Stored XSS. Force download:

```typescript
res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.originalName)}"`);
res.setHeader('Content-Type', file.mimeType);
```

### 16.7.2 File Upload — MIME validation bằng magic bytes

Không trust Content-Type header (user-controlled). Đọc magic bytes:

```bash
npm install file-type
```

```typescript
import { fileTypeFromBuffer } from 'file-type';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);

async function validateFile(buffer: Buffer): Promise<void> {
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_MIME.has(detected.mime)) {
    throw new BadRequestException('Loại file không được hỗ trợ');
  }
}
```

Magic bytes: JPEG=`FF D8 FF`, PNG=`89 50 4E 47`, EXE=`4D 5A`. File `.exe` renamed `.jpg` → detected `application/x-msdownload` → reject.

### 16.7.3 Tắt ETag và Error Message Hardening

```typescript
// Tắt ETag fingerprinting cho API
app.set('etag', false);
```

Error response: 4xx trả message gốc, 5xx **luôn** trả generic "Đã xảy ra lỗi server" — không bao giờ trả stack trace, framework info, file path.

### 16.7.4 Rate Limiting Enhancement

Phase 8 đã có rate limiting cơ bản. Bổ sung rate limit chặt hơn cho endpoint nhạy cảm:

```typescript
@Throttle({ short: { ttl: 60000, limit: 5 } })   // 5 req/min
@Post('auth/login')
login() { /* ... */ }

@Throttle({ short: { ttl: 60000, limit: 3 } })   // 3 req/min
@Post('auth/forgot-password')
forgotPassword() { /* ... */ }

@Throttle({ short: { ttl: 3600000, limit: 10 } }) // 10 req/hour
@Post('auth/register')
register() { /* ... */ }
```

Lý do: login endpoint bị brute-force nhiều nhất, forgot-password bị abuse gửi email spam, register bị bot tạo fake account.

### 16.7.5 JWT RS256 (Deferred)

Hiện tại HS256 đủ cho monolith (1 process giữ secret). RS256 (asymmetric) chỉ cần khi tách microservice — service verify token chỉ cần public key, không giữ private key. **Defer sang Phase 18.**

---

## Danh sách file & Thứ tự triển khai

| # | File | Hành động | Section |
|---|---|---|---|
| 1 | `backend/src/core/security/csrf.module.ts` | TẠO MỚI | 16.2 |
| 2 | `backend/src/core/security/csrf.service.ts` | TẠO MỚI | 16.2 |
| 3 | `backend/src/core/security/csrf.guard.ts` | TẠO MỚI | 16.2 |
| 4 | `backend/src/core/security/decorators/skip-csrf.decorator.ts` | TẠO MỚI | 16.2 |
| 5 | `backend/src/core/security/html-sanitizer.service.ts` | TẠO MỚI | 16.3 |
| 6 | `backend/src/core/security/decorators/sanitize-html.decorator.ts` | TẠO MỚI | 16.3 |
| 7 | `backend/src/core/security/pii-sanitizer.ts` | TẠO MỚI | 16.4 |
| 8 | `backend/src/modules/authz/strategies/ownership/order-ownership.strategy.ts` | TẠO MỚI | 16.5 |
| 9 | `backend/src/modules/authz/strategies/ownership/cart-item-ownership.strategy.ts` | TẠO MỚI | 16.5 |
| 10 | `backend/src/modules/authz/strategies/ownership/review-ownership.strategy.ts` | TẠO MỚI | 16.5 |
| 11 | `backend/src/modules/authz/strategies/ownership/file-ownership.strategy.ts` | TẠO MỚI | 16.5 |
| 12 | `.github/workflows/security.yml` | TẠO MỚI | 16.6 |
| 13 | `.gitleaks.toml` | TẠO MỚI | 16.6 |
| 14 | `nginx/security-headers.conf` | TẠO MỚI | 16.1 |
| 15 | `backend/src/main.ts` | SỬA | 16.1, 16.2, 16.7 |
| 16 | `backend/src/core/logger/winston.config.ts` | SỬA | 16.4 |
| 17 | `backend/src/modules/auth/auth.controller.ts` | SỬA | 16.2 |
| 18 | `backend/src/modules/authz/authz.module.ts` | SỬA | 16.5 |
| 19 | `backend/src/modules/product/dto/create-product.dto.ts` | SỬA | 16.3 |
| 20 | `backend/src/modules/shop/dto/update-shop.dto.ts` | SỬA | 16.3 |
| 21 | `backend/src/modules/product-review/dto/create-review.dto.ts` | SỬA | 16.3 |
| 22 | `backend/src/modules/order/order.controller.ts` | SỬA | 16.5 |
| 23 | `backend/src/modules/product-review/review.controller.ts` | SỬA | 16.5 |
| 24 | `backend/src/modules/file/file.controller.ts` | SỬA | 16.7 |
| 25 | `backend/src/modules/audit/audit.service.ts` | SỬA | 16.4 |
| 26 | `backend/src/modules/user/user.service.ts` | SỬA | 16.4 |
| 27 | `backend/src/common/filters/all-exceptions.filter.ts` | SỬA | 16.7 |
| 28 | `backend/src/app.module.ts` | SỬA | 16.2 |

### NPM Dependencies

```bash
npm install sanitize-html file-type
npm install -D @types/sanitize-html
```

### Thứ tự triển khai (6 bước)

| Bước | Nội dung | Thời gian |
|---|---|---|
| 1 | Security Headers — Helmet config + Nginx | 30 phút |
| 2 | CSRF Protection — Module + Guard + Endpoint | 1-2 giờ |
| 3 | Input Sanitization — Service + Decorators + DTOs | 1 giờ |
| 4 | PII Handling — Sanitizer + Anonymize + Audit | 1-2 giờ |
| 5 | IDOR Audit — 4 Ownership strategies + Controllers | 1-2 giờ |
| 6 | SAST CI + File hardening + Error hardening | 1-2 giờ |
| **Tổng** | | **6-10 giờ** |

---

## Pitfalls & Gotchas

### 1. Sanitize ở display thay vì save

XSS payload **vẫn lưu DB** → leak qua mobile API, admin panel. Phải sanitize khi save (DTO layer).

### 2. PII trong log messages

`logger.info(\`User ${email} đăng ký\`)` → GDPR violation. Dùng `logger.info('Đăng ký', { userId })` — PII sanitizer mask auto.

### 3. Quên @CheckOwnership endpoint mới

Developer tạo `GET /orders/:id/invoice` quên ownership → IDOR. **Quy tắc:** mọi endpoint có `:id` param phải có `@CheckOwnership` hoặc `@Roles(ADMIN)`.

### 4. Trust user-provided MIME type

User set `Content-Type: image/jpeg` cho file `.exe` → lọt qua. Phải đọc magic bytes bằng `file-type`.

### 5. CSRF token shared across users

Không dùng global token. Double-submit cookie: mỗi client có cookie riêng do browser isolate theo origin.

### 6. timingSafeEqual với chuỗi khác length

`timingSafeEqual` throw nếu buffer khác length. Phải check `length` trước, return false nếu khác.

### 7. Anonymize user quên invalidate sessions

Token vẫn valid → user/attacker vẫn access. Phải xóa tất cả sessions + invalidate cached tokens trong cùng transaction.

### 8. CSP quá strict block CDN

`img-src 'self'` → product images từ MinIO CDN bị block. Phải whitelist CDN domain.

---

## Interview HOT Questions

### Q1: CSRF và XSS khác nhau thế nào?

- **CSRF:** Attacker trigger action thay user (không đọc data). Khai thác browser tự gửi cookie. Phòng: CSRF token, SameSite.
- **XSS:** Attacker inject JavaScript → đọc data + trigger action. Khai thác trust cùng origin. Phòng: sanitization, CSP, encoding.

CSRF = "làm thay", XSS = "chiếm quyền".

### Q2: Double-submit cookie hoạt động ra sao?

Server set cookie `XSRF-TOKEN` (JS-readable). Client đọc cookie, gửi qua header `X-XSRF-TOKEN`. Server compare. An toàn vì Same-Origin Policy ngăn cross-origin JS đọc cookie → attacker không gửi được header đúng.

### Q3: Tại sao sanitize HTML server-side?

(1) Multiple consumers (web, mobile, admin) — sanitize client chỉ bảo vệ web. (2) Attacker gọi API trực tiếp bypass client. (3) Stored XSS trong DB leak qua mọi kênh. (4) Single point of enforcement dễ audit.

### Q4: IDOR audit checklist?

1. Liệt kê endpoint có path param (`:id`)
2. Xác định resource owner
3. Kiểm tra auth guard + ownership check
4. Test cross-user access
5. Kiểm tra indirect access (A link B → access A expose B?)

### Q5: Timing attack và timingSafeEqual?

`===` return false ở byte sai đầu tiên → thời gian tỉ lệ vị trí sai → attacker đoán từng byte. `timingSafeEqual` so **toàn bộ** → thời gian hằng số → không leak info.

### Q6: npm audit vs Snyk?

| Tiêu chí | npm audit | Snyk |
|---|---|---|
| Database | GitHub Advisory DB | Snyk Vulnerability DB (riêng, lớn hơn) |
| Transitive deps | Có | Có + **chỉ ra exploit path** |
| Fix suggestion | `npm audit fix` (auto) | `snyk fix` (auto + tạo PR) |
| False positive | Cao | Thấp (curated) |
| License check | Không | Có |
| Giá | Miễn phí | Miễn phí 200 tests/tháng |

**Dùng cả hai:** npm audit mỗi PR (miễn phí, nhanh). Snyk weekly (sâu hơn, license check).

### Q7: Content-Security-Policy directive nào quan trọng nhất?

`default-src 'self'` — đây là fallback cho mọi directive không được khai báo riêng. Nếu chỉ set 1 directive duy nhất, chọn cái này.

Sau đó theo mức quan trọng:
- `script-src` — quan trọng nhất cho XSS prevention (block inline/external scripts)
- `frame-ancestors` — quan trọng nhất cho clickjacking prevention
- `connect-src` — whitelisting API/WebSocket endpoints
- `object-src 'none'` — block plugin-based attacks (Flash, Java)

### Q8: Tại sao không dùng `$queryRawUnsafe` trong Prisma?

`$queryRawUnsafe` nhận chuỗi SQL thuần — Prisma **không** parameterize. Nếu ghép user input vào chuỗi → SQL injection. `$queryRaw` dùng tagged template literal → Prisma tự tạo parameterized query ($1, $2...) → an toàn.

```typescript
// ❌ $queryRawUnsafe + string concat = SQL injection
await prisma.$queryRawUnsafe(`SELECT * FROM users WHERE email = '${input}'`);
// input = "'; DROP TABLE users; --" → mất data!

// ✅ $queryRaw + tagged template = safe
await prisma.$queryRaw`SELECT * FROM users WHERE email = ${input}`;
// Prisma tự escape: SELECT * FROM users WHERE email = $1 (parameterized)
```

### Q9: Khi nào nên dùng `SameSite: Strict` vs `Lax` vs `None`?

| Giá trị | Cookie gửi khi | Use case |
|---|---|---|
| `Strict` | Chỉ same-site navigation | Auth cookies (refresh token) — **chọn cho Flash Sale** |
| `Lax` | Same-site + top-level navigation GET | Cookie cần hoạt động khi click link từ email |
| `None` | Mọi request (cần `Secure`) | Third-party embed, OAuth redirect |

Flash Sale dùng `Strict` cho refresh_token vì SPA gọi API bằng JS fetch (same-origin), không cần cross-site navigation.

### Q10: Tại sao cần hash IP thay vì lưu raw?

GDPR coi IP là PII. Lưu raw IP = lưu PII = cần consent + right to deletion. Hash IP (HMAC-SHA256) cho phép:
- **Correlate:** cùng IP → cùng hash → phát hiện brute-force pattern
- **Không reverse:** không thể tìm lại IP từ hash → GDPR compliant
- **Deterministic:** cùng input luôn cho cùng output → consistent trong audit log
