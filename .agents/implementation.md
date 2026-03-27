# Hướng Dẫn Thực Thi Dự Án (Implementation Guide)

> File này giải thích **TẠI SAO** và **CÁC BƯỚC CỤ THỂ** cho từng Phase.
> Mỗi Phase: công nghệ, kiến trúc, câu hỏi phỏng vấn, tiêu chí hoàn thành.
> Chi tiết câu hỏi phỏng vấn → xem `interview-prep.md`.

---

## Yêu cầu phần mềm

| Phần mềm | Phiên bản | Link |
|---|---|---|
| Node.js | ≥ 20.x LTS | https://nodejs.org |
| Docker Desktop | Latest | https://docker.com |
| Git | Latest | https://git-scm.com |
| VS Code | Latest | https://code.visualstudio.com |
| Postman | Latest | https://postman.com |

---

# 🏗️ STAGE 1: MODULAR MONOLITH

---

## Phase 0: Engineering Standards ⭐

### 🎯 Mục tiêu
Money Handling, Audit Log, Correlation ID, Environment Management, PII Policy, Basic Logging — thiết lập tiêu chuẩn kỹ thuật TRƯỚC khi viết business code.

### 📖 Tại sao Phase 0 phải có?
- Interviewer Senior đánh giá project từ **cấu trúc và conventions**, không phải features.
- `0.1 + 0.2 ≠ 0.3` trong JavaScript → sai sót tài chính = production incident.
- Không có Audit Log → không chứng minh ai làm gì khi có dispute.
- Không có Correlation ID → debug 1000 concurrent requests = bất khả thi.
- Không có Logging Day 1 → 12 phases debug bằng `console.log` = thảm họa.

### 📚 Kiến trúc chính

**Money Value Object Pattern:**
```typescript
// Mọi phép tính tiền đi qua Money class → không bao giờ sai số
Money.of(99000).multiply(0.9)  // = Money(89100) ← integer, chính xác
99000.0 * 0.9                   // = 89099.99999... ← float, sai
```

**Audit Log Flow:**
```
Controller @Audit('product.price.updated')
  → AuditInterceptor capture oldValue/newValue
  → AuditService.log() → PostgreSQL audit_logs (append-only)
  → Row Security Policy: NO UPDATE, NO DELETE
```

**Correlation ID Flow (AsyncLocalStorage):**
```
Request → CorrelationIdMiddleware (sinh UUID / đọc X-Correlation-ID header)
  → AsyncLocalStorage.run({ correlationId, userId, ip })
  → Bất kỳ đâu: RequestContext.getCorrelationId() → tự lấy từ context
  → Propagate vào: Winston logs, AuditLog, Error responses, RabbitMQ headers
```

**Logging Architecture:**
```
Phase 0:  Winston (JSON) → Console (dev) + File (prod)
Phase 13: + Logstash transport → Elasticsearch → Kibana Dashboard
```

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q1–Q3
### ✅ Tiêu chí hoàn thành
- [ ] `Money.of(100).add(Money.of(200))` = `Money(300)` — integer arithmetic
- [ ] AuditLog ghi mọi price change, append-only
- [ ] Correlation ID xuất hiện trong mọi log entry
- [ ] Winston structured log hoạt động

---

## Phase 1: Foundation & Infrastructure

### 🎯 Mục tiêu
Docker, Docker Compose, NestJS, TypeScript Strict, Prisma ORM, Redis, PgBouncer, Nginx, PM2.

### 📖 Kiến thức nền
- **PgBouncer:** PostgreSQL max_connections = 100. Flash Sale 1000 req/s → connection cạn. PgBouncer pool 20 connections → serve 1000+ clients.
- **Nginx trước NestJS:** TLS termination, request buffering (chống slow client attack), load balancing PM2 instances.
- **Expand-Contract Migration:** Không DROP column ngay → thêm column mới → backfill → switch → drop cũ.

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q4–Q5
### ✅ Tiêu chí hoàn thành
- [x] `docker compose up -d` → tất cả container healthy
- [x] Prisma migrate + seed thành công
- [x] Redis kết nối thành công
- [ ] PgBouncer proxy PostgreSQL hoạt động
- [ ] Nginx reverse proxy hoạt động

---

## Phase 2: API Standards & Authentication

### 🎯 Mục tiêu
JWT + Token Rotation + Blocklist + Family, bcrypt, RBAC, Swagger, Validation, Rate Limiting (Sliding Window + differentiated limits), Idempotency Key.

