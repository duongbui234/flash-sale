# Kiến trúc hệ thống: E-Commerce Flash Sale

Hệ thống e-commerce flash-sale enterprise-grade, thiết kế theo lộ trình tiến hóa:
**Modular Monolith → Production Hardening → Microservices**.

---

## 1. Tech Stack

| Vai trò | Công nghệ | Mô tả |
|---|---|---|
| Backend Core | **NestJS** (TypeScript) | DI, Module, Decorators, Guard, Interceptor |
| Frontend | **Next.js** (React + TypeScript) | SSR, Tailwind, Zustand |
| Relational DB | **PostgreSQL 16** + **PgBouncer** | ORM: Prisma. PgBouncer: connection pooling |
| Cache & Lock | **Redis 7** | Cache Aside, Redlock, DECRBY Atomic, Rate Limit, Pub/Sub, Feature Flags |
| Message Queue | **RabbitMQ 3** | Exchange/DLQ, Saga, Outbox, File GC |
| Search Engine | **Elasticsearch 8** | Inverted Index, BM25, Autocomplete |
| Realtime | **Socket.IO** + Redis Adapter | Push notifications, scale multi-instance |
| Object Storage | **MinIO** (S3) | Presigned URL, Checksum dedup |
| API Docs | **Swagger (OpenAPI)** | Auto-generated |
| Scheduled Tasks | **@nestjs/schedule + BullMQ** | Cron, Delayed Jobs, Flash Sale Pre-warm |
| Logging | **Winston → ELK Stack** | Structured JSON, Correlation ID |
| Monitoring | **Prometheus + Grafana** | Metrics, Dashboards, Alerting |
| Inter-service | **gRPC + Protobuf** | IAM ↔ Main Service (Stage 3) |
| Tracing | **OpenTelemetry + Jaeger** | Distributed tracing (Stage 3) |
| Contract Test | **Pact** | Consumer-Driven Contract (Stage 3) |
| Process Mgr | **PM2** | Cluster mode, zero-downtime reload |
| Reverse Proxy | **Nginx / Kong** | SSL, LB, API Gateway |
| DevOps | **Docker Compose** | Container hóa toàn bộ |
| CI/CD | **GitHub Actions** | Lint → Test → Build → Deploy |
| Testing | **Jest + Supertest + k6** | Unit, E2E, Load Test |

---

## 2. Evolution Stages

### Stage 1: Modular Monolith (Phase 0–10)

