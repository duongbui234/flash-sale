# Flash Sale E-Commerce — Enterprise Task & Workflow

🚨 **AI AGENT RULES** 🚨

1. **TUYỆT ĐỐI KHÔNG TỰ VIẾT CODE HAY TỰ TẠO FILE** trừ khi User ra lệnh rõ ràng.
2. **VAI TRÒ LÀ MENTOR**: Giải thích tư duy, phân tích logic, đưa code mẫu → chờ User tự gõ.
3. Khi User gặp lỗi: chỉ ra dòng lỗi, giải thích tại sao, gợi ý cách sửa để User tự fix.
4. LUÔN đọc file này và `implementation.md` trước khi tiếp tục công việc.

---

> **Legend:** `[ ]` chưa làm · `[/]` đang làm · `[x]` xong
> Mỗi bước ghi rõ **[CÔNG NGHỆ]** và 💡 **WHY** (lý do kỹ thuật / business) để chuẩn bị interview.

---

# 🏗️ STAGE 1: MODULAR MONOLITH

---

## Phase 0: Engineering Standards ⭐ NỀN TẢNG

> Thiết lập các quy chuẩn kỹ thuật TRƯỚC KHI viết bất kỳ business code nào.
> Interviewer senior sẽ đánh giá project ngay từ cấu trúc và conventions.

### 0.1 Money Handling Policy 💰

- [x] **[TypeScript]** Quy định toàn bộ project: **tiền dùng Decimal, KHÔNG BAO GIỜ dùng Float**
    - 💡 WHY: `0.1 + 0.2 = 0.30000000000000004` trong JavaScript. Sai số floating-point trong tài chính = lỗi production nghiêm trọng
    - Rule: DB dùng `Decimal(19,4)` — chính xác tuyệt đối, không sai số
- [x] **[Prisma]** Tất cả price fields dùng `Decimal` type (map sang PostgreSQL `NUMERIC(19,4)`)
    - ✅ `ProductSku`: price, originalPrice
    - ✅ `Order`: subTotal, shippingFee, discount, totalPrice
    - ✅ `OrderItem`: price
    - ✅ `CartItem`: price
    - ✅ `Coupon`: discountValue, minOrderValue, maxDiscount
- [x] **[TypeScript]** Tạo `Money` value object: `src/common/value-objects/money.ts`
    - ✅ Private constructor, factory method `Money.of()`
    - ✅ Arithmetic: add, subtract, multiply, applyDiscount
    - ✅ Comparison: isGreaterThan, equals
    - ✅ Display: toDisplay(), toJSON()
    - ✅ Currency mismatch protection
- [x] **[TypeScript]** Tạo `CurrencyCode` enum: `VND = 'VND'`, `USD = 'USD'` (trong money.ts)
- [x] **[Prisma]** Thêm `currencyCode` vào entities có price: `ProductSku`, `Order`
- [x] **[NestJS — Pipe]** `MoneyTransformPipe`: SKIP — không cần vì `Decimal` + `class-validator` đã đủ validate

### 0.2 Audit Log Infrastructure 📋

- [x] **[Prisma]** Tạo model `AuditLog` — append-only, không có updatedAt/deletedAt
    - ✅ Migration: `20260329180642_add_audit_log`
    - ✅ Index: `[entityType, entityId]`, `[userId, createdAt]`
- [x] **[NestJS]** Tạo `AuditService` — fire-and-forget, auto-enrich từ RequestContext
    - ✅ `AuditModule` registered as `@Global()` trong AppModule
    - ✅ `.catch()` bắt lỗi → log vào Winston, không crash request
- [ ] **[NestJS — Decorator]** Tạo `@Audit('product.price.updated')` decorator ⏳ *DEFER → làm kèm Phase 5 (Product CRUD) khi có use case thực tế*
- [ ] **[NestJS — Interceptor]** `AuditInterceptor`: tự động capture oldValue/newValue ⏳ *DEFER → làm kèm Phase 5*
- [ ] **[NestJS]** Đảm bảo AuditLog **KHÔNG** chứa PII raw ⏳ *DEFER → làm kèm Phase 0.5 (PII)*
- [ ] **[PostgreSQL]** AuditLog append-only: Row Security Policy ⏳ *DEFER → Phase 14 (Security Hardening)*

### 0.3 Correlation ID & Request Tracing 🔍

- [x] **[NestJS — Middleware]** `CorrelationIdMiddleware`: sinh UUID v4 cho mỗi request
    - ✅ Đọc từ header `X-Correlation-ID` nếu có (do API Gateway forward)
    - ✅ Inject vào `AsyncLocalStorage` → accessible ở mọi service
    - ✅ Set response header `X-Correlation-ID`
- [x] **[NestJS]** Propagate `correlationId` vào Winston logs (LoggingInterceptor)
    - ⏳ AuditLog, Error responses, RabbitMQ — sẽ thêm khi implement các Phase tương ứng
- [x] **[TypeScript]** Tạo `RequestContext` singleton dùng `AsyncLocalStorage`
    - ✅ `getCorrelationId()`, `getUserId()`, `getIp()`, `getUserAgent()`, `setUserId()`
    - ✅ Registered via `CorrelationIdMiddleware.forRoutes('*')` trong `AppModule`

### 0.4 Environment & Secret Management 🔐

- [x] **[NestJS — ConfigService]** Validate toàn bộ env vars khi startup bằng `Joi` schema
    - ✅ `env.validation.ts` — Joi schema cho DB, Redis, RabbitMQ, MinIO, JWT
- [ ] **[Docker]** Tách `.env.development`, `.env.test`, `.env.production` 🔧 *NICE-TO-HAVE → DevOps, làm khi setup CI/CD*
- [ ] **[Git]** Chỉ commit `.env.example` — không bao giờ commit file `.env` thật 🔧 *NICE-TO-HAVE → DevOps*
- [ ] **[Docker Compose]** Inject secrets qua environment variables, không hardcode trong compose file 🔧 *NICE-TO-HAVE → DevOps*
- [ ] **[TypeScript]** Tạo `AppConfig` typed interface — không dùng `process.env.FOO` trực tiếp trong business code 🔧 *NICE-TO-HAVE → refactor khi tiện, không block feature*
    ```typescript
    interface AppConfig {
        database: { url: string; poolSize: number };
        redis: { host: string; port: number; password: string };
        jwt: { accessSecret: string; refreshSecret: string; accessTtl: number };
        minio: { endpoint: string; bucket: string };
    }
    ```

### 0.5 Data Privacy Policy (PII Handling) 🔏 ⏳ *DEFER TOÀN BỘ → làm kèm Phase 14 (Security Hardening) hoặc khi có User Management module*

- [ ] **[TypeScript]** Định nghĩa PII fields: `email`, `phone`, `fullName`, `address`, `identityCard`
- [ ] **[NestJS — Interceptor]** `SanitizeLogInterceptor`: strip PII fields khỏi log output
- [ ] **[Prisma]** Khi user xóa tài khoản (soft delete): anonymize PII fields
    - `email` → `deleted_user_{id}@removed.invalid`
    - `phone` → `0000000000`
    - `fullName` → `Deleted User`
    - Giữ nguyên `userId` trong `OrderItem` để không phá referential integrity
- [ ] **[NestJS]** API `DELETE /users/me` — thực hiện anonymization (không xóa vật lý)
- [ ] **[Prisma]** Tạo index partial: `WHERE email NOT LIKE 'deleted_%'` để tránh unique conflict với deleted users

