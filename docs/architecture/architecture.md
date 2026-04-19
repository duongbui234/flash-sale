# Kien truc he thong: E-Commerce Flash Sale v2

He thong e-commerce flash-sale enterprise-grade, thiet ke theo lo trinh tien hoa:
**Modular Monolith -> Production Hardening -> Microservices**.

> **Thay doi so voi v1:**
> - Database: Schema-per-Context (PostgreSQL schemas) thay vi single public schema
> - FK Constraints: Bat lai trong monolith stage, chi bo khi tach service
> - Events: Internal EventEmitter2 + Outbox Pattern -> RabbitMQ
> - Caching: Multi-level L1 (in-process) + L2 (Redis) + L3 (DB read model)
> - Them: Categories (Closure Table), Reviews, Payment, Shipping, Return/Refund, Notifications, Settlement
> - Them: Flash Sale Campaign entity tach biet, Virtual Queue design
> - Them: CQRS ProductDetailView materialized table
> - Them: Order Status History (state machine audit trail)

---

## 1. Tech Stack

| Vai tro | Cong nghe | Mo ta |
|---|---|---|
| Backend Core | **NestJS** (TypeScript) | DI, Module, Decorators, Guard, Interceptor |
| Frontend | **Next.js** (React + TypeScript) | App Router, SSR/SSG, Tailwind, Zustand, React Query |
| Relational DB | **PostgreSQL 16** + **PgBouncer** | ORM: Prisma. PgBouncer: connection pooling (transaction mode) |
| Cache & Lock | **Redis 7** (Cluster-ready) | Cache Aside, Redlock, DECRBY Atomic, Rate Limit, Pub/Sub, Feature Flags, Session |
| Message Queue | **RabbitMQ 3** | Exchange/DLQ, Saga choreography, Outbox consumer, File GC |
| Search Engine | **Elasticsearch 8** | Inverted Index, BM25, Autocomplete, Faceted Search |
| Realtime | **Socket.IO** + Redis Adapter | Flash sale countdown, order status push, stock updates |
| Object Storage | **MinIO** (S3-compatible) | Presigned URL, Checksum dedup, Reference counting |
| Scheduled Tasks | **@nestjs/schedule + BullMQ** | Cron, Delayed Jobs, Flash Sale Pre-warm, Outbox polling |
| Logging | **Winston -> ELK Stack** | Structured JSON, Correlation ID, PII sanitization |
| Monitoring | **Prometheus + Grafana** | Metrics, Dashboards, Alerting |
| Inter-service | **gRPC + Protobuf** | IAM <-> Main Service (Stage 3) |
| Tracing | **OpenTelemetry + Jaeger** | Distributed tracing (Stage 3) |
| Contract Test | **Pact** | Consumer-Driven Contract (Stage 3) |
| Process Mgr | **PM2** | Cluster mode, zero-downtime reload |
| Reverse Proxy | **Nginx / Kong** | SSL, LB, API Gateway, Security Headers |
| CDN | **Cloudflare / CloudFront** | Static assets, images, JS bundles |
| DevOps | **Docker Compose -> Kubernetes** | Container hoa toan bo |
| CI/CD | **GitHub Actions** | Lint -> Test -> Build -> Security Scan -> Deploy |
| Testing | **Jest + Supertest + k6** | Unit, Integration, E2E, Load Test |

---

## 2. Evolution Stages

### Stage 1: Modular Monolith (Phase 0-12)

```
+---------------------------------------------------------------------------+
|                      NGINX (Reverse Proxy + SSL + LB)                      |
|                 + CDN (Static assets, Product images)                      |
+--------------------------------+------------------------------------------+
                                 |
+--------------------------------v------------------------------------------+
|                   NestJS APPLICATION (PM2 Cluster x N)                     |
|                                                                            |
|  +----------------------------------------------------------------------+ |
|  |              REQUEST PIPELINE (Inbound -> Outbound)                   | |
|  |                                                                       | |
|  |  [Inbound]                                                            | |
|  |  CorrelationId Middleware -> RequestContext (AsyncLocalStorage)        | |
|  |  -> RateLimitGuard (per-endpoint, Redis Sliding Window)               | |
|  |  -> JwtAuthGuard (verify + blocklist check)                           | |
|  |  -> PermissionsGuard (PEP -> AuthzService PDP, Redis cached)          | |
|  |  -> OwnershipGuard (Strategy pattern per resource)                    | |
|  |  -> IdempotencyGuard (for mutations)                                  | |
|  |  -> ValidationPipe (class-validator, whitelist, transform)            | |
|  |  -> Controller                                                        | |
|  |                                                                       | |
|  |  [Outbound]                                                           | |
|  |  Controller -> AuditInterceptor (@Audit decorator)                    | |
|  |  -> TransformInterceptor (wrap {success, data, msg})                  | |
|  |  -> LoggingInterceptor (Winston structured JSON)                      | |
|  |  -> HttpExceptionFilter (error formatting)                            | |
|  +----------------------------------------------------------------------+ |
|                                                                            |
|  +--- DOMAIN LAYER (Bounded Contexts) --------------------------------+  |
|  |                                                                     |  |
|  |  +-------------+  +-------------+  +--------------+  +----------+  |  |
|  |  |  Identity   |  |  Catalog    |  |   Trading    |  | Marketing|  |  |
|  |  |  Context    |  |  Context    |  |   Context    |  | Context  |  |  |
|  |  |             |  |             |  |              |  |          |  |  |
|  |  | * Auth      |  | * Product   |  | * Cart       |  | * Campaign|  |  |
|  |  | * User      |  | * Category  |  | * Order      |  | * Coupon |  |  |
|  |  | * Permission|  | * Inventory |  | * Payment    |  | * Flash  |  |  |
|  |  | * Session   |  | * Search    |  | * Shipping   |  |   Sale   |  |  |
|  |  | * Seller    |  | * Upload    |  | * Return/    |  | * Voucher|  |  |
|  |  |   Applicatn |  | * Review    |  |   Refund     |  |   Wallet |  |  |
|  |  |             |  |             |  | * Settlement |  |          |  |  |
|  |  +------+------+  +------+------+  +------+-------+  +----+-----+  |  |
|  |         |                |                |               |         |  |
|  |  +------v----------------v----------------v---------------v------+  |  |
|  |  |                INTERNAL EVENT BUS (EventEmitter2)              |  |  |
|  |  |                                                                |  |  |
|  |  |  user.registered       -> welcome email, init cart             |  |  |
|  |  |  seller.approved       -> create shop, update role, notify     |  |  |
|  |  |  product.updated       -> invalidate cache, sync ES, rebuild  |  |  |
|  |  |  order.placed          -> reserve stock, notify seller         |  |  |
|  |  |  order.paid            -> trigger fulfillment                  |  |  |
|  |  |  order.shipped         -> notify buyer, update tracking        |  |  |
|  |  |  order.delivered       -> start settlement timer               |  |  |
|  |  |  payment.confirmed     -> update order status                  |  |  |
|  |  |  flash_sale.pre_warm   -> load stock to Redis                  |  |  |
|  |  |  flash_sale.ended      -> reconcile stock DB <-> Redis         |  |  |
|  |  |  review.created        -> update product avg rating            |  |  |
|  |  +----------------------+-------------------------------------+   |  |
|  |                         |                                         |  |
|  |  +----------------------v-----------------------------------------+  |
|  |  |              INFRASTRUCTURE LAYER                               |  |
|  |  |                                                                 |  |
|  |  |  +------------+ +----------+ +-----------+ +----------------+  |  |
|  |  |  | Outbox     | | Cache    | | Queue     | | Notification   |  |  |
|  |  |  | Publisher  | | Manager  | | Consumer  | | Dispatcher     |  |  |
|  |  |  |            | |          | |           | |                |  |  |
|  |  |  | DB poll -> | | L1+L2   | | RabbitMQ  | | Email/SMS/Push |  |  |
|  |  |  | RabbitMQ   | | strategy | | consumers | | In-app/Socket  |  |  |
|  |  |  +------------+ +----------+ +-----------+ +----------------+  |  |
|  |  +-----------------------------------------------------------------+  |
|  +--------------------------------------------------------------------+  |
+-----+----------+---------------+--------------+--------------+-----------+
      |          |               |              |              |
      v          v               v              v              v
+----------+ +----------+ +--------------+ +----------+ +--------------+
|PostgreSQL| |  Redis   | |   RabbitMQ   | |  MinIO   | |Elasticsearch |
|+PgBouncer| |  (x3     | |              | |  (S3)    | |              |
|          | |  Sentinel)| |              | |          | |              |
| Master + | |          | | * order.*    | | * images | | * products   |
| Replica  | | * Cache  | | * payment.*  | | * files  | | * shops      |
|          | | * Session| | * notification| |         | | * suggestions|
| Schemas: | | * Lock   | | * flash_sale | |          | |              |
| * iam    | | * Queue  | | * file.gc    | |          | |              |
| * catalog| | * Stock  | | * DLQ        | |          | |              |
| * trading| | * Rate   | |              | |          | |              |
| * market | | * Feature| |              | |          | |              |
| * platfrm| | * PubSub | |              | |          | |              |
+----------+ +----------+ +--------------+ +----------+ +--------------+
```