```
┌──────────────────────────────────────────────────────────────────────┐
│                      NGINX (Reverse Proxy + LB)                      │
└─────────────────────────────┬────────────────────────────────────────┘
                              │
┌─────────────────────────────▼────────────────────────────────────────┐
│                   NestJS APPLICATION (PM2 Cluster)                   │
│                                                                      │
│  ┌─────────────────────────────────────────────────────────────────┐ │
│  │              GLOBAL INFRASTRUCTURE (Phase 0)                    │ │
│  │                                                                 │ │
│  │  CorrelationId Middleware → AsyncLocalStorage                   │ │
│  │  LoggingInterceptor (Winston JSON)                              │ │
│  │  JwtAuthGuard → PermissionsGuard → OwnershipGuard              │ │
│  │  ValidationPipe · ExceptionFilter · TransformInterceptor       │ │
│  │  RateLimitGuard (Sliding Window, per-endpoint)                 │ │
│  │  AuditInterceptor (@Audit decorator)                           │ │
│  │  IdempotencyMiddleware                                          │ │
│  │  FeatureFlagGuard (@FeatureFlag decorator)                     │ │
│  │  Money Value Object · PII Sanitizer                            │ │
│  └─────────────────────────────────────────────────────────────────┘ │
│                                                                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────────────┐    │
│  │  Auth    │  │  Authz   │  │  Shop    │  │   Seller         │    │
│  │ Module   │  │ Module   │  │ Module   │  │   Onboarding     │    │
│  │          │  │          │  │          │  │   Module          │    │
│  │ • JWT    │  │ • Perms  │  │ • CRUD   │  │ • Apply          │    │
│  │ • Token  │  │ • Owner  │  │ • Manage │  │ • Approve/Reject │    │
│  │   Family │  │   Guard  │  │          │  │ • KYC Upload     │    │
│  │ • Block- │  │ • PDP    │  │          │  │                  │    │
│  │   list   │  │   Service│  │          │  │                  │    │
│  └──────────┘  └──────────┘  └──────────┘  └──────────────────┘    │
│                                                                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────────────┐    │
│  │ Product  │  │  Order   │  │  Search  │  │  Notification    │    │
│  │ Module   │  │ Module   │  │ Module   │  │  Module          │    │
│  │          │  │          │  │          │  │                  │    │
│  │ • CQRS   │  │ • Saga   │  │ • ES     │  │ • Socket.IO      │    │
│  │ • SKU    │  │ • Lock   │  │ • Sync   │  │ • Redis Adapter  │    │
│  │ • Upload │  │ • Queue  │  │ • Filter │  │ • Events         │    │
│  │ • Read/  │  │ • Multi- │  │ • Auto-  │  │                  │    │
│  │   Write  │  │   seller │  │   complete│  │                  │    │
│  │   Model  │  │   Split  │  │          │  │                  │    │
│  └──────────┘  └──────────┘  └──────────┘  └──────────────────┘    │
│                                                                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐                          │
│  │ Payment  │  │ CronJob  │  │ Feature  │                          │
│  │ Module   │  │ Module   │  │ Flag Svc │                          │
│  │          │  │          │  │          │                          │
│  │ • Webhook│  │ • Close  │  │ • Kill   │                          │
│  │ • HMAC   │  │   expired│  │   switch │                          │
│  │ • BullMQ │  │ • GC     │  │ • Canary │                          │
│  │          │  │ • Prewarm│  │ • A/B    │                          │
│  └──────────┘  └──────────┘  └──────────┘                          │
└───┬─────────────┬──────────────┬─────────────┬─────────────────────┘
    │             │              │             │
    ▼             ▼              ▼             ▼
┌────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐
│PgBouncer│  │  Redis   │  │ RabbitMQ │  │  MinIO   │
│   ↓     │  │          │  │          │  │  (S3)    │
│PostgreSQL│  │ • Cache  │  │ • Orders │  │ • Images │
│         │  │ • Lock   │  │ • DLQ    │  │ • Files  │
│ • Users │  │ • Rate   │  │ • Outbox │  │          │
│ • Roles │  │ • Perms  │  │ • GC     │  │          │
│ • Perms │  │ • Feature│  │ • Events │  │          │
│ • Audit │  │   Flags  │  │          │  │          │
│ • Shops │  │ • Stock  │  │          │  │          │
│ • Prods │  │ • Queue  │  │          │  │          │
│ • Orders│  │ • Idemp  │  │          │  │          │
│ • Outbox│  │          │  │          │  │          │
└─────────┘  └──────────┘  └──────────┘  └──────────┘
```

### Stage 3: Microservice Architecture (Phase 16–17)

```
                      ┌─────────────────┐
                      │   API Gateway    │
                      │   (Kong/Nginx)   │
                      │ • Route          │
                      │ • Rate Limit     │
                      │ • JWT pre-check  │
                      └────────┬─────────┘
                               │
       ┌───────────────────────┼───────────────────────┐
       │                       │                       │
┌──────▼──────┐   ┌───────────▼──────────┐   ┌────────▼───────┐
│ IAM Service  │   │   Main Service       │   │ Search Service │
│ (NestJS #1)  │   │   (NestJS #2)        │   │ (NestJS #3)    │
│              │   │                      │   │                │
│ REST:        │   │ REST:                │   │ REST:          │
│ • /login     │   │ • /products          │   │ • /search      │
│ • /register  │   │ • /orders            │   │                │
│ • /refresh   │   │ • /shops             │   │ gRPC:          │
│ • /seller    │   │                      │   │ • SyncProduct  │
│   /apply     │   │ gRPC → IAM:          │   │                │
│              │   │ • CheckPermission    │   │ ┌────────────┐ │
│ gRPC:        │   │ • CheckOwnership     │   │ │Elasticsearch│ │
│ • Validate   │   │                      │   │ └────────────┘ │
│ • CheckPerm  │   │ ┌──────────────┐     │   └────────────────┘
│ • CheckOwner │   │ │   Main DB    │     │
│ • GetUser    │   │ └──────────────┘     │
│              │   └──────────────────────┘
│ ┌──────────┐ │
│ │  IAM DB  │ │        ┌──────────────┐
│ └──────────┘ │        │   RabbitMQ    │ ← Event bus
└──────────────┘        │              │
       │                │ seller.approved → Main creates Shop
       └────────────────│ user.banned → Main cancels orders
                        │ product.synced → Search re-index
                        └──────────────┘
```

---

## 3. Authorization Architecture (Phase 3)

### PDP/PEP Pattern

