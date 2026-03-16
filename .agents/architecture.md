# Kiến trúc hệ thống: E-Commerce Flash Sale

Dự án này là một hệ thống thương mại điện tử mini, tập trung vào tính năng Flash Sale để giải quyết tất cả bài toán cấp Senior: chịu tải cao, đồng bộ dữ liệu, xử lý bất đồng bộ, bảo mật, giám sát, và triển khai.

---

## 1. Tech Stack (Công nghệ sử dụng)

| Vai trò | Công nghệ | Mô tả |
|---|---|---|
| Backend Core | **NestJS** (Node.js + TypeScript) | Framework Enterprise: DI, Module, Decorators, Guard, Interceptor, Pipe |
| Frontend | **React.js** (Vite) | Giao diện tối giản, tập trung mô phỏng hành vi user và nhận realtime |
| Relational DB | **PostgreSQL** | Lưu trữ bền vững (Users, Products, Orders). ORM: **Prisma** |
| In-memory Cache & Lock | **Redis** | Caching, Distributed Lock (Redlock), Rate Limiting, Session, Pub/Sub |
| Message Queue | **RabbitMQ** | Hàng đợi bất đồng bộ, Dead Letter Queue, tách rời Order ↔ Inventory ↔ Payment |
| Search Engine | **Elasticsearch** | Full-text Search sản phẩm, Inverted Index |
| Realtime | **Socket.IO** | Đẩy thông báo tức thời, scale bằng Redis Adapter |
| Object Storage | **MinIO** (Self-hosted S3) | Upload ảnh sản phẩm, Presigned URL, Streaming Upload |
| API Documentation | **Swagger (OpenAPI)** | Tự động sinh tài liệu API từ NestJS Decorators |
| Scheduled Tasks | **@nestjs/schedule** + **BullMQ** | Cron jobs, delayed jobs (tự đóng đơn quá hạn) |
| Logging | **Winston** + **ELK Stack** | Structured Logging (JSON) → Logstash → Elasticsearch → Kibana |
| Monitoring | **Prometheus + Grafana** | Metrics (CPU, RAM, Response Time, Queue Depth) + Alert |
| Process Manager | **PM2** | Cluster mode, auto-restart, zero-downtime reload |
| Reverse Proxy | **Nginx** | SSL Termination, Load Balancing, Static File Serving |
| DevOps | **Docker & Docker Compose** | Container hóa toàn bộ hệ thống chạy bằng 1 lệnh |
| CI/CD | **GitHub Actions** | Auto lint → test → build → deploy khi push code |
| Testing | **Jest** + **Supertest** + **k6** | Unit Test, Integration Test (E2E), Load Test |

---

## 2. System Architecture (Kiến trúc hệ thống)

Thiết kế theo mô hình **Event-Driven Architecture** kết hợp **Modular Monolith**.

### 2.1 Sơ đồ tổng quan (Architecture Diagram)