### Stage 2: Production Hardening (Phase 13-17)

Them vao Stage 1:
- Circuit Breaker, Retry+Jitter, Bulkhead, Graceful Shutdown
- Feature Flags (runtime kill-switch, canary, A/B)
- ELK Stack (Elasticsearch + Logstash + Kibana) cho log aggregation
- Prometheus + Grafana cho metrics + alerting
- Helmet, CORS hardening, CSRF, IDOR audit
- Jest unit/integration coverage 80%+, k6 load test flash sale
- Expand-Contract migration strategy

### Stage 3: Microservice Architecture (Phase 18-19)

```
                      +-------------------+
                      |   API Gateway     |
                      |   (Kong/Nginx)    |
                      | * Route           |
                      | * Rate Limit      |
                      | * JWT pre-check   |
                      | * Request logging |
                      +--------+----------+
                               |
       +-----------------------+-----------------------+
       |                       |                       |
+------v------+   +------------v-----------+   +-------v--------+
| IAM Service  |   |   Main Service        |   | Search Service |
| (NestJS #1)  |   |   (NestJS #2)         |   | (NestJS #3)    |
|              |   |                        |   |                |
| REST:        |   | REST:                  |   | REST:          |
| * /login     |   | * /products            |   | * /search      |
| * /register  |   | * /orders              |   |                |
| * /refresh   |   | * /shops               |   | gRPC:          |
| * /seller    |   | * /carts               |   | * SyncProduct  |
|   /apply     |   | * /payments            |   |                |
|              |   |                        |   | +------------+ |
| gRPC:        |   | gRPC -> IAM:           |   | |Elasticsearch| |
| * Validate   |   | * CheckPermission      |   | +------------+ |
| * CheckPerm  |   | * CheckOwnership       |   +----------------+
| * CheckOwner |   |                        |
| * GetUser    |   | +------------------+   |
|              |   | |   Main DB        |   |
| +----------+ |   | +------------------+   |
| |  IAM DB  | |   +------------------------+
| +----------+ |
+--------------+        +------------------+
       |                |   Kafka          | <-- Event bus (thay RabbitMQ)
       +----------------|                  |
                        | seller.approved -> Main creates Shop
                        | user.banned -> Main cancels orders
                        | product.synced -> Search re-index
                        | order.* -> Saga choreography
                        +------------------+
```

Key Changes khi chuyen Stage 3:
- RabbitMQ -> Kafka (event streaming, replay, exactly-once)
- JWT HS256 -> RS256 (asymmetric, public key verification)
- Prisma FK -> actual separate databases
- Internal EventEmitter -> Kafka topics
- Sync calls -> gRPC (low latency) + Events (eventual consistency)
- Them: API Gateway (Kong), Service Mesh (Istio), Distributed Tracing (Jaeger)
- Them: Contract Testing (Pact) giua cac services

---

## 3. Database Architecture

### 3.1 Evolution Strategy

```
Phase 1: Single DB, public schema          <-- Hien tai
Phase 2: Single DB, schema-per-context     <-- Muc tieu Stage 1
Phase 3: Separate DBs per service          <-- Stage 3
Phase 4: Sharded DBs                       <-- Khi 1 DB khong du
```

### 3.2 PostgreSQL Schemas (Stage 1 target)

```sql
CREATE SCHEMA iam;        -- Identity & Access Management
CREATE SCHEMA catalog;    -- Product Catalog, Categories, Reviews
CREATE SCHEMA trading;    -- Orders, Payments, Cart, Shipping, Returns
CREATE SCHEMA marketing;  -- Campaigns, Coupons, Flash Sale, Vouchers
CREATE SCHEMA platform;   -- Audit, Files, Notifications, Settlement
```

Loi ich:
- Namespace isolation -> khong name collision
- Permission o schema level: `GRANT SELECT ON SCHEMA catalog TO read_only_user`
- Khi tach microservice: doi connection string -> database rieng
- Backup/restore theo schema
- Team co the lam viec doc lap theo context

### 3.3 Entity Relationship Diagrams

#### IAM Context (iam schema)

```
+------------------+       +--------------------+      +----------------+
|     users        |       |  user_addresses    |      |  permissions   |
+------------------+       +--------------------+      +----------------+
| id (PK, UUID)   |--1:N->| id (PK)            |      | id (PK)        |
| email (UNIQUE)   |       | userId (FK)        |      | key (UNIQUE)   |
| password (bcrypt)|       | label              |      | description    |
| name             |       | recipientName      |      +-------+--------+
| phone            |       | phone              |              |
| avatar           |       | provinceCode       |      +-------v--------+
| role (ENUM)      |       | districtCode       |      |role_permissions|
| status           |       | wardCode           |      +----------------+
| deleted          |       | streetAddress      |      | id (PK)        |
| createdAt        |       | isDefault          |      | role (ENUM)    |
| updatedAt        |       +--------------------+      | permissionId   |
+--------+---------+                                    | (FK)           |
         |              +--------------------+          +----------------+
         |              |  user_sessions     |
         +----1:N----->| id (PK)            |
         |              | userId (FK)        |
         |              | sid (UNIQUE)       |
         |              | deviceInfo         |          +--------------------+
         |              | ipAddress          |          | seller_applications|
         |              | lastActiveAt       |          +--------------------+
         |              | expiresAt          |          | id (PK)            |
         |              | isRevoked          |          | userId (UNIQUE, FK)|
         +----1:N----->| createdAt          |          | shopName           |
                        +--------------------+          | description        |
                                                        | taxCode            |
                                                        | status (ENUM)      |
                                                        | rejectReason       |
                                                        | reviewedBy         |
                                                        | reviewedAt         |
                                                        +--------------------+

Role ENUM: ADMIN, SELLER, USER
ApplicationStatus ENUM: PENDING, APPROVED, REJECTED
```

#### Catalog Context (catalog schema)

