# Flash Sale Project - Task & Workflow

🚨 **AI AGENT RULES (HƯỚNG DẪN DÀNH CHO BẤT KỲ TRỢ LÝ AI NÀO KHI ĐỌC FILE NÀY)** 🚨
1. **TUYỆT ĐỐI KHÔNG TỰ VIẾT CODE HAY TỰ TẠO FILE**. Trừ khi User ra lệnh rõ ràng: *"Hãy tự viết code cho tôi"* hoặc *"Execute this"*.
2. **VAI TRÒ LÀ MENTOR (NGƯỜI HƯỚNG DẪN)**. Nhiệm vụ của AI là giải thích tư duy, phân tích logic, sau đó đưa ra đoạn code mẫu và yêu cầu / chờ đợi User TỰ TAY gõ lại vào file.
3. Khi User gặp lỗi, nhiệm vụ của AI là chỉ ra dòng lỗi, giải thích tại sao lỗi, và gợi ý cách giải quyết để User tự sửa.
4. LUÔN LUÔN đọc file này và `implementation.md` trước khi bắt đầu tiếp tục công việc.

---

`[ ]` chưa làm · `[/]` đang làm · `[x]` xong
Mỗi bước ghi rõ **[CÔNG NGHỆ]** sử dụng để bạn biết đang học gì.

---

## Phase 1: Foundation & Infrastructure

### 1.1 Docker & Container hóa
- [x] **[Docker]** Cài Docker Desktop, kiểm tra `docker --version`, `docker compose version`
- [x] **[Docker Compose]** Viết `docker-compose.yml` bao gồm tất cả services:
  - [x] PostgreSQL 16 (port 5432) — DB chính
  - [x] Redis 7 (port 6379) — Cache, Lock, Rate Limiting, Pub/Sub
  - [x] RabbitMQ 3 + Management UI (port 5672 + 15672) — Message Queue
  - [ ] Elasticsearch 8 (port 9200) — Search Engine + Log Storage
  - [ ] Kibana 8 (port 5601) — Log Dashboard
  - [ ] Logstash 8 (port 5044) — Log Collector
  - [x] MinIO (port 9000 + 9001 Console) — Object Storage (S3)
  - [ ] Prometheus (port 9090) — Metrics Collector
  - [ ] Grafana (port 3001) — Metrics Dashboard
  - [ ] Nginx (port 80/443) — Reverse Proxy
- [x] **[Docker]** Chạy `docker compose up -d`, verify tất cả container healthy

### 1.2 Backend NestJS
- [x] **[NestJS + TypeScript]** `nest new backend --strict --package-manager npm`
- [x] **[TypeScript]** Bật Strict Mode: cấu hình `tsconfig.json` với `"strict": true`, `"strictNullChecks": true`
- [x] **[ESLint + Prettier]** Setup linting + formatting rules
- [x] **[Git]** Conventional Commits: cài `commitlint` + `husky` pre-commit hook
- [x] **[NestJS]** Thiết kế cấu trúc thư mục **Clean Architecture**:
  ```
  src/
  ├── modules/          # Feature Modules (auth, product, order...)
  │   └── product/
  │       ├── controllers/    # API endpoints
  │       ├── services/       # Business logic
  │       ├── repositories/   # Database access (Repository Pattern)
  │       ├── dto/            # Data Transfer Objects
  │       ├── entities/       # Prisma models / domain entities
  │       └── product.module.ts
  ├── common/           # Shared infrastructure
  │   ├── filters/      # Exception Filters
  │   ├── guards/       # Auth, RBAC, Rate Limit Guards
  │   ├── interceptors/ # Logging, Transform Interceptors
  │   ├── pipes/        # Validation Pipes
  │   ├── decorators/   # Custom Decorators
  │   └── dto/          # Common DTOs (pagination, response format)
  ├── config/           # Configuration module
  └── main.ts
  ```

### 1.3 ORM & Database
- [x] **[Prisma]** `npm install prisma @prisma/client` → setup cấu trúc Multi-file Schema (`prisma/models/`)
- [x] **[Prisma + PostgreSQL]** Xây dựng Bounded Context Models với `relationMode="prisma"` (Soft-link): User, Shop, Product, Inventory, Cart, Discount, Order
- [x] **[Prisma — Product Variant/SKU]** Thêm 3 models mới vào `product.prisma`:
  - [x] **`ProductAttribute`** — Định nghĩa loại thuộc tính ("Màu sắc", "Size", "Dung lượng")
  - [x] **`AttributeValue`** — Giá trị cụ thể ("Đỏ", "XL", "128GB")
  - [x] **`ProductSku`** — Biến thể cụ thể: SKU code + price + originalPrice + JSON attributes
- [x] **[Prisma — Schema Refactor]** Cập nhật models hiện tại cho Variant system:
  - [x] `Product`: xóa `imageUrl`, `price`, `originalPrice` (chuyển xuống SKU)
  - [x] `Inventory`: đổi `productId` → `skuId` (kho tính theo SKU)
  - [x] `CartItem`: đổi `productSku` → `skuId` + `skuInfo` (FK thực thay vì string)
  - [x] `OrderItem`: thêm `skuId` + `skuInfo` (snapshot variant lúc đặt)