```
Request
  │
  ├─→ JwtAuthGuard (verify JWT, check blocklist)
  │
  ├─→ PermissionsGuard (PEP)
  │       └─→ AuthzService (PDP): check role permissions (Redis cached)
  │
  ├─→ OwnershipGuard (PEP)
  │       └─→ OwnershipStrategyRegistry:
  │             • ProductOwnershipStrategy: product.shopId === user.shopId
  │             • OrderOwnershipStrategy: order.userId === user.id
  │             • ADMIN: bypass all ownership
  │
  └─→ Controller method
```

### Permission Model
```
Role ──N:N──→ RolePermission ←──N:N── Permission
                                        │
                                  product:create
                                  product:update
                                  product:delete
                                  order:create
                                  order:read
                                  shop:manage
                                  upload:create
                                  ...
```

---

## 4. Core Data Flows

### 4.1 Flash Sale Order Flow (Phase 7–8)
```
Pre-sale (5 min before):
  BullMQ delayed job → Pre-warm Redis: HSET stock per-SKU

Sale starts:
  1. 10k users click "Mua Ngay"
  2. Virtual Queue: ZADD sorted set (score = timestamp)
  3. Consumer: 50 users/giây → issue checkout token (TTL 5 min)
  4. User with token: POST /orders (Idempotency-Key header)
  5. RateLimitGuard → JwtAuth → Permissions → IdempotencyCheck
  6. Redis DECRBY atomic (stock) → remaining ≥ 0?
  7. Per-user limit check: max 2 units/user/SKU
  8. Outbox: $transaction(Order + OutboxEvent)
  9. Outbox worker → RabbitMQ OrderPlaced
  10. Consumer: write OrderItems, multi-seller split
  11. Socket.IO → push result to user
  Response time: <50ms
```

### 4.2 Seller Onboarding (Phase 4)
```
USER: POST /seller/apply (shopName, upload CMND)
  → SellerApplication (PENDING)
  → AuditLog: seller.application.submitted

ADMIN: PATCH /admin/seller-applications/:id/approve
  → $transaction: status=APPROVED + create Shop + user.role=SELLER
  → AuditLog: seller.application.approved (reviewedBy, reviewedAt)
  → (Stage 3) Publish seller.approved → RabbitMQ
  → Socket.IO notify user
```

### 4.3 CQRS Product Flow (Phase 5)
```
WRITE PATH:
  POST/PATCH /products → Prisma normalized → AuditLog (price changes)
  → Rebuild ProductDetailView → SET Redis cache
  → Sync Elasticsearch document

READ PATH:
  GET /products/:id → Redis ProductDetailView (1ms, no DB)
  → Cache miss → rebuild from DB → cache 1 hour
  → Cursor pagination (no OFFSET)
```

### 4.4 Upload Flow (Phase 5)
```
Client: POST /upload/presigned → Backend: MinIO Presigned PUT URL (TTL 5 min)
Client: PUT file → MinIO directly
Client: POST /upload/confirm → Backend: statObject() verify → FileObject + FileReference
Cleanup: Cron 3AM → delete PENDING FileObjects > 24h
GC: refCount → 0 → RabbitMQ file.garbage_collect → Worker removeObject()
MinIO Lifecycle: temp-uploads bucket TTL 24h
```

---

## 5. Database Design (Bounded Contexts)

### Stage 1: Single Database (PgBouncer → PostgreSQL)

```
PostgreSQL "flashsale"
├── ENGINEERING CONTEXT (Phase 0)
│   └── audit_logs (append-only, Row Security Policy)
│
├── AUTH CONTEXT (Phase 2–3)
│   ├── users
│   ├── permissions
│   └── role_permissions
│
├── SELLER CONTEXT (Phase 4)
│   ├── seller_applications
│   └── shops
│
├── PRODUCT CONTEXT (Phase 5)
│   ├── products
│   ├── product_attributes
│   ├── attribute_values
│   ├── product_skus
│   └── inventories
│
├── ORDER CONTEXT (Phase 8)
│   ├── orders (groupId for multi-seller split)
│   ├── order_items
│   ├── outbox_events (Outbox Pattern)
│   ├── carts
│   └── cart_items
│
├── PAYMENT CONTEXT (Phase 9)
│   ├── campaigns
│   └── coupons
│
└── FILE CONTEXT (Phase 5)
    ├── file_objects
    └── file_references
```

### Stage 3: Database per Service
```
IAM DB:     users, permissions, role_permissions, seller_applications, audit_logs
Main DB:    products, skus, shops, orders, inventories, carts, files, outbox_events
Search:     Elasticsearch (product index)
```

---

## 6. Key Patterns & Where Used