```
+------------------+       +--------------------+      +-------------------+
|     shops        |       |    categories      |      | category_closures |
+------------------+       +--------------------+      +-------------------+
| id (PK, UUID)   |       | id (PK)            |      | ancestorId (FK)   |
| ownerId          |       | name               |      | descendantId (FK) |
| name             |       | slug (UNIQUE)      |      | depth             |
| description      |       | iconUrl            |      +-------------------+
| logoUrl          |       | level              |
| status           |       | position           |      Closure Table cho phep:
| deleted          |       | isActive           |      - Query tat ca descendants
| createdAt        |       | parentId (FK, self)|        trong 1 query (no CTE)
| updatedAt        |       | createdAt          |      - Query tat ca ancestors
+--------+---------+       | updatedAt          |      - O(1) voi index
         |                 +--------------------+
         |
+--------v---------+       +--------------------+      +-------------------+
|    products      |       | product_attributes |      | attribute_values  |
+------------------+       +--------------------+      +-------------------+
| id (PK, UUID)   |--1:N->| id (PK)            |--1:N>| id (PK)           |
| shopId (FK)      |       | productId (FK)     |      | attributeId (FK)  |
| categoryId (FK)  |       | name               |      | value             |
| name             |       | position           |      | position          |
| description      |       +--------------------+      +-------------------+
| status           |
| deleted          |       +--------------------+      +-------------------+
| deletedAt        |       |   product_skus     |      |   inventories     |
| createdAt        |--1:N->+--------------------+--1:1>+-------------------+
| updatedAt        |       | id (PK)            |      | id (PK)           |
+------------------+       | productId (FK)     |      | skuId (UNIQUE, FK)|
                           | sku (UNIQUE)       |      | totalStock        |
                           | price Decimal(19,4)|      | reservedStock     |
                           | originalPrice      |      | soldCount         |
                           | currencyCode       |      | createdAt         |
                           | attributes (JSON)  |      | updatedAt         |
                           | status             |      +-------------------+
                           +--------------------+
                                                        +-------------------+
+------------------+                                    | product_detail_   |
| product_reviews  |                                    | views (CQRS)      |
+------------------+                                    +-------------------+
| id (PK)          |                                    | id (PK = prod.id) |
| productId (FK)   |                                    | shopId, shopName  |
| orderId          |                                    | categoryId        |
| orderItemId (UNQ)|                                    | categoryPath      |
| userId           |                                    | name, description |
| rating (1-5)     |                                    | minPrice, maxPrice|
| comment          |                                    | totalStock        |
| images (JSON)    |                                    | soldCount         |
| sellerReply      |                                    | avgRating         |
| sellerReplyAt    |                                    | reviewCount       |
| status           |                                    | thumbnailUrl      |
| isVerified       |                                    | skuCount          |
| createdAt        |                                    | isFlashSale       |
| updatedAt        |                                    | flashSalePrice    |
+------------------+                                    | searchVector      |
                                                        | status, deleted   |
                                                        | createdAt         |
                                                        | updatedAt         |
                                                        +-------------------+
                                                        Denormalized read model
                                                        Rebuild on product/
                                                        inventory/review change
```

#### Trading Context (trading schema)

```
+------------------+       +--------------------+
|     carts        |       |    cart_items      |
+------------------+       +--------------------+
| id (PK, UUID)   |--1:N->| id (PK)            |
| userId           |       | cartId (FK)        |
| sessionId        |       | shopId             |
| status (ENUM)    |       | shopName           |
| createdAt        |       | skuId              |
| updatedAt        |       | skuInfo (JSON)     |
+------------------+       | productImg         |
                           | price Decimal(19,4)|
CartStatus ENUM:           | quantity            |
ACTIVE, CHECKOUT,          | isSelected          |
CONVERTED, ABANDONED       | createdAt           |
                           | updatedAt           |
                           +--------------------+

+------------------+       +--------------------+      +--------------------+
|     orders       |       |   order_items      |      | order_status_      |
+------------------+       +--------------------+      | history            |
| id (PK, UUID)   |--1:N->| id (PK)            |      +--------------------+
| orderNumber (UNQ)|       | orderId (FK)       |      | id (PK)            |
| groupId          |       | skuId              |  1:N | orderId (FK)       |
| userId           |       | skuInfo (JSON)     |<-----| fromStatus         |
| shopId (FK)      |       | productImg         |      | toStatus           |
| shopName         |       | price Decimal(19,4)|      | reason             |
| subTotal         |       | quantity            |      | changedBy          |
| shippingFee      |       +--------------------+      | metadata (JSON)    |
| discount         |                                    | createdAt          |
| totalPrice       |                                    +--------------------+
| currencyCode     |
| status (ENUM)    |       +--------------------+      +--------------------+
| appliedCoupon    |       |    payments        |      | payment_           |
| idempotencyKey   |       +--------------------+      | transactions       |
| createdAt        |       | id (PK)            |      +--------------------+
| updatedAt        |       | groupId            |--1:N>| id (PK)            |
+--------+---------+       | userId             |      | paymentId (FK)     |
         |                 | amount Decimal     |      | type               |
         |                 | currencyCode       |      | amount             |
         |                 | provider           |      | providerRef        |
         |                 | providerTxnId (UNQ)|      | rawRequest (JSON)  |
         |                 | status (ENUM)      |      | rawResponse (JSON) |
         |                 | paidAt             |      | status             |
         |                 | expiredAt          |      | createdAt          |
         |                 | metadata (JSON)    |      +--------------------+
         |                 | createdAt          |
         |                 | updatedAt          |
         |                 +--------------------+
         |
         |          +--------------------+      +--------------------+
         +---1:1--->|    shipments       |      |  return_requests   |
                    +--------------------+      +--------------------+
                    | id (PK)            |      | id (PK)            |
                    | orderId (UNIQUE,FK)|      | orderId (FK)       |
                    | provider           |      | orderItemId        |
                    | trackingNumber     |      | userId             |
                    | recipientName      |      | reason             |
                    | recipientPhone     |      | description        |
                    | shippingAddress    |      | images (JSON)      |
                    | provinceCode       |      | refundAmount       |
                    | districtCode       |      | status             |
                    | wardCode           |      | sellerResponse     |
                    | shippingFee        |      | resolvedBy         |
                    | weight             |      | createdAt          |
                    | estimatedDelivery  |      | updatedAt          |
                    | actualDelivery     |      +--------------------+
                    | status             |
                    | createdAt          |
                    | updatedAt          |
                    +--------------------+

OrderStatus ENUM: PENDING, PAID, PROCESSING, SHIPPED, DELIVERED,
                  COMPLETED, CANCELLED, REFUNDED
PaymentStatus ENUM: PENDING, PROCESSING, SUCCESS, FAILED,
                    REFUNDED, PARTIALLY_REFUNDED
ShipmentStatus: PENDING, PICKED_UP, IN_TRANSIT, DELIVERING,
                DELIVERED, RETURNED

+--------------------+      +--------------------+
|   outbox_events    |      |  idempotency_keys  |
+--------------------+      +--------------------+
| id (PK)            |      | key (PK)           |
| aggregateType      |      | userId             |
| aggregateId        |      | endpoint           |
| eventType          |      | statusCode         |
| payload (JSON)     |      | responseBody (JSON)|
| status             |      | createdAt          |
| retryCount         |      | expiresAt          |
| maxRetries         |      +--------------------+
| lastError          |
| publishedAt        |
| createdAt          |
+--------------------+
```

#### Marketing Context (marketing schema)

```
+--------------------+       +--------------------+
|   campaigns        |       |     coupons        |
+--------------------+       +--------------------+
| id (PK)            |--1:N->| id (PK)            |
| name               |       | campaignId (FK)    |
| description        |       | code (UNIQUE)      |
| startDate          |       | type (ENUM)        |
| endDate            |       | discountValue      |
| isActive           |       | minOrderValue      |
| deleted            |       | maxDiscount        |
| createdAt          |       | usageLimit         |
+--------------------+       | usageCount         |
                              | createdAt          |
                              +--------+-----------+
                                       |
                              +--------v-----------+
                              |  voucher_wallets   |
                              +--------------------+
                              | id (PK)            |
                              | userId             |
                              | couponId (FK)      |
                              | usedAt             |
                              | orderId            |
                              | expiresAt          |
                              | createdAt          |
                              +--------------------+
                              @@unique([userId, couponId])

+------------------------+    +--------------------+
| flash_sale_campaigns   |    | flash_sale_items   |
+------------------------+    +--------------------+
| id (PK)                |1:N>| id (PK)            |
| name                   |    | campaignId (FK)    |
| startTime              |    | skuId              |
| endTime                |    | flashSalePrice     |
| status                 |    | allocatedStock     |
| maxUserPerSku          |    | soldCount          |
| queueBatchSize         |    +--------------------+
| queueIntervalMs        |    @@unique([campaignId, skuId])
| createdAt              |
| updatedAt              |
+------------------------+

FlashSaleCampaignStatus: DRAFT, SCHEDULED, PRE_WARMING, ACTIVE, ENDED, ARCHIVED
DiscountType ENUM: PERCENTAGE, FIXED_AMOUNT
```