- [x] **[Prisma]** Tạo migration đầu tiên: `npx prisma migrate dev --name init`
- [x] **[Prisma]** DB push: `npx prisma db push --force-reset` (reset schema cho SKU)
- [x] **[Prisma]** Viết script Seed data (`prisma/seed.ts`) — Multi-process architecture:
  - [x] Users: 50k records (batch 5000, bcrypt hash 1 lần dùng chung)
  - [x] Shops: 2.5k records (query sample userId từ DB)
  - [x] Products: 50k records (query sample shopId từ DB, xóa price/originalPrice)
  - [x] ProductAttributes: ~150k records (~3 attributes/product: Màu, Size, Dung lượng)
  - [x] AttributeValues: ~600k records (~4 values/attribute)
  - [x] ProductSkus: ~250k records (cartesian product từ attributes, giới hạn 8 SKU/product)
  - [x] Inventories: ~250k records (1-1 với SKU, tạo cùng lúc trong seed-skus.ts)
  - [x] Campaigns: 25 + Coupons: 2.5k records
  - [x] Carts: 25k + CartItems: 100k records (cập nhật skuId + skuInfo)
  - [x] Orders: 150k + OrderItems: 400k records (cập nhật skuId + skuInfo)
  - [x] Packages: `@faker-js/faker`, `bcrypt`, `tsx` (đã cài)
- [x] **[NestJS + Redis]** Cài `ioredis` + tạo Redis module (injectable service)

### 1.4 Frontend Next.js
- [x] **[Next.js]** `npx create-next-app@latest frontend --typescript --tailwind --eslint --app --src-dir --use-npm --import-alias "@/*" --no-turbopack`
- [x] **[Next.js]** Setup Axios instance với base URL, interceptors cho JWT auto-attach
- [x] **[Next.js]** Tạo cấu trúc thư mục: `app/`, `components/`, `hooks/`, `services/`, `lib/`

### 1.5 Reverse Proxy & Process Manager
- [ ] **[Nginx]** Viết `nginx.conf`: proxy pass `/api` → NestJS, `/` → Next.js build, `/minio` → MinIO
- [ ] **[PM2]** Viết `ecosystem.config.js`: ≥2 instances (Cluster Mode), auto-restart

---

## Phase 2: Auth & API Design

### 2.1 API Standards [RESTful + TypeScript]
- [x] **[TypeScript — Generics]** Viết base `ResponseDto<T>` dùng Generics:
  ```ts
  class ResponseDto<T> { success: boolean; data: T; meta?: PaginationMeta }
  ```
- [x] **[TypeScript — Utility Types]** Viết `PaginationDto` dùng `Pick`, `Partial`
- [x] **[TypeScript — Const Assertion]** Định nghĩa status constants: `as const`
- [x] **[TypeScript — Discriminated Unions]** Viết Result type cho service layer
- [x] **[NestJS]** Cấu hình global prefix `/api/v1` (API Versioning URL-based)
- [x] **[NestJS — Pipe]** Global `ValidationPipe` + `class-validator` + `class-transformer`
- [x] **[NestJS — Filter]** Global `HttpExceptionFilter` → format response lỗi chuẩn `{ success, statusCode, message, errors }`
- [x] **[NestJS — Interceptor]** `TransformInterceptor` → wrap mọi response thành format chuẩn `{ success, data }`

### 2.2 Swagger API Documentation
- [x] **[Swagger / OpenAPI]** `npm install @nestjs/swagger` → setup `SwaggerModule` trong `main.ts`
- [x] **[Swagger]** Gắn decorator `@ApiTags`, `@ApiOperation`, `@ApiResponse`, `@ApiBearerAuth` cho mỗi endpoint
- [x] **[Swagger]** Verify: mở `http://localhost:3000/api/docs` → thấy tài liệu API sinh tự động

### 2.3 Authentication [JWT + Redis + bcrypt]
- [x] **[bcrypt]** Register endpoint: hash password với bcrypt + salt rounds
- [x] **[JWT]** Login endpoint: verify password → Sign JWT Access Token (15 phút) + Refresh Token (7 ngày)
- [x] **[Redis]** Lưu Refresh Token vào Redis (key = userId, value = refreshToken, TTL = 7 ngày)
- [x] **[JWT]** Refresh endpoint: verify Refresh Token → **Token Rotation** (sinh cặp mới, xóa cặp cũ trong Redis)
- [x] **[NestJS — Guard]** `JwtAuthGuard`: verify Access Token từ header `Authorization: Bearer xxx`
- [x] **[TypeScript — Declaration Merging]** Mở rộng Express Request type thêm field `user: { id, role }`
- [x] **[Prisma — Transaction]** Bọc luồng Register bằng `$transaction` để đảm bảo Atomicity (tránh tạo User mà không có Token)