### 📖 Kiến thức nền
- **Token Blocklist:** JWT stateless → không revoke được. Khi ban user → ghi `blocklist:jti:{jti}` vào Redis TTL = thời gian còn lại.
- **Token Family:** Detect token theft. Refresh token bị dùng lại (already rotated) → revoke toàn bộ family → force re-login.
- **Sliding Window Rate Limiting:** Fixed Window có edge case 2x burst. Sliding Window dùng Redis Sorted Set.
- **Idempotency Key:** Mobile retry → không tạo duplicate order. Redis store result, subsequent requests return cached.

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q6–Q8
### ✅ Tiêu chí hoàn thành
- [x] Auth flow: Register → Login → Refresh → Protected endpoint
- [x] Swagger UI tại `/api/docs`
- [ ] Token blocklist: logout → token bị reject
- [ ] Token family: reuse detected → revoke all
- [ ] Differentiated rate limits per endpoint
- [ ] Idempotency key: 2 requests cùng key → 1 order

---

## Phase 3: Authorization & Access Control ⚡

### 🎯 Mục tiêu
Permission-based RBAC, Ownership Guard, PDP/PEP pattern, Strategy pattern, AuthzModule tách riêng.

### 📖 Kiến trúc

```
Request → JwtAuthGuard → PermissionsGuard (PEP) → OwnershipGuard (PEP) → Controller
                              │                          │
                         AuthzService (PDP)        OwnershipStrategy
                         Redis-cached perms        per resource type
```

**Database:**
```
Role (ADMIN, SELLER, USER) ← N:N → Permission (product:create, order:read...)
                               ↕
                         RolePermission (mapping)
```

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q9–Q10
### ✅ Tiêu chí hoàn thành
- [ ] `@Permissions('product:create')` hoạt động
- [ ] SELLER A không thể PATCH product SELLER B → 403
- [ ] ADMIN bypass ownership
- [ ] Permissions cached Redis 5 phút

---

## Phase 4: Seller Onboarding & Shop Management ⚡

### 🎯 Mục tiêu
Approval Flow, Transaction atomicity, Shop CRUD, Seller Dashboard.

### 📖 Luồng chính
```
USER "Bắt đầu bán hàng" → POST /seller/apply (tên shop, upload CMND)
  → SellerApplication (PENDING)
ADMIN dashboard → GET /admin/seller-applications
  → PATCH .../approve → $transaction: update status + tạo Shop + role = SELLER
  → PATCH .../reject (kèm lý do)
USER nhận Socket.IO notification → redirect Seller Dashboard
```

### ✅ Tiêu chí hoàn thành
- [ ] Apply → Approve → User thành SELLER + có Shop (atomic)
- [ ] Reject + lý do, user nộp lại
- [ ] AuditLog ghi mọi approve/reject
- [ ] Frontend: form đăng ký + admin dashboard

---

## Phase 5: Product CRUD & File Upload

### 🎯 Mục tiêu
Repository Pattern, Variant/SKU, MinIO Presigned URL, CQRS Read/Write Model, Cursor Pagination, AuditLog price changes.

### 📖 CQRS cho Product
```
WRITE: POST/PATCH /products → Prisma (normalized) → emit "ProductUpdated"
READ:  GET /products/:id → Redis ProductDetailView (denormalized, pre-built) → 1ms
       Cache miss → rebuild from DB → cache 1 giờ
```

**ProductDetailView:** Flatten products + skus + inventory + attributes vào 1 object → no JOIN mỗi request.

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q11–Q12
### ✅ Tiêu chí hoàn thành
- [x] CRUD Product + Variants hoạt động
- [ ] CQRS Read Model cached Redis
- [ ] Cursor pagination
- [ ] Upload ảnh per-SKU qua Presigned URL
- [ ] AuditLog: mọi price change

---

## Phase 6: Search & Database Optimization

### 🎯 Mục tiêu
Elasticsearch, PostgreSQL Indexing (B-Tree/Composite/Partial/GIN/Covering), EXPLAIN ANALYZE, N+1 fix.

### ✅ Tiêu chí hoàn thành
- [ ] Search "áo" → kết quả <50ms (Elasticsearch)
- [ ] EXPLAIN ANALYZE: Index Scan (không Seq Scan)
- [ ] Cursor pagination hoạt động
- [ ] N+1 fixed: 1 query thay 100+ queries

