# Hướng Dẫn Thực Thi Dự Án (Implementation Guide)

File này giải thích **TẠI SAO** và **CÁC BƯỚC CỤ THỂ** cho từng Phase trong [task.md](file:///C:/Users/ddevtk/.gemini/antigravity/brain/c1825d2c-553b-41fe-9d7a-b192d522b049/task.md). Mỗi Phase liệt kê rõ công nghệ sử dụng, kiến thức Senior cần nắm, và câu hỏi phỏng vấn thường gặp.

---

## Yêu cầu phần mềm

| Phần mềm | Phiên bản | Cài đặt |
|---|---|---|
| Node.js | ≥ 20.x LTS | https://nodejs.org |
| Docker Desktop | Latest | https://docker.com |
| Git | Latest | https://git-scm.com |
| VS Code | Latest | https://code.visualstudio.com |
| Postman | Latest | https://postman.com |

---

## Phase 1: Foundation & Infrastructure

### 🎯 Mục tiêu học
Docker, Docker Compose, NestJS, TypeScript Strict, Prisma ORM, Redis, Clean Architecture, PM2, Nginx, Git Conventional Commits.

### 📖 Tại sao phải làm bước này?
- **Docker Compose:** Trong thực tế, hệ thống production có hàng chục service (DB, Cache, Queue, Search...). Docker Compose cho phép khởi động TẤT CẢ bằng 1 lệnh duy nhất `docker compose up`. Bất kỳ developer mới nào join team cũng chạy được project trong 5 phút thay vì mất cả ngày cài đặt.
- **TypeScript Strict Mode:** `"strict": true` bắt lỗi `null`, `undefined`, `any` TẠI lúc code chứ không phải lúc chạy production. Senior phải bật strict mode.
- **Clean Architecture:** Tách Controller → Service → Repository → Database. Khi thay PostgreSQL bằng MongoDB sau này, chỉ cần sửa Repository, KHÔNG sửa Service.
- **Prisma & Multi-file Schema:** ORM hiện đại nhất cho Node.js. Dự án lớn chia nhỏ `schema.prisma` ra thành từng file/module (vd: `user.prisma`, `product.prisma`, `order.prisma`) tránh một file dài vạn dòng khó kiểm soát.
- **Soft-link (relationMode="prisma"):** Không sử dụng ràng buộc khóa ngoại (Foreign Key) cứng dưới tầng Database. Việc này giúp dễ dàng "cắt" hệ thống thành nhiều server siêu nhỏ (Microservices) hoặc Multi-tenant sau này mà không lo bó buộc DB.
- **PM2 Cluster Mode:** Node.js chạy single-thread. PM2 Cluster mode fork nhiều process → tận dụng tất cả CPU cores.
- **PM2 Cluster Mode:** Node.js chạy single-thread. PM2 Cluster mode fork nhiều process → tận dụng tất cả CPU cores.
- **Nginx:** Đứng trước Node.js, xử lý SSL, cân bằng tải giữa nhiều instance.

### 🔧 Công nghệ sử dụng
`Docker` · `Docker Compose` · `NestJS` · `TypeScript` · `Prisma` · `PostgreSQL` · `Redis` · `Nginx` · `PM2` · `ESLint` · `Prettier` · `Husky` · `Commitlint`

### ❓ Câu hỏi phỏng vấn Phase 1
1. "Docker và VM khác nhau thế nào?"
2. "Tại sao TypeScript quan trọng cho dự án lớn?"
3. "Clean Architecture là gì? Tại sao phải tách Controller ra khỏi Business Logic?"
4. "Node.js single-thread thì làm sao chạy trên server 8 cores?"
5. "Nginx đóng vai trò gì trong hệ thống?"

### 🌱 Seeding Strategy (Large-scale, ~1.66 triệu records, ~1GB)

**Packages cần cài (trong `backend/`):**
- `@faker-js/faker` (devDependency) — sinh dữ liệu giả thực tế (tên Việt, email, sản phẩm...)
- `bcrypt` + `@types/bcrypt` — hash password cho seed users

**Kỹ thuật:**
- Batch insert: `createMany()` mỗi batch 5,000 records (tránh OOM)
- Password: hash bcrypt **1 lần** dùng chung tất cả users (seed data, không cần unique password)
- Thứ tự seed: Users → Shops → Products → **ProductAttributes → AttributeValues → ProductSkus** → Inventories → Campaigns → Coupons → Carts → CartItems → Orders → OrderItems
- Cleanup: `deleteMany()` theo thứ tự ngược (con trước, cha sau)

**Tỷ lệ records thực tế:**

| Bảng | Records | Lý do |
|------|---------|-------|
| users | 100k | Base entity |
| shops | 5k | ~5% users là seller |
| products | 100k | ~20 products/shop |
| product_attributes | 150k | ~3 attributes/product (Màu, Size, Dung lượng) |
| attribute_values | 600k | ~4 values/attribute |
| product_skus | 500k | ~5 SKU/product (tổ hợp attribute) |
| inventories | 500k | 1-1 với SKU (KHÔNG còn 1-1 với product) |
| campaigns | 50 | Số chiến dịch hợp lý |
| coupons | 5k | ~100 coupon/campaign |
| carts | 50k | ~50% users có cart |
| cart_items | 200k | ~4 items/cart (có skuId) |
| orders | 300k | ~3 orders/user |
| order_items | 800k | ~2.6 items/order (có skuId + skuInfo) |

### ✅ Tiêu chí hoàn thành
- [x] `docker compose up -d` → tất cả container healthy
- [ ] NestJS chạy `localhost:3000`, Next.js chạy `localhost:5173`
- [x] Prisma migrate thành công, có bảng trong PostgreSQL
- [x] Prisma seed chạy thành công (~1.66 triệu records)
- [x] Redis kết nối thành công từ NestJS

---

## Phase 2: Auth & API Design

### 🎯 Mục tiêu học
JWT, Refresh Token Rotation, bcrypt, RBAC, Swagger/OpenAPI, Validation Pipe, Exception Filter, Interceptor, Rate Limiting, TypeScript nâng cao (Generics, Utility Types, Declaration Merging, Type Guards, Const Assertions, Discriminated Unions).

### 📖 Tại sao phải làm bước này?
- **JWT + Refresh Token Rotation:** Access Token ngắn hạn (15 phút) giảm thiệt hại nếu bị đánh cắp. Refresh Token dùng để lấy Access Token mới mà không cần login lại. Rotation = mỗi lần refresh sinh cả cặp mới → Refresh Token cũ bị vô hiệu hóa.
- **RBAC Guard:** Admin mới được tạo/sửa/xóa sản phẩm. User bình thường chỉ xem và đặt hàng.
- **Swagger:** Sinh tài liệu API tự động để team Frontend đọc mà không cần hỏi Backend. Đây là dấu hiệu của Senior: biết làm việc nhóm.
- **Global Exception Filter:** MỌI lỗi đều trả format giống nhau: `{ success, statusCode, message }`. Frontend không cần xử lý 10 format lỗi khác nhau.
- **TypeScript Generics:** Viết `ResponseDto<T>` 1 lần, dùng cho `ResponseDto<Product[]>`, `ResponseDto<User>`, `ResponseDto<Order>`.
- **Rate Limiting (Redis):** Một IP gửi 1000 request/giây → Redis đếm và chặn. Chống DDoS tầng application.

### 🔧 Công nghệ sử dụng
`JWT` · `bcrypt` · `Redis` · `Swagger/OpenAPI` · `class-validator` · `class-transformer` · `TypeScript Generics` · `TypeScript Utility Types` · `TypeScript Declaration Merging` · `TypeScript Type Guards` · `TypeScript Const Assertions` · `NestJS Guard` · `NestJS Pipe` · `NestJS Filter` · `NestJS Interceptor` · `NestJS Decorator`

### ❓ Câu hỏi phỏng vấn Phase 2
1. "JWT lưu ở đâu? localStorage hay cookie? Tại sao?"
2. "Access Token hết hạn thì client xử lý thế nào?"
3. "Token Rotation là gì? Giải quyết vấn đề gì?"
4. "Giải thích sự khác nhau giữa Guard, Middleware, Interceptor, Pipe trong NestJS?"
5. "TypeScript Generics dùng để làm gì? Cho ví dụ?"
6. "Rate Limiting implement bằng thuật toán gì? (Fixed Window / Sliding Window / Token Bucket)"

### ✅ Tiêu chí hoàn thành
- [ ] Register → Login → nhận token → gọi protected API → thành công
- [ ] Swagger UI hiển thị tất cả endpoints tại `/api/docs`
- [ ] Gửi data sai format → nhận lỗi validation chuẩn
- [ ] Gọi API admin bằng user token → bị 403 Forbidden
- [ ] Bắn nhiều request → bị 429 Too Many Requests

---

## Phase 3: Product CRUD, Variant/SKU & File Upload

### 🎯 Mục tiêu học
Repository Pattern, Soft Delete, **Product Variant/SKU Pattern (Shopee/Tiki)**, MinIO (S3-compatible), Presigned URL, Node.js Streams, Utility Types (`Partial<T>`), **Nested DTO Validation**, **Transaction cho multi-table create**.

### 📖 Tại sao phải làm bước này?
- **Repository Pattern:** Tách DB query ra class riêng. Service chỉ gọi `repository.findById(id)`, không biết bên trong là SQL hay NoSQL. Khi đổi DB → chỉ sửa Repository.
- **Soft Delete:** Không bao giờ `DELETE FROM products` thật. Set `deleted_at = now()`. Dữ liệu vẫn còn, có thể khôi phục, và giữ foreign key integrity.
- **Product Variant/SKU:** Mọi hệ thống e-commerce lớn (Shopee/Tiki). Một sản phẩm có nhiều biến thể (màu, size, dung lượng) với giá riêng, kho riêng, ảnh riêng. Nếu không thiết kế từ đầu → phải refactor toàn bộ Cart, Order, Inventory, Search khi hệ thống lớn.
- **Presigned URL:** Frontend upload ảnh TRỰC TIẾP lên MinIO (S3), không đi qua NestJS → giảm 90% bandwidth cho Backend server.
- **Streams:** Upload file 100MB mà chỉ tốn 1MB RAM bằng cách đọc theo chunk thay vì load cả file.

### 📚 Kiến trúc Product Variant (Shopee Pattern)

```
 Product (sản phẩm gốc: "iPhone 15")
 ├── ProductAttribute ("Định nghĩa loại thuộc tính")
 │   ├── "Màu sắc"  → AttributeValue: "Đỏ", "Xanh", "Đen"
 │   └── "Dung lượng" → AttributeValue: "128GB", "256GB"
 │
 ├── ProductSku (tổ hợp cụ thể = 1 món hàng bán)
 │   ├── SKU "IP15-RED-128"  → price: 25tr, inventory: 50
 │   ├── SKU "IP15-RED-256"  → price: 28tr, inventory: 30
 │   └── SKU "IP15-BLUE-128" → price: 25tr, inventory: 40
 │
 └── FileReference (entityType=SKU_IMAGE, entityId=skuId)
     ├── Ảnh SKU "Đỏ" → gallery 5 ảnh màu đỏ
     └── Ảnh SKU "Xanh" → gallery 5 ảnh màu xanh
```

**Key points:**
- `Product` KHÔNG còn `price`, `originalPrice`, `imageUrl` → chuyển xuống `ProductSku`
- `Inventory` tính theo **SKU** (không phải Product) → mỗi màu/size có kho riêng
- `CartItem` và `OrderItem` phải có `skuId` → biết khách mua màu/size nào
- `FileReference.entityId = skuId` + `entityType = SKU_IMAGE` → gallery ảnh riêng per-variant

### 🔧 Công nghệ sử dụng
`NestJS` · `Prisma` · `PostgreSQL` · `MinIO` · `Presigned URL` · `Node.js Streams` · `TypeScript Utility Types` · `Next.js` · `JSON column (PostgreSQL)` · `Nested DTO Validation`

### ❓ Câu hỏi phỏng vấn Phase 3
1. "Repository Pattern là gì? Giải quyết vấn đề gì?"
2. "Tại sao dùng Presigned URL thay vì upload qua Backend?"
3. "Node.js Streams hoạt động như nào? Cho ví dụ?"
4. "Soft Delete vs Hard Delete: khi nào dùng cái nào?"
5. **"Thiết kế hệ thống Product Variant cho e-commerce. Bảng nào cần tạo? Inventory tính theo Product hay SKU?"**
6. **"Làm sao lưu ảnh riêng cho từng variant màu sắc? (Shopee click màu đỏ → gallery đổi ảnh)"**
7. **"Tại sao không lưu URL trực tiếp trong DB? Lưu gì thay thế?"**

### ✅ Tiêu chí hoàn thành
- [ ] CRUD Product + Variants hoạt động, tạo Product với Attributes + SKUs trong 1 API call
- [ ] Mỗi SKU có giá riêng, gallery ảnh riêng hiển thị trên Next.js
- [ ] Delete product → cascade soft-delete tất cả SKUs + Attributes
- [ ] Upload ảnh qua Presigned URL thành công, gắn vào SKU cụ thể

---

## Phase 4: Search & Database Indexing

### 🎯 Mục tiêu học
Elasticsearch (Inverted Index, Analyzer, Mapping, Relevance Scoring), PostgreSQL Indexing (B-Tree, Hash, Composite, Partial, Covering, GIN), EXPLAIN ANALYZE, Cursor Pagination, Connection Pooling, N+1 Problem, Materialized View, Query Optimization.

### 📖 Tại sao phải làm bước này?
- **Elasticsearch:** PostgreSQL `LIKE '%keyword%'` KHÔNG DÙNG INDEX → quét toàn bảng → chậm kinh khủng với triệu bản ghi. Elasticsearch dùng Inverted Index: "áo thun" → trả kết quả trong <10ms dù có 10 triệu sản phẩm.
- **PostgreSQL Indexing:** Không có index = đọc từng row từ đầu đến cuối (Seq Scan). Có index = nhảy thẳng đến row cần tìm (Index Scan). Hiểu loại index nào tối ưu cho query nào là kỹ năng bắt buộc.
- **EXPLAIN ANALYZE:** Lệnh "thần thánh" để xem PostgreSQL thực sự thực thi query như nào. Seq Scan → chậm. Index Scan → nhanh. Senior phải biết đọc output này.
- **Cursor Pagination:** `OFFSET 10000` → PostgreSQL phải đọc qua 10000 row rồi bỏ đi. Cursor pagination dùng `WHERE id > last_id LIMIT 20` → luôn nhanh bất kể trang bao nhiêu.
- **N+1 Query:** Lấy 100 sản phẩm → rồi loop 100 lần query category cho từng sản phẩm = 101 queries. Fix: 1 query JOIN = 1 query duy nhất.

### 🔧 Công nghệ sử dụng
`Elasticsearch` · `PostgreSQL` · `Prisma` · `B-Tree Index` · `Hash Index` · `Composite Index` · `Partial Index` · `Covering Index` · `GIN Index` · `EXPLAIN ANALYZE` · `Cursor Pagination` · `Connection Pooling` · `Materialized View` · `Next.js`

### ❓ Câu hỏi phỏng vấn Phase 4
1. "Elasticsearch khác gì PostgreSQL Full-text Search?"
2. "Inverted Index hoạt động như nào?"
3. "Khi nào dùng B-Tree, khi nào dùng Hash Index?"
4. "Composite Index có thứ tự cột không? (Leftmost prefix rule)"
5. "EXPLAIN ANALYZE output có gì? Làm sao biết query chậm?"
6. "N+1 Query là gì? Cách fix?"
7. "Cursor Pagination vs Offset Pagination: ưu nhược?"

### ✅ Tiêu chí hoàn thành
- [ ] Search "áo" → trả đúng sản phẩm trong <50ms (Elasticsearch)
- [ ] EXPLAIN ANALYZE cho thấy Index Scan (không phải Seq Scan)
- [ ] Cursor pagination hoạt động đúng

---

## Phase 5: Flash Sale & Concurrency

### 🎯 Mục tiêu học
Redis Caching (Cache Aside, Cache Invalidation, TTL, Cache Stampede), Distributed Lock (Redlock), Race Condition, Optimistic Locking, Pessimistic Locking, Overselling Problem.

### 📖 Tại sao phải làm bước này?
- **Đây là Phase quan trọng nhất của dự án.** Flash Sale = 10,000 người bấm "Mua" cùng lúc. Nếu không xử lý concurrency → bán 200 sản phẩm trong khi kho chỉ còn 100 (Overselling).
- **Inventory Reservation (Kho Giữ Chỗ):** Không gộp chung kho vật lý. Khi khách order, ta tăng `reservedStock`. Khi khách thanh toán thành công, ta trừ `totalStock` và trừ `reservedStock`. Làm vậy hệ thống mới biết khách A đang giữ 2 slot chờ thanh toán, người sau không vào tranh được.
- **Cache Aside:** Check Redis trước. Miss → query DB → write Redis. Giảm 95% DB queries.
- **Distributed Lock:** Nhiều process Node.js cùng kiểm tra "còn hàng không?" → cùng thấy = "còn" → cùng trừ kho → ÂM. Redlock đảm bảo CHỈ 1 process được trừ kho tại 1 thời điểm.
- **Cache Stampede:** Cache hết hạn → 10,000 request đồng loạt chọc DB → DB cháy. Fix: mutex lock khi rebuild cache.

### 🔧 Công nghệ sử dụng
`Redis` · `Redlock` · `Cache Aside` · `Cache Invalidation` · `TTL` · `Cache Stampede Prevention` · `Distributed Lock` · `PostgreSQL Optimistic Locking` · `PostgreSQL Pessimistic Locking` · `Next.js`

### ❓ Câu hỏi phỏng vấn Phase 5
1. **"Làm sao để đảm bảo không bán vượt kho khi Flash Sale?" (Câu hỏi số 1 phỏng vấn)**
2. "Cache Aside vs Write Through: khác nhau thế nào?"
3. "Cache Invalidation khó ở chỗ nào?"
4. "Optimistic Lock vs Pessimistic Lock: khi nào dùng cái nào?"
5. "Cache Stampede là gì? Cách phòng tránh?"
6. "Redis SETNX là gì? Dùng để làm gì?"

### ✅ Tiêu chí hoàn thành
- [ ] Demo: 100 requests đồng thời KHÔNG lock → kho SKU bị âm
- [ ] Demo: 100 requests đồng thời CÓ lock → kho SKU chính xác = 0
- [ ] Cache hit ratio > 90%
- [ ] Order được tạo với đúng `skuId`, kho trừ đúng SKU

---

## Phase 6: Message Queue & Async Processing

### 🎯 Mục tiêu học
RabbitMQ (Exchange, Binding, Queue, ACK, DLQ, Prefetch), Producer/Consumer, Saga Pattern, Outbox Pattern, Idempotency, Decoupling, Backpressure.

### 📖 Tại sao phải làm bước này?
- **Decoupling (Tách rời):** Order Service gọi thẳng Inventory Service → Inventory sập → Order sập theo (cascade failure). Dùng Queue → Order ném message vào Queue rồi trả response NGAY → Inventory nhận message xử lý SAU. Inventory sập → message nằm trong Queue chờ.
- **DLQ:** Message lỗi sau 3 lần retry sẽ chuyển vào Dead Letter Queue. Dev vào kiểm tra, fix lỗi, rồi replay message.
- **Saga Pattern:** Order = (1) Trừ kho + (2) Tạo đơn DB + (3) Ghi payment. Nếu bước 2 lỗi → phải rollback bước 1 (hoàn kho). Saga quản lý chuỗi bước này.
- **Outbox Pattern:** Ghi order vào DB + ghi event vào bảng Outbox TRONG CÙNG TRANSACTION. Worker riêng đọc Outbox gửi lên Queue. Đảm bảo "ghi DB + gửi event" luôn đồng bộ 100%.
- **Idempotency:** Network lỗi → Queue gửi message 2 lần → trừ tiền 2 lần? KHÔNG! Kiểm tra idempotency key → đã xử lý rồi → skip.

### 🔧 Công nghệ sử dụng
`RabbitMQ` · `Exchange` · `Binding` · `ACK/NACK` · `Dead Letter Queue` · `Prefetch` · `Saga Pattern` · `Outbox Pattern` · `Idempotency Key` · `PostgreSQL Transaction` · `Redis`

### ❓ Câu hỏi phỏng vấn Phase 6
1. "RabbitMQ Exchange types có những loại nào? Khi nào dùng cái nào?"
2. "ACK là gì? Nếu Consumer crash trước khi ACK thì sao?"
3. "Dead Letter Queue giải quyết vấn đề gì?"
4. "Saga Pattern là gì? Compensating Transaction là gì?"
5. "Outbox Pattern giải quyết vấn đề gì mà Saga không giải quyết được?"
6. "Idempotency là gì? Implement như nào?"
7. "Backpressure là gì? Prefetch count ảnh hưởng thế nào?"

### ✅ Tiêu chí hoàn thành
- [ ] Đặt hàng → response trả về trong <100ms → Worker xử lý nền
- [ ] Sai lỗi 3 lần → message vào DLQ
- [ ] Order fail → kho rollback đúng (Saga)
- [ ] Gửi trùng message → không xử lý lần 2 (Idempotency)

---

## Phase 7: Realtime Notifications

### 🎯 Mục tiêu học
WebSocket, Socket.IO (Gateway, Namespace, Room), Redis Adapter (Scale Socket), Redis Pub/Sub, Heartbeat/Ping-Pong.

### 📖 Tại sao phải làm bước này?
- **WebSocket vs REST:** REST = Client hỏi → Server trả lời. WebSocket = Server CHỦNG ĐỘNG đẩy data cho Client bất cứ lúc nào. Ví dụ: "Đơn hàng đã thanh toán!" rớt thẳng vào màn hình.
- **Redis Adapter:** NestJS chạy 3 instances (PM2 cluster). User A kết nối instance 1, Worker chạy trên instance 2. Làm sao instance 2 gửi noti cho User A? → Redis Pub/Sub làm cầu nối: Worker pub vào Redis → instance 1 sub nhận → emit cho User A.
- **Room:** Mỗi user join room `user:123`. Server chỉ emit vào room `user:123` → chỉ user 123 nhận, không broadcast cho tất cả.

### 🔧 Công nghệ sử dụng
`Socket.IO` · `@nestjs/websockets` · `Socket.IO Redis Adapter` · `Redis Pub/Sub` · `Namespace` · `Room` · `Heartbeat` · `Next.js socket.io-client`

### ❓ Câu hỏi phỏng vấn Phase 7
1. "WebSocket khác gì REST API?"
2. "WebSocket vs SSE vs Long Polling: khi nào dùng cái nào?"
3. **"Nếu chạy nhiều instances Node.js thì Socket.IO scale thế nào?" (Câu hỏi cực phổ biến)**
4. "Heartbeat/Ping-Pong dùng để làm gì?"

### ✅ Tiêu chí hoàn thành
- [ ] Worker xử lý xong → Toast hiện trên Next.js NGAY LẬP TỨC
- [ ] Mở 2 tab trình duyệt, login 2 user → mỗi user chỉ nhận noti CỦA MÌNH

---

## Phase 8: Cron Jobs & Webhook

### 🎯 Mục tiêu học
@nestjs/schedule (Cron Decorator), BullMQ (Delayed Job, Queue Dashboard), Webhook Pattern, HMAC Signature Verification.

### 📖 Tại sao phải làm bước này?
- **Cron Job:** Không ai muốn đơn hàng PENDING mãi mãi. Cron quét DB mỗi phút, tự đóng đơn quá 30 phút.
- **BullMQ:** Consumer xử lý tác vụ nặng ngoài request cycle (send email, generate PDF report). Dashboard visual giám sát queue.
- **Webhook:** Cổng thanh toán (Stripe, VNPay) không trả kết quả ngay. Họ gọi NGƯỢC lại URL bạn cung cấp sau khi xử lý xong. Bạn phải verify chữ ký HMAC để chắc chắn request đến từ nguồn tin cậy, không phải hacker giả mạo.

### 🔧 Công nghệ sử dụng
`@nestjs/schedule` · `BullMQ` · `Redis` · `HMAC SHA256` · `Socket.IO` · `PostgreSQL`

### ❓ Câu hỏi phỏng vấn Phase 8
1. "Webhook là gì? Khác gì Polling?"
2. "Làm sao verify Webhook request là authentic?"
3. "Cron job chạy trên nhiều instances thì có bị duplicate không? Fix thế nào?"

### ✅ Tiêu chí hoàn thành
- [ ] Đơn hàng PENDING quá 30 phút → tự CANCELLED + kho rollback + user nhận noti
- [ ] Mock payment callback → verify HMAC → order chuyển PAID

---

## Phase 9: Error Handling & Resilience

### 🎯 Mục tiêu học
Custom Exceptions, Circuit Breaker (3 states), Retry + Exponential Backoff, Timeout Pattern, Bulkhead Pattern, Graceful Shutdown (SIGTERM), Fallback/Graceful Degradation, Node.js Process Signals.

### 📖 Tại sao phải làm bước này?
- **Production system PHẢI chịu được lỗi.** Elasticsearch sập → Search phải fallback sang PostgreSQL LIKE, không được trả lỗi 500.
- **Circuit Breaker:** Elasticsearch lỗi 5 lần → NGẮT MẠCH (không gọi nữa). Sau 30 giây → thử lại 1 lần. Thành công → ĐÓng mạch lại. Tránh request stack up chờ timeout.
- **Graceful Shutdown:** PM2 reload lúc 1000 user đang kết nối. Nếu kill ngay → 1000 request bị mất. Graceful = xử lý nốt request đang chạy → đóng DB → đóng Redis → rồi mới exit.
- **Bulkhead:** Redis pool = 10 connections, PG pool = 20 connections. Redis nghẽn cũng không ăn connection của PG.

### 🔧 Công nghệ sử dụng
`NestJS Exception Filter` · `TypeScript Class Inheritance` · `Circuit Breaker Pattern` · `Exponential Backoff` · `Timeout` · `Bulkhead` · `Graceful Shutdown` · `PM2` · `Node.js Signals (SIGTERM, SIGINT)` · `NestJS OnModuleDestroy`

### ❓ Câu hỏi phỏng vấn Phase 9
1. **"Nếu 1 service trong hệ thống chết thì em xử lý sao?" (Câu hỏi Gold)**
2. "Circuit Breaker có mấy trạng thái? Hoạt động như nào?"
3. "Exponential Backoff là gì? Tại sao không retry đều 1s mỗi lần?"
4. "Graceful Shutdown implement như nào trong Node.js?"

### ✅ Tiêu chí hoàn thành
- [ ] Tắt Elasticsearch container → Search vẫn trả kết quả (từ PG fallback)
- [ ] `pm2 reload` → không mất request nào (Graceful Shutdown)

---

## Phase 10: Observability

### 🎯 Mục tiêu học
Winston (Structured Logging, JSON), Correlation ID, ELK Stack (Logstash → Elasticsearch → Kibana), Prometheus (Metrics, Histogram, Counter, Gauge), Grafana (Dashboard, Alert), Health Check (Terminus), NestJS Interceptor.

### 📖 Tại sao phải làm bước này?
- **"Hệ thống chậm, em tìm nguyên nhân thế nào?"** → Đây là câu hỏi phỏng vấn kinh điển. Trả lời: "Em mở Grafana, xem response time P99. Nếu cao → xem metrics endpoint nào chậm. Trace correlationId trong Kibana → tìm đoạn log lỗi chi tiết".
- **Structured Logging:** Log dạng JSON để Elasticsearch có thể query/filter. Log text thuần → không search được.
- **Correlation ID:** Một request đi qua Controller → Service → Queue → Worker. Tất cả log phải chung 1 ID để trace.
- **Prometheus Metrics:** `http_request_duration_seconds` histogram → tính P50, P95, P99.

### 🔧 Công nghệ sử dụng
`Winston` · `Correlation ID` · `Logstash` · `Elasticsearch` · `Kibana` · `Prometheus` · `prom-client` · `Grafana` · `NestJS Terminus` · `NestJS Interceptor`

### ❓ Câu hỏi phỏng vấn Phase 10
1. **"Hệ thống chậm, em tìm nguyên nhân thế nào?" (Câu hỏi Most Asked)**
2. "Structured Logging là gì? Tại sao log dạng JSON?"
3. "P99 latency là gì? Khác gì P50?"
4. "ELK Stack hoạt động thế nào?"
5. "Health Check dùng để làm gì?"

### ✅ Tiêu chí hoàn thành
- [ ] Kibana hiển thị log application theo thời gian, filter được theo level + correlationId
- [ ] Grafana Dashboard có ≥6 panels (Request Rate, P99, Error Rate, Cache Hit, Queue Depth, WebSocket)
- [ ] Alert gửi khi error rate > 5%

---

## Phase 11: Security & Hardening

### 🎯 Mục tiêu học
Helmet (HTTP Security Headers), CORS, Input Validation, Input Sanitization, Brute-force Protection, bcrypt, XSS/SQL Injection/CSRF prevention.

### 📖 Tại sao phải làm bước này?
- Lớp bảo mật cuối cùng trước khi hệ thống production-ready.
- **Helmet:** 1 dòng code `app.use(helmet())` → tự động set hàng chục HTTP security headers.
- **Brute-force:** Hacker thử 10,000 mật khẩu/phút. Redis đếm số lần login sai → khóa tài khoản sau 5 lần.

### 🔧 Công nghệ sử dụng
`Helmet` · `CORS` · `class-validator` · `bcrypt` · `Redis` · `XSS Prevention` · `SQL Injection Prevention` · `CSRF Prevention`

### ✅ Tiêu chí hoàn thành
- [ ] Response headers có X-Frame-Options, CSP (Helmet)
- [ ] Login sai 5 lần → bị khóa 15 phút
- [ ] Inject script vào input → bị stripped/escaped

---

## Phase 12: Testing & Load Test

### 🎯 Mục tiêu học
Jest (Unit Test, Mocking, Fixtures, Code Coverage), Supertest (Integration/E2E Test), k6/autocannon (Load Test, Stress Test), Grafana Performance Analysis.

### 📖 Tại sao phải làm bước này?
- **Unit Test:** Test logic business RIÊNG LẺ: "Khi stock = 0, hàm trừ kho phải throw InsufficientStockException". Mock tất cả DB, Redis.
- **Integration Test:** Test luồng END-TO-END thật: gọi API → check DB → check response.
- **Load Test:** Bắn 1000 request/s vào Flash Sale endpoint → xem hệ thống chịu bao nhiêu, bottleneck ở đâu. Xem performance trên Grafana TRONG LÚC load test.

### 🔧 Công nghệ sử dụng
`Jest` · `Mocking` · `Fixtures` · `Istanbul/nyc` · `Supertest` · `k6` · `autocannon` · `Grafana`

### ❓ Câu hỏi phỏng vấn Phase 12
1. "Unit Test và Integration Test khác nhau thế nào?"
2. "Mocking là gì? Khi nào nên Mock, khi nào không?"
3. "Code Coverage bao nhiêu là đủ? (Trả lời: 80% line coverage là chuẩn, nhưng chất lượng test quan trọng hơn số %)"

### ✅ Tiêu chí hoàn thành
- [ ] `npm run test` → pass hết
- [ ] `npm run test:cov` → ≥ 80% coverage
- [ ] Load test 1000 req/s → không overselling, P99 < 500ms
- [ ] README.md hoàn chỉnh

---

## Bảng tổng kết: Công nghệ trong từng Phase

| Phase | Công nghệ chính |
|---|---|
| 1. Foundation | Docker, NestJS, TypeScript, Prisma, PostgreSQL, Redis, Nginx, PM2 |
| 2. Auth & API | JWT, bcrypt, Swagger, RBAC, Rate Limiting, TS Generics/Utility Types |
| 3. Product & Upload | Repository Pattern, Soft Delete, MinIO, Presigned URL, Streams |
| 4. Search & Index | Elasticsearch, B-Tree/Hash/Composite/Partial/GIN Index, EXPLAIN, Cursor Pagination |
| 5. Flash Sale | Cache Aside, Redlock, Race Condition, Optimistic/Pessimistic Locking |
| 6. Message Queue | RabbitMQ, Exchange, DLQ, Saga, Outbox, Idempotency, ACK |
| 7. Realtime | Socket.IO, Redis Adapter, Pub/Sub, Room/Namespace, Heartbeat |
| 8. Cron & Webhook | @nestjs/schedule, BullMQ, HMAC Webhook Verification |
| 9. Resilience | Circuit Breaker, Backoff, Timeout, Bulkhead, Graceful Shutdown |
| 10. Observability | Winston, ELK Stack, Prometheus, Grafana, Correlation ID, Health Check |
| 11. Security | Helmet, CORS, Brute-force, Sanitization, XSS/SQLi Prevention |
| 12. Testing | Jest, Supertest, k6, Code Coverage, Grafana Analysis |
| Bonus | GraphQL, gRPC, GitHub Actions CI/CD, K8s, OpenTelemetry, Worker Threads, Streams |