### 0.6 Basic Logging (Day 1) 📝

- [x] **[Winston]** Cài `winston` + `nest-winston`, thay thế default NestJS logger
    - ✅ `winston.config.ts`: Shared config object cho cả `main.ts` và `AppModule`
    - ✅ `main.ts`: `WinstonModule.createLogger(winstonConfig)` + `import 'dotenv/config'` đầu file
    - ✅ `AppModule`: `WinstonModule.forRoot(winstonConfig)` cho DI
- [x] **[Winston — JSON]** Structured log format: `timestamp`, `level`, `message`, `service`
    - ⏳ `correlationId`, `userId` sẽ enrichment ở Phase 0.3
- [x] **[NestJS — Interceptor]** `LoggingInterceptor`: tự động log mọi request/response
    - ✅ Registered globally via `APP_INTERCEPTOR` trong `AppModule`
- [x] **[NestJS]** Inject `Logger` vào mọi Service — xoá toàn bộ `console.log()`
    - ✅ `main.ts`: 3 chỗ console.log → xoá/thay Logger
    - ✅ `redis.service.ts`: `new Logger(RedisService.name)`
    - ✅ `prisma.service.ts`: `new Logger(PrismaService.name)`
- [x] **[Winston — Transport]** Console transport (dev prettyPrint) + File transport (production JSON rotation)
- [x] **[Winston]** Log levels configured: `error`, `warn`, `info`, `debug`

---

## Phase 1: Foundation & Infrastructure

### 1.1 Docker & Container hóa

- [x] **[Docker]** Cài Docker Desktop, kiểm tra `docker --version`, `docker compose version`
- [x] **[Docker Compose]** Viết `docker-compose.yml`:
    - [x] PostgreSQL 16 (port 5432)
    - [x] Redis 7 (port 6379)
    - [x] RabbitMQ 3 + Management UI (port 5672 + 15672)
    - [ ] Elasticsearch 8 (port 9200) ⏳ *DEFER → Phase 6 (Search)*
    - [ ] Kibana 8 (port 5601) ⏳ *DEFER → Phase 13 (Observability)*
    - [ ] Logstash 8 (port 5044) ⏳ *DEFER → Phase 13 (Observability)*
    - [x] MinIO (port 9000 + 9001)
    - [ ] Prometheus (port 9090) ⏳ *DEFER → Phase 13 (Observability)*
    - [ ] Grafana (port 3001) ⏳ *DEFER → Phase 13 (Observability)*
    - [ ] **[PgBouncer]** PgBouncer (port 5433) ⏳ *DEFER → Phase 6 (DB Optimization) hoặc khi load test*
        - 💡 WHY: Prisma mở nhiều connections. Dưới load 500 req/s, PostgreSQL max_connections (100) cạn kiệt. PgBouncer transaction mode: pool 100 connections → serve 1000+ clients
        - Config: `pool_mode = transaction`, `max_client_conn = 1000`, `default_pool_size = 20`
    - [ ] **[Nginx]** Nginx (port 80/443) — Reverse Proxy ⏳ *DEFER → Phase 1.5 (Production Deploy)*
- [x] **[Docker]** `docker compose up -d`, verify tất cả containers healthy

### 1.2 Backend NestJS

- [x] **[NestJS]** `nest new backend --strict`
- [x] **[TypeScript]** Strict mode: `tsconfig.json` với `"strict": true`, `"noUncheckedIndexedAccess": true`
- [x] **[ESLint + Prettier]** Linting + formatting
- [x] **[Git]** `commitlint` + `husky` pre-commit
- [x] **[NestJS]** Clean Architecture folder structure
- [x] **[NestJS]** Thêm `paths` alias trong `tsconfig.json`:
    ```json
    "@modules/*": ["src/modules/*"],
    "@common/*": ["src/common/*"],
    "@config/*": ["src/config/*"]
    ```

### 1.3 ORM & Database

- [x] **[Prisma]** Setup Multi-file Schema
- [x] **[Prisma]** Bounded Context Models
- [x] **[Prisma]** Product Variant/SKU models
- [x] **[Prisma]** Migration + Seed data
- [ ] **[PostgreSQL — Migration Policy]** Viết `docs/migration-strategy.md` 🔧 *NICE-TO-HAVE → documentation, làm khi cần migration phức tạp đầu tiên*
    - **Expand-Contract Pattern**: Không bao giờ DROP column ngay
        1. **Expand**: Thêm column mới (nullable), deploy
        2. **Migrate**: Backfill data cũ, deploy code dùng column mới
        3. **Contract**: Drop column cũ sau khi verify 100% data migrated
    - Rule: Mọi migration phải có `up` và `down` script
    - Rule: Test migration trên staging với production data dump trước
- [x] **[PostgreSQL]** Tạo migration cho `AuditLog` và `Money` policy (từ Phase 0)
    - ✅ `20260329180642_add_audit_log`
    - ✅ Money: Decimal(19,4) cho tất cả financial fields
- [ ] **[PgBouncer]** Cập nhật `DATABASE_URL` trỏ vào PgBouncer ⏳ *DEFER → làm kèm PgBouncer setup (Phase 6)*

### 1.4 Frontend Next.js

- [x] **[Next.js]** Setup với TypeScript + Tailwind
- [x] **[Next.js]** Axios instance + JWT interceptors
- [x] **[Next.js]** Folder structure

### 1.5 Reverse Proxy & Process Manager ⏳ *DEFER TOÀN BỘ → Stage 2 (Production Hardening)*

- [ ] **[Nginx]** `nginx.conf`: proxy `/api` → NestJS, `/` → Next.js, `/minio` → MinIO
- [ ] **[PM2]** `ecosystem.config.js`: cluster mode ≥2 instances
- [ ] **[Nginx]** Thêm security headers: `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`
- [ ] **[Nginx]** Rate limiting tại Nginx level (backup nếu app-level guard fail):
    ```nginx
    limit_req_zone $binary_remote_addr zone=api:10m rate=100r/m;
    ```

### 1.6 Infrastructure Abstraction Layer 🏗️ (Medusa-inspired) ⏳ *DEFER TOÀN BỘ → refactor trước Stage 3 (Microservices) hoặc khi cần unit test với mock*

> Mọi Infrastructure service phải đứng sau Interface — tuân thủ **Dependency Inversion (D-SOLID)**.
> Swap Redis ↔ Memcached, MinIO ↔ S3, RabbitMQ ↔ Kafka mà KHÔNG sửa business code.

- [ ] **[TypeScript]** Tạo `ICacheService` interface: `get()`, `set()`, `del()`, `setex()`, `exists()`
    - 💡 WHY: Business code không cần biết đang dùng Redis hay Memcached. Test dùng `InMemoryCacheService`