#### Platform Context (platform schema)

```
+--------------------+       +--------------------+
|   file_objects     |       |  file_references   |
+--------------------+       +--------------------+
| id (PK)            |--1:N->| id (PK)            |
| checksum (UNIQUE)  |       | fileId (FK)        |
| bucket             |       | entityType         |
| folder             |       | entityId           |
| objectKey (UNIQUE) |       | uploadedBy         |
| originalName       |       | deletedBy          |
| mimeType           |       | deleted            |
| size               |       | createdAt          |
| width, height      |       | deletedAt          |
| refCount           |       +--------------------+
| status (ENUM)      |
| createdAt          |
+--------------------+       +--------------------+
                              |   audit_logs       |
+--------------------+       +--------------------+
|   notifications    |       | id (PK)            |
+--------------------+       | userId             |
| id (PK)            |       | action             |
| userId             |       | entityType         |
| type               |       | entityId           |
| channel            |       | oldValue (JSON)    |
| title              |       | newValue (JSON)    |
| body               |       | ipAddress          |
| metadata (JSON)    |       | userAgent          |
| isRead             |       | correlationId      |
| readAt             |       | createdAt          |
| createdAt          |       +--------------------+
+--------------------+       Append-only, no UPDATE/DELETE

+------------------------+
|  seller_settlements    |
+------------------------+
| id (PK)                |
| shopId                 |
| orderId                |
| orderAmount            |
| platformFee            |
| shippingFee            |
| netAmount              |
| status                 |
| eligibleAt             |
| paidAt                 |
| bankTxnRef             |
| createdAt              |
| updatedAt              |
+------------------------+

SettlementStatus: PENDING, ELIGIBLE, PAID, FAILED
```

### 3.4 Indexing Strategy

```sql
-- === RULE 1: Moi FK column phai co index ===
-- Prisma tu tao khi dung @relation

-- === RULE 2: Composite indexes cho common queries ===

-- Products: seller dashboard + active products
CREATE INDEX idx_products_shop_active ON catalog.products(shop_id, status, created_at)
  WHERE deleted = 0;

-- Products: category listing
CREATE INDEX idx_products_category ON catalog.products(category_id, status, created_at)
  WHERE deleted = 0;

-- Orders: buyer's order history
CREATE INDEX idx_orders_user ON trading.orders(user_id, created_at DESC);

-- Orders: seller's order management
CREATE INDEX idx_orders_shop_status ON trading.orders(shop_id, status, created_at DESC);

-- Orders: batch payment lookup
CREATE INDEX idx_orders_group ON trading.orders(group_id) WHERE group_id IS NOT NULL;

-- Cart: user's active cart
CREATE UNIQUE INDEX idx_cart_user_active ON trading.carts(user_id)
  WHERE status = 'ACTIVE';

-- Notifications: unread
CREATE INDEX idx_notifications_unread ON platform.notifications(user_id, created_at DESC)
  WHERE is_read = false;

-- Outbox: pending events (poller hot path)
CREATE INDEX idx_outbox_pending ON trading.outbox_events(created_at)
  WHERE status = 'PENDING';

-- === RULE 3: Covering indexes cho frequent queries ===

-- Product listing: no heap lookup needed
CREATE INDEX idx_product_listing ON catalog.product_detail_views(
  category_id, status, sold_count DESC
) INCLUDE (name, min_price, thumbnail_url, avg_rating);

-- === RULE 4: GIN index cho JSONB ===

CREATE INDEX idx_sku_attributes ON catalog.product_skus USING GIN (attributes);

-- === RULE 5: Full-text search (truoc khi co Elasticsearch) ===

ALTER TABLE catalog.product_detail_views ADD COLUMN search_vector tsvector;
CREATE INDEX idx_product_fts ON catalog.product_detail_views USING GIN (search_vector);

-- Trigger tu dong update search_vector khi name/description thay doi
CREATE FUNCTION catalog.update_search_vector() RETURNS trigger AS $$
BEGIN
  NEW.search_vector := to_tsvector('simple', COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.description, ''));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
```

### 3.5 Partitioning Strategy

```sql
-- === Orders: partition by month (high volume) ===
CREATE TABLE trading.orders (
  id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  ...
) PARTITION BY RANGE (created_at);

-- Auto-create partitions via pg_partman extension
SELECT partman.create_parent(
  p_parent_table := 'trading.orders',
  p_control := 'created_at',
  p_type := 'native',
  p_interval := '1 month',
  p_premake := 3  -- Pre-create 3 months ahead
);

-- === Audit Logs: partition by month, archive old ===
CREATE TABLE platform.audit_logs (...) PARTITION BY RANGE (created_at);

-- === Notifications: partition by month, 90-day retention ===
CREATE TABLE platform.notifications (...) PARTITION BY RANGE (created_at);

-- === Outbox Events: partition by day (high throughput, short retention) ===
CREATE TABLE trading.outbox_events (...) PARTITION BY RANGE (created_at);
-- Cleanup: DROP partitions older than 7 days
```

### 3.6 Sharding Roadmap (Stage 4 - khi traffic cuc lon)

```
Shard Key Selection:
+-------------+------------------+------------------------------------------+
| Table       | Shard Key        | Ly do                                    |
+-------------+------------------+------------------------------------------+
| orders      | userId           | Buyer xem orders cua minh nhanh          |
| products    | shopId           | Seller quan ly products cua minh nhanh   |
| carts       | userId           | Cart luon gan voi user                   |
| payments    | userId           | Payment history per user                 |
| inventories | shopId           | Seller quan ly stock                     |
| audit_logs  | time-based       | Monthly partitions -> archive            |
+-------------+------------------+------------------------------------------+

Cross-shard queries (admin dashboard, analytics):
-> CQRS read model aggregated in Elasticsearch/ClickHouse
-> Khong query truc tiep xuong sharded tables
```

---

## 4. Caching Architecture (Multi-Level)

```
+--------------------------------------------------+
|              Client (Browser)                     |
|  HTTP Cache: ETag, Cache-Control for static       |
+---------------------+----------------------------+
                      |
+---------------------v----------------------------+
|              CDN (Cloudflare/CloudFront)          |
|  Cache: Product images, static assets, JS/CSS    |
|  TTL: 24h, Purge on product update               |
+---------------------+----------------------------+
                      |
+---------------------v----------------------------+
|        L1: In-Process Cache (Node.js LRU)        |
|  Data: Permissions, Feature Flags, Config        |
|  TTL: 60s, Size: 1000 entries                    |
|  Library: lru-cache                              |
|  Latency: ~0.01ms                                |
|  Invalidation: Redis Pub/Sub broadcast           |
+---------------------+----------------------------+
                      | cache miss
+---------------------v----------------------------+
|              L2: Redis (Cluster-ready)            |
|  Cache Aside: Products, Categories, Shop info    |
|  Session: JWT sessions, Rate limit counters      |
|  Lock: Redlock for distributed locking           |
|  Queue: Flash sale virtual queue (Sorted Set)    |
|  Stock: DECRBY atomic for flash sale             |
|  Pub/Sub: Cache invalidation broadcast to L1     |
|  Latency: ~1ms                                   |
+---------------------+----------------------------+
                      | cache miss
+---------------------v----------------------------+
|       L3: PostgreSQL (Read Replica)               |
|  Source of truth                                  |
|  ProductDetailView (CQRS materialized table)     |
|  Read replica cho read-heavy queries             |
|  Latency: ~5-50ms                                |
+--------------------------------------------------+
```