| Pattern | Phase | Mô tả | Interview Q |
|---|---|---|---|
| Money Value Object | 0 | Integer cents, no float | Q1 |
| Audit Log (append-only) | 0 | Business accountability | Q2 |
| Correlation ID | 0 | Request tracing via AsyncLocalStorage | Q3 |
| Repository Pattern | 5 | Tách DB query khỏi business logic | Q11 |
| CQRS | 5 | Read/Write model separation | Q11 |
| Permission RBAC + PDP/PEP | 3 | Role → Permissions, Guard enforce | Q9 |
| Ownership Guard + Strategy | 3 | Check resource belongs to user/shop | Q10 |
| Cache Aside + Stampede Prevention | 7 | Redis cache, mutex lock rebuild | Q15 |
| Virtual Queue (Waiting Room) | 7 | Sorted Set, controlled checkout | Q16 |
| Redis DECRBY Atomic | 7 | Lock-free stock decrement | Q14 |
| Distributed Lock (Redlock) | 7 | Per-SKU lock for concurrency | Q14 |
| Saga + Compensation Matrix | 8 | Rollback per step on failure | Q19 |
| Outbox Pattern | 8 | Atomic DB write + event publish | Q18 |
| Idempotency Key | 8 | Prevent duplicate processing | Q20 |
| Multi-seller Order Splitting | 8 | Sub-orders per shop | — |
| Feature Flags | 12 | Runtime kill-switch, canary release | Q24 |
| Circuit Breaker | 11 | Graceful degradation on failure | Q22 |
| Graceful Shutdown | 11 | Zero request drop on deploy | Q23 |
| Expand-Contract Migration | 12 | Zero-downtime schema changes | Q27 |
| JWT RS256 (Asymmetric) | 16 | Secure inter-service auth | Q25 |
| Contract Testing (Pact) | 16 | Consumer-driven interface contracts | Q26 |
| Database per Service | 16 | Service owns its data | Q25 |
| Event-driven Communication | 16 | RabbitMQ events between services | — |
| Strangler Fig | 16 | Gradual monolith → microservice | — |

---

## 7. Skills Matrix

### Hard Skills
- ✅ TypeScript nâng cao (Generics, Utility Types, Type Guards, Strict, Value Objects)
- ✅ Clean Architecture & SOLID
- ✅ Money Handling (integer cents, Decimal DB, Value Object) ⚡
- ✅ Audit Log (append-only, compliance) ⚡
- ✅ Correlation ID + AsyncLocalStorage ⚡
- ✅ Structured Logging (Winston, Day 1) ⚡
- ✅ PII Handling (anonymization, log sanitization) ⚡
- ✅ Permission-based RBAC + Ownership + PDP/PEP ⚡
- ✅ Seller Onboarding + Approval Flow ⚡
- ✅ CQRS Read/Write Model ⚡
- ✅ Cursor Pagination ⚡
- ✅ Flash Sale: Virtual Queue, Pre-warming, DECRBY Atomic ⚡
- ✅ Multi-seller Order Splitting ⚡
- ✅ Feature Flags (runtime, canary, kill-switch) ⚡
- ✅ Idempotency Full Coverage ⚡
- ✅ Saga Compensation Matrix ⚡
- ✅ Expand-Contract Migration (zero-downtime) ⚡
- ✅ Caching (Cache Aside, Invalidation, Stampede Prevention)
- ✅ Concurrency Control (Redlock, Optimistic/Pessimistic Lock)
- ✅ Message Queue (RabbitMQ, DLQ, Outbox)
- ✅ Realtime (Socket.IO + Redis Adapter)
- ✅ Full-text Search (Elasticsearch)
- ✅ Observability (ELK, Prometheus, Grafana)
- ✅ Database Mastery (Indexing, EXPLAIN, PgBouncer)
- ✅ gRPC + Protobuf + Contract Testing (Pact) ⚡
- ✅ JWT RS256 + Database per Service ⚡
- ✅ API Gateway + Distributed Tracing (Jaeger) ⚡
- ✅ Resilience (Circuit Breaker, Retry+Jitter, Bulkhead, Graceful Shutdown)
- ✅ Security (JWT Blocklist/Family, CSRF, Helmet, IDOR Audit)
- ✅ DevOps (Docker, PM2, CI/CD)
- ✅ Testing (Unit, E2E, Load Test, Coverage)
- ✅ ADR Documentation ⚡

### Soft Skills
- ✅ System Design Thinking (evolution-based architecture)
- ✅ Technical Writing (ADR, interview-prep.md)
- ✅ Debugging Mindset (CorrelationID → Kibana → Jaeger → AuditLog → Reproduce)
- ✅ Trade-off Analysis (Context → Options → Decision → Regret framework)

> ⚡ = Mới bổ sung so với bản gốc, thể hiện enterprise-grade mindset.