### 2.4 Authorization [RBAC]
- [x] **[TypeScript — Enum]** Định nghĩa `Role` enum: `USER`, `ADMIN`
- [x] **[NestJS — Decorator]** Custom decorator `@Roles('ADMIN')` dùng `SetMetadata`
- [x] **[NestJS — Guard]** `RolesGuard`: check `user.role` với `@Roles` metadata
- [x] **[TypeScript — Type Guard]** Viết `isAdmin(user): user is AdminUser` type guard

### 2.5 Rate Limiting [Redis]
- [x] **[Redis]** Implement Rate Limiting Guard: đếm request/IP trong Redis (Sliding Window algorithm)
- [x] **[NestJS — Guard]** `RateLimitGuard`: check Redis counter, nếu vượt ngưỡng → `429 Too Many Requests`

### 2.6 Frontend Auth [Next.js]
- [x] **[Next.js]** Trang Login form → gọi API → lưu token vào memory (KHÔNG localStorage)
- [x] **[Next.js]** Axios interceptor: auto attach Access Token, auto refresh khi 401
- [x] **[Next.js]** Protected Route component (redirect nếu chưa login)

---

## Phase 3: Product CRUD & File Upload

### 3.1 Product API [NestJS + Prisma + PostgreSQL]
- [x] **[NestJS — Repository Pattern]** `ProductRepository` class chứa mọi DB query (tách khỏi Service)
- [x] **[Prisma + PostgreSQL]** CRUD: `GET /products`, `GET /products/:id`, `POST /products`, `PATCH /products/:id`
- [x] **[Prisma — Soft Delete]** `DELETE /products/:id` → set `deleted_at = now()` thay vì xóa thật
- [x] **[TypeScript — Utility Types]** `CreateProductDto` (tất cả field) vs `UpdateProductDto = Partial<CreateProductDto>`
- [x] **[NestJS — Guard]** `POST`, `PATCH`, `DELETE` products → chỉ cho ADMIN (dùng `@Roles('ADMIN')`)

### 3.1b Product Variant CRUD [NestJS + Prisma] ⚠️ SCHEMA MỚI
- [x] **[NestJS]** Refactor `CreateProductDto` — xóa `price`, `originalPrice`. Thêm `attributes[]` và `skus[]` nested (`ValidateNested` + `@Type`)
- [x] **[NestJS]** Refactor `UpdateProductDto` — OmitType loại attributes/skus, chỉ update name/description
- [x] **[NestJS]** API `POST /products` tạo Product + Attributes + Values + SKUs + Inventories (Prisma nested create)
- [x] **[NestJS]** API `GET /products/:id` trả về include `attributes → values`, `skus → inventory` (orderBy position)
- [x] **[NestJS]** API `GET /products` thêm pagination (skip/take + Promise.all count)
- [x] **[NestJS]** API `PATCH /products/:id/skus/:skuId` — cập nhật giá/trạng thái SKU riêng lẻ (IDOR protection)
- [x] **[NestJS]** API `POST /products/:id/attributes` — thêm thuộc tính mới cho sản phẩm
- [x] **[NestJS]** API `POST /products/:id/skus` — thêm SKU mới (nested create + inventory)
- [x] **[Prisma]** Cascade Soft Delete: xóa Product → soft-delete tất cả SKUs ($transaction)
- [x] **[NestJS — Validation]** Validate: mỗi SKU phải có đủ attribute keys khớp với attributes đã khai báo (BadRequestException)

### 3.2 File Upload [MinIO + Presigned URL]
- [x] **[MinIO]** Cài `minio` npm package, tạo MinIO Client service trong NestJS
- [x] **[MinIO]** API `POST /upload/presigned` → sinh Presigned PUT URL (TTL = 5 phút)
- [x] **[Prisma]** Tạo File Management System (file_objects + file_references) — Checksum dedup, Reference counting
- [x] **[MinIO — statObject]** `confirmUpload` phải gọi `statObject()` verify file tồn tại + size khớp trước khi COMPLETED (chống client gian lận)
- [x] **[NestJS — ConfigService + Joi]** Thay `process.env.MINIO_*!` bằng `ConfigService` + validate env bằng `joi` (fail fast khi thiếu biến)
- [x] **[MinIO — SKU_IMAGE]** Thêm `FILE_TYPE.SKU_IMAGE = 7` + `FILE_RULES` vào `minio.constants.ts` — ảnh riêng cho variant/SKU
- [ ] **[NestJS]** API upload ảnh cho SKU: `confirmUpload` với `entityType=SKU_IMAGE`, `entityId=skuId`
- [ ] **[MinIO — Streaming]** (Nâng cao) API upload file qua backend dùng Node.js Streams (không load hết RAM)
- [ ] **[Next.js]** Frontend nhận Presigned URL → upload ảnh trực tiếp lên MinIO (fetch PUT)

### 3.3 Frontend Product [Next.js]
- [x] **[Next.js]** Trang danh sách sản phẩm: fetch API, hiển thị card grid (giá hiển thị = range min-max từ SKUs)
- [x] **[Next.js]** Trang chi tiết sản phẩm + Variant Selector (click Màu Đỏ → gallery đổi sang ảnh đỏ)
- [/] **[Next.js]** Admin: form tạo/sửa sản phẩm + thêm Attributes + SKUs + upload ảnh gallery per-SKU