### Redis Key Namespace Design

```
-- Authentication & Session
auth:refresh:{sid}              = {token}           TTL: 7 days
auth:sessions:{userId}          = ZSET {sid:ts}     No TTL
auth:blocklist:{sid}            = "1"               TTL: remaining JWT exp
auth:login_attempts:email:{e}   = count             TTL: 15 min
auth:login_attempts:ip:{ip}     = count             TTL: 60 min

-- Authorization
authz:perms:{role}              = SET [perm_keys]   TTL: 1 hour

-- Rate Limiting
rate:{endpoint}:{identifier}    = count             TTL: window seconds

-- Product Cache
cache:product:{id}              = JSON              TTL: 1 hour
cache:product_list:{key}        = JSON              TTL: 10 min
cache:category_tree             = JSON              TTL: 6 hours
cache:shop:{id}                 = JSON              TTL: 1 hour

-- Flash Sale
flash:campaign:{id}             = JSON {meta}       TTL: campaign duration
flash:stock:{campaignId}:{skuId} = int (DECRBY)    TTL: campaign + 1h
flash:queue:{campaignId}        = ZSET {userId:ts}  TTL: campaign + 1h
flash:checkout:{campaignId}:{userId} = "1"          TTL: 5 min
flash:user_limit:{cId}:{uId}:{skuId} = int (INCR) TTL: campaign + 1h

-- Feature Flags
feature:{flagName}              = JSON {enabled, %} TTL: none (manual)

-- Cache Invalidation
channel: cache:invalidate       = PubSub
```

### Cache Stampede Prevention

```
Strategy: Mutex Lock (Singleflight pattern)

1. Cache miss detected
2. Try SET lock:rebuild:{key} NX EX 5 (acquire lock)
3. If acquired: rebuild from DB, SET cache, DELETE lock
4. If not acquired: wait 100ms, retry GET cache (someone else is rebuilding)
5. If still miss after 3 retries: bypass cache, query DB directly

Alternative for hot keys: Probabilistic Early Expiration
- Cache TTL = 3600s
- At TTL < 300s: each request has (300-remaining)/300 chance to rebuild
- Spreads rebuild load over time instead of thundering herd
```

---

## 5. Event-Driven Architecture

### 5.1 Internal Events (Monolith - EventEmitter2)

```
+---------------------------------------------------------------+
|              DOMAIN EVENTS (EventEmitter2)                      |
|                                                                 |
|  SYNC Events (trong request cycle, blocking):                  |
|  +-- permission.changed -> invalidate Redis + L1 cache         |
|  +-- product.price.changed -> audit log                        |
|                                                                 |
|  ASYNC Events (fire-and-forget, non-blocking):                 |
|  +-- user.registered -> send welcome email, init active cart   |
|  +-- seller.approved -> create shop + update role + notify     |
|  +-- seller.rejected -> send rejection email                   |
|  +-- product.created -> rebuild detail view + sync ES          |
|  +-- product.updated -> invalidate cache + rebuild + sync ES   |
|  +-- product.deleted -> invalidate cache + remove from ES      |
|  +-- inventory.changed -> update detail view stock             |
|  +-- review.created -> update product avg rating               |
|  +-- cart.item.added -> validate stock availability            |
|  +-- order.placed -> reserve stock + notify seller             |
|  +-- order.paid -> trigger fulfillment + update payment        |
|  +-- order.shipped -> notify buyer + create tracking           |
|  +-- order.delivered -> start settlement timer (7 days)        |
|  +-- order.cancelled -> release stock + refund if paid         |
|  +-- payment.confirmed -> update all related orders            |
|  +-- payment.failed -> cancel order + release stock            |
|  +-- flash_sale.scheduled -> schedule pre-warm job             |
|  +-- flash_sale.pre_warm -> load stock to Redis                |
|  +-- flash_sale.ended -> reconcile stock DB <-> Redis          |
|  +-- return.requested -> notify seller                         |
|  +-- return.approved -> initiate refund                        |
|  +-- settlement.eligible -> batch payout to seller             |
+---------------------------------------------------------------+
```

### 5.2 External Events (Outbox -> RabbitMQ)

```
Outbox Pattern Flow:
1. Service writes business data + OutboxEvent in SAME transaction
2. Outbox Poller (BullMQ repeatable job, 1s interval):
   - SELECT * FROM outbox_events WHERE status = 'PENDING' ORDER BY created_at LIMIT 100
   - Publish each to RabbitMQ
   - UPDATE status = 'PUBLISHED', publishedAt = now()
   - On publish failure: UPDATE retryCount++, lastError = error
   - After maxRetries (5): UPDATE status = 'FAILED', alert ops

RabbitMQ Exchanges & Queues:
+------------------------------------------------------------------+
| Exchange: order.events (topic)                                    |
| +-- order.placed -> queue: stock-reservation                     |
| +-- order.placed -> queue: seller-notification                   |
| +-- order.cancelled -> queue: stock-release                      |
| +-- order.paid -> queue: fulfillment-start                       |
| +-- order.delivered -> queue: settlement-timer                   |
+------------------------------------------------------------------+
| Exchange: payment.events (topic)                                  |
| +-- payment.success -> queue: order-confirmation                 |
| +-- payment.failed -> queue: order-cancellation                  |
| +-- payment.refunded -> queue: refund-notification               |
+------------------------------------------------------------------+
| Exchange: notification.events (topic)                             |
| +-- *.notify -> queue: email-sender                              |
| +-- *.notify -> queue: sms-sender                                |
| +-- *.notify -> queue: push-sender                               |
| +-- *.notify -> queue: in-app-notification                       |
+------------------------------------------------------------------+
| Exchange: flash_sale.events (topic)                               |
| +-- flash_sale.pre_warm -> queue: stock-pre-warmer               |
| +-- flash_sale.ended -> queue: stock-reconciler                  |
+------------------------------------------------------------------+
| Exchange: file.events (topic)                                     |
| +-- file.garbage_collect -> queue: file-gc-worker                |
+------------------------------------------------------------------+
| Exchange: DLX (Dead Letter Exchange)                              |
| +-- All failed messages -> queue: dead-letter                    |
| +-- Retry policy: 3 retries with exponential backoff (1s,5s,30s)|
| +-- After max retries -> alert ops team                          |
+------------------------------------------------------------------+
```

---

## 6. Authorization Architecture (Phase 3)

### PDP/PEP Pattern

```
Request
  |
  +-> JwtAuthGuard
  |     +-> Extract JWT from Authorization header
  |     +-> Verify signature + expiration
  |     +-> Check SID blocklist (Redis: auth:blocklist:{sid})
  |     +-> Attach user to request: { sub, role, sid }
  |
  +-> PermissionsGuard (PEP)
  |     +-> Read @RequirePermissions('product:create') metadata
  |     +-> AuthzService.enforcePermission(role, permission) (PDP)
  |           +-> L1 cache check (in-memory LRU, 60s TTL)
  |           +-> L2 cache check (Redis SET: authz:perms:{role})
  |           +-> DB fallback + cache warm
  |           +-> Role hierarchy: ADMIN inherits SELLER inherits USER
  |     +-> 403 Forbidden if denied
  |
  +-> OwnershipGuard (PEP)
  |     +-> Read @CheckOwnership('product') metadata
  |     +-> OwnershipStrategyRegistry.getStrategy('product')
  |     +-> Strategy.checkOwnership(user, resourceId):
  |           ProductOwnershipStrategy:
  |             product.shopId === user.shop.id
  |           OrderOwnershipStrategy:
  |             order.userId === user.id
  |           ShopOwnershipStrategy:
  |             shop.ownerId === user.id
  |     +-> ADMIN role: bypass all ownership checks
  |     +-> 403 Forbidden if not owner
  |
  +-> Controller method (authorized)
```