- [ ] **[NestJS]** Implement `RedisCacheService` (adapter cho `ICacheService`)
- [ ] **[NestJS — DI]** Register bằng Custom Provider: `{ provide: CACHE_SERVICE, useClass: RedisCacheService }`
- [ ] **[TypeScript]** Tạo `IFileStorageService` interface: `getPresignedUploadUrl()`, `getPresignedDownloadUrl()`, `deleteObject()`, `statObject()`
- [ ] **[NestJS]** Implement `MinioStorageService` (adapter cho `IFileStorageService`)
- [ ] **[TypeScript]** Tạo `IQueueService` interface: `publish()`, `subscribe()`, `ack()`, `nack()`
- [ ] **[NestJS]** Implement `RabbitMqQueueService` (adapter cho `IQueueService`)
- [ ] **[TypeScript]** Tạo `ISearchService` interface: `index()`, `search()`, `delete()`, `bulkIndex()`
- [ ] **[NestJS]** Implement `ElasticsearchSearchService` (adapter cho `ISearchService`)
- [ ] **[NestJS]** Migrate existing `RedisService`, `FileService` → inject qua Interface tokens
- [ ] **[TypeScript]** Folder structure:
    ```
    src/core/contracts/          ← Interfaces (KHÔNG phụ thuộc implementation)
    ├── cache.interface.ts
    ├── file-storage.interface.ts
    ├── queue.interface.ts
    └── search.interface.ts
    src/core/infrastructure/     ← Implementations (phụ thuộc lib cụ thể)
    ├── redis-cache.service.ts
    ├── minio-storage.service.ts
    ├── rabbitmq-queue.service.ts
    └── elasticsearch-search.service.ts
    ```
- [ ] **[NestJS]** Tạo `InfrastructureModule` (Global) — register tất cả providers tập trung

---

## Phase 2: API Standards & Authentication

### 2.1 API Standards

- [x] **[TypeScript — Generics]** `ResponseDto<T>`
- [x] **[TypeScript]** `PaginationDto`, status constants, Result type
- [x] **[NestJS]** Global prefix `/api/v1`, `ValidationPipe`, `HttpExceptionFilter`, `TransformInterceptor`
- [ ] **[NestJS]** Thêm `idempotencyKey` support cho mutation endpoints ⏳ *DEFER → Phase 8 (Order Processing) khi có mutation endpoint cần bảo vệ*
    - Header: `Idempotency-Key: <uuid>`
    - Store result trong Redis: `idempotency:{key}` TTL 24h
    - Subsequent requests với cùng key → return cached result, không execute lại
    - 💡 WHY: Mobile client retry khi mất mạng → không tạo duplicate order

### 2.2 Swagger API Documentation

- [x] **[Swagger]** Setup SwaggerModule, decorators đầy đủ
- [ ] **[Swagger]** Thêm `@ApiProperty({ example: ... })` cho mọi DTO field 🔧 *NICE-TO-HAVE → bổ sung dần khi touch DTO*
- [ ] **[Swagger]** Document error responses: `@ApiResponse({ status: 409, ... })` 🔧 *NICE-TO-HAVE → bổ sung dần*
- [ ] **[Swagger]** Tạo `swagger-cli` script export `openapi.json` 🔧 *NICE-TO-HAVE → làm khi cần contract testing*

### 2.3 Authentication [JWT + Redis + bcrypt]

- [x] **[bcrypt]** Register + hash password
- [x] **[JWT]** Access Token (15 phút) + Refresh Token (7 ngày)
- [x] **[Redis]** Lưu Refresh Token với token rotation
- [x] **[NestJS]** `JwtAuthGuard`, Declaration Merging, Prisma Transaction
- [x] **[JWT — Logout endpoint]** ⚠️ *DO NOW — lỗ hổng bảo mật, user không thể logout*
    - `POST /auth/logout`: xóa refresh token khỏi Redis, clear cookie
- [x] **[JWT — Token Blocklist]** ⚠️ *DO NOW — cần thiết để revoke access token khi logout/ban*
    - Khi logout / ban user → ghi `blocklist:jti:{jti}` vào Redis, TTL = thời gian còn lại của access token
    - `JwtAuthGuard` check blocklist trước khi accept
    - 💡 WHY: JWT stateless không revoke được theo mặc định. User bị ban vẫn dùng được token đến hết TTL
- [ ] **[JWT — Token Family]** Refresh token reuse detection ⏳ *DEFER → nâng cao, làm sau khi Blocklist xong*
    - Mỗi refresh token có `familyId`
    - Nếu refresh token đã dùng được submit lại → **revoke toàn bộ family** (account compromise detected)
    - 💡 WHY: Attacker steal refresh token → dùng rotate → hệ thống phát hiện ngay
- [ ] **[JWT — RS256]** Document plan chuyển HS256 → RS256 ⏳ *DEFER → Phase 15 (Microservices)*
    - HS256: symmetric — mọi service cần share secret
    - RS256: asymmetric — chỉ IAM Service có private key, service khác verify bằng public key

### 2.4 Basic RBAC

- [x] **[TypeScript — Enum]** `Role` enum
- [x] **[NestJS]** `@Roles`, `RolesGuard`, type guard

### 2.5 Rate Limiting [Redis]

- [x] **[Redis]** Fixed Window Rate Limiting Guard (code tồn tại, **nhưng chưa apply ở controller nào**)
    - ⚠️ Lưu ý: Task cũ ghi "Sliding Window" nhưng code thực tế là Fixed Window Counter
- [x] **[Redis]** Apply `RateLimitGuard` globally hoặc per-route ⚠️ *DO NOW — đã apply globally*
- [ ] **[Redis]** Thêm **differentiated limits** theo endpoint ⏳ *DEFER → Phase 7 (Flash Sale) khi cần fine-tune*
    ```
    /auth/login:    5 requests/minute/IP  (brute-force protection)
    /auth/register: 3 requests/hour/IP
    /orders:        10 requests/minute/user
    /search:        60 requests/minute/IP
    /upload:        20 requests/hour/user
    ```