---

## Phase 4: Search & Database Indexing

### 4.1 PostgreSQL Indexing [PostgreSQL]
- [ ] **[PostgreSQL — B-Tree]** Tạo index: `CREATE INDEX idx_users_email ON users(email)`
- [ ] **[PostgreSQL — Composite]** Index cho SKU: `CREATE INDEX idx_skus_product_status ON product_skus(product_id, status)`
- [ ] **[PostgreSQL — Partial]** `CREATE INDEX idx_active_products ON products(name) WHERE deleted = 0`
- [ ] **[PostgreSQL — GIN]** `CREATE INDEX idx_sku_attributes ON product_skus USING gin(attributes)` (cột JSON attributes trong SKU)
- [ ] **[PostgreSQL — Covering]** `CREATE INDEX idx_orders_user ON orders(user_id) INCLUDE (total_price, status)`
- [ ] **[PostgreSQL — EXPLAIN ANALYZE]** Chạy query ĐÃ CÓ index vs CHƯA CÓ index → so sánh tốc độ
- [ ] **[Prisma — Cursor Pagination]** Viết API `GET /products?cursor=xxx&limit=20` thay cho OFFSET pagination

### 4.2 Elasticsearch Setup [Elasticsearch]
- [ ] **[Elasticsearch]** Cài `@elastic/elasticsearch` npm package, tạo Elasticsearch service
- [ ] **[Elasticsearch — Mapping]** Định nghĩa index mapping cho Product + SKU (nested object):
  ```json
  { "name": { "type": "text", "analyzer": "standard" },
    "description": { "type": "text" },
    "skus": { "type": "nested", "properties": {
      "sku": { "type": "keyword" },
      "price": { "type": "float" },
      "attributes": { "type": "keyword" }
    }}}
  ```
- [ ] **[Elasticsearch — Analyzer]** Tạo custom Analyzer (lowercase + edge_ngram tokenizer cho autocomplete)
- [ ] **[Elasticsearch — Sync]** Khi `POST/PATCH/DELETE` Product/SKU trong PostgreSQL → đồng thời index/update/delete document trong Elasticsearch
- [ ] **[Elasticsearch — Filter]** Filter theo attribute: `GET /search?q=áo&color=Đỏ&size=XL` → nested query trên SKU attributes

### 4.3 Full-text Search API [Elasticsearch + NestJS]
- [ ] **[Elasticsearch]** API `GET /search?q=keyword` → query Elasticsearch `multi_match` trên (name, description)
- [ ] **[Elasticsearch — Relevance Scoring]** Kết quả tự động xếp hạng theo BM25 score
- [ ] **[Elasticsearch — Inverted Index]** Hiểu: search "áo thun" tìm được "Áo Thun Nam Cotton" nhờ inverted index + analyzer
- [ ] **[Elasticsearch — Price Range]** Hiển thị giá sản phẩm = range min-max từ SKUs (vd: "250,000đ - 350,000đ")

### 4.4 Database Optimization [PostgreSQL]
- [ ] **[Prisma — Connection Pooling]** Cấu hình `connection_limit` trong `DATABASE_URL`
- [ ] **[PostgreSQL — Query Optimization]** Refactor mọi query: tránh `SELECT *`, chỉ `select` cột cần
- [ ] **[Prisma]** Fix N+1 Query: `GET /products` phải include `skus → inventory` trong 1 query, không loop
- [ ] **[PostgreSQL — Materialized View]** Tạo Materialized View cho thống kê sản phẩm bán chạy (tính theo SKU sold)

### 4.5 Frontend Search [Next.js]
- [ ] **[Next.js]** Thanh tìm kiếm với debounce (300ms) → gọi Search API → hiển thị kết quả
- [ ] **[Next.js]** Filter sidebar: lọc theo Màu sắc, Size, Khoảng giá (faceted search)

---

## Phase 5: Flash Sale & Concurrency

### 5.1 Caching [Redis]
- [ ] **[Redis — Cache Aside]** Khi `GET /products/:id`: check Redis trước → miss → query PostgreSQL (include SKUs) → ghi Redis (TTL = 5 phút)
- [ ] **[Redis — Cache Invalidation]** Khi `PATCH/DELETE` Product/SKU → xóa cache tương ứng trong Redis
- [ ] **[Redis — TTL]** Hiểu và cấu hình TTL phù hợp cho từng loại data
- [ ] **[Redis]** Cache Flash Sale inventory **per-SKU**: `HSET flash_sale:sku:{skuId} stock 100 reserved 0`
- [ ] **[Inventory Reservation]** Áp dụng pattern Giữ chỗ **per-SKU**: chốt đơn tăng `reservedStock` của SKU, thanh toán xong trừ `totalStock` và `reservedStock`, hủy đơn giảm `reservedStock`

### 5.2 Concurrency Control [Redis + Redlock]
- [ ] **[Redis]** Demo **Race Condition KHÔNG CÓ LOCK**: viết script bắn 100 request song song trừ kho SKU → kho bị ÂM
- [ ] **[Redis — Distributed Lock (Redlock)]** Cài `redlock` package, lock **per-SKU**:
  ```ts
  const lock = await redlock.acquire([`lock:sku:${skuId}`], 5000);
  try { /* trừ kho SKU */ } finally { await lock.release(); }
  ```