### Permission Hierarchy

```
ADMIN (all permissions)
  +-- SELLER (inherits USER permissions +)
  |     +-- product:create, product:update, product:delete
  |     +-- product:manage-sku
  |     +-- order:read (own shop), order:update-status
  |     +-- shop:manage
  |     +-- upload:create
  |     +-- inventory:manage
  |     +-- settlement:read
  |
  +-- USER (base permissions)
        +-- product:read
        +-- order:create, order:read (own)
        +-- cart:manage
        +-- review:create
        +-- upload:create (avatar only)
        +-- seller_application:create
        +-- notification:read
```

---

## 7. Core Data Flows

### 7.1 Flash Sale Order Flow (Phase 9)

```
PRE-SALE (T-5min):
  BullMQ delayed job triggers:
  1. Load flash_sale_items from DB
  2. For each SKU: SET flash:stock:{cId}:{skuId} = allocatedStock
  3. SET flash:campaign:{cId} = { startTime, endTime, status: PRE_WARMING }
  4. Update campaign status: ACTIVE at startTime

SALE STARTS (T=0):
  1. 10k+ users click "Mua Ngay"
  2. API: POST /flash-sale/{campaignId}/join
     -> Verify campaign is ACTIVE
     -> ZADD flash:queue:{cId} {timestamp} {userId}
     -> Return { position, estimatedWaitTime }
     -> Socket.IO: push queue position updates

  3. Queue Consumer (BullMQ, runs every queueIntervalMs):
     -> ZPOPMIN flash:queue:{cId} {batchSize} (atomic pop)
     -> For each userId in batch:
        -> SET flash:checkout:{cId}:{userId} "1" EX 300 (5min token)
        -> Socket.IO -> userId: "Den luot ban! 5 phut de thanh toan"

  4. User with checkout token: POST /orders
     Headers: Idempotency-Key: {uuid}, X-Checkout-Token: {token}
     -> IdempotencyGuard: check idempotency_keys table
     -> Verify checkout token: EXISTS flash:checkout:{cId}:{userId}
     -> Per-user limit: INCR flash:user_limit:{cId}:{uId}:{skuId}
        -> If > maxUserPerSku: 429 "Da dat gioi han"
     -> Atomic stock: DECRBY flash:stock:{cId}:{skuId} {qty}
        -> If result < 0: INCRBY back -> 409 "Het hang"
     -> $transaction([
          INSERT Order (status: PENDING),
          INSERT OrderItems (price = flashSalePrice),
          INSERT OutboxEvent (order.placed)
        ])
     -> DELETE flash:checkout:{cId}:{userId}
     -> Socket.IO -> push order confirmation
     -> Response time target: <50ms

POST-SALE (T=end):
  BullMQ job triggers stock reconciliation:
  1. GET flash:stock:{cId}:{skuId} (remaining Redis stock)
  2. Compare with DB inventory
  3. Correct any discrepancy (oversell compensation)
  4. Update campaign status: ENDED
  5. Archive Redis keys
```

### 7.2 Normal Order Flow (Checkout -> Payment -> Delivery)

```
1. CHECKOUT: POST /checkout
   -> Validate cart items (stock, price, seller status)
   -> Split cart by shopId -> N orders (1 per shop)
   -> Generate groupId (links orders for batch payment)
   -> $transaction([
        INSERT Order x N,
        INSERT OrderItems x N,
        INSERT Payment (groupId, status: PENDING, expiredAt: +15min),
        INSERT OutboxEvent (order.placed x N),
        UPDATE Cart status: CHECKOUT
      ])
   -> Return { orders, payment: { redirectUrl } }

2. PAYMENT: Redirect to VNPay/MoMo
   -> User completes payment on gateway
   -> Gateway calls webhook: POST /webhooks/payment
      -> Verify HMAC signature
      -> IdempotencyGuard (providerTxnId as key)
      -> INSERT PaymentTransaction (type: WEBHOOK_CALLBACK)
      -> UPDATE Payment status: SUCCESS
      -> Emit payment.confirmed event

3. CONFIRM: Consumer of payment.confirmed
   -> UPDATE all Orders in groupId: status = PAID
   -> For each order: reserve stock (UPDATE inventory reservedStock += qty)
   -> Notify each seller: "Don hang moi"
   -> Notify buyer: "Dat hang thanh cong"

4. FULFILLMENT: Seller processes order
   -> Seller: PATCH /orders/{id}/ship { trackingNumber, provider }
   -> INSERT Shipment
   -> UPDATE Order status: SHIPPED
   -> Notify buyer with tracking info

5. DELIVERY:
   -> Shipping provider webhook or manual confirm
   -> UPDATE Order status: DELIVERED
   -> Start settlement timer (7 days)
   -> Prompt buyer to review

6. COMPLETION (after 7 days, no dispute):
   -> UPDATE Order status: COMPLETED
   -> INSERT SellerSettlement (status: ELIGIBLE)
   -> Release reserved stock (reservedStock -= qty, soldCount += qty)

CANCELLATION RULES:
  Before PAID:   Buyer/System can cancel (payment timeout 15min)
  Before SHIPPED: Buyer can cancel, seller must approve
  After SHIPPED:  Cannot cancel, must use Return flow
  Auto-cancel:    Cron job checks expiredAt on PENDING payments
```

### 7.3 Return/Refund Flow

```
1. Buyer: POST /returns { orderId, orderItemId?, reason, images }
   -> Validate: order status = DELIVERED, within 7-day window
   -> INSERT ReturnRequest (status: PENDING)
   -> Notify seller

2. Seller: PATCH /returns/{id}/approve or /reject
   -> If approved: status = SELLER_APPROVED
      -> Notify buyer: "Gui hang tra lai ve dia chi..."
   -> If rejected: status = SELLER_REJECTED
      -> Buyer can escalate to platform

3. Buyer ships back, seller confirms receipt:
   -> PATCH /returns/{id}/received
   -> status = RECEIVED
   -> Initiate refund via payment provider
   -> INSERT PaymentTransaction (type: REFUND)
   -> UPDATE Payment status: REFUNDED / PARTIALLY_REFUNDED
   -> Release reserved stock
   -> Notify buyer: "Hoan tien thanh cong"

4. Escalation (if seller rejects, buyer disagrees):
   -> PATCH /returns/{id}/escalate
   -> status = ESCALATED
   -> Admin reviews evidence
   -> PATCH /admin/returns/{id}/resolve { decision, refundAmount }
   -> Platform resolves in favor of buyer or seller
```

### 7.4 Seller Onboarding (Phase 4 - da implement)

```
USER: POST /seller-application/apply { shopName, description, taxCode }
  -> SellerApplication (PENDING)
  -> AuditLog: seller.application.submitted

ADMIN: PATCH /seller-application/{id}/approve
  -> $transaction([
       UPDATE SellerApplication status = APPROVED,
       INSERT Shop (ownerId = userId),
       UPDATE User role = SELLER
     ])
  -> AuditLog: seller.application.approved
  -> Emit seller.approved event
  -> Consumers: sync permissions cache, send welcome email, notify user
```

### 7.5 CQRS Product Flow (Phase 5)

```
WRITE PATH:
  POST/PATCH /products -> Prisma normalized tables -> AuditLog
  -> Emit product.updated event
  -> Consumer: Rebuild ProductDetailView (denormalized)
  -> Consumer: SET Redis cache (L2)
  -> Consumer: Sync Elasticsearch document
  -> Consumer: Publish cache:invalidate via Redis Pub/Sub (L1)

READ PATH (Product Listing):
  GET /products?category=X&sort=popular&page=1
  -> L2 Redis check: cache:product_list:{hash(query)}
  -> Cache miss: Query ProductDetailView (L3, already denormalized)
  -> Cache set with TTL 10min
  -> Return paginated result (cursor-based)

READ PATH (Product Detail):
  GET /products/{id}
  -> L2 Redis check: cache:product:{id}
  -> Cache miss: Query ProductDetailView + SKUs + Reviews
  -> Cache set with TTL 1hour (mutex lock to prevent stampede)
  -> Return full product data
```