---

## Phase 7: Flash Sale & Concurrency ⭐

### 🎯 Mục tiêu
Redis Cash Aside, Distributed Lock (Redlock), Redis DECRBY Atomic, Virtual Queue (Waiting Room), Pre-warming, Per-user purchase limit, Cache Stampede Prevention.

### 📖 Kiến trúc Flash Sale
```
5 min trước: Pre-warm Redis → HSET stock per-SKU
Sale bắt đầu: 10k users click → vào Virtual Queue (Sorted Set)
Queue consumer: 50 users/giây → issue checkout token (TTL 5 phút)
Checkout: Redis DECRBY atomic → check remaining → publish OrderPlaced
```

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q13–Q16
### ✅ Tiêu chí hoàn thành
- [ ] Demo: 100 req KHÔNG lock → kho âm
- [ ] Demo: 100 req CÓ lock → kho đúng
- [ ] Virtual Queue: 10k users → orderly processing
- [ ] Cache hit ratio > 90%

---

## Phase 8: Order Processing & Message Queue ⭐

### 🎯 Mục tiêu
RabbitMQ, DLQ, Saga + Compensation Matrix, Outbox Pattern, Idempotency Full Coverage, Multi-seller Order Splitting, Message Envelope standard.

### 📖 Saga Compensation Matrix
| Step | Action | Compensation nếu fail |
|------|--------|----------------------|
| 1 | Acquire Redis lock | Release lock |
| 2 | Decrement Redis stock | Increment stock |
| 3 | Create Order DB | Mark FAILED |
| 4 | Publish to MQ | Retry 3x → DLQ |
| 5 | Payment charge | Refund |
| 6 | Release lock | Auto-expire TTL |

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q17–Q20
### ✅ Tiêu chí hoàn thành
- [ ] Order response <100ms
- [ ] DLQ: 3 retry fail → message lưu DLQ
- [ ] Saga: order fail → stock rollback
- [ ] Multi-seller order splitting
- [ ] Outbox: atomic event publish
- [ ] Idempotency: no duplicate orders/payments/emails

---

## Phase 9–10: Payment, Scheduled Tasks, Realtime

### ✅ Tiêu chí hoàn thành
- [ ] HMAC webhook verification → order PAID
- [ ] PENDING > 30 phút → auto CANCELLED + stock rollback
- [ ] Socket.IO: worker xong → toast hiện ngay
- [ ] 2 users → mỗi user chỉ nhận noti CỦA MÌNH
- [ ] Redis Adapter: scale Socket.IO multi-instance

---

# 🔒 STAGE 2: PRODUCTION HARDENING

---

## Phase 11: Error Handling & Resilience

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q22–Q23
### ✅ Tiêu chí hoàn thành
- [ ] Elasticsearch down → fallback PostgreSQL ILIKE
- [ ] Circuit Breaker: CLOSED → OPEN → HALF_OPEN
- [ ] `pm2 reload` → zero request drop (Graceful Shutdown)

---

## Phase 12: Feature Flags & Zero-downtime Deploy 🚀

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q24, Q27
### ✅ Tiêu chí hoàn thành
- [ ] Feature flag bật/tắt runtime, không redeploy
- [ ] Canary release 5% users
- [ ] Expand-Contract migration thực tế trên schema

---

## Phase 13: Observability

### ✅ Tiêu chí hoàn thành
- [ ] ELK: filter log theo correlationId trong Kibana
- [ ] Grafana: ≥6 panels (P50/P95/P99, Error Rate, Cache Hit, Queue Depth)
- [ ] Alert: Error Rate > 5% → notification

---

## Phase 14: Security & Hardening

### ✅ Tiêu chí hoàn thành
- [ ] Helmet + CORS + CSRF hoạt động
- [ ] Login sai 5 lần → lock 15 phút
- [ ] IDOR audit: mọi endpoint có resource ID check ownership
- [ ] Upload: MIME type verify bằng magic bytes

---

## Phase 15: Testing & Load Test

### ✅ Tiêu chí hoàn thành
- [ ] Unit test: Saga, CircuitBreaker, Money, Idempotency
- [ ] E2E: Auth flow, Order flow, Rate limiting, IDOR
- [ ] Load test 1000 VU: không oversell, P99 < 500ms
- [ ] Code coverage ≥ 80% service layer