- [ ] **[Redis]** Demo **CÓ LOCK**: bắn 100 request → kho ĐÚNG (không âm)
- [ ] **[PostgreSQL — Optimistic Locking]** Thêm cột `version` vào ProductSku. Update WHERE version = N → fail nếu version đã đổi
- [ ] **[PostgreSQL — Pessimistic Locking]** Demo `SELECT ... FOR UPDATE` khóa row Inventory (by skuId) khi đọc

### 5.3 Flash Sale Endpoint [NestJS + Redis]
- [ ] **[NestJS]** Endpoint `POST /api/v1/orders` → body phải có `skuId` + `quantity` (KHÔNG dùng `productId`)
- [ ] **[NestJS]** Validate SKU tồn tại + active + thuộc đúng productId trước khi check stock
- [ ] **[Redis — Cache Stampede Prevention]** Implement mutex lock khi rebuild cache SKU

### 5.4 Frontend Flash Sale [Next.js]
- [ ] **[Next.js]** Trang Flash Sale: countdown timer + nút "Mua Ngay" + variant selector (chọn màu/size trước khi mua)
- [ ] **[Next.js]** Hiển thị số lượng tồn kho **per-SKU** (chọn Đỏ = còn 5, chọn Xanh = hết hàng)

---

## Phase 6: Message Queue & Async Processing

### 6.1 RabbitMQ Setup [RabbitMQ + NestJS]
- [ ] **[RabbitMQ]** Cài `@nestjs/microservices` + `amqplib`
- [ ] **[RabbitMQ — Exchange]** Tạo Exchange type `topic` (để route message theo pattern)
- [ ] **[RabbitMQ — Binding]** Bind Exchange → Queue `order_processing` với routing key `order.placed`
- [ ] **[RabbitMQ — DLQ]** Tạo Dead Letter Exchange + Dead Letter Queue, config x-dead-letter-exchange

### 6.7 File Garbage Collection Worker [RabbitMQ + MinIO] ⚠️ NỢ TỪ PHASE 3
- [ ] **[RabbitMQ — Producer]** Khi `deleteFileReference` trừ `refCount` về 0 → publish message `file.garbage_collect` vào Queue
- [ ] **[RabbitMQ — Consumer]** Worker nhận message → gọi `minioClient.removeObject()` xóa file vật lý trên MinIO → xóa dòng `FileObject` trong DB

### 6.2 Producer (Bên gửi) [RabbitMQ]
- [ ] **[RabbitMQ — Producer]** Trong `POST /orders`: sau khi trừ kho Redis → publish message `OrderPlaced` vào Exchange
- [ ] **[NestJS]** Trả response NGAY cho client: `{ success: true, message: "Đơn hàng đang xử lý", orderId: "..." }`
- [ ] **[Idempotency Key]** Sinh unique `idempotencyKey` cho mỗi order, gắn vào message header

### 6.3 Consumer / Worker (Bên nhận) [RabbitMQ + PostgreSQL]
- [ ] **[RabbitMQ — Consumer]** Worker lắng nghe Queue `order_processing`, nhận message
- [ ] **[RabbitMQ — ACK]** Xử lý xong → gửi ACK. Nếu crash giữa chừng → message tự quay lại Queue (nack)
- [ ] **[PostgreSQL — Transaction]** Dùng Prisma `$transaction` ghi Order + OrderItems vào DB (all or nothing)
- [ ] **[Idempotency]** Trước khi xử lý, check idempotencyKey trong DB/Redis. Nếu đã tồn tại → skip (chống xử lý trùng)

### 6.4 Error Handling trong Queue [RabbitMQ]
- [ ] **[RabbitMQ — Retry]** Nếu xử lý lỗi → reject message → tự retry (max 3 lần, đếm bằng header `x-retry-count`)
- [ ] **[RabbitMQ — Dead Letter Queue]** Sau 3 lần retry vẫn lỗi → message tự chuyển vào DLQ
- [ ] **[RabbitMQ — Backpressure]** Cấu hình `prefetch` = 10 (mỗi Worker chỉ nhận tối đa 10 message chưa ACK)

### 6.5 Saga Pattern [RabbitMQ + Redis]
- [ ] **[Saga Pattern]** Nếu ghi DB thất bại → bắn event `OrderFailed`:
  - [ ] **[Redis]** Compensating Transaction: rollback tồn kho Redis (`HINCRBY flash_sale:product_id stock 1`)
  - [ ] **[PostgreSQL]** Đánh dấu order status = `FAILED`

### 6.6 Outbox Pattern [PostgreSQL + RabbitMQ]
- [ ] **[PostgreSQL — Outbox]** Ghi event vào bảng `outbox` CÙNG transaction với Order (đảm bảo atomic)
- [ ] **[NestJS — Cron]** Worker riêng poll bảng `outbox` → gửi message lên RabbitMQ → đánh dấu `sent = true`

---