### 7.6 Upload Flow (Phase 5 - da implement)

```
Client: POST /upload/presigned { filename, mimeType, size, checksum }
  -> Validate file type + size limits
  -> Check checksum dedup (FileObject with same checksum?)
     -> If exists: increment refCount, return existing URL
     -> If new: INSERT FileObject (PENDING), generate presigned PUT URL (5min TTL)

Client: PUT file -> MinIO directly (presigned URL)

Client: POST /upload/confirm { fileId, entityType, entityId }
  -> statObject() verify file exists on MinIO
  -> Check file size matches declaration
  -> UPDATE FileObject status = COMPLETED
  -> INSERT FileReference (entityType, entityId, uploadedBy)
  -> Return file URL

Cleanup (Cron 3AM daily):
  -> SELECT FileObjects WHERE status = PENDING AND createdAt < 24h ago
  -> DELETE from MinIO + DB

Garbage Collection (when refCount reaches 0):
  -> Emit file.garbage_collect event -> RabbitMQ
  -> Worker: removeObject from MinIO, DELETE FileObject from DB
```

---

## 8. Flash Sale Deep Design

### Redis Data Structures

```
+-----------------------------------------------------------+
|                   FLASH SALE REDIS LAYOUT                   |
+-----------------------------------------------------------+
|                                                             |
|  flash:campaign:{cId}                                      |
|    TYPE: Hash                                               |
|    FIELDS: { startTime, endTime, status, maxUserPerSku }   |
|    TTL: campaign duration + 1 hour                          |
|                                                             |
|  flash:stock:{cId}:{skuId}                                 |
|    TYPE: String (integer)                                   |
|    OPS: SET (pre-warm), DECRBY (purchase), INCRBY (rollback)|
|    TTL: campaign duration + 1 hour                          |
|    NOTE: If DECRBY result < 0, INCRBY to rollback           |
|                                                             |
|  flash:queue:{cId}                                         |
|    TYPE: Sorted Set                                         |
|    SCORE: Unix timestamp (ms) of join request               |
|    MEMBER: userId                                           |
|    OPS: ZADD (join), ZPOPMIN (batch release)                |
|    TTL: campaign duration + 1 hour                          |
|                                                             |
|  flash:checkout:{cId}:{userId}                             |
|    TYPE: String ("1")                                       |
|    TTL: 5 minutes (checkout window)                         |
|    OPS: SET NX (issue), EXISTS (verify), DEL (consume)      |
|                                                             |
|  flash:user_limit:{cId}:{userId}:{skuId}                   |
|    TYPE: String (integer)                                   |
|    OPS: INCR (on purchase), GET (check limit)               |
|    TTL: campaign duration + 1 hour                          |
|                                                             |
+-----------------------------------------------------------+
```

### Lua Scripts (Atomic Operations)

```lua
-- flash_purchase.lua: Atomic stock decrement + user limit check
-- KEYS[1] = flash:stock:{cId}:{skuId}
-- KEYS[2] = flash:user_limit:{cId}:{userId}:{skuId}
-- ARGV[1] = quantity
-- ARGV[2] = maxUserPerSku
-- Returns: 1 = success, -1 = out of stock, -2 = user limit exceeded

local current_limit = redis.call('GET', KEYS[2])
if current_limit and tonumber(current_limit) + tonumber(ARGV[1]) > tonumber(ARGV[2]) then
  return -2
end

local remaining = redis.call('DECRBY', KEYS[1], ARGV[1])
if remaining < 0 then
  redis.call('INCRBY', KEYS[1], ARGV[1])
  return -1
end

redis.call('INCRBY', KEYS[2], ARGV[1])
return 1
```

### Anti-bot Protection (Basic)

```
Layer 1 (Nginx):  Rate limit per IP: 10 req/s for flash sale endpoints
Layer 2 (App):    Rate limit per userId: 5 req/s
Layer 3 (Queue):  1 queue position per userId (ZADD NX)
Layer 4 (Token):  Checkout token 1-time use, 5min TTL
Layer 5 (Idemp):  Idempotency key prevents duplicate orders

Future (advanced):
- CAPTCHA before joining queue
- Device fingerprinting
- Behavioral analysis (click patterns)
- IP reputation scoring
```

---

## 9. Order Processing - Saga Pattern

### Saga Choreography (Event-driven)

```
+------------------------------------------------------------------+
|                    ORDER SAGA (Choreography)                      |
|                                                                   |
|  Step 1: Create Order                                            |
|  +-- Action: INSERT Order + OutboxEvent in transaction           |
|  +-- Event: order.placed                                         |
|  +-- Compensate: UPDATE Order status = CANCELLED                 |
|                                                                   |
|  Step 2: Reserve Stock (consumer of order.placed)                |
|  +-- Action: UPDATE inventory SET reservedStock += qty           |
|  +-- Event: stock.reserved                                       |
|  +-- Compensate: UPDATE inventory SET reservedStock -= qty       |
|  +-- Failure: emit order.stock_failed -> cancel order            |
|                                                                   |
|  Step 3: Process Payment (consumer of stock.reserved)            |
|  +-- Action: Redirect to payment gateway                         |
|  +-- Event: payment.confirmed (via webhook)                      |
|  +-- Compensate: Refund payment via gateway API                  |
|  +-- Timeout (15min): emit payment.timeout -> release stock      |
|                                                                   |
|  Step 4: Confirm Order (consumer of payment.confirmed)           |
|  +-- Action: UPDATE Order status = PAID                          |
|  +-- Create Shipment record                                      |
|  +-- Notify seller "Don hang moi"                                |
|  +-- Notify buyer "Dat hang thanh cong"                          |
|  +-- No compensation needed (terminal success state)             |
|                                                                   |
|  COMPENSATION MATRIX:                                             |
|  +--------------+--------------+------------------------------+  |
|  | Failed Step  | Compensate   | Action                        |  |
|  +--------------+--------------+------------------------------+  |
|  | Stock Reserve| Cancel Order | order.status = CANCELLED      |  |
|  | Payment      | Release Stock| inventory.reserved -= qty     |  |
|  | Payment TO   | Release Stock| inventory.reserved -= qty     |  |
|  | Confirm      | Refund+Free  | refund + release stock        |  |
|  +--------------+--------------+------------------------------+  |
+------------------------------------------------------------------+
```

### Order State Machine

```
                    +--------+
                    | PENDING|
                    +---+----+
                        |
              +---------+---------+
              |                   |
     payment success        timeout/cancel
              |                   |
         +----v----+        +----v------+
         |  PAID   |        | CANCELLED |
         +----+----+        +-----------+
              |
      seller confirms
              |
         +----v-------+
         | PROCESSING |
         +----+-------+
              |
         ships order
              |
         +----v----+
         | SHIPPED |
         +----+----+
              |
      delivery confirmed
              |
         +----v------+
         | DELIVERED |
         +----+------+
              |
    7 days, no dispute
              |
         +----v------+
         | COMPLETED |
         +-----------+

    Any state -> REFUNDED (via return/refund flow)
```

---

## 10. Key Patterns & Where Used