```
┌─────────────────────────────────────────────────────────────────────┐
│                         INTERNET / CLIENT                          │
│                    React.js (Vite) + Socket.IO Client              │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTPS
                               ▼
┌──────────────────────────────────────────────────────────────────────┐
│                        NGINX (Reverse Proxy)                        │
│              SSL Termination • Load Balancing • Static Files        │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTP
                               ▼
┌──────────────────────────────────────────────────────────────────────┐
│                     NestJS APPLICATION (PM2 Cluster)                │
│                                                                      │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌──────────────┐  │
│  │   Auth     │  │  Product   │  │   Order    │  │ Notification │  │
│  │  Module    │  │  Module    │  │  Module    │  │   Module     │  │
│  │           │  │           │  │           │  │  (Socket.IO) │  │
│  │ • JWT     │  │ • CRUD    │  │ • Saga    │  │  • Realtime  │  │
│  │ • OAuth2  │  │ • Search  │  │ • Lock    │  │  • Push      │  │
│  │ • RBAC    │  │ • Upload  │  │ • Queue   │  │  • Email     │  │
│  │ • Refresh │  │ • Cache   │  │ • Webhook │  │              │  │
│  └────────────┘  └────────────┘  └────────────┘  └──────────────┘  │
│                                                                      │
│  ┌────────────┐  ┌────────────┐  ┌──────────────────────────────┐  │
│  │  Cron Job  │  │  Health    │  │    Global Infrastructure     │  │
│  │  Module    │  │  Check     │  │ • Exception Filter           │  │
│  │           │  │  Module    │  │ • Logging Interceptor         │  │
│  │ • Close   │  │           │  │ • Validation Pipe             │  │
│  │   expired │  │ • /health │  │ • Rate Limit Guard            │  │
│  │   orders  │  │ • /ready  │  │ • Graceful Shutdown           │  │
│  └────────────┘  └────────────┘  └──────────────────────────────┘  │
└───────┬──────────────┬──────────────┬─────────────┬────────────────┘
        │              │              │             │
        ▼              ▼              ▼             ▼
┌──────────┐    ┌──────────┐   ┌──────────┐  ┌──────────┐
│PostgreSQL│    │  Redis   │   │ RabbitMQ │  │  MinIO   │
│          │    │          │   │          │  │  (S3)    │
│ • Users  │    │ • Cache  │   │ • Orders │  │          │
│ • Orders │    │ • Lock   │   │ • DLQ    │  │ • Images │
│ • Product│    │ • Rate   │   │ • Events │  │ • Files  │
│ • Outbox │    │ • Session│   │          │  │          │
│          │    │ • Pub/Sub│   │          │  │          │
└──────────┘    └──────────┘   └──────────┘  └──────────┘
        │              │
        ▼              ▼
┌──────────────────────────────────────────────────────────┐
│                   OBSERVABILITY LAYER                     │
│                                                          │
│  ┌─────────────┐  ┌────────────┐  ┌──────────────────┐  │
│  │ Elasticsearch│  │ Prometheus │  │     Grafana      │  │
│  │ + Logstash  │  │            │  │                  │  │
│  │ + Kibana    │  │ • Scrape   │  │ • Dashboards     │  │
│  │             │  │   /metrics │  │ • Alerts → Slack │  │
│  │ • App Logs  │  │            │  │                  │  │
│  │ • Search    │  │            │  │                  │  │
│  └─────────────┘  └────────────┘  └──────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

### 2.2 Luồng xử lý chính (Main Data Flow - Flash Sale):
1. **Client Request:** User bấm "Đặt Hàng" trên React UI.
2. **Nginx:** Reverse proxy forward request đến NestJS cluster.
3. **Rate Limiter Guard:** Chặn spam (Redis-based, max N req/phút/IP).
4. **Auth Guard:** Verify JWT Token, kiểm tra role (RBAC).
5. **Validation Pipe:** Validate input data (class-validator).
6. **Concurrency Control (Redis):** Check tồn kho trên RAM, dùng Redlock đảm bảo tính toàn vẹn. Còn hàng → Tạm trừ kho Redis.
7. **Event Producer (RabbitMQ):** Bắn event `Order_Pending` vào Queue. Trả response ngay: "Đang xử lý" (~50ms).
8. **Background Worker (Consumer):** Worker nhận event, ghi đơn vào PostgreSQL (DB Transaction). Thành công → bắn `Order_Success`. Thất bại → Retry → DLQ.
9. **Realtime Push (Socket.IO):** Đẩy kết quả realtime xuống React client.
10. **Logging Interceptor:** Mọi request/response tự động log JSON → ELK.

### 2.3 Luồng tìm kiếm (Search Flow):
1. Product tạo/sửa/xóa trong PostgreSQL → Sync sang **Elasticsearch** (qua Event hoặc Cron).
2. User tìm kiếm → Query trực tiếp Elasticsearch → Kết quả siêu nhanh.

### 2.4 Luồng Upload (File Upload Flow):
1. Frontend request **Presigned URL** từ backend.
2. Backend sinh Presigned URL từ **MinIO** (S3-compatible), trả về cho frontend.
3. Frontend upload file **trực tiếp lên MinIO** (không đi qua backend → giảm tải server).
4. Frontend gửi URL ảnh về backend để lưu vào DB.

### 2.5 Luồng Webhook (Payment Webhook Flow):
1. User tạo order → Backend gọi API cổng thanh toán (Mock).
2. Cổng thanh toán xử lý xong → Gọi **Webhook callback** về NestJS endpoint.
3. Backend **verify Webhook Signature** (HMAC SHA256) → Cập nhật trạng thái order.
4. Bắn Socket.IO notification → React hiển thị "Thanh toán thành công!".

### 2.6 Luồng Cron Job:
1. **Mỗi phút:** `@Cron('*/1 * * * *')` → Quét DB tìm đơn hàng `PENDING` quá 30 phút.
2. Đóng đơn → Rollback tồn kho Redis → Đánh dấu `CANCELLED`.
3. Bắn Socket.IO → User nhận thông báo "Đơn hàng đã hết hạn thanh toán".

### 2.7 Luồng giám sát (Observability Flow):
1. Mọi request ghi **Structured Log** (JSON) bằng Winston → Logstash → Elasticsearch → **Kibana Dashboard**.
2. **Prometheus** scrape endpoint `/metrics` (response time, error rate, queue depth).
3. **Grafana** Dashboard + Alert rules (response time > 2s → Slack notification).

---

## 3. Kỹ thuật xử lý dữ liệu lớn (Big Data Techniques)

### 3.1 Database Indexing (Đánh chỉ mục PostgreSQL)
| Loại Index | Khi nào dùng | Ví dụ |
|---|---|---|
| **B-Tree** (mặc định) | So sánh `=`, `<`, `>`, `BETWEEN`, `ORDER BY` | `CREATE INDEX idx_email ON users(email)` |
| **Hash** | Chỉ so sánh `=`, nhanh hơn B-Tree cho exact match | `CREATE INDEX idx_sku ON products USING hash(sku)` |
| **Composite** | Query lọc/sắp xếp trên nhiều cột | `CREATE INDEX idx_cat_price ON products(category_id, price)` |
| **Partial** | Chỉ index row thỏa điều kiện | `CREATE INDEX idx_active ON products(name) WHERE is_active = true` |
| **GIN** | Full-text Search hoặc cột JSONB | `CREATE INDEX idx_meta ON products USING gin(metadata)` |
| **Covering Index (INCLUDE)** | Lấy data từ index luôn, không cần quay lại table | `CREATE INDEX idx_cover ON orders(user_id) INCLUDE (total, status)` |

### 3.2 Elasticsearch Indexing
- **Inverted Index:** Mỗi từ → danh sách document chứa nó → Tìm kiếm siêu nhanh.
- **Analyzer Chain:** Character Filter → Tokenizer → Token Filter.
- **Mapping:** Định nghĩa schema (text, keyword, integer, date) trước khi index.
- **Relevance Scoring (TF-IDF / BM25):** Elasticsearch tự xếp hạng kết quả theo độ liên quan.

### 3.3 Database Optimization
| Kỹ thuật | Mô tả |
|---|---|
| **Connection Pooling** | Tái sử dụng connection (PgBouncer / Prisma pool) |
| **Read Replica** | Tách DB đọc/ghi. Write → Master, Read → Replica |
| **Cursor-based Pagination** | Phân trang bằng ID/timestamp thay vì OFFSET (nhanh gấp 10x với dataset lớn) |
| **EXPLAIN ANALYZE** | Phân tích kế hoạch query: Index Scan vs Seq Scan |
| **Query Optimization** | Tránh `SELECT *`, tránh N+1, dùng `JOIN`, chỉ lấy cột cần |
| **Materialized Views** | View được lưu vật lý, refresh theo schedule. Tối ưu report/dashboard |
| **Partitioning** | Chia bảng lớn thành phân vùng nhỏ theo range (date) hoặc list (status) |
| **Vacuum & Analyze** | Dọn rác và cập nhật statistics cho PostgreSQL query planner |

---

## 4. Error Handling & Resilience Patterns (Xử lý lỗi & Phục hồi)

| Pattern | Mô tả | Ví dụ trong dự án |
|---|---|---|
| **Global Exception Filter** | Bắt TẤT CẢ lỗi từ 1 chỗ, trả format chuẩn `{ statusCode, message, error }` | NestJS `@Catch()` decorator |
| **Custom Exception Classes** | Tạo exception riêng cho từng loại lỗi nghiệp vụ | `InsufficientStockException`, `OrderExpiredException` |
| **Retry with Exponential Backoff** | Thất bại → đợi 1s → 2s → 4s → 8s → retry | Gọi API thanh toán bên thứ 3 |
| **Circuit Breaker** | Ngắt mạch khi service lỗi liên tục, tránh domino | Redis down → circuit open → fallback |
| **Bulkhead Pattern** | Cô lập tài nguyên theo service, không cho ăn chung | Connection pool riêng cho mỗi module |
| **Timeout Pattern** | Đặt timeout cho MỌI external call | HTTP call timeout 5s, DB query timeout 10s |
| **Fallback / Graceful Degradation** | Khi Elasticsearch chết → Fallback sang query PostgreSQL | Search vẫn hoạt động, chỉ chậm hơn |
| **Graceful Shutdown** | Bắt signal SIGTERM → Drain connection → Close DB → Exit | PM2 gửi SIGTERM khi reload |

---

## 5. API Design Best Practices (Thiết kế API chuẩn)

### 5.1 RESTful Conventions
```
GET    /api/v1/products          → Lấy danh sách (hỗ trợ filter, sort, pagination)
GET    /api/v1/products/:id      → Lấy chi tiết
POST   /api/v1/products          → Tạo mới (Admin only)
PATCH  /api/v1/products/:id      → Cập nhật 1 phần
DELETE /api/v1/products/:id      → Xóa (Soft delete)
POST   /api/v1/orders            → Đặt hàng
GET    /api/v1/orders/me         → Đơn hàng của tôi
POST   /api/v1/auth/login        → Đăng nhập
POST   /api/v1/auth/register     → Đăng ký
POST   /api/v1/auth/refresh      → Refresh token
POST   /api/v1/upload/presigned  → Lấy Presigned URL
POST   /api/v1/webhooks/payment  → Nhận payment callback
GET    /api/v1/search?q=keyword  → Full-text Search
GET    /health                   → Health Check
GET    /metrics                  → Prometheus Metrics
```

### 5.2 Response Format chuẩn
```json
// Success
{
  "success": true,
  "data": { ... },
  "meta": { "page": 1, "limit": 20, "total": 150, "cursor": "abc123" }
}