## Phase 7: Realtime Notifications

### 7.1 Socket.IO Backend [Socket.IO + NestJS]
- [ ] **[Socket.IO]** Cài `@nestjs/websockets` + `@nestjs/platform-socket.io`
- [ ] **[NestJS — Gateway]** Tạo `NotificationGateway` với decorator `@WebSocketGateway`
- [ ] **[Socket.IO — Namespace]** Dùng namespace `/notifications` cho thông báo order
- [ ] **[Socket.IO — Room]** Mỗi user join room = `user:{userId}`. Server emit vào đúng room

### 7.2 Scale Realtime [Socket.IO + Redis]
- [ ] **[Socket.IO — Redis Adapter]** Cài `@socket.io/redis-adapter` → Socket.IO dùng Redis Pub/Sub để sync giữa nhiều instance NestJS
- [ ] **[Redis — Pub/Sub]** Hiểu: khi Worker publish "order done" vào Redis channel → TẤT CẢ NestJS instances nhận được → instance nào giữ socket connection của user đó sẽ emit

### 7.3 Socket.IO Events [Socket.IO]
- [ ] **[Socket.IO]** Khi Worker xử lý order xong → publish Redis → Gateway emit `order:success` hoặc `order:failed` vào room user
- [ ] **[Socket.IO — Heartbeat]** Cấu hình `pingInterval` + `pingTimeout` để phát hiện client disconnect
- [ ] **[Socket.IO]** Handle `reconnect`: client tự reconnect + rejoin room

### 7.4 Frontend Realtime [Next.js + Socket.IO]
- [ ] **[Next.js + Socket.IO]** Cài `socket.io-client`, tạo custom hook `useSocket()`
- [ ] **[Next.js]** Listen event `order:success` → Toast thông báo "Đặt hàng thành công! 🎉"
- [ ] **[Next.js]** Listen event `order:failed` → Toast thông báo "Đặt hàng thất bại ❌"
- [ ] **[Next.js]** Listen event `order:expired` → Toast "Đơn hàng đã hết hạn thanh toán"

---

## Phase 8: Cron Jobs & Webhook

### 8.1 Scheduled Tasks [NestJS Schedule + BullMQ]
- [ ] **[@nestjs/schedule]** Cài module, tạo `TaskScheduleService`
- [ ] **[@nestjs/schedule — Cron]** `@Cron('*/1 * * * *')` → quét đơn hàng PENDING quá 30 phút:
  - [ ] **[PostgreSQL]** Query: `SELECT * FROM orders WHERE status = 'PENDING' AND created_at < NOW() - INTERVAL '30 minutes'`
  - [ ] **[Redis]** Rollback tồn kho: `HINCRBY flash_sale:product_id stock N`
  - [ ] **[PostgreSQL]** Update status → `CANCELLED`
  - [ ] **[Socket.IO]** Bắn event `order:expired` cho user
- [ ] **[@nestjs/schedule — Cron]** Dọn rác PENDING FileObject ⚠️ NỢ TỪ PHASE 3: `@Cron('0 3 * * *')` chạy 3h sáng → quét `FileObject` có `status=PENDING` và `createdAt` > 1 tiếng → gọi `minioClient.removeObject()` xóa file trên MinIO (nếu có) → xóa dòng DB
- [ ] **[BullMQ + Redis]** Tạo Delayed Job: sau khi tạo order → schedule job "check_payment" sau 30 phút
- [ ] **[BullMQ]** Queue Dashboard: cài `@bull-board/nestjs` để xem trạng thái job trên web UI

### 8.2 Webhook (Nhận callback thanh toán) [NestJS + HMAC]
- [ ] **[NestJS]** Tạo Mock Payment Service (giả lập cổng thanh toán): endpoint `POST /mock-payment/charge`
- [ ] **[NestJS]** Mock Payment gọi Webhook callback `POST /api/v1/webhooks/payment` sau 5 giây (dùng setTimeout)
- [ ] **[HMAC SHA256]** Mock Payment ký payload bằng HMAC-SHA256 với secret key
- [ ] **[NestJS]** Webhook receiver: verify HMAC signature → đảm bảo request đến từ Payment Gateway thật
- [ ] **[PostgreSQL]** Cập nhật order status → `PAID`
- [ ] **[Socket.IO]** Bắn event → Next.js hiển thị "Thanh toán thành công! ✅"

---

## Phase 9: Error Handling & Resilience

### 9.1 Custom Exceptions [NestJS + TypeScript]
- [ ] **[NestJS — Filter]** Viết `AllExceptionsFilter` (@Catch()) bắt mọi loại exception kể cả unexpected
- [ ] **[TypeScript]** Tạo custom exception classes kế thừa `HttpException`:
  - `InsufficientStockException` (hết hàng)
  - `OrderExpiredException` (đơn quá hạn)
  - `DuplicateOrderException` (đơn trùng idempotency key)
  - `WebhookVerificationException` (chữ ký webhook sai)

### 9.2 Resilience Patterns [NestJS + Redis]
- [ ] **[Timeout Pattern]** Đặt timeout cho mọi external call:
  - Axios HTTP call: `timeout: 5000`
  - Prisma query: `query_engine_timeout` trong connection string
  - Redis command: `connectTimeout`, `commandTimeout`