---

# 🚀 STAGE 3: MICROSERVICE EVOLUTION

---

## Phase 16: Extract IAM Service (gRPC)

### 📖 Kiến trúc
```
IAM Service (gRPC + REST)          Main Service (REST)
├── Auth (login, register)         ├── Product
├── AuthZ (permissions)    ◄─gRPC─ ├── Order
├── Seller Onboarding              ├── Shop
├── IAM DB (users, roles, perms)   ├── Main DB (products, orders...)
                    │
              RabbitMQ (events: seller.approved, user.banned)
```

### ❓ Câu hỏi phỏng vấn → xem `interview-prep.md` Q25–Q26
### ✅ Tiêu chí hoàn thành
- [ ] IAM Service riêng container, gRPC communication
- [ ] JWT RS256: IAM sign, services verify public key
- [ ] Event `seller.approved` → Main creates Shop
- [ ] Contract testing (Pact)
- [ ] Distributed tracing xuyên 2 services (Jaeger)

---

## Phase 17: API Gateway, CI/CD, Final Polish

### ✅ Tiêu chí hoàn thành
- [ ] API Gateway route đúng service
- [ ] Jaeger trace xuyên services
- [ ] GitHub Actions: lint → test → build → deploy per service
- [ ] README.md + Architecture diagram (Mermaid)

---

## Công nghệ trong từng Phase

| Phase | Công nghệ chính |
|---|---|
| 0. Standards | Money VO, AuditLog, CorrelationID, Winston, PII, ConfigService |
| 1. Foundation | Docker, NestJS, TypeScript, Prisma, PostgreSQL, Redis, PgBouncer, Nginx, PM2 |
| 2. Auth & API | JWT (Blocklist, Family), bcrypt, Swagger, RBAC, Sliding Window, Idempotency |
| 3. Authorization | Permission RBAC, Ownership Guard, PDP/PEP, Strategy Pattern |
| 4. Seller & Shop | Approval Flow, Transaction, Onboarding |
| 5. Product & Upload | Repository, Soft Delete, MinIO, Presigned URL, CQRS, Cursor Pagination |
| 6. Search & Index | Elasticsearch, B-Tree/Composite/Partial/GIN, EXPLAIN, N+1 fix |
| 7. Flash Sale | Cache, Redlock, DECRBY Atomic, Virtual Queue, Pre-warming, Stampede |
| 8. Order & Queue | RabbitMQ, DLQ, Saga Matrix, Outbox, Idempotency, Multi-seller Split |
| 9. Payment | HMAC Webhook, BullMQ, Cron Jobs |
| 10. Realtime | Socket.IO, Redis Adapter, Pub/Sub |
| 11. Resilience | Circuit Breaker, Backoff+Jitter, Timeout, Bulkhead, Graceful Shutdown |
| 12. Feature Flags | Kill-switch, Canary, Expand-Contract Migration |
| 13. Observability | ELK Stack, Prometheus, Grafana, Health Check |
| 14. Security | Helmet, CORS, CSRF, Brute-force, IDOR audit, Magic bytes |
| 15. Testing | Jest, Supertest, k6, Coverage |
| 16. IAM Microservice | gRPC, Protobuf, JWT RS256, DB per Service, Pact, Events |
| 17. Gateway & CI/CD | Kong/Nginx, Jaeger, GitHub Actions |

---

## ADR (Architecture Decision Records)

> Lưu trong `docs/adr/`. Format: Context → Decision → Consequences.
> Xem `interview-prep.md` để hiểu trade-offs chi tiết cho mỗi ADR.

| ADR | Topic | Relevant Interview Q |
|---|---|---|
| ADR-001 | Redlock vs DB Lock vs DECRBY | Q14 |
| ADR-002 | RabbitMQ vs Kafka | Q17 |
| ADR-003 | Saga Choreography vs 2PC | Q19 |
| ADR-004 | JWT + Blocklist vs Session | Q6 |
| ADR-005 | Cache Aside vs Write-Through | Q15 |
| ADR-006 | Outbox vs Dual Write | Q18 |
| ADR-007 | CQRS Read/Write Separation | Q11 |
| ADR-008 | PgBouncer Transaction vs Session Mode | Q4 |
| ADR-009 | Redis DECRBY vs Redlock for Flash Sale | Q14 |
| ADR-010 | Cursor vs Offset Pagination | Q12 |