// Error
{
  "success": false,
  "statusCode": 400,
  "message": "Validation failed",
  "errors": [
    { "field": "email", "message": "Email is required" }
  ]
}
```

### 5.3 API Versioning
- URL-based: `/api/v1/`, `/api/v2/` (Đơn giản nhất, dùng trong dự án này).
- Header-based: `Accept: application/vnd.api+json; version=2`.

---

## 6. Advanced TypeScript Skills (Cần nắm)

| Kỹ thuật | Ví dụ |
|---|---|
| **Generics** | `class Repository<T> { findById(id: string): Promise<T> }` |
| **Utility Types** | `Partial<User>`, `Pick<User, 'id' \| 'email'>`, `Omit<User, 'password'>` |
| **Type Guards** | `function isAdmin(user: User): user is Admin { return user.role === 'admin' }` |
| **Discriminated Unions** | `type Result = { ok: true; data: T } \| { ok: false; error: Error }` |
| **Mapped Types** | `type ReadOnly<T> = { readonly [P in keyof T]: T[P] }` |
| **Declaration Merging** | Mở rộng type Express Request thêm field `user` sau khi auth |
| **Enums vs Const Assertions** | `const STATUS = { PENDING: 'PENDING', DONE: 'DONE' } as const` |
| **Strict Mode** | `"strict": true` trong tsconfig. Bắt lỗi null, undefined, any tại compile-time |

---

## 7. Các kỹ năng (Skills) thu được sau dự án

### Hard Skills (Kỹ thuật)
- ✅ Master **TypeScript nâng cao** (Generics, Utility Types, Type Guards, Strict mode)
- ✅ **Clean Architecture** & **SOLID Principles** trong Node.js
- ✅ **Caching Strategies** (Cache Aside, Write Through, Invalidation, Stampede Prevention)
- ✅ **Concurrency Control** (Race Condition, Distributed Lock, Optimistic/Pessimistic Locking)
- ✅ **Message Queue** (RabbitMQ, DLQ, Retry, ACK, Idempotency)
- ✅ **Saga Pattern** & **Outbox Pattern** cho giao dịch phân tán
- ✅ **Realtime** (WebSockets, Socket.IO, scale bằng Redis Adapter)
- ✅ **Full-text Search** (Elasticsearch, Inverted Index, Analyzer, Relevance Scoring)
- ✅ **Observability** (Structured Logging, ELK, Prometheus, Grafana, Alerting)
- ✅ **Database Mastery** (Indexing B-Tree/Hash/GIN/Composite/Partial, EXPLAIN ANALYZE, Replication, Partitioning, Pagination)
- ✅ **API Design** (RESTful, Versioning, Swagger/OpenAPI, Standard Response Format)
- ✅ **File Upload** (Presigned URL, Streaming, MinIO/S3)
- ✅ **Webhook** (Receiver + Sender, Signature Verification, HMAC)
- ✅ **Cron Jobs** (Scheduled Tasks, BullMQ, Delayed Jobs)
- ✅ **Error Handling & Resilience** (Circuit Breaker, Retry, Bulkhead, Timeout, Graceful Shutdown)
- ✅ **Security** (JWT, Refresh Token, RBAC, Rate Limiting, Helmet, CORS, bcrypt, Input Validation)
- ✅ **DevOps** (Docker, Docker Compose, Nginx, PM2, CI/CD, Health Check)
- ✅ **Testing** (Unit Test, Integration Test, Load Test, Mocking)

### Soft Skills (Kỹ năng mềm chuyên môn)
- ✅ **System Design Thinking** — Tư duy thiết kế hệ thống phân tán
- ✅ **Code Review** — Nhìn ra code smell, security issue, performance trap
- ✅ **Technical Writing** — Viết tài liệu kỹ thuật rõ ràng (ADR, RFC, API Docs)
- ✅ **Estimation & Planning** — Ước lượng thời gian, chia nhỏ task
- ✅ **Debugging Mindset** — Đọc log → Thu hẹp → Reproduce → Fix → Viết test chống tái phát
- ✅ **Mentoring** — Giải thích concept phức tạp một cách đơn giản