- [ ] **[Retry + Exponential Backoff]** Viết utility `retryWithBackoff(fn, maxRetries=3)`: delay 1s → 2s → 4s
  - Áp dụng cho: gọi Elasticsearch sync, gọi MinIO, gọi Mock Payment API
- [ ] **[Circuit Breaker]** Viết class `CircuitBreaker` (3 trạng thái: CLOSED → OPEN → HALF_OPEN):
  - Khi Elasticsearch lỗi 5 lần liên tiếp → circuit OPEN → trả fallback ngay (không gọi ES nữa)
  - Sau 30 giây → HALF_OPEN → thử 1 request → thành công → CLOSED (hoạt động lại)
- [ ] **[Fallback / Graceful Degradation]** Khi Elasticsearch circuit OPEN → Fallback sang query PostgreSQL LIKE '%keyword%'
- [ ] **[Bulkhead Pattern]** Tạo connection pool RIÊNG cho mỗi external service (Redis pool, PG pool, ES pool). Một cái nghẽn không ảnh hưởng cái khác

### 9.3 Graceful Shutdown [NestJS + PM2]
- [ ] **[Node.js — Process Signals]** Bắt `SIGTERM`, `SIGINT` trong `main.ts`:
  ```ts
  app.enableShutdownHooks(); // NestJS built-in
  ```
- [ ] **[NestJS — OnModuleDestroy]** Implement `OnModuleDestroy` cho Redis, RabbitMQ, Prisma modules → đóng connection sạch sẽ
- [ ] **[PM2]** Test: `pm2 reload backend` → verify request đang xử lý không bị mất (zero-downtime)

---

## Phase 10: Observability (Giám sát)

### 10.1 Structured Logging [Winston]
- [ ] **[Winston]** Cài `winston` + `nest-winston`, thay thế default logger
- [ ] **[Winston — JSON Format]** Cấu hình log format JSON:
  ```json
  { "timestamp": "...", "level": "info", "message": "...", "correlationId": "abc-123", "method": "POST", "url": "/orders", "statusCode": 201, "duration": "45ms" }
  ```
- [ ] **[NestJS — Interceptor]** `LoggingInterceptor`: tự động log mọi request/response (method, url, status, duration)
- [ ] **[Correlation ID]** Tạo middleware sinh UUID `correlationId` cho mỗi request, truyền qua mọi service/log

### 10.2 ELK Stack [Logstash + Elasticsearch + Kibana]
- [ ] **[Logstash]** Viết `logstash.conf`: input (đọc log file / TCP) → filter (parse JSON) → output (ghi vào Elasticsearch)
- [ ] **[Winston]** Cấu hình Winston transport gửi log qua TCP đến Logstash (hoặc ghi file để Filebeat đọc)
- [ ] **[Kibana]** Tạo Index Pattern `app-logs-*` trong Kibana
- [ ] **[Kibana]** Tạo Dashboard: filter log theo `level=error`, search theo `correlationId`, biểu đồ error theo thời gian

### 10.3 Prometheus Metrics [Prometheus + NestJS]
- [ ] **[Prometheus]** Cài `prom-client` + `@willsoto/nestjs-prometheus`
- [ ] **[Prometheus]** Expose endpoint `GET /metrics` với các metrics:
  - `http_request_duration_seconds` (Histogram — response time)
  - `http_requests_total` (Counter — tổng số request, label theo method + status)
  - `active_websocket_connections` (Gauge — số kết nối Socket.IO đang mở)
  - `rabbitmq_queue_depth` (Gauge — số message chờ xử lý)
  - `redis_cache_hit_total` / `redis_cache_miss_total` (Counter — cache hit/miss ratio)
- [ ] **[Prometheus]** Cấu hình `prometheus.yml`: scrape NestJS `/metrics` mỗi 15 giây

### 10.4 Grafana Dashboard [Grafana]
- [ ] **[Grafana]** Add Prometheus data source
- [ ] **[Grafana]** Tạo Dashboard với panels:
  - Request Rate (req/s) theo thời gian
  - Response Time P50, P95, P99
  - Error Rate (%)
  - Cache Hit Ratio (%)
  - RabbitMQ Queue Depth
  - Active WebSocket Connections
- [ ] **[Grafana — Alert]** Tạo Alert rules:
  - Error Rate > 5% trong 5 phút → Alert
  - Response Time P99 > 2s → Alert
  - Queue Depth > 1000 → Alert

### 10.5 Health Check [NestJS]
- [ ] **[NestJS — Terminus]** Cài `@nestjs/terminus`, tạo `HealthController`
- [ ] **[Health Check]** Endpoint `GET /health` check: PostgreSQL connection, Redis ping, RabbitMQ connection, Elasticsearch cluster health
- [ ] **[Health Check]** Endpoint `GET /ready` → chỉ trả OK khi TẤT CẢ dependency sẵn sàng
- [ ] **[Nginx]** Cấu hình Nginx health check upstream dựa trên `/health`

---

