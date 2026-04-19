# Tổng hợp Code Review — Phase 0–5

> Ngày review: 2026-04-10  
> Reviewer: Claude Sonnet 4.6  
> Phạm vi: Phase 0 (Infrastructure) · Phase 1 (Auth) · Phase 2 (RBAC/Authz) · Phase 3 (Seller Application) · Phase 4 (Product Catalog) · Phase 5 (Media Upload)

---

## Mục lục

- [Tóm tắt](#tóm-tắt)
- [CRITICAL — Phải sửa trước khi merge](#critical--phải-sửa-trước-khi-merge)
- [HIGH — Phải sửa trong sprint này](#high--phải-sửa-trong-sprint-này)
- [MEDIUM — Lên kế hoạch sửa](#medium--lên-kế-hoạch-sửa)
- [Điểm tốt cần giữ](#điểm-tốt-cần-giữ)

---

## Tóm tắt

| Mức độ | Số lượng |
|--------|----------|
| 🔴 CRITICAL | 8 |
| 🟠 HIGH | 15 |
| 🟡 MEDIUM | 9 |
| **Tổng** | **32** |

---

## CRITICAL — Phải sửa trước khi merge

### C-01 · AsyncLocalStorage context bị mất trong fire-and-forget

**File:** `src/modules/audit/audit.service.ts`  
**Vấn đề:** `logAction()` dùng `setImmediate()` hoặc `Promise` không được awaited. Khi event loop chuyển sang micro/macro task mới, AsyncLocalStorage store đã bị clear — `correlationId`, `ip`, `userAgent` đều trả về `'unknown'`.

```ts
// ❌ SAI — context bị mất sau khi ra khỏi request scope
async logAction(dto: CreateAuditLogDto) {
  setImmediate(async () => {
    const ctx = this.requestContext.get(); // undefined ở đây!
    await this.auditRepo.save({ ...dto, ip: ctx?.ip ?? 'unknown' });
  });
}
```

**Fix:**
```ts
// ✅ Capture context TRƯỚC khi vào async boundary
async logAction(dto: CreateAuditLogDto) {
  const ctx = this.requestContext.get(); // capture ngay lập tức
  setImmediate(async () => {
    await this.auditRepo.save({
      ...dto,
      ip: ctx?.ip ?? 'unknown',
      correlationId: ctx?.correlationId ?? 'unknown',
    });
  });
}
```

---

### C-02 · `console.error` trong ExceptionFilter thay vì Winston

**File:** `src/common/filters/http-exception.filter.ts`  
**Vấn đề:** Dùng `console.error()` trực tiếp — log không đi qua Winston, không có correlationId, không có structured JSON, không được ship lên log aggregator (ELK/Loki).

```ts
// ❌ SAI
catch(exception: HttpException, host: ArgumentsHost) {
  console.error('Exception caught:', exception); // bypass Winston
}
```

**Fix:**
```ts
// ✅ Inject và dùng Winston Logger
constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

catch(exception: HttpException, host: ArgumentsHost) {
  this.logger.warn('HttpException caught', {
    status: exception.getStatus(),
    message: exception.message,
    correlationId: this.requestContext.get()?.correlationId,
  });
}
```

---

### C-03 · Sai Winston API trong LoggingInterceptor

**File:** `src/common/interceptors/logging.interceptor.ts`  
**Vấn đề:** Gọi `this.logger.log('info', message, meta)` — đây là API của `console.log`, không phải Winston. Winston dùng `this.logger.info(message, meta)`. Kết quả: log bị drop hoặc format sai.

```ts
// ❌ SAI — winston-transport không nhận dạng được
this.logger.log('info', `Incoming request ${method} ${url}`, { correlationId });

// ✅ ĐÚNG
this.logger.info(`Incoming request ${method} ${url}`, { correlationId });
this.logger.warn(`Slow request detected`, { duration, threshold });
this.logger.error(`Request failed`, { error, correlationId });
```

---

### C-04 · Race condition trong Refresh Token Rotation

**File:** `src/modules/auth/auth.service.ts:121–147`  
**Vấn đề:** Luồng refresh token: (1) verify RT → (2) delete old RT → (3) issue new RT. Bước 1 và 2 không atomic. Nếu 2 request đồng thời gọi refresh với cùng RT, cả 2 đều pass bước verify, rồi cùng issue 2 token mới — RT cũ bị dùng 2 lần.

```ts
// ❌ SAI — không atomic
const payload = await this.jwtService.verifyAsync(refreshToken);
await this.sessionRepo.delete({ token: refreshToken }); // race here
return this.issueTokens(payload.sub);
```

**Fix:** Dùng `UPDATE ... WHERE token = $1 AND used = false RETURNING *` — atomic compare-and-swap trong 1 query.

```ts
// ✅ Atomic CAS với single UPDATE
const session = await this.dataSource.query(
  `UPDATE sessions SET used = true, used_at = NOW()
   WHERE refresh_token = $1 AND used = false AND expires_at > NOW()
   RETURNING *`,
  [refreshToken]
);
if (!session.length) throw new UnauthorizedException('Token đã được dùng hoặc hết hạn');
return this.issueTokens(session[0].user_id);
```

---

### C-05 · Cookie `secure: false` hardcoded

**File:** `src/modules/auth/auth.controller.ts:20` (và các response set-cookie khác)  
**Vấn đề:** `secure: false` hardcoded — cookie sẽ được gửi qua HTTP plain-text kể cả trên production. Attacker có thể intercept token qua Man-in-the-Middle.

```ts
// ❌ SAI
res.cookie('refresh_token', token, { httpOnly: true, secure: false });

// ✅ ĐÚNG
res.cookie('refresh_token', token, {
  httpOnly: true,
  secure: this.configService.get('NODE_ENV') === 'production',
  sameSite: 'strict',
  path: '/auth/refresh',
});
```

---

### C-06 · Race condition trong Seller Application Approval

**File:** `src/modules/seller-application/seller-application.service.ts:47–83`  
**Vấn đề:** Kiểm tra `status === PENDING` xảy ra ngoài transaction. Hai admin đồng thời approve cùng 1 đơn → cả 2 đều thấy PENDING → cả 2 đều tạo Shop record → duplicate shop.

```ts
// ❌ SAI — check ngoài transaction
const app = await this.repo.findOne(id);
if (app.status !== ApplicationStatus.PENDING) throw new BadRequestException();
// ... context switch có thể xảy ra ở đây ...
await this.dataSource.transaction(async (em) => {
  await em.save(Application, { ...app, status: APPROVED });
  await em.save(Shop, { sellerId: app.userId }); // duplicate!
});
```

**Fix:** Dùng pessimistic lock trong transaction.

```ts
// ✅ Pessimistic lock — SELECT ... FOR UPDATE
await this.dataSource.transaction(async (em) => {
  const app = await em.findOne(Application, {
    where: { id },
    lock: { mode: 'pessimistic_write' },
  });
  if (app.status !== ApplicationStatus.PENDING) throw new ConflictException();
  await em.save(Application, { ...app, status: APPROVED });
  await em.save(Shop, { sellerId: app.userId });
});
```

---

### C-07 · `restore()` không restore SKUs

**File:** `src/modules/product/product.repository.ts:124`  
**Vấn đề:** Soft-delete cascade xóa cả SKUs, nhưng `restore()` chỉ restore Product — SKUs vẫn bị soft-deleted. Product được restore nhưng không có SKU nào → không thể bán.

```ts
// ❌ SAI — chỉ restore product
async restoreProduct(id: string) {
  await this.repo.restore(id); // SKUs vẫn deleted!
}

// ✅ ĐÚNG — restore cả SKUs trong transaction
async restoreProduct(id: string) {
  await this.dataSource.transaction(async (em) => {
    await em.restore(Product, id);
    await em.createQueryBuilder()
      .restore()
      .from(ProductSku)
      .where('product_id = :id', { id })
      .execute();
  });
}
```

---

### C-08 · Không validate SKU attributes khi `addSku()`

**File:** `src/modules/product/product.service.ts:106`  
**Vấn đề:** Khi thêm SKU sau khi tạo product, không kiểm tra attributes có match với `product.attributeSchema` không. Có thể tạo SKU với attribute tùy ý → data inconsistency.

```ts
// ❌ SAI — không validate
async addSku(productId: string, dto: CreateSkuDto) {
  const sku = this.skuRepo.create({ ...dto, productId });
  return this.skuRepo.save(sku); // attributes chưa được validate!
}

// ✅ ĐÚNG — validate trước khi save
async addSku(productId: string, dto: CreateSkuDto) {
  const product = await this.productRepo.findOne(productId);
  this.validateSkuAttributes(dto.attributes, product.attributeSchema);
  const sku = this.skuRepo.create({ ...dto, productId });
  return this.skuRepo.save(sku);
}

private validateSkuAttributes(attrs: Record<string, string>, schema: AttributeSchema[]) {
  for (const def of schema) {
    if (def.required && !attrs[def.key]) {
      throw new BadRequestException(`Thiếu attribute bắt buộc: ${def.key}`);
    }
    if (def.values && !def.values.includes(attrs[def.key])) {
      throw new BadRequestException(`Giá trị không hợp lệ cho ${def.key}`);
    }
  }
}
```

---

## HIGH — Phải sửa trong sprint này

### H-01 · RateLimitGuard hardcoded key `rate:global`

**File:** `src/common/guards/rate-limit.guard.ts`  
**Vấn đề:** Key Redis dùng `rate:global` — tất cả users dùng chung 1 counter. Attacker gửi 100 request để làm exhausted rate limit của toàn bộ app.

**Fix:** Key phải per-user: `rate:${userId || ip}:${endpoint}`.

---

### H-02 · Fixed-window rate limiting (không phải sliding window)

**File:** `src/common/guards/rate-limit.guard.ts`  
**Vấn đề:** Fixed-window: reset cứng mỗi 60s — attacker có thể gửi 200 request trong 2 giây (100 cuối window 1 + 100 đầu window 2). Dùng sliding window với `ZADD`/`ZREMRANGEBYSCORE` thay vì `INCR`/`EXPIRE`.

---

### H-03 · JWT ký bằng HS256 với weak secret

**File:** `src/modules/auth/auth.module.ts`  
**Vấn đề:** HS256 là symmetric — nếu microservice nào đó bị compromise, attacker có thể forge token. Nên dùng RS256 (asymmetric): service chỉ cần public key để verify, private key chỉ Auth Service giữ.

---

### H-04 · Thiếu CSRF protection

**File:** `src/main.ts`  
**Vấn đề:** API dùng cookie-based auth nhưng không có CSRF protection. Attacker có thể dùng CSRF attack để thực hiện hành động thay user.

**Fix:** Thêm `csurf` middleware hoặc double-submit cookie pattern. Với API thuần (SPA + cookie), dùng `SameSite: Strict` kết hợp custom header check (`X-Requested-With`).

---

### H-05 · Brute-force check có thể bị timing attack

**File:** `src/modules/auth/auth.service.ts` (login)  
**Vấn đề:** Kiểm tra brute-force TRƯỚC khi hash password — nếu brute-force check fail nhanh hơn success path, attacker biết account có bị blocked hay không qua response time.

**Fix:** Luôn chạy `bcrypt.compare()` dù brute-force check fail (để constant-time), sau đó throw error.

---

### H-06 · Thiếu audit log cho login/logout/token-refresh

**File:** `src/modules/auth/auth.service.ts`  
**Vấn đề:** Không có audit log cho các sự kiện auth quan trọng: login thành công, login thất bại, logout, token refresh, password change. Mất traceability khi có incident.

---

### H-07 · Thiếu `OrderOwnershipStrategy` và `ShopOwnershipStrategy`

**File:** `src/modules/authz/ownership/` (thiếu files)  
**Vấn đề:** Phase 2 implement `OwnershipGuard` với Strategy Pattern nhưng chỉ có `ProductOwnershipStrategy`. Order và Shop không có strategy — buyer có thể access order của người khác nếu biết UUID.

---

### H-08 · Seller Application: approve không check trạng thái REJECTED

**File:** `src/modules/seller-application/seller-application.service.ts`  
**Vấn đề:** Chỉ check `status !== PENDING` → bỏ qua trường hợp đã REJECTED. Logic nên dùng state machine rõ ràng: chỉ PENDING → APPROVED, không cho phép REJECTED → APPROVED.

---

### H-09 · `rejectApplication()` thiếu transaction và audit state sai

**File:** `src/modules/seller-application/seller-application.service.ts`  
**Vấn đề:**
1. Không wrap trong transaction — nếu update status thành công nhưng save audit fail → inconsistent state
2. Audit log ghi `state: 'APPROVED'` thay vì `'REJECTED'` (copy-paste bug)

---

### H-10 · Không có garbage collection cho presigned URL uploads

**File:** `src/modules/media/media.service.ts`  
**Vấn đề:** User request presigned URL nhưng không upload — file record tồn tại mãi với status `PENDING`. S3 không tự cleanup. Cần scheduled job xóa records PENDING quá 24h và gọi `S3.deleteObject`.

---

### H-11 · Price DTO dùng `number` thay vì `Decimal` / string

**File:** `src/modules/product/dto/create-sku.dto.ts`  
**Vấn đề:** `price: number` — JavaScript `number` là float64, gây mất precision với số tiền lớn (VD: 9999999.99 thành 10000000). Phải dùng `string` ở DTO và convert sang integer cents khi persist.

```ts
// ❌ SAI
@IsNumber()
price: number; // float64 — mất precision!

// ✅ ĐÚNG
@IsString()
@Matches(/^\d+(\.\d{1,2})?$/)
price: string; // "99999.99" → lưu DB là 9999999 cents
```

---

### H-12 · Presigned URL dedup có race condition

**File:** `src/modules/media/media.service.ts`  
**Vấn đề:** Kiểm tra `fileHash` tồn tại → nếu 2 user upload cùng file đồng thời, cả 2 đều thấy hash chưa tồn tại → cả 2 đều upload → 2 records cho cùng 1 file.

**Fix:** Dùng `INSERT ... ON CONFLICT (hash) DO NOTHING RETURNING *` — atomic upsert.

---

### H-13 · Thiếu Global JwtAuthGuard

**File:** `src/app.module.ts` hoặc `src/main.ts`  
**Vấn đề:** JwtAuthGuard không được apply globally — dev có thể quên apply guard trên controller mới, vô tình expose endpoint không auth.

**Fix:**
```ts
// app.module.ts
providers: [
  { provide: APP_GUARD, useClass: JwtAuthGuard },
  { provide: APP_GUARD, useClass: PermissionsGuard },
]
// Dùng @Public() decorator để opt-out cho public endpoints
```

---

### H-14 · Thiếu Helmet.js

**File:** `src/main.ts`  
**Vấn đề:** Không có `helmet()` middleware — thiếu các security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`, `Content-Security-Policy`.

```ts
// main.ts
import helmet from 'helmet';
app.use(helmet());
```

---

### H-15 · Thiếu `app.set('trust proxy', 1)`

**File:** `src/main.ts`  
**Vấn đề:** App chạy sau reverse proxy (Nginx/ALB) nhưng không trust proxy header. `req.ip` trả về IP của proxy thay vì IP thật của client — rate limiting và audit log ghi sai IP.

```ts
// main.ts
app.getHttpAdapter().getInstance().set('trust proxy', 1);
// Hoặc với NestJS:
const httpAdapter = app.getHttpAdapter();
httpAdapter.getInstance().set('trust proxy', 1);
```

---

## MEDIUM — Lên kế hoạch sửa

### M-01 · `ConfigModule` không validate schema đầy đủ

**File:** `src/config/`  
Thiếu Joi/Zod validation cho các env vars quan trọng như `JWT_SECRET`, `DATABASE_URL`, `REDIS_URL`. App khởi động mà không có env vars này sẽ fail ở runtime thay vì startup.

---

### M-02 · Thiếu database health check trong startup

**File:** `src/main.ts`  
Không có health check cho PostgreSQL và Redis khi app khởi động. Container health check (`/health`) chưa check connection pool.

---

### M-03 · Correlation ID không được forward sang downstream calls

**File:** `src/common/interceptors/logging.interceptor.ts`  
Khi gọi external service (future microservices), `x-correlation-id` header không được forward — mất traceability qua service boundaries.

---

### M-04 · Thiếu index cho `audit_logs.created_at`

**File:** Migration files  
`audit_logs` sẽ lớn rất nhanh. Query lọc theo `created_at` range (rất phổ biến trong admin dashboard) sẽ sequential scan nếu không có index.

```sql
CREATE INDEX CONCURRENTLY idx_audit_logs_created_at ON platform.audit_logs (created_at DESC);
CREATE INDEX CONCURRENTLY idx_audit_logs_user_id ON platform.audit_logs (user_id, created_at DESC);
```

---

### M-05 · Product `deletedAt` không được exclude mặc định trong queries

**File:** `src/modules/product/product.repository.ts`  
Một số custom queries có thể không include `WHERE deleted_at IS NULL` — soft-deleted products có thể xuất hiện trong kết quả.

---

### M-06 · Thiếu pagination trong list endpoints

**File:** `src/modules/product/product.controller.ts`, `src/modules/seller-application/seller-application.controller.ts`  
Một số list endpoints không có pagination — khi data lớn sẽ timeout hoặc OOM.

---

### M-07 · DTO không có `@Transform` để sanitize input

**File:** Nhiều DTO files  
String fields không được trim whitespace. User nhập `"  admin  "` có thể bypass validation hoặc gây display issue.

```ts
@Transform(({ value }) => value?.trim())
@IsString()
name: string;
```

---

### M-08 · Thiếu `@ApiResponse` documentation cho error cases

**File:** Controllers  
Swagger chỉ document happy path. Error responses (400, 401, 403, 404, 409, 422) không được document — frontend dev phải đoán.

---

### M-09 · `bcrypt` rounds chưa configurable

**File:** `src/modules/auth/auth.service.ts`  
`saltRounds` hardcoded là `10`. Nên lấy từ config để có thể tăng lên theo thời gian (nên là 12+ cho production 2026).

---

## Điểm tốt cần giữ

### ✅ Những gì đã làm tốt

1. **AsyncLocalStorage cho RequestContext** — Pattern đúng, implementation clean. Chỉ cần fix fire-and-forget context loss (C-01).

2. **SID-based JWT Session Management** — Lưu `sessionId` trong JWT payload, dùng Redis blocklist cho instant revocation. Đây là pattern production-grade.

3. **RBAC với PDP/PEP** — `PermissionsGuard` (PEP) + `AuthzService` (PDP) tách biệt rõ ràng. Dễ extend.

4. **Ownership Guard với Strategy Pattern** — Extendable, không hardcode. Chỉ cần thêm strategies còn thiếu (H-07).

5. **Money Value Object (integer cents)** — Đúng hướng, chỉ cần fix DTO layer (H-11).

6. **Outbox Pattern** — Nền tảng tốt cho event-driven. Foundation cho Phase 7+ (Saga).

7. **Presigned URL + Checksum Dedup** — Thiết kế đúng, chỉ cần fix race condition (H-12) và garbage collection (H-10).

8. **Closure Table cho Category** — Đúng choice cho hierarchical data cần query sub-tree thường xuyên.

9. **Schema-per-Context PostgreSQL** — `iam`, `catalog`, `trading`, `marketing`, `platform` — clean boundary, dễ extract microservice sau này.

10. **Soft Delete với `deletedAt`** — Consistent across entities, TypeORM `@DeleteDateColumn` được dùng đúng cách.

---

## Thứ tự ưu tiên sửa

```
Sprint này (CRITICAL trước):
C-04 → C-06  (race conditions — ảnh hưởng data integrity)
C-05         (security — cookie trên production)
C-01         (observability — mất audit trail)
C-02, C-03   (logging — blind spots)
C-07, C-08   (data integrity)

Sau đó (HIGH):
H-13, H-14, H-15  (security hardening — dễ sửa, impact cao)
H-11              (money precision — data correctness)
H-03              (JWT RS256 — cần key rotation setup)
H-07              (missing ownership strategies)
H-01, H-02        (rate limiting correctness)
```

---

*File được tạo tự động từ code review session. Cập nhật khi issues được resolved.*