| Pattern | Phase | Mo ta | Dung de |
|---|---|---|---|
| Money Value Object | 0 | Integer cents, Decimal DB, no Float | Chinh xac tai chinh |
| Audit Log (append-only) | 0 | Business accountability, PII sanitization | Compliance, debug |
| Correlation ID | 0 | AsyncLocalStorage, propagate across async | Request tracing |
| Repository Pattern | 5 | Tach DB query khoi business logic | Testability, clean arch |
| CQRS | 5 | ProductDetailView denormalized read model | Read performance |
| Closure Table | 5 | Category tree hierarchy | Efficient tree queries |
| Permission RBAC + PDP/PEP | 3 | Role -> Permissions, Guard enforce | Authorization |
| Ownership Guard + Strategy | 3 | Check resource belongs to user/shop | Resource-level access |
| Cache Aside + Stampede Prevention | 7 | Redis cache, mutex lock rebuild | Caching |
| Multi-level Cache (L1+L2+L3) | 7 | In-process + Redis + DB read model | Latency optimization |
| Virtual Queue (Waiting Room) | 9 | Sorted Set, controlled checkout | Flash sale concurrency |
| Redis DECRBY Atomic | 9 | Lock-free stock decrement | Flash sale stock |
| Lua Script (Atomic) | 9 | Combined stock + user limit check | Race condition prevention |
| Distributed Lock (Redlock) | 9 | Per-SKU lock for critical sections | Concurrency control |
| Saga Choreography | 7 | Event-driven compensation matrix | Distributed transactions |
| Outbox Pattern | 7 | Atomic DB write + event publish | Data consistency |
| Idempotency Key | 7 | Prevent duplicate processing | Payment safety |
| Order State Machine | 7 | Finite state transitions with audit | Order lifecycle |
| Multi-seller Order Splitting | 7 | Sub-orders per shop via groupId | Marketplace model |
| Presigned URL + Dedup | 5 | Direct upload + checksum dedup | File management |
| Schema-per-Context | 1 | PostgreSQL schemas per bounded context | DB isolation |
| Partial Index | 1 | WHERE deleted = 0 | Query optimization |
| Table Partitioning | 7 | Time-based for orders, audit, outbox | Scale large tables |
| Event-driven Invalidation | 7 | Domain events trigger cache + ES sync | Data freshness |
| Feature Flags | 14 | Runtime kill-switch, canary, A/B | Safe deployments |
| Circuit Breaker | 13 | Graceful degradation on failure | Resilience |
| Graceful Shutdown | 13 | Zero request drop on deploy | Zero downtime |
| Expand-Contract Migration | 14 | Zero-downtime schema changes | DB evolution |
| JWT RS256 (Asymmetric) | 18 | Secure inter-service auth | Microservices |
| Contract Testing (Pact) | 18 | Consumer-driven interface contracts | Service boundaries |
| Database per Service | 18 | Service owns its data | Microservices |
| Strangler Fig | 18 | Gradual monolith -> microservice extraction | Migration safety |

---

## 11. ADR Summary (Architecture Decision Records)

| # | Decision | Chosen | Alternatives | Why |
|---|----------|--------|-------------|-----|
| 1 | Concurrency control (Flash Sale) | Redis DECRBY Atomic + Lua | Redlock, DB Pessimistic Lock | Lock-free = highest throughput, Lua = atomic multi-op |
| 2 | Message queue | RabbitMQ (Stage 1-2), Kafka (Stage 3) | Only Kafka | RabbitMQ simpler for monolith; Kafka for replay + scale |
| 3 | Distributed transaction | Saga Choreography | 2PC, Saga Orchestration | No single coordinator SPOF; event-driven natural fit |
| 4 | Auth token | JWT + Redis Blocklist | Session store only | Stateless verification + selective revocation |
| 5 | Caching | Cache Aside + Multi-level | Write-Through, Write-Behind | Read-heavy workload; explicit invalidation control |
| 6 | Event publishing | Outbox Pattern | Dual Write, CDC (Debezium) | Atomic with business data; simpler than CDC setup |
| 7 | Read optimization | CQRS (materialized table) | Single normalized model | Denormalized reads 10-100x faster; acceptable staleness |
| 8 | Connection pooling | PgBouncer (transaction mode) | Prisma built-in pool | PgBouncer handles 1000+ clients with 20 DB connections |
| 9 | Stock decrement | Redis DECRBY + Lua | DB UPDATE with lock | Sub-ms latency; DB can't handle 10k concurrent writes |
| 10 | Pagination | Cursor-based (keyset) | Offset-based | O(1) vs O(n) for deep pages; consistent with infinite scroll |
| 11 | Category tree | Closure Table | Adjacency List, Nested Set, Materialized Path | Single JOIN for any depth query; fast reads + acceptable write cost |
| 12 | DB schema isolation | PostgreSQL schemas | Single schema, Separate DBs | Logical isolation without infra overhead; migration path to separate DBs |
| 13 | FK constraints | ON in monolith, OFF in microservices | Always off (current) | Referential integrity prevents orphan data; remove only when extracting service |
| 14 | File dedup | Checksum + Reference counting | No dedup, Content-addressable | Storage cost savings; safe deletion via refCount |
| 15 | Notification | Multi-channel dispatcher | Single channel (email only) | Users expect in-app + email + push; template-driven |

---

## 12. Skills Matrix

### Hard Skills (theo Phase)
- TypeScript nang cao (Generics, Utility Types, Type Guards, Strict, Value Objects)
- Clean Architecture & SOLID
- Money Handling (integer cents, Decimal DB, Value Object)
- Audit Log (append-only, compliance, PII sanitization)
- Correlation ID + AsyncLocalStorage
- Structured Logging (Winston JSON, Day 1)
- PII Handling (anonymization, log sanitization)
- Permission-based RBAC + Ownership + PDP/PEP
- Seller Onboarding + Approval Flow + Atomic Transaction
- CQRS Read/Write Model (ProductDetailView)
- Category Tree (Closure Table)
- Product Reviews + Aggregation
- Cursor Pagination (keyset-based)
- Cart + Multi-seller Checkout
- Order State Machine + Status History
- Payment Integration (VNPay/MoMo, Webhook, HMAC)
- Shipping Integration (GHN/GHTK tracking)
- Return/Refund Workflow
- Seller Settlement (Escrow model)
- Flash Sale: Virtual Queue, Pre-warming, DECRBY Atomic, Lua Scripts
- Multi-seller Order Splitting (groupId pattern)
- Feature Flags (runtime, canary, kill-switch)
- Idempotency Full Coverage
- Saga Compensation Matrix (Choreography)
- Outbox Pattern + RabbitMQ
- Multi-level Caching (L1+L2+L3) + Stampede Prevention
- Event-driven Architecture (Internal + External events)
- Expand-Contract Migration (zero-downtime)
- Caching (Cache Aside, Invalidation, Pub/Sub broadcast)
- Concurrency Control (Redlock, Optimistic/Pessimistic Lock, DECRBY)
- Message Queue (RabbitMQ, DLQ, Outbox, Saga)
- Realtime (Socket.IO + Redis Adapter)
- Full-text Search (Elasticsearch, Faceted Search)
- Observability (ELK, Prometheus, Grafana, OpenTelemetry)
- Database Mastery (Indexing, Partitioning, EXPLAIN, PgBouncer, Schemas)
- gRPC + Protobuf + Contract Testing (Pact)
- JWT RS256 + Database per Service
- API Gateway + Distributed Tracing (Jaeger)
- Resilience (Circuit Breaker, Retry+Jitter, Bulkhead, Graceful Shutdown)
- Security (JWT Blocklist/Family, CSRF, Helmet, IDOR Audit, SAST)
- DevOps (Docker, PM2, CI/CD, Kubernetes)
- Testing (Unit, Integration, E2E, Load Test k6, Contract Test)
- ADR Documentation

### Soft Skills
- System Design Thinking (evolution-based architecture)
- Technical Writing (ADR, architecture docs)
- Debugging Mindset (CorrelationID -> ELK -> Jaeger -> AuditLog -> Reproduce)
- Trade-off Analysis (Context -> Options -> Decision -> Regret framework)
- Domain-Driven Design (Bounded Contexts, Ubiquitous Language)