## Phase 11: Security & Hardening

### 11.1 HTTP Security [Helmet + CORS]
- [ ] **[Helmet]** Cài `helmet` middleware → tự động set Security Headers (X-Frame-Options, X-Content-Type-Options, CSP...)
- [ ] **[CORS]** Cấu hình `app.enableCors({ origin: ['http://localhost:5173'], credentials: true })`

### 11.2 Input Security [class-validator + Sanitization]
- [ ] **[class-validator]** Mọi DTO đều có decorator validate: `@IsString()`, `@IsEmail()`, `@IsInt()`, `@Min(0)`, `@MaxLength(255)`
- [ ] **[Sanitization]** Cài `class-sanitizer` hoặc custom pipe: strip HTML tags, escape special characters (chống XSS)
- [ ] **[SQL Injection]** Verify: Prisma dùng parameterized queries mặc định → safe. Test thử inject `'; DROP TABLE users;--`

### 11.3 Brute-force & Account Security [Redis + bcrypt]
- [ ] **[Redis]** Brute-force protection: key `login_attempts:{email}`, increment mỗi lần login fail
  - 5 lần sai → khóa 15 phút (`TTL = 900`)
  - Login thành công → xóa key
- [ ] **[bcrypt]** Verify salt rounds ≥ 10 (cân bằng bảo mật vs performance)

### 11.4 CSRF Protection [Double Submit Cookie]
- [ ] **[NestJS — Middleware]** Tạo CSRF token middleware: sinh `randomUUID()` → set vào cookie (KHÔNG httpOnly, JS phải đọc được)
- [ ] **[NestJS — Guard]** `CsrfGuard`: so sánh header `X-CSRF-Token` với cookie `csrf` → reject nếu không khớp
- [ ] **[NestJS]** Áp dụng `CsrfGuard` cho các endpoint action quan trọng: `POST /orders`, `DELETE /products`, `PATCH /users`
- [ ] **[Next.js]** Axios interceptor: đọc csrf cookie → tự gắn header `X-CSRF-Token` cho mọi POST/PUT/PATCH/DELETE

---

## Phase 12: Testing & Load Test

### 12.1 Unit Test [Jest]
- [ ] **[Jest — Mocking]** Test `OrderService`: mock `RedisService`, `PrismaService`, `RabbitMQService`
- [ ] **[Jest]** Test Redis Lock logic: verify lock acquire/release, verify stock không bị âm
- [ ] **[Jest]** Test `CircuitBreaker` class: verify 3 states (CLOSED → OPEN → HALF_OPEN)
- [ ] **[Jest]** Test Webhook signature verification: valid signature → pass, invalid → reject
- [ ] **[Jest — Fixture]** Tạo test fixtures: mock user data, mock product data

### 12.2 Integration Test (E2E) [Jest + Supertest]
- [ ] **[Supertest]** Test full auth flow: Register → Login → nhận token → gọi protected endpoint
- [ ] **[Supertest]** Test order flow: Login → Create Order → kiểm tra stock giảm → kiểm tra DB record
- [ ] **[Supertest]** Test rate limiting: bắn N+1 requests → request cuối nhận 429
- [ ] **[Supertest]** Test validation: gửi invalid data → nhận 400 với error format chuẩn

### 12.3 Load Test [k6 / autocannon]
- [ ] **[k6]** Viết script load test cho `POST /orders` (Flash Sale scenario):
  - 100 Virtual Users (VU) đồng thời trong 30 giây
  - Verify: không có overselling (stock ≥ 0)
  - Verify: response time P99 < 500ms
- [ ] **[k6]** Nâng lên 500 VU, 1000 VU → tìm điểm vỡ (bottleneck)
- [ ] **[Grafana]** Xem Dashboard TRONG LÚC chạy load test → phát hiện bottleneck realtime

### 12.4 Code Coverage & Documentation [Istanbul + README]
- [ ] **[Istanbul/nyc]** Chạy `npm run test:cov` → đạt ≥ 80% code coverage
- [ ] **[Markdown]** Viết `README.md`: giới thiệu dự án, cách setup, cách chạy, architecture diagram, screenshots

---

## Bonus (Nếu còn thời gian)

- [ ] **[GraphQL]** Tạo GraphQL API song song REST (Module riêng, dùng `@nestjs/graphql` + Apollo)
- [ ] **[gRPC]** Inter-service communication bằng gRPC + Protocol Buffers
- [ ] **[GitHub Actions — CI/CD]** Pipeline: push code → lint → test → build Docker image → push registry
- [ ] **[Kubernetes]** Viết K8s manifest (Deployment, Service, Ingress, HPA)
- [ ] **[OpenTelemetry]** Distributed Tracing với Jaeger: trace 1 request xuyên suốt mọi service
- [ ] **[SSE]** Implement Server-Sent Events như alternative cho Socket.IO (so sánh ưu/nhược)
- [ ] **[Node.js — Worker Threads]** Offload tác vụ nặng CPU (generate report, image processing) sang Worker Thread
- [ ] **[Node.js — Streams]** Export CSV hàng triệu records bằng Streams (không load hết RAM)