- [ ] **[Redis]** Rate limit headers trong response: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` 🔧 *NICE-TO-HAVE — cải thiện DX cho API consumers*
- [x] **[Redis]** Brute-force protection riêng cho login ⚠️ *DO NOW — bảo mật cơ bản*
    - Track `login_attempts:{email}` — 5 sai → lock 15 phút
    - Track `login_attempts:{ip}` — 20 sai → lock 1 giờ
    - Successful login → reset counters

### 2.6 Frontend Auth

- [x] **[Next.js]** Login form, Axios interceptor, Protected Route

---

## Phase 3: Authorization & Access Control ⚡ ENTERPRISE

### 3.1 Permission Schema

- [x] **[Prisma]** Models `Permission` và `RolePermission` ✅ *`prisma/models/permission.prisma`*
- [x] **[Prisma]** Seed default permissions ✅ *`authz.service.ts` → `onModuleInit()` auto-sync từ `shared-types/permissions.ts`*
    - ✅ `ADMIN`: full permissions (inherited via ROLE_HIERARCHY)
    - ✅ `SELLER`: product CRUD, shop, upload
    - ✅ `USER`: product:read, order:read, order:create

### 3.2 Permission Guard [NestJS + Redis Cache]

- [x] **[NestJS]** `@RequirePermissions('product:create')` decorator ✅ *`decorators/check-policies.decorator.ts`*
- [x] **[NestJS]** `PoliciesGuard`: enforcePermission via Redis SISMEMBER O(1) ✅ *`guards/policies.guard.ts`*
- [x] **[Redis]** Cache key: `perms:{role}` TTL 1h, warmed at startup ✅ *`authz.service.ts`*

### 3.3 Ownership Guard

- [x] **[NestJS]** `OwnershipGuard` + `@CheckOwnership('product')` decorator ⚠️ *DO NOW — Seller A có thể sửa product của Seller B*
- [x] **[NestJS]** Ownership strategy pattern (ProductOwnershipStrategy, OrderOwnershipStrategy)

### 3.4 Refactor Existing Endpoints

- [x] **[NestJS]** Product controller: đã dùng `@RequirePermissions()` + `PoliciesGuard` ✅ *7 endpoints migrated*
- [x] **[NestJS]** Upload controller: đã migrate sang `@RequirePermissions()` ⚠️ *DO NOW — 3 endpoints cần migrate*
- [x] **[NestJS]** Move ownership logic từ service → OwnershipGuard ✅ *Đã gỡ bỏ check cứng, uỷ quyền hoàn toàn cho Strategy*

### 3.5 AuthZ Module Structure

- [x] **[NestJS]** `AuthzModule` tách riêng, `@Global()` ✅
    ```
    src/modules/authz/
    ├── guards/          policies.guard.ts ✅, ownership.guard.ts ✅
    ├── decorators/      check-policies.decorator.ts ✅, check-ownership.decorator.ts ✅
    ├── strategies/      ownership.strategy.ts ✅, product-ownership.strategy.ts ✅
    ├── authz.service.ts ✅ enforcePermission(), getPermissionsForRole()
    └── authz.module.ts  ✅
    ```
- [x] **[NestJS]** `AuthzService` expose: `enforcePermission()`, `getPermissionsForRole()` ✅
- [x] **[NestJS]** `AuthzService` thêm: `checkOwnership()` ✅ *Đã tối ưu bằng Design Pattern: uỷ quyền cho OwnershipStrategy tiêm Prisma Service trực tiếp thay vì nhét chung vào AuthzService.*

### 3.6 Frontend Role-based UI

- [x] **[Next.js]** `<Can permission="product:create">` component ✅ *Đã làm qua Authorized.tsx*
- [x] **[Next.js]** Sidebar khác nhau theo role ✅ *Đã làm DashboardSidebar.tsx*

---

## Phase 4: Seller Onboarding & Shop Management ⚡ ENTERPRISE

### 4.1 Seller Application

- [x] **[Prisma]** Model `SellerApplication` (PENDING / APPROVED / REJECTED)
- [x] **[NestJS]** `POST /seller/apply` + validation (chưa là SELLER, chưa có PENDING application)

### 4.2 Approval Flow

- [x] **[Prisma — Transaction]** Approve: update application → tạo Shop → update role = SELLER (atomic)
- [x] **[NestJS]** Reject với `rejectReason`, cho phép nộp lại
- [x] **[AuditLog]** Log mọi approve/reject action với `reviewedBy`, `reviewedAt`

### 4.3 Shop Management

- [ ] **[NestJS]** ShopModule CRUD với OwnershipGuard
- [ ] **[Prisma]** Index `@@index([ownerId])` trên `shops`

### 4.4 Frontend + Seed Update

- [x] **[Next.js]** Form đăng ký SELLER, Admin dashboard duyệt đơn
- [ ] **[Prisma]** Seed: shop owners role = SELLER, thêm 10 SellerApplications

---

## Phase 5: Product CRUD & File Upload

### 5.1 Product API

- [x] **[NestJS]** Repository Pattern, CRUD, Soft Delete
- [x] **[NestJS]** Product Variant / SKU CRUD đầy đủ
- [ ] **[CQRS — Read Model]** Tách read/write model cho Product:
    - **Write Model** (hiện tại): Prisma entities, normalized, dùng cho mutations
    - **Read Model**: Denormalized DTO được cache Redis — `ProductDetailView` flatten SKUs + attributes + inventory vào 1 object
    - 💡 WHY: `GET /products/:id` không cần join 5 bảng mỗi request. Read model pre-computed khi write xảy ra
    - Implement `ProductReadService` và `ProductWriteService` tách biệt
- [ ] **[Prisma — Cursor Pagination]** Thay OFFSET pagination bằng cursor:
    ```typescript
    // OFFSET: SELECT * LIMIT 20 OFFSET 10000 → full table scan đến row 10000
    // CURSOR: SELECT * WHERE id > 'cursor_id' LIMIT 20 → index seek, O(1)
    GET /products?cursor=prod_xyz&limit=20
    ```
- [ ] **[AuditLog]** Log mọi price change trên SKU: `{ oldPrice: 100000, newPrice: 90000 }` → không thể chối bỏ

### 5.2 File Upload [MinIO + Presigned URL]

- [x] **[MinIO]** Presigned URL, File Management System
- [x] **[MinIO]** `confirmUpload` với `statObject()` verify
- [ ] **[NestJS]** Upload ảnh cho SKU: `confirmUpload` với `entityType=SKU_IMAGE`
- [ ] **[MinIO — Streaming]** Upload qua backend dùng Node.js Streams (không buffer vào RAM)
- [ ] **[Next.js]** Upload ảnh trực tiếp lên MinIO từ frontend
- [ ] **[MinIO — Lifecycle Policy]** Tự động xóa file trong bucket `temp-uploads` sau 24h (TTL policy)
    - 💡 WHY: Người dùng upload xong không confirm → file rác tích tụ → tốn storage

### 5.3 Frontend Product

- [x] **[Next.js]** Danh sách, chi tiết + Variant Selector
- [/] **[Next.js]** Admin: form tạo/sửa sản phẩm + upload ảnh per-SKU

---

## Phase 6: Search & Database Optimization

### 6.1 PostgreSQL Indexing

- [ ] **[PostgreSQL — B-Tree]** Index: `users(email)`, `orders(user_id, created_at)`, `skus(product_id)`
- [ ] **[PostgreSQL — Composite]** `product_skus(product_id, status)` — filter active SKUs per product
- [ ] **[PostgreSQL — Partial]** `products(name) WHERE deleted_at IS NULL` — chỉ index active products
- [ ] **[PostgreSQL — GIN]** `product_skus USING gin(attributes)` — query JSON attributes
- [ ] **[PostgreSQL — Covering]** `orders(user_id) INCLUDE (total_price, status, created_at)` — index-only scan
- [ ] **[PostgreSQL — EXPLAIN ANALYZE]** Chạy và document: query trước/sau index, so sánh tốc độ
- [ ] **[PostgreSQL]** Tạo index `CONCURRENTLY` để không lock table trong production

### 6.2 Elasticsearch Setup

- [ ] **[Elasticsearch]** Service + Index mapping cho Product + SKU (nested)
- [ ] **[Elasticsearch]** Custom Analyzer (edge_ngram cho autocomplete tiếng Việt)
- [ ] **[Elasticsearch — Sync]** POST/PATCH/DELETE Product → sync ES document
- [ ] **[Elasticsearch]** Filter nested attributes: `?q=áo&color=Đỏ&size=XL`

### 6.3 Full-text Search API

- [ ] **[Elasticsearch]** `GET /search?q=keyword` với `multi_match` + BM25
- [ ] **[Elasticsearch]** Price range display: min-max từ SKUs (nested aggregation)

### 6.4 Database Optimization

- [ ] **[PgBouncer]** Verify connection pooling hoạt động đúng dưới load
- [ ] **[Prisma]** Fix N+1: `GET /products` include `skus → inventory` trong 1 query
- [ ] **[PostgreSQL — Materialized View]** `top_selling_products` — refresh mỗi giờ
- [ ] **[Prisma — Select Optimization]** Audit mọi query: chỉ select fields cần thiết, không `select *`

### 6.5 Frontend Search

- [ ] **[Next.js]** Search bar với debounce 300ms
- [ ] **[Next.js]** Filter sidebar: Màu, Size, Khoảng giá (faceted search)

---

## Phase 7: Flash Sale & Concurrency ⭐ CORE FEATURE

### 7.1 Flash Sale Pre-warming & Virtual Queue 🔥

- [ ] **[Redis — Pre-warming]** Script chạy 5 phút TRƯỚC khi flash sale bắt đầu:
    ```
    HSET flash_sale:sku:{skuId} stock 100 reserved 0 sold 0
    SET flash_sale:active:{campaignId} 1 EX {duration_seconds}
    ```

    - 💡 WHY: Nếu cache miss xảy ra lúc 10,000 users click cùng lúc → Cache Stampede → DB chết
- [ ] **[Redis — Virtual Queue (Waiting Room)]** Implement queue trước khi vào checkout:
    ```
    ZADD flash_sale:queue:{campaignId} {timestamp} {userId}
    ```

    - Users được cấp token vào queue, xử lý theo FIFO
    - Queue consumer lấy batch 100 users mỗi giây → issue checkout token (TTL 5 phút)
    - Nếu hàng hết khi đang trong queue → notify ngay, không để chờ vô ích
    - 💡 WHY: Không có queue → 10,000 requests đánh đồng thời → thundering herd → tất cả fail
- [ ] **[Redis]** Per-user per-SKU purchase limit:
    ```
    INCR flash_sale:user:{userId}:sku:{skuId}:count
    ```

    - Max 2 unit/user/SKU per flash sale
    - TTL = flash sale duration
- [ ] **[Redis]** Flash sale countdown: `TTL flash_sale:active:{campaignId}` → trả về thời gian còn lại

### 7.2 Caching Strategy [Redis]

- [ ] **[Redis — Cache Aside]** `GET /products/:id`: check Redis → miss → query DB → ghi cache (TTL 1 giờ)
- [ ] **[Redis — Cache Invalidation]** PATCH/DELETE → xóa cache key tương ứng + xóa list cache
- [ ] **[Redis — Read Model Sync]** Khi write Product → rebuild `ProductDetailView` trong Redis (async)
- [ ] **[Redis — Cache Stampede Prevention]** Mutex lock khi rebuild cache:
    ```typescript
    // Chỉ 1 request được phép rebuild cache. Các request khác chờ.
    const lock = await redlock.acquire([`cache:rebuild:product:${id}`], 10000);
    ```

### 7.3 Concurrency Control

- [ ] **[Redis]** Demo Race Condition KHÔNG LOCK: 100 parallel requests → kho âm
- [ ] **[Redis — Redlock]** Implement Distributed Lock per-SKU:
    ```typescript
    const lock = await redlock.acquire([`lock:sku:${skuId}`], 5000);
    try {
        /* trừ kho */
    } finally {
        await lock.release();
    }
    ```
- [ ] **[Redis]** Demo CÓ LOCK: 100 requests → kho đúng
- [ ] **[PostgreSQL — Optimistic Lock]** Thêm `version` column vào `ProductSku`:
    ```sql
    UPDATE product_skus SET stock = stock - 1, version = version + 1
    WHERE id = ? AND version = ?
    -- Trả về 0 rows nếu version đã thay đổi → retry
    ```
- [ ] **[PostgreSQL — Pessimistic Lock]** Demo `SELECT ... FOR UPDATE` trên `Inventory`
- [ ] **[Redis — Atomic Counter]** Nâng cao: thay Redlock bằng `DECRBY` atomic:
    ```typescript
    // Atomic, không cần lock, performance cao nhất
    const remaining = await redis.decrby(`sku:stock:${skuId}`, quantity);
    if (remaining < 0) {
        await redis.incrby(`sku:stock:${skuId}`, quantity); // rollback
        throw new InsufficientStockException();
    }
    ```

    - 💡 WHY: Redis single-threaded → DECRBY atomic → không cần lock → throughput cao hơn Redlock

### 7.4 Frontend Flash Sale

- [ ] **[Next.js]** Trang Flash Sale: countdown timer + Variant Selector + kho per-SKU
- [ ] **[Next.js]** Waiting Room UI: "Bạn đang xếp hàng thứ 247..."
- [ ] **[Next.js]** Kho real-time per-SKU qua Socket.IO (Phase 10)

---

## Phase 8: Order Processing & Message Queue ⭐

### 8.1 RabbitMQ Setup

- [ ] **[RabbitMQ]** `@nestjs/microservices` + `amqplib`
- [ ] **[RabbitMQ]** Exchange `topic`, Queue `order_processing`, routing key `order.placed`
- [ ] **[RabbitMQ]** Dead Letter Exchange + DLQ

### 8.2 Idempotency Keys — Full System Coverage 🔑

- [ ] **[Redis]** Implement `IdempotencyService`:
    ```typescript
    class IdempotencyService {
        async checkAndSet(key: string, result?: unknown): Promise<IdempotencyResult>;
        // FIRST_TIME: chưa tồn tại → xử lý và lưu result
        // DUPLICATE:  đã tồn tại → return cached result, KHÔNG xử lý lại
        // IN_FLIGHT:  đang xử lý → return 409 (concurrent duplicate)
    }
    ```
- [ ] **[Redis]** Áp dụng idempotency cho TẤT CẢ mutation endpoints:
    - `POST /orders` — header `Idempotency-Key: <uuid>`
    - `POST /payments/refund` — idempotency key bắt buộc
    - Payment webhook inbound — dùng `webhookEventId` làm idempotency key
    - Email notification — không gửi 2 email cùng event
    - Inventory adjustment — không trừ kho 2 lần
- [ ] **[Redis]** TTL idempotency key: 24h cho order, 7 ngày cho payment

### 8.3 Producer [RabbitMQ]

- [ ] **[RabbitMQ]** `POST /orders`: trừ kho Redis → publish `OrderPlaced` → response ngay `{ orderId, status: "PROCESSING" }`
- [ ] **[RabbitMQ]** Message envelope chuẩn:
    ```typescript
    interface MessageEnvelope<T> {
        messageId: string; // UUID, dùng làm idempotency key ở consumer
        correlationId: string; // từ request context
        timestamp: string; // ISO 8601
        version: string; // "1.0" — message schema versioning
        payload: T;
    }
    ```

### 8.4 Consumer / Worker

- [ ] **[RabbitMQ]** Worker nhận `OrderPlaced` → Prisma `$transaction` ghi Order + OrderItems
- [ ] **[RabbitMQ — ACK/NACK]** Xử lý xong → ACK. Exception → NACK (message quay lại queue)
- [ ] **[Idempotency]** Consumer check `messageId` trong Redis trước khi process

### 8.5 Multi-seller Order Splitting

- [ ] **[NestJS]** Đặt nhiều SKU từ nhiều shops → tách sub-orders per-shop
- [ ] **[Prisma]** `Order` có `groupId` (group nhiều sub-orders cùng session mua)
- [ ] **[NestJS]** Sub-orders xử lý độc lập

### 8.6 Saga Pattern & Compensation Matrix 📋

- [ ] **[Saga]** Document và implement compensation cho mỗi step:

    | Step | Action                     | Compensation nếu fail |
    | ---- | -------------------------- | --------------------- |
    | 1    | Acquire Redis lock per-SKU | Release lock          |
    | 2    | Decrement Redis stock      | Increment Redis stock |
    | 3    | Create Order record in DB  | Mark order FAILED     |
    | 4    | Publish OrderPlaced to MQ  | Retry 3x → DLQ alert  |
    | 5    | Payment charge             | Refund if charged     |
    | 6    | Release Redis lock         | Auto-expire (TTL 30s) |

- [ ] **[RabbitMQ]** Event `OrderFailed` → compensating transactions
- [ ] **[Redis]** Rollback stock khi saga fail

### 8.7 Outbox Pattern [PostgreSQL + RabbitMQ]

- [ ] **[PostgreSQL]** Bảng `outbox_events`:
    ```prisma
    model OutboxEvent {
      id          String   @id @default(uuid())
      aggregateId String   @map("aggregate_id")
      eventType   String   @map("event_type")   // "OrderPlaced", "InventoryUpdated"
      payload     Json
      status      OutboxStatus @default(PENDING) // PENDING | SENT | FAILED
      attempts    Int      @default(0)
      sentAt      DateTime? @map("sent_at")
      createdAt   DateTime @default(now()) @map("created_at")
      @@index([status, createdAt])
      @@map("outbox_events")
    }
    ```
- [ ] **[Prisma — Transaction]** Ghi outbox event CÙNG transaction với Order
- [ ] **[NestJS — Cron]** Outbox worker: poll `status=PENDING AND attempts<3` mỗi 5s → publish → mark SENT
- [ ] **[NestJS]** Failed events (attempts=3) → alert + move to `FAILED` status → manual review

### 8.8 Error Handling trong Queue

- [ ] **[RabbitMQ — Retry]** Header `x-retry-count`, max 3 lần, exponential backoff
- [ ] **[RabbitMQ — DLQ]** Sau 3 retry → DLQ → alert team
- [ ] **[RabbitMQ]** Prefetch = 10 (backpressure)

### 8.9 File Garbage Collection Worker

- [ ] **[RabbitMQ]** `refCount → 0` → publish `file.garbage_collect`
- [ ] **[RabbitMQ]** Worker → `minioClient.removeObject()` → xóa `FileObject` DB

### 8.10 Workflow Engine ⭐ (Medusa-inspired Durable Execution)

> Nâng cấp từ Saga thủ công (8.6) → reusable Workflow Engine với step-based execution,
> automatic compensation, durable state persistence, và extensibility hooks.

- [ ] **[TypeScript]** Tạo `IWorkflowStep<TInput, TOutput>` interface:
    ```typescript
    interface IWorkflowStep<TInput, TOutput> {
        name: string;
        execute(input: TInput, context: WorkflowContext): Promise<TOutput>;
        compensate?(input: TInput, context: WorkflowContext): Promise<void>;
    }
    ```
- [ ] **[TypeScript]** Tạo `WorkflowContext` class: chứa `correlationId`, `stepResults`, `metadata`
- [ ] **[TypeScript]** Tạo `WorkflowBuilder` — fluent API:
    ```typescript
    const workflow = createWorkflow('place-order')
        .addStep(validateOrderStep)
        .addStep(reserveStockStep)     // có compensate: release stock
        .addStep(createOrderStep)      // có compensate: mark FAILED
        .addStep(chargePaymentStep)    // có compensate: refund
        .build();
    ```
- [ ] **[NestJS]** Tạo `WorkflowEngine` service:
    - Execute steps tuần tự, collect `stepResults` sau mỗi step
    - Nếu step N fail → compensate N-1, N-2, ..., 1 (reverse order)
    - Persist execution state vào DB sau mỗi step (Durable Execution)
    - Retry per-step (1s → 2s → 4s) trước khi trigger compensation
- [ ] **[Prisma]** Tạo model `WorkflowExecution`:
    ```prisma
    model WorkflowExecution {
        id            String          @id @default(uuid())
        workflowName  String          @map("workflow_name")
        status        WorkflowStatus  @default(RUNNING)
        currentStep   Int             @default(0) @map("current_step")
        input         Json
        stepResults   Json            @default("[]") @map("step_results")
        error         String?
        startedAt     DateTime        @default(now()) @map("started_at")
        completedAt   DateTime?       @map("completed_at")
        correlationId String?         @map("correlation_id")
        @@index([status, startedAt])
        @@map("workflow_executions")
    }
    ```
- [ ] **[TypeScript]** Tạo `WorkflowHook` system — inject logic vào workflow có sẵn:
    ```typescript
    placeOrderWorkflow.hooks.afterStep('create-order', async (ctx) => {
        await sendOrderConfirmationEmail(ctx.stepResults);
    });
    ```
- [ ] **[NestJS]** Implement `PlaceOrderWorkflow` bằng engine (thay thế `OrderSagaService` thủ công)
- [ ] **[NestJS — Cron]** Recovery worker: quét `WorkflowExecution` status=RUNNING quá 30 phút → resume hoặc compensate
- [ ] **[NestJS]** Dashboard API: `GET /admin/workflows` — xem trạng thái tất cả workflow executions

---

## Phase 9: Payment Integration & Scheduled Tasks

### 9.1 Mock Payment [NestJS + HMAC]

- [ ] **[NestJS]** Mock Payment Service: `POST /mock-payment/charge`
- [ ] **[HMAC SHA256]** Ký payload với secret
- [ ] **[NestJS]** Webhook `POST /webhooks/payment`: verify HMAC → update order → `PAID`
- [ ] **[Idempotency]** Webhook idempotent: `webhookEventId` check trước khi process
- [ ] **[Socket.IO]** Emit `payment:success` event

### 9.2 Scheduled Tasks [NestJS Schedule + BullMQ]

- [ ] **[@nestjs/schedule]** `TaskScheduleService`
- [ ] **[Cron]** Quét PENDING orders quá 30 phút → rollback stock → CANCELLED → Socket.IO notify
- [ ] **[Cron]** `0 3 * * *`: dọn rác PENDING FileObjects
- [ ] **[BullMQ]** Delayed job "check_payment" sau 30 phút kể từ tạo order
- [ ] **[BullMQ]** Bull Board dashboard
- [ ] **[BullMQ]** Delayed job "flash_sale_prewarm" — trigger 5 phút trước khi sale bắt đầu (từ Phase 7.1)

---

## Phase 10: Realtime Notifications

### 10.1 Socket.IO Backend

- [ ] **[Socket.IO]** `@nestjs/websockets`, `NotificationGateway`
- [ ] **[Socket.IO]** Namespace `/notifications`, Room `user:{userId}`
- [ ] **[Socket.IO]** Events: `order:processing`, `order:success`, `order:failed`, `order:cancelled`, `payment:success`, `flash_sale:stock_update`

### 10.2 Scale Realtime [Redis Adapter]

- [ ] **[Socket.IO]** `@socket.io/redis-adapter` — sync giữa nhiều NestJS instances
- [ ] **[Redis — Pub/Sub]** Worker publish → Redis channel → Gateway emit

### 10.3 Frontend Realtime

- [ ] **[Next.js]** `useSocket()` hook
- [ ] **[Next.js]** Toast notifications + real-time stock count per-SKU

---

# 🔒 STAGE 2: PRODUCTION HARDENING

---

## Phase 11: Error Handling & Resilience

### 11.1 Custom Exceptions

- [ ] **[NestJS]** `AllExceptionsFilter` bắt mọi exception
- [ ] **[TypeScript]** Custom exceptions: `InsufficientStockException`, `OrderExpiredException`, `DuplicateOrderException`, `WebhookVerificationException`, `IdempotencyConflictException`, `FlashSaleEndedException`, `PurchaseLimitExceededException`

### 11.2 Resilience Patterns

- [ ] **[Timeout]** Timeout mọi external call: Axios 5s, Prisma 10s, Redis 3s, Elasticsearch 5s
- [ ] **[Retry + Exponential Backoff]** `retryWithBackoff(fn, maxRetries=3)`: 1s → 2s → 4s + jitter
- [ ] **[Circuit Breaker]** `CircuitBreaker` class:
    - CLOSED (bình thường) → OPEN (>5 failures/10s) → HALF_OPEN (thử 1 request sau 30s) → CLOSED
    - Mỗi external service có CircuitBreaker riêng
- [ ] **[Fallback]** Elasticsearch OPEN → fallback sang PostgreSQL ILIKE (chậm hơn nhưng còn chạy)
- [ ] **[Bulkhead]** Connection pool riêng cho từng external service

### 11.3 Graceful Shutdown

- [ ] **[NestJS]** `app.enableShutdownHooks()`, `SIGTERM`/`SIGINT`
- [ ] **[NestJS — OnModuleDestroy]** Drain connections: Redis, RabbitMQ, Prisma, BullMQ
- [ ] **[NestJS]** Graceful: stop accepting new requests → drain in-flight → shutdown
- [ ] **[PM2]** `pm2 reload` → zero-downtime rolling restart

### 11.4 Startup Contention & Distributed Locks ⏱️
- [ ] **[Redis — Redlock]** Bọc hàm `syncAllRolePermissions()` lại bằng Redis Lock.
    - 💡 WHY: Ở Stage 2, chạy cluster mode / multi-pod, 10 instances cùng boot sẽ gây deadlock DB/trùng lặp insert.
    - Logic: Con nào nắm `authz:seed-lock` mới được chạy diff-sync, các con tới sau (`lock.acquire` thất bại) thì nhảy xuống bước `warmCache()` cất luôn.
    - Alternates (Stage 3): Tách seed ra thành Migration / Kubernetes Job riêng (không làm lúc runtime).

---

## Phase 12: Feature Flags & Zero-downtime Deploy 🚀

### 12.1 Feature Flags [Redis]

- [ ] **[Redis]** Implement `FeatureFlagService`:
    ```typescript
    class FeatureFlagService {
        async isEnabled(flag: string, userId?: string): Promise<boolean>;
        // flag: "flash_sale_v2", "new_checkout_flow", "elasticsearch_search"
    }
    ```
- [ ] **[Redis]** Flag storage: `feature:{flagName}` → `{ enabled: boolean, rolloutPercent: number, whitelist: string[] }`
- [ ] **[NestJS]** `@FeatureFlag('new_checkout_flow')` decorator cho controller/service
- [ ] **[NestJS]** Admin API `PATCH /admin/feature-flags/:name` — bật/tắt không cần deploy
    - 💡 USE CASES:
        - Emergency kill-switch: Flash sale đang có lỗi → tắt ngay không cần redeploy
        - Canary release: Enable cho 5% users trước
        - A/B testing: 50% users dùng flow cũ, 50% dùng flow mới
- [ ] **[NestJS]** Fallback khi Redis down: default = flag disabled (safe default)

### 12.2 Zero-downtime Migration Strategy

- [ ] **[PostgreSQL]** Document và practice Expand-Contract trên một migration thực tế:
    - Example: Rename `product_skus.price` → `product_skus.price_in_cents`
    - Step 1 (Expand): Thêm `price_in_cents` (nullable), deploy code ghi cả 2 columns
    - Step 2 (Backfill): `UPDATE product_skus SET price_in_cents = price * 100 WHERE price_in_cents IS NULL`
    - Step 3 (Switch): Deploy code chỉ đọc `price_in_cents`, add NOT NULL constraint
    - Step 4 (Contract): Drop `price` column sau 1 tuần verify
- [ ] **[Prisma]** Tạo migration script với `up()` và `down()` cho mọi schema change
- [ ] **[Docker]** Blue-Green deployment setup (optional, nhưng biết concept)

---

## Phase 13: Observability (Giám sát)

### 13.1 Structured Logging [Winston]

- [ ] **[Winston]** Setup JSON format: `timestamp`, `level`, `message`, `correlationId`, `userId`, `method`, `url`, `statusCode`, `duration`, `service`
- [ ] **[NestJS]** `LoggingInterceptor`: log mọi request/response + duration
- [ ] **[Winston]** Log levels: `error` (exceptions), `warn` (degraded), `info` (business events), `debug` (technical)
- [ ] **[PII Safety]** Verify: KHÔNG log password, token, card, email raw

### 13.2 ELK Stack

- [ ] **[Logstash]** `logstash.conf`: parse JSON → Elasticsearch
- [ ] **[Kibana]** Dashboard: filter theo `correlationId`, `userId`, `level`

### 13.3 Prometheus Metrics

- [ ] **[Prometheus]** Metrics: `http_request_duration_seconds`, `http_requests_total`, `flash_sale_orders_total`, `redis_cache_hit_ratio`, `rabbitmq_queue_depth`, `websocket_connections_active`, `circuit_breaker_state`
- [ ] **[Prometheus]** `GET /metrics` endpoint

### 13.4 Grafana Dashboard

- [ ] **[Grafana]** Dashboard: P50/P95/P99, Error Rate, Cache Hit Ratio, Queue Depth
- [ ] **[Grafana — Alert]** Alerts: Error Rate > 5%, P99 > 2s, Queue Depth > 1000, Circuit Breaker OPEN

### 13.5 Health Check

- [ ] **[Terminus]** `GET /health` (liveness) + `GET /ready` (readiness)
- [ ] **[Terminus]** Check: DB, Redis, RabbitMQ, Elasticsearch, MinIO connectivity

---

## Phase 14: Security & Hardening

### 14.1 HTTP Security

- [ ] **[Helmet]** Security headers
- [ ] **[CORS]** Whitelist origins, credentials
- [ ] **[Nginx]** TLS/HTTPS (self-signed cho dev, Let's Encrypt cho prod concept)

### 14.2 Input Security

- [ ] **[class-validator]** Validate mọi DTO field
- [ ] **[Sanitization]** Strip HTML, escape special characters (XSS prevention)
- [ ] **[Prisma]** Verify parameterized queries (SQL injection prevention)
- [ ] **[NestJS]** Validate file upload: MIME type check (không tin Content-Type header, đọc magic bytes)

### 14.3 CSRF Protection

- [ ] **[NestJS]** CSRF middleware + `CsrfGuard`
- [ ] **[Next.js]** Axios interceptor attach `X-CSRF-Token` header

### 14.4 Security Audit Checklist

- [ ] **[IDOR]** Verify: mọi endpoint có resource ID đều check ownership
- [ ] **[Mass Assignment]** Verify: DTO chỉ có fields được phép — không dùng `@Body() body: any`
- [ ] **[Sensitive Data Exposure]** Verify: API response không trả về `passwordHash`, `refreshToken`
- [ ] **[Rate Limiting]** Verify mọi public endpoint đều có rate limit

---

## Phase 15: Testing & Load Test

### 15.1 Unit Test [Jest]

- [ ] **[Jest]** Test `OrderService`: mock Redis, Prisma, RabbitMQ, IdempotencyService
- [ ] **[Jest]** Test Saga compensation logic
- [ ] **[Jest]** Test CircuitBreaker state transitions: CLOSED → OPEN → HALF_OPEN
- [ ] **[Jest]** Test Money value object (cents arithmetic, currency mismatch)
- [ ] **[Jest]** Test Webhook HMAC verification
- [ ] **[Jest]** Test Flash Sale virtual queue logic

### 15.2 Integration Test (E2E)

- [ ] **[Supertest]** Auth flow, Order flow (trừ kho, ghi DB)
- [ ] **[Supertest]** Rate limiting, CSRF, IDOR protection
- [ ] **[Supertest]** Idempotency: gửi 2 request cùng key → chỉ 1 order được tạo

### 15.3 Load Test [k6]

- [ ] **[k6]** Flash Sale scenario: 100 → 500 → 1000 VU, verify không oversell, P99 < 500ms
- [ ] **[k6]** Test Virtual Queue under 10k concurrent users
- [ ] **[Grafana]** Xem Dashboard realtime trong lúc load test

### 15.4 Coverage & Docs

- [ ] **[Istanbul]** ≥ 80% coverage trên service layer
- [ ] **[Markdown]** `README.md` với architecture diagram (Mermaid), setup guide, screenshots

---

# 🚀 STAGE 3: MICROSERVICE EVOLUTION

---

## Phase 16: Extract IAM Service (gRPC)

### 16.1 gRPC Foundation

- [ ] **[gRPC]** Protobuf cho IAM Service: `ValidateToken`, `CheckPermission`, `CheckOwnership`, `GetUserById`
- [ ] **[NestJS — Hybrid]** `iam-service/`: serve REST (public) + gRPC (internal)
grpc
### 16.2 JWT RS256 + Database per Service

- [ ] **[JWT — RS256]** IAM sign bằng private key → services verify bằng public key
    - 💡 WHY: HS256 — mọi service share secret → compromise 1 service = compromise all. RS256 — chỉ IAM có private key
- [ ] **[Database per Service]** IAM DB riêng: users, roles, permissions, seller_applications
- [ ] **[gRPC]** Product Service gọi IAM qua gRPC cho `CheckOwnership`

### 16.3 Contract Testing [Pact]

- [ ] **[Pact]** Consumer-Driven Contract Testing cho gRPC interface:
    - Product Service (Consumer) define contract: "Tôi cần IAM cung cấp response format này"
    - IAM Service (Provider) verify contract của mình không break
    - 💡 WHY: Khi IAM thay đổi `.proto`, biết ngay trước khi deploy có service nào bị break

### 16.4 Event-Driven Communication

- [ ] **[RabbitMQ]** IAM publish: `seller.approved`, `user.banned`, `role.changed`
- [ ] **[NestJS]** Event handlers trong từng service

### 16.5 Module Boundary & Link Pattern 🔗 (Medusa-inspired)

> Chuẩn bị cho Microservices bằng cách tách **Module Boundary** ngay trong Monolith.
> Mỗi module giao tiếp qua **Contract Interface**, không import trực tiếp service lẫn nhau.

- [ ] **[TypeScript]** Tạo `ModuleContract` interface cho mỗi bounded context:
    ```typescript
    // Product Module chỉ expose interface, không expose Prisma model
    interface IProductModuleContract {
        getProductById(id: string): Promise<ProductDTO>;
        getSkusByProductId(productId: string): Promise<SkuDTO[]>;
        decrementStock(skuId: string, qty: number): Promise<boolean>;
    }
    ```
- [ ] **[TypeScript]** Tạo contracts cho: `IProductModule`, `IOrderModule`, `IIAMModule`, `IInventoryModule`, `IPaymentModule`
- [ ] **[Prisma]** Tạo Link Tables thay thế cross-module FK trực tiếp:
    ```prisma
    // Thay vì Order có FK trực tiếp tới Product
    // → Dùng Link Table, dễ tách DB sau này
    model ProductOrderLink {
        id        String @id @default(uuid())
        productId String @map("product_id")
        orderId   String @map("order_id")
        @@unique([productId, orderId])
        @@map("product_order_links")
    }
    ```
- [ ] **[NestJS]** Tạo `DomainEventBus` service cho cross-module communication:
    ```typescript
    // Monolith: EventEmitter (in-process, sync)
    // Microservices: RabbitMQ (out-of-process, async)
    // Cùng interface, swap implementation!
    interface IDomainEventBus {
        emit<T>(event: string, payload: T): Promise<void>;
        on<T>(event: string, handler: (payload: T) => Promise<void>): void;
    }
    ```
- [ ] **[NestJS]** Implement `InProcessEventBus` (Monolith) + `RabbitMqEventBus` (Microservices)
- [ ] **[NestJS]** Refactor cross-module imports:
    - OrderModule không `import { ProductService }` trực tiếp
    - Thay bằng `@Inject(PRODUCT_MODULE) productModule: IProductModuleContract`
- [ ] **[TypeScript]** Tạo `ModuleRegistry` — track tất cả module contracts tại runtime
    - 💡 WHY: Khi tách microservice, chỉ cần swap implementation từ in-process → gRPC client
- [ ] **[NestJS]** Document module dependency graph (Mermaid diagram)
- [ ] **[ADR]** `ADR-011`: Module Boundary Strategy — In-process vs gRPC vs Event-driven

---

## Phase 17: API Gateway & Service Discovery

### 17.1 API Gateway

- [ ] **[Kong / Nginx]** Route: `/auth/*` → IAM, `/products/*` → Product Service
- [ ] **[Kong]** Rate limiting, JWT verification tại Gateway level

### 17.2 Distributed Tracing [OpenTelemetry + Jaeger]

- [ ] **[OpenTelemetry]** Trace xuyên suốt: API Gateway → Product Service → gRPC → IAM Service
- [ ] **[Jaeger]** Visualize trace, tìm bottleneck

### 17.3 CI/CD Pipeline [GitHub Actions]

- [ ] **[GitHub Actions]** Pipeline: push → lint → test → build Docker → push registry
- [ ] **[GitHub Actions]** Separate workflows per service
- [ ] **[GitHub Actions]** Block merge nếu test fail hoặc coverage < 80%

---

# 🏆 Bonus

- [ ] **[GraphQL]** API song song REST
- [ ] **[Redis Cluster]** HA setup
- [ ] **[PostgreSQL]** Read Replica (Master-Slave)
- [ ] **[Kubernetes]** Manifest: Deployment, HPA cho Flash Sale auto-scaling
- [ ] **[Node.js — Streams]** Export CSV hàng triệu records
- [ ] **[Worker Threads]** Offload CPU-heavy tasks

---

# 📐 Architecture Decision Records (ADR)

> Mỗi quyết định kiến trúc quan trọng cần có ADR. Format: Context → Decision → Consequences.
> Lưu trong `docs/adr/` — interviewer rất impressed khi thấy bạn document trade-offs.

- [ ] `ADR-001`: Redlock vs DB Pessimistic Lock vs Optimistic Lock
- [ ] `ADR-002`: RabbitMQ vs Kafka
- [ ] `ADR-003`: Saga (Choreography) vs 2PC
- [ ] `ADR-004`: JWT + Redis Blocklist vs Session Store
- [ ] `ADR-005`: Cache Aside vs Write-Through
- [ ] `ADR-006`: Outbox Pattern vs Dual Write
- [ ] `ADR-007`: CQRS Read/Write Model Separation
- [ ] `ADR-008`: PgBouncer Transaction Mode vs Session Mode
- [ ] `ADR-009`: Redis DECRBY Atomic vs Redlock cho Flash Sale Stock
- [ ] `ADR-010`: Cursor Pagination vs Offset Pagination

