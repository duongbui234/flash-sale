# Flash Sale E-Commerce — Enterprise Task & Workflow v2

> **Thay doi so voi v1:**
> - Restructured phases: logic flow tu Identity -> Catalog -> Trading -> Marketing
> - Them Phase moi: Cart & Checkout (6), Payment (8), Flash Sale Campaign (9), Notifications (10), Search (11), Promotions (12)
> - Tach ro: FK constraints + PostgreSQL schemas vao Phase 1
> - Moi Phase co dependency map ro rang
> - Checkboxes chia theo sub-task nho, de track

---

> **Legend:** `[ ]` chưa làm | `[/]` đang làm | `[x]` xong (theo định nghĩa v3 bên dưới)
>
> **Status v3 (2026-05-02 — sau Phase 8.6 audit):** Phân biệt giữa "code đã viết" và "feature user dùng được":
> - **`[x] DONE`** = feature usable end-to-end (BE + UI consume) HOẶC infra thuần (cron, event, provider call) không cần UI
> - **`[~] BE-only`** = backend implemented nhưng KHÔNG UI nào gọi → business value chưa deliver. Note rõ phase tiếp theo phải build UI
> - **`[ ]`** = chưa làm gì
>
> **Why v3:** Trước đây em tick `[x]` ngay khi BE compile + test pass → tạo ảo giác "Phase 7 done" nhưng thực tế seller không xử lý đơn được, buyer không cancel/track được. Antipattern "API in search of a UI" / "Build trap".
> **Ky hieu:** `WHY` = ly do ky thuat/business | `DEP` = dependency | `ADR` = Architecture Decision Record

---

# STAGE 1: MODULAR MONOLITH

---

## Phase 0: Engineering Standards [DONE]

> Thiet lap cac quy chuan ky thuat TRUOC KHI viet bat ky business code nao.

### 0.1 Money Handling Policy
- [x] Decimal(19,4) cho tat ca price fields (ProductSku, Order, OrderItem, CartItem, Coupon)
- [x] Money value object: `src/shared/value-objects/money.ts`
- [x] CurrencyCode enum: VND, USD
- [x] currencyCode field trong ProductSku, Order

### 0.2 Audit Log Infrastructure
- [x] AuditLog model (append-only, no updatedAt/deletedAt)
- [x] AuditService (fire-and-forget, auto-enrich tu RequestContext)
- [x] AuditModule registered as @Global()
- [ ] @Audit decorator + AuditInterceptor (auto capture oldValue/newValue) -> Phase 5
- [ ] PII sanitization trong audit log -> Phase 16

### 0.3 Correlation ID & Request Tracing
- [x] CorrelationIdMiddleware: UUID v4, read X-Correlation-ID header
- [x] RequestContext singleton (AsyncLocalStorage)
- [x] Propagate correlationId vao Winston logs

### 0.4 Environment & Config
- [x] Joi schema validation cho env vars (DB, Redis, RabbitMQ, MinIO, JWT)
- [ ] Tach .env.development, .env.test, .env.production -> Phase 17

### 0.5 Structured Logging
- [x] Winston + nest-winston, thay the default NestJS logger
- [x] Structured JSON format: timestamp, level, message, service
- [x] LoggingInterceptor (global, auto log request/response)
- [x] File transport (error.log + combined.log) voi rotation

---

## Phase 1: Foundation & Infrastructure [DONE]

> DEP: Phase 0

### 1.1 Docker & Containers
- [x] Docker Compose: PostgreSQL 16, Redis 7, RabbitMQ 3, MinIO
- [x] **[NEW] Docker Compose: Elasticsearch 8 + Kibana 8** -> Phase 11
- [ ] **[NEW] Docker Compose: PgBouncer** -> Phase 13
- [ ] **[NEW] Docker Compose: Prometheus + Grafana** -> Phase 15
- [x] All containers healthy

### 1.2 Backend NestJS
- [x] NestJS + TypeScript strict mode
- [x] ESLint + Prettier + commitlint + husky
- [x] Path aliases: @modules, @common, @config, @shared
- [x] Clean Architecture folder structure

### 1.3 ORM & Database
- [x] Prisma multi-file schema (models/ directory)
- [x] Bounded context models (user, shop, product, order, cart, discount, permission, file, audit, seller_application)
- [x] Migrations (9 migrations so far)
- [x] Seed data (orchestrator pattern, child processes)

### 1.4 **[NEW] Database Architecture Upgrade** [DONE]
> WHY: Chuyen tu soft-link sang FK constraints + schema-per-context
> ADR #13: FK constraints ON trong monolith, OFF khi tach microservice
> Commits: 9131858 (Migration 1 FK), fc7e87a (Migration 2 CHECK), 9431b09 (Migration 3 PG Schemas)

- [x] **[Prisma] Bat lai FK constraints**: Xoa `relationMode = "prisma"` khoi schema.prisma
  - Migration `20260415171831_enable_fk_constraints` applied
  - User reverse relations added (shops, orders, carts, sellerApplication)
  - Order.userId -> nullable for SetNull on user delete
- [x] **[PostgreSQL] Tao schemas cho bounded contexts**:
  - 5 schemas created: iam, catalog, trading, marketing, platform
  - 11 models + 6 enums moved via ALTER TABLE/TYPE SET SCHEMA (zero data loss)
  - Models in `prisma/models/<schema>/` folders (folder-per-schema convention)
  - Migration `20260417185453_add_pg_schemas` applied
  - Models tuong lai tu them `@@schema()` khi tao
- [x] **[Prisma] Them ON DELETE rules cho relations hien co**:
  - User -> Shop: Restrict; User -> Order: SetNull; User -> Cart: Cascade; User -> SellerApplication: Cascade
  - Shop -> Product: Restrict; Shop -> Order: Restrict
  - Product -> ProductAttribute / ProductSku: Cascade
  - ProductAttribute -> AttributeValue: Cascade
  - ProductSku -> Inventory: Cascade
  - Cart -> CartItem: Cascade; Order -> OrderItem: Cascade
  - Campaign -> Coupon: Cascade; FileObject -> FileReference: Cascade
  - Permission -> RolePermission: Cascade
  - (UserAddress, UserSession, OrderStatusHistory, Payment, PaymentTransaction se them khi tao model o Phase 5-8)
- [x] **[Prisma] Database constraint checks**:
  - 27 CHECK constraints on monetary/quantity/stock fields (Migration 2 `fc7e87a`)
  - CHECK: price > 0, quantity > 0, reserved_stock <= total_stock, flash_sale_reserved <= flash_sale_stock
  - Partial UNIQUE INDEX: `uq_one_active_cart_per_user` (1 cart ACTIVE per user)
  - seller_applications.userId da co @unique (Migration 9 `20260408164923`)
  - Seed-carts.ts fixed to comply (1 ACTIVE cart per user)

### 1.5 Frontend Next.js
- [x] Next.js + TypeScript + Tailwind + App Router
- [x] Axios instance + JWT interceptors
- [x] Zustand auth store
- [x] shadcn/ui components
- [x] **[NEW] React Query integration** (thay the useEffect + useState manual fetching)
  - QueryClient with staleTime 60s, gcTime 5min, custom retry (skip 4xx tru 408/429)
  - QueryProvider at root layout + ReactQueryDevtools (dev only)
  - Migrated pages: /products, /dashboard/products, /products/[id]
  - Hook pattern: productKeys factory + useProductsQuery + useProductDetailQuery
  - `placeholderData: keepPreviousData` cho smooth pagination
  - Commits: 8e6d46e (setup + list), 5d0fe6b (detail page)
- [x] **[NEW] Error Boundary** cho graceful degradation
  - `app/error.tsx` — route-scoped error boundary voi reset()
  - `app/global-error.tsx` — root error boundary (inline style, bulletproof)
  - `app/not-found.tsx` — custom 404 (Server Component)
  - Commit: 8e6d46e

### 1.6 Monorepo & Shared Types
- [x] packages/shared-types: permissions.ts
- [x] **[NEW] Them shared DTOs** (ResponseDto, PaginationDto, ErrorDto)
  - File `packages/shared-types/src/dto.ts`: ResponseDto<T>, ErrorDto, PaginationQuery/Meta/PaginatedData<T>, CursorPaginationQuery/CursorPaginatedData<T>
  - Pure interfaces (zero runtime), consumed by frontend + backend
  - Commit: 8e6d46e
- [x] **[NEW] Them shared enums** (OrderStatus, PaymentStatus, etc.)
  - File `packages/shared-types/src/enums.ts`: Role, ApplicationStatus, CartStatus, OrderStatus, DiscountType, FileStatus, PaymentStatus
  - Dung `as const` pattern (not native `enum`), mirror Prisma enums
  - PaymentStatus prepped cho Phase 8
  - Commit: 8e6d46e

---

## Phase 2: API Standards & Authentication [DONE]

> DEP: Phase 1

### 2.1 Response Standards
- [x] ResponseDto<T>: `{ success, data, msg }`
- [x] TransformInterceptor: wrap response
- [x] HttpExceptionFilter: error formatting
- [x] ValidationPipe: whitelist, forbidNonWhitelisted, transform

### 2.2 Swagger/OpenAPI
- [x] Swagger setup trong main.ts
- [x] Auto-generated documentation

### 2.3 JWT Authentication
- [x] Access token (15min) + Refresh token (7 days)
- [x] SID-based session management (UUID per login)
- [x] Token rotation on refresh
- [x] Redis: refresh_token:{sid}, user_sessions:{userId} ZSET
- [x] Max 5 concurrent sessions per user (oldest kicked)
- [x] SID blocklist for logout/revocation
- [x] Refresh token via httpOnly cookie
- [x] Bcrypt password hashing (salt rounds: 10)

### 2.4 Rate Limiting
- [x] RateLimitGuard: Redis sliding window
- [x] Global: 100 req/60s per IP
- [x] **[NEW] Per-endpoint rate limits**: login 5/min, register 10/min, refresh 20/min (flash-sale 10/s -> Phase 9)
  - `@RateLimit({ max, windowMs })` decorator overrides global default
  - RateLimitGuard reads metadata via Reflector, fallback to RATE_LIMIT_MAX env
  - Applied to auth endpoints (login, register, refresh); flash-sale endpoint sẽ them ở Phase 9

### 2.5 Login Security
- [x] Brute-force protection: 5 attempts/email (15min), 20 attempts/IP (60min)

---

## Phase 3: Authorization & Access Control [DONE]

> DEP: Phase 2

### 3.1 Permission Schema
- [x] Permission model (key: "product:create", etc.)
- [x] RolePermission (role + permissionId, unique compound)
- [x] Diff-sync: code permissions -> DB on startup

### 3.2 Permission Guard (PEP + PDP)
- [x] PermissionsGuard (PEP): read @RequirePermissions metadata
- [x] AuthzService (PDP): check role permissions
- [x] Redis caching: perms:{role} SET, 1h TTL
- [x] Role hierarchy: ADMIN > SELLER > USER

### 3.3 Ownership Guard
- [x] OwnershipGuard: check @CheckOwnership metadata
- [x] OwnershipStrategyRegistry: strategy pattern
- [x] ProductOwnershipStrategy: product.shopId === user.shopId
- [x] ADMIN bypass: skip ownership check
- [ ] **[NEW] OrderOwnershipStrategy**: order.userId === user.id -> chưa cần (Order endpoints dùng inline check via service + req.user.id)
- [x] **[NEW] ShopOwnershipStrategy**: shop.ownerId === user.id (Phase 4 done, file `authz/strategies/ownership/shop-ownership.strategy.ts`)

---

## Phase 4: Seller Onboarding & Shop Management [DONE]

> DEP: Phase 3

### 4.1 Seller Application
- [x] SellerApplication model (PENDING -> APPROVED/REJECTED)
- [x] apply(): create/update application
- [x] approve(): atomic $transaction (app + shop + role update)
- [x] reject(): mark rejected with reason
- [x] AuditLog integration
- [x] Event emission: seller_application.approved, seller_application.rejected

### 4.2 Shop Management
- [x] Shop model (created on seller approval)
- [x] **[NEW] Shop CRUD**: update shop info, logo, description
- [x] **[NEW] ShopOwnershipStrategy** for ownership guard
- [x] **[NEW] Shop status management**: active/inactive/banned

---

## Phase 5: Product Catalog [PARTIALLY DONE]

> DEP: Phase 4
>
> **Status**: 5.1, 5.2, 5.3, 5.4 ✅ | 5.7 🟡 partial (mới apply /products, chờ /orders-/reviews-/notifications)
> **Defer sau Phase 7**: 5.5 Reviews (cần Order.COMPLETED), 5.6 CQRS (phụ thuộc 5.5)

### 5.1 Product CRUD
- [x] Product model with attributes + SKUs + inventory
- [x] ProductService: create, findAll, findOne, update, softDelete, restore
- [x] ProductRepository: Prisma data access layer
- [x] Auto-resolve shopId for SELLER role
- [x] Validation: SKU attributes must match declared attributes

### 5.2 SKU & Inventory
- [x] ProductSku: price, originalPrice, attributes JSON
- [x] Inventory: totalStock, reservedStock (1:1 with SKU)
- [x] addAttribute(), addSku(), updateSku()

### 5.3 File Upload
- [x] Presigned URL pattern (MinIO)
- [x] Checksum dedup + reference counting
- [x] confirmUpload() with statObject verification

### 5.4 **[NEW] Category System** [DONE]
> WHY: San pham phai co phan loai de filter, search, navigation
> ADR #11: Closure Table cho category tree
> **UI Gap CLOSED**: Phase 8.11 đã build full FE (CategorySidebar `/products`, CategoryPicker `/dashboard/products/new`, `/categories/[slug]` breadcrumb). BE + FE đầy đủ.

- [x] **[Prisma] Category + CategoryClosure models**
  - Category: id, name, slug, iconUrl, level, position, parentId, isActive
  - CategoryClosure: ancestorId, descendantId, depth
  - Indexes: [parentId, position], [slug]
- [x] **[NestJS] CategoryService**:
  - createCategory(parentId?, name, slug)
  - getCategoryTree() -> recursive tree structure
  - getCategoryWithDescendants(id) -> flat list via closure table
  - getCategoryBreadcrumb(id) -> ancestors path
  - moveCategory(id, newParentId) -> update closure records (Bill Karwin delete+insert)
  - deleteCategory(id) -> check no products attached + no descendants
- [x] **[NestJS] CategoryController**:
  - POST /categories (ADMIN only)
  - GET /categories/tree (public)
  - GET /categories/:id/descendants (public)
  - GET /categories/:id/breadcrumb (public)
  - PATCH /categories/:id (ADMIN only)
  - PATCH /categories/:id/move (ADMIN only)
  - DELETE /categories/:id (ADMIN only)
- [x] **[Prisma] Them categoryId vao Product model** (nullable, FK Restrict)
- [x] **[NestJS] Seed categories**: Dien tu > Dien thoai > iPhone, Thoi trang > Ao > Ao thun, ...

### 5.5 **[NEW] Product Reviews** [DONE]
> WHY: Reviews anh huong quyet dinh mua hang. Verified purchase = trust
> Commits: `00fca5b feat(phase5.5): product reviews end-to-end` (PR #1)
> Spec: `docs/superpowers/specs/2026-05-12-phase-5.5-product-reviews-design.md`
> Plan: `docs/superpowers/plans/2026-05-12-phase-5.5-product-reviews.md` (delivered in 7 slices)

- [x] **[Prisma] ProductReview + ReviewVote + ReviewReport models** (catalog schema)
- [x] **[Slice 1] CRUD verified purchase**: POST/GET/DELETE /products/:id/reviews — verifyPurchase via Order.status = COMPLETED + ownership + 1-review-per-orderItem unique
- [x] **[Slice 3] Report flow**: user report → auto-flag at threshold + admin MODERATE queue (PUBLISHED ↔ HIDDEN transitions)
- [x] **[Slice 4] Helpful VOTE**: ReviewVote toggle (POST/DELETE) per user × review
- [x] **[Slice 6] UPDATE_OWN**: edit window 24h, ≤3 lần (audit trail trong metadata)
- [x] **[Slice 7] Seller REPLY**: one-shot per review, ownership check (Shop.ownerId)
- [x] **[NestJS] ReviewAggregationService**: avgRating + reviewCount denorm vào Product + emit `rating.aggregated` event qua outbox cho ProductView rebuild
- [x] **[NestJS] ProfanityService**: filter chửi bậy trước khi PUBLISH
- [x] **Permissions**: review:create / read:own / update:own / delete:own / vote / report / moderate / reply
- [x] **Frontend**: /products/[id] review list + form + helpful button + report modal + edit modal; /orders/[id] review CTA cho order COMPLETED; /dashboard/admin/reviews moderation queue; seller reply UI

### 5.6 **[NEW] CQRS Read Model** [DONE]
> WHY: Product listing query 5+ tables JOIN. Denormalized view = 1 table, 10-100x faster
> ADR #7: CQRS materialized table for read optimization
> NOTE: Implementation đổi tên `ProductDetailView` → `ProductView` (tránh nhầm với Postgres MATERIALIZED VIEW). Lean v1 scope: 18 cột (bỏ description/thumbnailUrl/categoryPath/soldCount — defer Phase 11). Hybrid rebuild strategy: incremental cho rating/inventory hot path, full rebuild cho product/flash_sale low-freq.

- [x] **[Prisma] ProductView model** (denormalized, 18 cột, schema `catalog`)
  - id (=product.id), shopId, shopName, categoryId
  - name, status, deleted, minPrice, maxPrice, totalStock, skuCount
  - avgRating, reviewCount
  - isFlashSale (partial index), flashSalePrice, flashSaleStock
  - createdAt, updatedAt, viewedAt
- [x] **[NestJS] ProductViewService**:
  - rebuild(productId) -> UPSERT idempotent (INSERT ON CONFLICT DO UPDATE)
  - rebuildAll(batchSize) -> CLI backfill / drift repair
  - applyRatingUpdate / applyStockUpdate -> incremental hot path
  - markDeleted -> soft mark
- [x] **[NestJS] Event producers + ProductViewConsumer**:
  - 8 routing keys: `product.{created,updated,deleted}`, `inventory.changed`,
    `flash_sale.item.{added,removed}`, `flash_sale.campaign.{activated,ended}`
  - Reuse `rating.aggregated` từ Phase 5.5
  - 3 new exchanges + DLQ binds (closes silent-drop gap)
- [x] **[NestJS] Read path migration**:
  - GET /products list + filter (categoryId/shopId/isFlashSale/min-maxPrice) + sort (recent/popular/price_asc/price_desc) → ProductView
  - GET /products/:id detail → 2-step Promise.all(view, attributes+skus)
- [x] **[Frontend]** Product type extend, ProductCard simplified, sort dropdown + flash sale toggle
- [x] **[Cleanup]** Drop 2 redundant index, restructure 3 suboptimal index (partial idx_pv_flash)

### 5.7 **[NEW] Cursor Pagination** [DONE]
> WHY: Offset pagination O(n) cho deep pages. Cursor = O(1) consistent performance

- [x] **[NestJS] CursorPaginationDto**: cursor (base64url), limit (1-100)
- [x] **[NestJS] Cursor helper**: encode/decode (id + createdAt composite cho keyset stable)
- [x] **[NestJS] Apply to**: GET /products (keyset on createdAt DESC, id DESC)
- [x] **[Frontend] useProductsQuery** migrated to useInfiniteQuery + "Tải thêm" button
- [x] **[NestJS] Apply to**: GET /orders (Phase 7 `OrderRepository`), GET /reviews (Phase 5.5 services), GET /notifications (Phase 10), GET /vouchers + /vouchers/my (Phase 12)

### 5.8 **[NEW] Product Image Module** [DONE — 2026-05-16]
> WHY: Phase 11 search cần `thumbnailUrl` cho SearchResultCard. Trước đó project KHÔNG có model nào lưu ảnh product → search results phải fallback placeholder 📦.
> SCOPE: BE-only (model + service + controller + seed). FE upload UI defer sang Phase 5.8.5.

- [x] **[Prisma] ProductImage model**: id, productId, url, alt?, position, isMain, createdAt, updatedAt
- [x] **[Migration]** CREATE TABLE catalog.product_images + FK CASCADE + index (product_id, position) + **partial unique** `ux_product_images_main (product_id) WHERE is_main = true` (đảm bảo 1 main image/product)
- [x] **[NestJS] ProductImageService**: list / create / setMain (tx clear old main + set new) / delete + ownership check (Shop.ownerId === user.id, ADMIN bypass)
- [x] **[NestJS] ProductImageController**: GET (public) / POST / PATCH /:imageId/main / DELETE (`product:image:manage` permission)
- [x] **[Shared-types]** Permission `product:image:manage` cấp cho SELLER
- [x] **[Seed]** 150,000 ProductImage rows từ Lorem Picsum (3 ảnh/product × 50k products, idempotent — skip product đã có ảnh)
- [ ] **[Frontend 5.8.5]** Seller dashboard image upload UI + reorder + MinIO multipart endpoint — DEFERRED

### 5.9 **[NEW] Product Slug + SoldCount Tracking** [DONE — 2026-05-16]
> WHY: Phase 11 search results cần `slug` (SEO-friendly URL) + `soldCount` (sort "Bán chạy" + facet bucket). Trước đó URL dùng UUID thuần (`/products/019e03b9-...`) — không SEO, không readable; và không có signal "bán chạy" để rank.
> SCOPE: BE-only (Prisma + migration + service hook). Read path đã consume cột mới ở Phase 11 search.

- [x] **[Prisma] Product.slug** `String @unique` — SEO URL (vd `ao-thun-nam-dep-e98ceffd5423`)
- [x] **[Prisma] Product.soldCount + ProductSku.soldCount** `Int @default(0)` — denorm aggregate cho sort + facet
- [x] **[Migration]** 2-step approach: ADD COLUMN nullable → backfill SQL (50k product, 377k SKU, 400k order_items) → SET NOT NULL + unique index
- [x] **[Migration]** Slug backfill: `regexp_replace(lower(catalog.immutable_unaccent(name)), '[^a-z0-9]+', '-', 'g')` + `'-' + substring(replace(id, '-', ''), 21, 12)` (12 hex random tail) → guarantee unique
- [x] **[Migration]** SoldCount backfill: CTE-JOIN pattern (O(N+M)) thay vì correlated subquery (O(N*M)) — quan trọng với 377k × 400k = 150B ops không scale
- [x] **[NestJS] ProductService.create**: gen `uuidv7()` + `generateProductSlug()` client-side, pass cả 2 vào `createInTx(tx, data, shopId, productId, slug)`
- [x] **[NestJS] helper] `backend/src/modules/product/helpers/slug.helper.ts`**: `slug(name, { mode: 'rfc3986' }) + '-' + idTail` — khớp deterministic với SQL backfill
- [x] **[NestJS] StockService.confirmSold**: sau khi appendLedger thành công, increment `ProductSku.soldCount` + `Product.soldCount` cùng tx; gate qua `ledgerInserted` để retry không double-count

### 5.10 **[NEW] ProductView Denormalization Extension (Phase 11.5 Track C)** [DONE — 2026-05-16]
> WHY: Phase 11 SearchSyncService + SearchFallbackService bị buộc fallback placeholder (`thumbnailUrl: ''`, `soldCount: 0`, `skuAttributes: []`, `categoryPath: [categoryId]`) vì ProductView chưa denormalize đủ fields. Sync emit indexing được nhưng search results thiếu signal → ranking sai, FE render thumbnail rỗng.
> SCOPE: BE-only (Prisma model + migration + SELECT helper + service UPSERT). Track B sẽ wire vào search-document mapper ở slice riêng.

- [x] **[Prisma] ProductView extend**: `slug? @unique`, `description?`, `thumbnailUrl?`, `soldCount @default(0)`, `skuAttributes? Json`, `categoryPath String[] @db.Uuid @default([])` — defer SET NOT NULL trên slug (Phase 5.6 deleted/inactive products có thể NULL).
- [x] **[Migration]** ADD COLUMN IF NOT EXISTS cho 6 fields → backfill JOIN-CTE pattern (per Phase 5.9 lesson: O(N+M) thay vì correlated O(N*M)) cho slug/description/sold_count từ Product, thumbnail_url từ product_images main, sku_attributes qua `jsonb_each_text + jsonb_object_agg DISTINCT`, category_path qua `array_agg(ancestor_id ORDER BY depth DESC)` từ category_closures.
- [x] **[Migration]** GIN indexes trên sku_attributes (JSONB facet filter) + category_path (UUID[] ancestor filter) + partial btree `(sold_count DESC) WHERE status=1 AND deleted=0` cho sort "Bán chạy".
- [x] **[Helper] `buildProductViewSelectSQL`**: thêm 4 LATERAL aggregations (img / attrs / paths) + 3 plain SELECT cols (p.slug, p.description, p.sold_count). Single source of truth giữa rebuild và backfill — drift detected khi mismatch.
- [x] **[Service] ProductViewService.rebuild**: INSERT columns + ON CONFLICT SET clauses bao gồm 6 fields mới (atomic UPSERT).
- [x] **[Verify]** 50001 rows backfilled: 50001 slug/description/category_path, 49999 thumbnail_url (2 sản phẩm chưa có main image — expected), 50000 sku_attributes (1 smoke product không có active SKU — expected), 266 sold_count > 0 (matches Phase 5.9 COMPLETED orders count).

---

## Phase 6: Cart & Checkout [PARTIALLY DONE]

> DEP: Phase 5
> WHY: Core commerce flow. Schema da co (Cart, CartItem) nhung chua co service/controller
> SCOPE 2026-04-25: làm 6.1 + 6.2 + 6.4 basic; 6.3 deferred; Payment + OutboxEvent defer sang Phase 7/8.

### 6.1 Cart Service [DONE]
- [x] **[NestJS] CartService**:
  - getOrCreateCart(userId) -> find active cart or create new
  - addItem(userId, skuId, quantity)
    - Validate: SKU exists, active, in-stock
    - If item exists: update quantity (optimistic lock qua `version`)
    - Snapshot: skuInfo, price, shopId, shopName, productImg at add time
  - updateItemQuantity(userId, itemId, quantity, expectedVersion)
    - Re-validate stock availability + optimistic lock
  - removeItem(userId, itemId)
  - toggleItemSelection(userId, itemId, isSelected, expectedVersion)
  - getCartSummary(userId) -> items grouped by shop, totals
  - clearCart(userId) -> remove all items, giữ cart ACTIVE
- [x] **[NestJS] CartController**:
  - GET /cart (get current cart with items)
  - POST /cart/items (add item)
  - PATCH /cart/items/:id (update quantity)
  - DELETE /cart/items/:id (remove item)
  - PATCH /cart/items/:id/select (toggle selection)
  - DELETE /cart (clear all — bonus, ngoài spec)

### 6.2 Cart Validation (before checkout) [DONE]
- [x] **[NestJS] CartValidationService**:
  - validateCart(userId) -> check all selected items qua batch query:
    - SKU still exists and active
    - Product not deleted
    - Shop still active
    - Price hasn't changed (severity WARNING — không block)
    - Stock available (severity BLOCKING)
  - Return: { ok, blocking[], warnings[], latestPrices } với 7 issue kinds
- [x] **[NestJS] GET /cart/validation** endpoint cho FE preview trước checkout

### 6.3 Guest Cart Merge [DEFERRED → sau Phase 8 Payment]
> WHY: Guest add to cart -> login -> merge. Khong merge = mat conversion
> Schema đã có infrastructure (Cart.userId nullable, sessionId index, expiresAt TTL) — chỉ thiếu CartMergeService logic.

- [ ] **[NestJS] CartMergeService**:
  - mergeGuestCart(sessionId, userId)
    - Find guest cart by sessionId
    - Find user cart (or create)
    - Merge items (prefer user cart quantity if conflict)
    - Delete guest cart
  - Trigger: on login, if request has sessionId cookie

### 6.4 Checkout Flow [DONE]
> WHY: Cart -> split by shop -> create N orders + 1 payment

- [x] **[NestJS] CheckoutService** (full flow):
  - checkout(userId, dto, idempotencyKey từ header)
    1. ✅ Idempotency check (findExistingByIdempotencyKey, replay cached result)
    2. ✅ Validate cart (CartValidationService)
    3. ✅ Apply coupon — Phase 12: pre-validate qua `VoucherService.validateAndCompute` → atomic `consume(tx, ...)` write PaymentDiscount snapshots
    4. ✅ Group selected items by shopId
    5. ✅ Generate groupId (UUID) for batch payment
    6. ✅ Calculate per-shop: subTotal + shippingFee + discount (Hamilton pro-rata from voucher) → totalPrice
    7. $transaction:
       - ✅ Reserve inventory atomic (raw SQL UPDATE WHERE total >= reserved+qty)
       - ✅ INSERT Order × N (1 per shop, same groupId, idempotencyKey suffix `_{shopId}`)
       - ✅ INSERT OrderItems × N (createMany nested)
       - ✅ Payment record — Phase 8 PaymentService creates qua `POST /payments` (split-tx pattern)
       - ✅ INSERT OutboxEvent `order.placed` — atomic với Order create
       - ✅ DELETE selected CartItems
    8. ✅ Return { groupId, orders[], totalAmount } + Phase 8 redirect sang Payment page
- [x] **[NestJS] CheckoutController**:
  - POST /checkout với header `Idempotency-Key` (required, max 255 chars) + body { shippingAddress, couponCode? }
- [x] **[NestJS] Address validation**: ShippingAddressDto enforce recipientName, recipientPhone (regex VN), provinceCode, districtCode, wardCode, addressLine required + note optional
- [x] **[Schema] Order.shippingAddress** — JSONB snapshot (migration 20260425014458_order_shipping_address)
- [x] **[Schema] Cart optimistic lock + TTL** (migration 20260422160807_cart_optimistic_lock_and_ttl): CartItem.version, Cart.expiresAt + index, Cart.userId nullable
- [x] **[Permissions]** thêm CART resource (cart:read/create/update/delete) cho USER role

---

## Phase 7: Order Processing & Saga [DONE]

> DEP: Phase 6
> WHY: Order lifecycle management, state machine, compensation
> **UI Gap CLOSED**: Phase 8.8 (seller dashboard /dashboard/orders + confirm/ship UI), Phase 8.9 (buyer /orders list + detail + tracking + cancel + confirm-delivered + auto-complete cron), Phase 8.10 (refund request flow). Toàn bộ 5 buyer/seller actions + timeline view đã có UI.

### 7.1 Order State Machine
> ADR #3: Saga Choreography (event-driven, no single coordinator)

- [x] **[NestJS] OrderStateMachine**: define valid transitions
  ```
  PENDING -> PAID (payment confirmed)
  PENDING -> CANCELLED (timeout, user cancel, stock unavailable)
  PAID -> PROCESSING (seller confirms)
  PROCESSING -> SHIPPED (seller ships)
  SHIPPED -> DELIVERED (delivery confirmed)
  DELIVERED -> COMPLETED (7 days no dispute)
  Any -> REFUNDED (via return flow)
  ```
- [x] **[NestJS] OrderService**:
  - transition(orderId, toStatus, changedBy, reason?, metadata?)
    - Validate: current status allows transition
    - $transaction([
        UPDATE Order status,
        INSERT OrderStatusHistory,
        INSERT OutboxEvent
      ])
  - getOrder(orderId) with items + statusHistory
  - getOrders(userId, pagination) -> cursor-based
  - getShopOrders(shopId, status?, pagination) -> seller view
- [x] **[NestJS] OrderController** (5 endpoints, BE + UI):
  - [x] GET /orders (buyer's orders) — UI `/orders` list page (Phase 8.9)
  - [x] GET /orders/:id (order detail + timeline) — UI `/orders/[id]` detail page (Phase 8.9)
  - [x] POST /orders/:id/cancel (buyer cancel) — UI nút "Huỷ đơn" (Phase 8.9)
  - [x] PATCH /orders/:id/confirm (seller confirms -> PROCESSING) — UI `/dashboard/orders` (Phase 8.8)
  - [x] PATCH /orders/:id/ship { trackingNumber, provider } — UI ShipOrderForm (Phase 8.8)

### 7.2 OrderStatusHistory [DONE]
- [x] **[Prisma] OrderStatusHistory model**: orderId, fromStatus, toStatus, reason, changedBy, metadata, createdAt
- [x] **[NestJS] Timeline API**: GET /orders/:id/timeline + **[Frontend] `OrderTimeline.tsx`** dùng cho cả buyer (`/orders/[id]`) và seller (`/dashboard/orders/[id]`) — Phase 8.8 + 8.9

### 7.3 Stock Reservation
- [x] **[NestJS] StockService**:
  - reserveStock(skuId, quantity) -> UPDATE inventory SET reservedStock += qty WHERE (totalStock - reservedStock) >= qty
  - releaseStock(skuId, quantity) -> UPDATE inventory SET reservedStock -= qty
  - confirmSold(skuId, quantity) -> UPDATE inventory SET reservedStock -= qty, soldCount += qty, totalStock -= qty
- [x] **[NestJS] Event consumers**:
  - order.placed -> reserveStock for each item
  - order.cancelled -> releaseStock for each item
  - order.completed -> confirmSold for each item

### 7.4 Outbox Pattern
> ADR #6: Outbox Pattern for atomic DB + event publish

- [x] **[Prisma] OutboxEvent model**: aggregateType, aggregateId, eventType, payload, status, retryCount, maxRetries, lastError, publishedAt
- [x] **[NestJS] OutboxPublisher**: BullMQ repeatable job (1s interval)
  - Poll PENDING events, publish to RabbitMQ, mark PUBLISHED
  - Retry logic with exponential backoff
  - Alert on FAILED events (max retries exceeded)
- [x] **[NestJS] RabbitMQ setup**: exchanges, queues, bindings (see architecture-v2.md)
- [x] **[NestJS] Consumers**: stock-reservation, seller-notification, order-confirmation

### 7.5 Idempotency
- [x] **[Prisma] IdempotencyKey model**: key (PK), userId, endpoint, statusCode, responseBody, expiresAt
- [x] **[NestJS] IdempotencyGuard**: check key before processing, cache response
- [x] **[NestJS] Cron job**: cleanup expired idempotency keys (24h)

### 7.6 Multi-seller Order Splitting
- [x] Order.groupId links N orders for 1 checkout
- [x] Payment.groupId links to same group
- [x] Query: find all orders in group for payment status update

### 7.7 Auto-cancel Expired Orders
- [x] **[NestJS] Cron job**: every 1 min, find PENDING orders where payment.expiredAt < now()
  - Cancel order, release stock, notify user

---

## Phase 8: Payment Integration [DONE]

> DEP: Phase 7
> WHY: Revenue flow. Without payment, no business
> 8.1-8.5 backend ✅ · 8.6 frontend ✅ · 8.7 MoMo ✅ · 8.8 seller dashboard ✅ · 8.9 buyer order history ✅ · 8.10 refund flow ✅ · 8.11 category browsing ✅

### 8.1 Payment Models [DONE]
- [x] **[Prisma] Payment model**: groupId, userId, amount, refundedAmount, provider, providerTxnId, status, paidAt, failedAt, refundedAt, expiredAt, failureCode, version, metadata
- [x] **[Prisma] PaymentTransaction model**: paymentId, type (CHARGE/REFUND/WEBHOOK), amount, providerRef (UNIQUE), providerCode, errorMessage, rawRequest, rawResponse, status (PENDING/SUCCESS/FAILED)
- [x] CHECK constraints + partial unique `WHERE status='PENDING'` (Migration 2)
- [x] Native enums: PaymentStatus, PaymentProvider, PaymentTransactionType, PaymentTransactionStatus
- [x] Permissions seed: payment:create/read/refund/audit (USER read+create, ADMIN all)

### 8.2 Payment Provider Abstraction [DONE]
> WHY: Switch VNPay <-> MoMo <-> ZaloPay without changing business code

- [x] **[NestJS] IPaymentProvider interface**: createPayment(), verifyWebhook(), refund(), getPaymentStatus()
- [x] **[NestJS] VNPayProvider**: implement IPaymentProvider
  - createPayment() -> generate VNPay redirect URL (HMAC-SHA512 + amount × 100 + UTC+7)
  - verifyWebhook() -> verify HMAC + 13 response codes mapping
  - refund() -> call VNPay refund API (pipe-delimited HMAC)
- [x] **[NestJS] MockProvider**: BullMQ delayed auto-confirm (3s default) + HMAC-SHA256 + fail rate config (replaces dev stub `_dev/mark-paid`)
- [x] **[NestJS] MoMoProvider**: Phase 8.7 DONE (POST test-payment.momo.vn HMAC-SHA256 + IPN POST JSON + refund + query endpoints)
- [x] **[NestJS] PaymentProviderRegistry**: multi-injection token pattern thay Factory (ADR #16)

### 8.3 Payment Service [DONE]
- [x] **[NestJS] PaymentService**:
  - createPayment(groupId, provider, returnUrl) -> generate payment URL (split-tx pattern)
  - handleWebhook(provider, payload) -> verify HMAC + process atomic
    - 3-layer idempotent: status check + providerRef UNIQUE + optimistic version (ADR #18)
    - INSERT PaymentTransaction(WEBHOOK)
    - UPDATE Payment status COMPLETED/FAILED + N Orders status PAID/CANCELLED + N OutboxEvents trong cùng `$transaction`
    - Direct call OrderService.transition({tx}) cho cross-aggregate atomic (ADR #17)
    - Emit PaymentConfirmedEvent/PaymentFailedEvent qua CQRS EventBus AFTER commit
  - refund(paymentId, reason) -> call provider refund API + UPDATE Payment REFUNDED + N Orders REFUNDED + audit log
  - expireSinglePayment(id, version) -> cron handler atomic
  - getPaymentForUser(id, userId) với ownership check

### 8.4 Webhook Controller [DONE]
- [x] **[NestJS] VNPayWebhookController**:
  - GET /webhooks/vnpay/ipn (server-to-server, HMAC verified, exact format `{ RspCode, Message }` qua `@SkipResponseTransform()`)
  - GET /webhooks/vnpay/return (browser display only, không xử lý logic)
  - Rate limit 100/s
- [x] **[NestJS] MockWebhookController**: POST /webhooks/mock/ipn (dev only, manual trigger fallback)
- [x] **[NestJS] MoMoWebhookController**: Phase 8.7 DONE (POST /webhooks/momo/ipn body JSON + HMAC verify + 204 No Content response)
- [x] **[NestJS] RefundController**: POST /admin/payments/:id/refund + GET /admin/payments + /:id/transactions (ADMIN only); buyer flow + admin UI delivered ở Phase 8.10 RefundRequest workflow
- [x] **[NestJS] PaymentController**: POST /payments + GET /payments/:id (USER, idempotent, rate-limited)

### 8.5 Payment Timeout [DONE]
- [x] **[NestJS] PaymentExpiryService**: cron `@EVERY_MINUTE` + Redis SETNX distributed lock + Lua atomic release
  - Find payments WHERE status='PENDING' AND expiredAt < now() LIMIT 100
  - Per-payment isolation: optimistic version + atomic UPDATE Payment EXPIRED + N Orders CANCELLED + N OutboxEvents
  - Emit PaymentExpiredEvent

### 8.6 **[NEW] Frontend — Cart + Checkout + Payment UI** [DONE — 2026-05-13]
> DEP: Phase 6 backend ✅, Phase 7 Order Saga ✅, Phase 8 Payment ✅
> WHY: Build full-stack commerce flow 1 lần sau khi backend stable. Tránh refactor FE 2 lần (lần 1 cho cart, lần 2 khi Payment ra).
> SCOPE: tất cả page user-facing để hoàn tất flow "Browse → Cart → Checkout → Payment → Success/Fail".
> Spec: `docs/superpowers/specs/2026-05-02-phase-8.6-frontend-design.md`

- [x] **[Frontend] Cart Page** (`/cart`):
  - useCartQuery (React Query) — fetch GET /cart, group by shop hiển thị
  - Optimistic update cho PATCH quantity / toggle select / remove
  - Hiển thị `selectedSubtotal` realtime, button "Tiến hành đặt hàng" disable nếu 0 selected
  - Handle 409 VERSION_CONFLICT → reload cart + toast "Cart đã thay đổi từ tab khác"
- [x] **[Frontend] Checkout Page** (`/checkout`):
  - Form shippingAddress validate qua Zod (mirror backend ShippingAddressDto)
  - Cascading dropdown: Province → District → Ward (cần API địa phương VN)
  - Pre-validate qua GET /cart/validation trước khi submit → show modal cho price changes
  - Generate Idempotency-Key (UUID v4) phía client → gửi qua header
  - Submit POST /checkout → redirect sang Payment page với groupId
- [x] **[Frontend] Payment Page** (`/payment/:groupId`):
  - Hiển thị danh sách orders của groupId + totalAmount
  - Chọn payment method (VNPay/MoMo/COD), submit → redirect provider
  - Countdown 15p (sync với Phase 8.5 Payment Timeout)
- [x] **[Frontend] Payment Callback** (`/payment/return`):
  - Parse return params từ provider, verify signature qua BE
  - Route sang Success hoặc Fail page tùy status
- [x] **[Frontend] Success Page** (`/order-success/:groupId`):
  - Hiển thị orders + tracking info
  - Poll order status hoặc subscribe WebSocket (Phase 10) cho real-time
- [x] **[Frontend] Fail Page** (`/order-fail/:groupId`):
  - Show lý do fail
  - "Thử lại" button với cùng Idempotency-Key (replay) hoặc generate key mới
- [x] **[Frontend] Error Handling** common:
  - 422 cart validation fail → highlight blocking items đỏ ở /cart
  - 409 OUT_OF_STOCK at reserve → toast + remove item khỏi cart
  - Network retry với cùng Idempotency-Key (idempotent replay)

### 8.7 **[NEW] Additional Payment Providers** [DONE — 2026-05-02]
> DEP: Phase 8 backend ✅
> WHY: VNPay đủ cho VN market launch, nhưng MoMo coverage rộng hơn (mobile-first users)
> SCOPE: thêm provider qua Registry pattern — KHÔNG sửa PaymentService/Controllers (Open/Closed via ADR #16)

- [x] **[NestJS] MoMoProvider**: implements IPaymentProvider
  - createPayment() -> POST `test-payment.momo.vn/v2/gateway/api/create` với HMAC-SHA256
  - verifyWebhook() -> verify HMAC body POST JSON (khác VNPay GET query)
  - refund() -> POST `/refund` endpoint, không throw (graceful)
  - getPaymentStatus() -> POST `/query` endpoint (cho reconciliation Phase 13)
- [x] **[NestJS] MoMoConfig**: 8 env vars (MOMO_PARTNER_CODE, ACCESS_KEY, SECRET_KEY, ENDPOINT, REFUND_ENDPOINT, QUERY_ENDPOINT, IPN_URL, REDIRECT_URL)
- [x] **[NestJS] MoMoSigner**: 4 signing methods (createPayment / IPN verify / refund / query) + `crypto.timingSafeEqual` chống timing attack
- [x] **[NestJS] MoMoWebhookController**: POST /webhooks/momo/ipn — body POST JSON, response `204 No Content` (MoMo retry nếu nhận 200/4xx/5xx)
- [x] **[Prisma] PaymentProvider enum** add `MOMO` value (migration `20260501204348_add_momo_provider`)
- [x] **[NestJS] GET /payments/providers**: endpoint list dynamic providers (filter MOCK ở prod)
- [x] **[Frontend] PaymentMethodPicker**: refactor sang dynamic — `usePaymentProviders` hook (TanStack Query, 5min stale) thay hardcode VNPAY/MOCK
- [x] **[Tests]** 36 tests pass (signer 16 + provider 11 + webhook 5 + registry 4)
- [ ] **[ZaloPay]** future: cùng pattern, defer indefinite (VNPay + MoMo phủ đủ)
- [ ] **[Manual E2E]** redirect tới `test-payment.momo.vn` được; click confirm cần MoMo Test app trên Android/iOS — defer cho khi có sandbox phone

### 8.8 **[NEW] Seller Order Management — Vertical Slice** [DONE]
> DEP: Phase 7 ✅, Phase 8.6 ✅
> WHY: Phase 7 có sẵn `PATCH /confirm` + `/ship` cho seller, nhưng KHÔNG UI nào gọi → đơn thanh toán xong **kẹt vĩnh viễn ở PAID**. Phase 8.8 close gap này, là 1/2 phase cần để buyer hoàn tất flow đặt hàng (cùng Phase 8.9 buyer-side).
> APPROACH: **Vertical slice user journey** thay vì horizontal layer (BE → FE). Mỗi slice = 1 user goal demo được, ship + thử trước slice tiếp.

**User journey scope**: "Seller xem đơn → xác nhận → giao vận chuyển"

#### Slice 1: Seller xem list đơn cần xác nhận (~3h)

**User goal**: Seller login, vào dashboard, thấy đơn nào đang chờ xác nhận
- [x] **Wireframe** `/dashboard/orders`: tab status "Cần xác nhận" / "Đang xử lý" / "Đang giao" + bảng order list (orderNumber, buyer mask, total, createdAt, badge status)
- [x] **[BE] Extend `GET /orders`** thêm param `scope=seller|buyer` (default buyer cho backward compat)
  - `scope=seller` → JOIN Shop WHERE ownerId = userId (multi-shop)
  - `OrderRepository.findManyByShopOwner(ownerId, params)` query helper
- [x] **[FE] modules/order**: thêm `orderService.listForSeller()` + `useSellerOrdersQuery({status, cursor})` infinite query + barrel export
- [x] **[FE] /dashboard/orders/page.tsx**: replace placeholder, render tabs + table + empty state + pagination
- [x] **[FE] components/order/OrderStatusBadge.tsx**: 8 variants (PENDING/PAID/PROCESSING/SHIPPED/DELIVERED/COMPLETED/CANCELLED/REFUNDED)
- [x] **DONE**: seller account thật login, vào /dashboard/orders, thấy đơn của shop mình + filter tab work

#### Slice 2: Seller xem detail + click "Xác nhận" (~2h)

**User goal**: Seller bấm vào đơn → xem buyer info + items → click Confirm
- [x] **Wireframe** `/dashboard/orders/[id]`: header (orderNumber + status badge), buyer info, items list, timeline, action buttons
- [x] **[BE] ✅ Đã có**: GET /orders/:id (Phase 7), PATCH /orders/:id/confirm (Phase 7)
- [x] **[FE] modules/order**: `useOrderDetailQuery(id)` + `useOrderTimelineQuery(id)` + `useConfirmOrderMutation()` (kèm idempotency key)
- [x] **[FE] components/order/OrderTimeline.tsx**: vertical timeline render từ `getTimeline()` events
- [x] **[FE] /dashboard/orders/[id]/page.tsx**: detail page với button "Xác nhận đơn" hiện khi status=PAID
- [x] **DONE**: seller click confirm → status đổi PAID→PROCESSING + toast + timeline có entry mới

#### Slice 3: Seller bàn giao đơn cho carrier (~2h)

**User goal**: Seller nhập tracking number + provider, click Ship → đơn chuyển SHIPPED
- [x] **Wireframe**: form modal/inline với fields: trackingNumber (required), provider (dropdown GHN/GHTK/Viettel Post/JT Express), note (optional)
- [x] **[BE] ✅ Đã có**: PATCH /orders/:id/ship (Phase 7)
- [x] **[FE] components/order/ShipOrderForm.tsx**: react-hook-form + Zod (`trackingNumber` 1-50 chars, `provider` enum, note ≤500)
- [x] **[FE] /dashboard/orders/[id]**: button "Bàn giao vận chuyển" hiện khi status=PROCESSING → mở form
- [x] **[FE] useShipOrderMutation()**: PATCH /ship + invalidate detail + list query
- [x] **DONE**: seller submit form → status đổi PROCESSING→SHIPPED, tracking lưu trong metadata, hiển thị readonly trên detail

#### Slice 4: Stats banner + polish (~1h, optional)

**User goal**: Seller landing thấy ngay "5 đơn cần xác nhận"
- [x] **[BE] GET /orders/seller/stats**: count by status, cache Redis 60s (`stats:seller:{ownerId}`), invalidate khi order transition
- [x] **[FE] StatsCardsBanner**: 3 cards trên đầu /dashboard/orders (Cần xác nhận / Đang xử lý / Đang giao 7 ngày)
- [x] **DONE**: cards live update sau action confirm/ship

#### E2E

- [x] **[Manual]** seller login → /dashboard/orders → click 1 PAID order → Confirm → tab "Đang xử lý" → click order → Ship form → submit → tab "Đang giao" → buyer ở /order-success thấy tracking number (subject to Phase 8.9 buyer detail page)

### 8.9 **[NEW] Buyer Order History & Tracking — Vertical Slice** [DONE]
> DEP: Phase 8.8 (seller mới đẩy được đơn qua các status)
> WHY: Buyer hiện chỉ thấy đơn ngay sau checkout (`/order-success/[groupId]`). Sau đó **không có cách nào quay lại xem lại đơn cũ, track giao hàng, cancel, hoặc confirm đã nhận**. Đơn DELIVERED không tự đẩy được lên COMPLETED → flow không đóng.
> APPROACH: vertical slice user journey

**User journey scope**: "Buyer xem lại đơn → track giao hàng → confirm nhận hàng → đơn complete"

#### Slice 1: Buyer xem list đơn của mình (~2h)

- [x] **Wireframe** `/orders`: list page với tabs status (Đang xử lý / Đang giao / Đã hoàn tất / Đã huỷ), card mỗi đơn (shop, totalPrice, status, createdAt)
- [x] **[BE] ✅ Đã có**: GET /orders với cursor pagination (Phase 7)
- [x] **[FE] modules/order**: `useMyOrdersQuery({status, cursor})` infinite query (khác `useOrdersByGroup` đã có cho /order-success)
- [x] **[FE] /(protected)/orders/page.tsx**: list + tabs + empty state, link mỗi card → /orders/[id]
- [x] **[FE] Header link "Đơn mua"**: thêm vào /(protected)/layout.tsx bên cạnh CartBadge
- [x] **DONE**: buyer login → click "Đơn mua" → thấy list đơn, filter theo status

#### Slice 2: Buyer xem detail + tracking (~2h)

- [x] **Wireframe** `/orders/[id]`: order info, items, shipping address, **tracking section** (carrier + trackingNumber + link external nếu có), timeline status, action buttons
- [x] **[BE] ✅ Đã có**: GET /orders/:id, GET /orders/:id/timeline (Phase 7)
- [x] **[FE] /(protected)/orders/[id]/page.tsx**: render full detail, dùng `OrderTimeline` từ Phase 8.8
- [x] **[FE] TrackingDisplay component**: format trackingNumber + provider + link tracking website (GHN/GHTK pattern)
- [x] **DONE**: buyer xem được đơn đã ship, thấy tracking number, click vào tracking để open carrier site

#### Slice 3: Buyer cancel đơn chưa SHIPPED (~1.5h)

- [x] **Wireframe**: button "Huỷ đơn" + modal lý do (textarea) → confirm
- [x] **[BE] ✅ Đã có**: POST /orders/:id/cancel (Phase 7) — restrict trước SHIPPED
- [x] **[FE] useCancelOrderMutation()**: POST /:id/cancel với idempotency key + reason
- [x] **[FE] /orders/[id]**: button "Huỷ đơn" hiện khi status PENDING|PAID, disabled với SHIPPED+
- [x] **DONE**: buyer huỷ được đơn PAID → status CANCELLED + stock release (đã có event handler Phase 7.3)

#### Slice 4: Buyer confirm "đã nhận hàng" (~2h, NEW endpoint)

- [x] **Wireframe**: button "Xác nhận đã nhận hàng" hiện khi status SHIPPED
- [x] **[BE NEW] POST /orders/:id/confirm-delivered**: state SHIPPED → DELIVERED
  - Reuse OrderStateMachine + OrderService.transition()
  - Set `Order.deliveredAt = now()` (cần thêm field — migration nhỏ)
  - Authz: only buyer của order
- [x] **[FE] useConfirmDeliveredMutation()**
- [x] **[FE] /orders/[id]**: button hiện khi SHIPPED + cảnh báo "Sau 7 ngày sẽ tự xác nhận"
- [x] **DONE**: buyer click → status SHIPPED → DELIVERED, deliveredAt timestamp

#### Slice 5: Auto 7-day complete cron (~1.5h)

- [x] **[BE NEW] OrderAutoCompleteService**: cron `@EVERY_HOUR` find orders status=DELIVERED AND deliveredAt < now() - 7 days → transition COMPLETED
- [x] **[BE]** Emit `order.completed` event (Outbox) để trigger Phase 5.5 review eligibility
- [x] **[FE]** không cần thay đổi (status badge tự update qua existing query)
- [x] **DONE**: order DELIVERED đủ 7 ngày → tự COMPLETED, có thể test bằng cách set `deliveredAt = now() - 8 days` thủ công + chờ cron tick

### 8.10 **[NEW] Refund Flow — Vertical Slice** [DONE]
> DEP: Phase 8.9 (cần đơn ở status DELIVERED+ để refund)
> WHY: Phase 8 có RefundController BE nhưng admin-only + không UI. Buyer muốn refund phải gọi support → giảm UX. Cần buyer self-service refund request flow + admin approval queue.
> APPROACH: vertical slice user journey

**User journey scope**: "Buyer yêu cầu refund → admin duyệt → tiền về"

#### Slice 1: Buyer request refund (~2.5h)

- [x] **Wireframe**: button "Yêu cầu hoàn tiền" trên /orders/[id] khi status DELIVERED/COMPLETED trong 7 ngày → form (lý do + ảnh chứng cứ optional)
- [x] **[BE NEW] RefundRequest model**: orderId, userId, reason, evidenceUrls[], status (PENDING/APPROVED/REJECTED), adminNote, createdAt, processedAt
- [x] **[BE NEW] POST /orders/:id/refund-request**: tạo RefundRequest record
- [x] **[BE NEW] GET /refund-requests/me**: buyer xem list request của mình
- [x] **[FE] modules/refund**: types/service/hooks/components
- [x] **[FE] /orders/[id]**: button "Yêu cầu hoàn tiền" + modal form
- [x] **DONE**: buyer submit → record PENDING + toast "Yêu cầu đã gửi, admin sẽ phản hồi"

#### Slice 2: Admin xem queue + approve/reject (~3h)

- [x] **Wireframe** `/dashboard/refund-requests`: list pending + approved + rejected, click → modal detail + 2 button Approve/Reject
- [x] **[BE NEW] GET /admin/refund-requests**: list với filter status
- [x] **[BE NEW] PATCH /admin/refund-requests/:id/approve**: gọi `PaymentService.refund()` workflow path + update RefundRequest.status=APPROVED
- [x] **[BE NEW] PATCH /admin/refund-requests/:id/reject**: update status=REJECTED + adminNote
- [x] **[FE] /dashboard/refund-requests/page.tsx**: list + actions
- [x] **DONE**: admin approve → tiền refund qua VNPay/MoMo/Mock API, order status REFUNDED, buyer thấy status trên UI

### 8.11 **[NEW] Category Browsing & Filter** [DONE]
> DEP: Phase 5.4 BE ✅
> WHY: Phase 5.4 build full category tree (CRUD + closure table) nhưng FE 0% consume. Khi store có 10k SKU không filter được → user bỏ. Cần tận dụng BE đã sẵn.
> APPROACH: vertical slice user journey

#### Slice 1: Browse theo category tree (~3h)

- [x] **Wireframe** `/products`: sidebar category tree (collapsible) + main list filtered theo category
- [x] **[BE] ✅ Đã có**: GET /categories/tree, GET /categories/:id/descendants
- [x] **[FE] modules/category**: types/service/hooks (`useCategoryTreeQuery`, `useCategoryBreadcrumbQuery`, `useCategoryBySlugQuery`)
- [x] **[BE] Extend GET /products**: thêm param `categoryId` (filter products có categoryId hoặc descendants qua closure table)
- [x] **[FE] /products/page.tsx**: thêm CategorySidebar component (2-col desktop + Sheet drawer mobile dùng @base-ui Dialog primitive)
- [x] **DONE**: user click "Điện thoại" → list lọc lại

#### Slice 2: Breadcrumb + category page (~2h)

- [x] **Wireframe** `/categories/[slug]`: breadcrumb path + products under category
- [x] **[BE] ✅ Đã có**: GET /categories/:id/breadcrumb
- [x] **[FE] /categories/[slug]/page.tsx**: SEO-friendly URL + breadcrumb component (client-side find by slug từ tree, SEO meta deferred to fast-follow)
- [x] **DONE**: SEO-able URLs, breadcrumb navigation

#### Slice 3: Seller chọn category khi tạo product (~1.5h)

- [x] **Wireframe**: trong /dashboard/products/new, thêm cascading category picker (popover tree dropdown với search)
- [x] **[FE] CategoryPicker component**: popover tree dropdown
- [x] **[FE] /dashboard/products/new**: integrate picker, set Product.categoryId on submit (categoryId NOT NULL trong CreateProductDto)
- [x] **DONE**: seller tạo product có categoryId, list ở category page hiện đúng

---

## Phase 9: Flash Sale [DONE]

> DEP: Phase 7, Phase 8
> WHY: Core differentiator. 10k+ concurrent users competing for limited stock
> ADR #1: Redis DECRBY + Lua for lock-free stock decrement
> ADR #9: Redis DECRBY vs Redlock -> DECRBY for throughput

### 9.1 Flash Sale Campaign Management
- [x] **[Prisma] FlashSaleCampaign model**: name, startTime, endTime, status, maxUserPerSku, queueBatchSize, queueIntervalMs
- [x] **[Prisma] FlashSaleItem model**: campaignId, skuId, flashSalePrice, allocatedStock, soldCount
- [x] **[NestJS] FlashSaleCampaignService**:
  - createCampaign(data) -> ADMIN only
  - addItems(campaignId, items[]) -> allocate stock per SKU
  - scheduleCampaign(campaignId) -> set status SCHEDULED, schedule BullMQ pre-warm job
  - getActiveCampaigns() -> public listing
  - getCampaignDetail(campaignId) -> with items + remaining stock

### 9.2 Pre-warming
- [x] **[NestJS] FlashSalePreWarmService**:
  - BullMQ delayed job: triggers 5min before startTime
  - Load flash_sale_items from DB
  - SET flash:stock:{cId}:{skuId} for each item
  - SET flash:campaign:{cId} metadata
  - UPDATE campaign status: PRE_WARMING -> ACTIVE at startTime

### 9.3 Virtual Queue
> WHY: 10k users can't all checkout at once. Queue = controlled flow

- [x] **[NestJS] FlashSaleQueueService**:
  - joinQueue(campaignId, userId) -> ZADD flash:queue:{cId} {timestamp} {userId}
    - NX flag: 1 position per user
    - Return { position, estimatedWaitTime }
  - getQueuePosition(campaignId, userId) -> ZRANK
  - processQueueBatch() -> BullMQ repeatable job (every queueIntervalMs)
    - ZPOPMIN flash:queue:{cId} {batchSize}
    - For each userId: SET flash:checkout:{cId}:{userId} EX 300
    - Socket.IO push: "Den luot ban! 5 phut de thanh toan"

### 9.4 Flash Sale Checkout
- [x] **[NestJS] FlashSaleOrderService**:
  - placeFlashSaleOrder(userId, campaignId, skuId, quantity, idempotencyKey)
    1. Verify: campaign ACTIVE
    2. Verify: checkout token EXISTS flash:checkout:{cId}:{userId}
    3. Lua script: atomic stock decrement + user limit check
    4. $transaction([INSERT Order, INSERT OrderItem, INSERT OutboxEvent])
    5. DEL flash:checkout:{cId}:{userId}
    6. Return order confirmation
- [x] **[Redis] Lua script**: flash_purchase.lua (atomic DECRBY + INCR user limit) + flash_compensate.lua (atomic rollback)

### 9.5 Stock Reconciliation
- [x] **[NestJS] FlashSaleReconcileService**:
  - BullMQ job: triggers at endTime
  - Compare Redis stock vs DB inventory
  - Correct discrepancies
  - UPDATE campaign status: ENDED
  - Archive Redis keys

### 9.6 Real-time Updates
- [x] **[NestJS] Socket.IO gateway**: FlashSaleGateway
  - Namespace: /flash-sale
  - Events: queue_position, checkout_ready, stock_update, campaign_ended
  - Redis Adapter for multi-instance scaling

### 9.7 Anti-bot Basic
- [x] Per-IP rate limit: 10 req/s for /flash-sale endpoints (app-level qua @RateLimit decorator)
- [x] Per-userId rate limit: 5 req/s (sliding window Redis trên placeOrder + joinQueue)
- [x] Single queue position per user (ZADD NX)
- [x] Checkout token single-use (DEL after order)

---

## Phase 10: Notifications & Real-time [DONE]

> DEP: Phase 7
> NOTE: Backend infra done end-to-end. Publisher gap (vd order.paid/shipped/refund.* không expose `buyerId`/`sellerIds`) defer Phase 10.x — defensive guard skip an toàn ở consumer.

### 10.1 Notification Model
- [x] **[Prisma] Notification model**: userId, type, channel, title, body, metadata, isRead, readAt
  - Bonus: NotificationPreference (absence-as-default), EmailDeliveryLog
  - Migration `phase10_notifications` + `phase10_notification_eventid_text` (bug fix UUID→TEXT)

### 10.2 Notification Dispatcher
- [x] **[NestJS] NotificationService**:
  - list(userId, opts) — cursor pagination
  - unreadCount(userId)
  - markRead(userId, notificationId) + socket fanout `notification:read`
  - markAllRead(userId) + socket fanout count=0
- [x] **[NestJS] Multi-channel dispatchers**:
  - InAppDispatcher: prisma.notification.upsert idempotent + socket fan-out
  - EmailDispatcher: BullMQ enqueue → EmailWorker → EmailTransport (Mailpit/SendGrid)
  - SocketDispatcher: gateway.emitToUser wrapper
  - EmailDeliveryLog với 3-layer idempotency (Notification unique + BullMQ jobId + log existsSent)

### 10.3 Notification Templates
- [x] **[NestJS] Handlebars template engine** với 13 type folder + email-base.hbs layout
  - Helpers: formatVnd, formatDate
  - Cache compiled templates ở module init
  - Templates VN tự nhiên (order-placed, order-shipped, payment-failed, ...)

### 10.4 Event → Notification Mapping
- [x] **[NestJS] EVENT_NOTIFICATION_MAP** — single source of truth, declarative
- [x] **[NestJS] NotificationDispatchConsumer** — RabbitMQ consumer extends BaseConsumer
  - 12 routing keys whitelisted
  - Field-level fallback (`buyerId ?? userId`, `total ?? totalPrice`, `orderNumber ?? orderId`)
  - Defensive guard: skip + log warn khi recipient resolve thành empty (publisher gap protection)

### 10.5 Socket.IO Infrastructure
- [x] **[NestJS] NotificationGateway**: namespace `/notifications`
  - JWT trong handshake.auth.token
  - Auto-join `user:{userId}` room
  - Reuse Redis IO adapter có sẵn (multi-instance ready)

### 10.6 Frontend (Next.js 16 App Router)
- [x] **NotificationBell + NotificationDropdown + /notifications page** — REST API
- [x] **useNotificationSocket hook** — Socket.IO client + dedup (60s window) + toast (sonner)
- [x] **/settings/notifications page** — grid type × channel với Switch toggle, absence-as-default UX
- [x] Mount qua NotificationSocketBridge (server layout → client wrapper)

### 10.7 Email Transport Abstraction
- [x] **EmailTransport interface** + factory (chọn theo `EMAIL_TRANSPORT` ENV)
- [x] **MailpitTransport** (dev SMTP localhost:1025) + **SendGridTransport** (prod SDK)
- [x] **BullMQ retry**: 5 attempts, exponential backoff, separate Redis connection
- [x] Docker compose Mailpit service (UI :8025)

### 10.x Defer (Phase 10 follow-up)
- [ ] **Publisher gap fixes**: thêm `buyerId`/`sellerIds[]`/`trackingNumber` vào payload `OrderService.transition`, `RefundService`
- [ ] **Migrate `seller.application.*` events qua outbox** (hiện in-process EventEmitter)
- [ ] **Publish `payment.failed`/`flash_sale.reminder`** events qua outbox
- [ ] **DLX queue bind** để dead messages tích lũy + alert (hiện DLX exchange không có queue → silent drop)
- [ ] **Bounce/complaint webhook** + suppression list cho email
- [ ] **SMS/Push (FCM)** dispatcher channel

---

## Phase 11: Search & Discovery [DONE]

> DEP: Phase 5.6 (CQRS read model) ✅, Phase 8.6 (Frontend buyer flow) ✅
> WHY: Users can't buy what they can't find. Search = conversion (60-70% e-commerce sessions start with search)
> SCOPE: Core search + Faceted + Relevance-light + Analytics-minimal (Shopee-style)
> Spec: `docs/superpowers/specs/2026-05-14-phase-11-search-discovery-design.md`
> Effort estimate: ~9 days

### 11.1 Elasticsearch Infrastructure
- [x] **[Docker Compose]** Elasticsearch 8 + Kibana service (dev/staging only — KHÔNG production)
- [x] **[Docker]** Custom ES image với `analysis-icu` plugin pre-installed
- [x] **[NestJS] ElasticsearchModule** wrap `@elastic/elasticsearch` client
- [x] **[NestJS] ES Health Check** integrate vào `/health` endpoint
- [x] **[NestJS] Connection pool config**: maxRetries, requestTimeout 1s

### 11.2 Index Lifecycle (Alias-based Zero-Downtime)
> Alias `products` → physical `products_v1_<date>`. Schema thay đổi qua reindex + atomic alias swap.

- [x] **[Elasticsearch]** Index mapping `products_v1_<date>`:
  - text fields: `name` (vi_analyzer + ASCII folding), `description`
  - subfield `name.autocomplete` (edge_ngram 2-20)
  - subfield `name.raw` (keyword)
  - keyword: productId, shopId, categoryId, categoryPath (array), status, slug
  - numeric: minPrice/maxPrice (long cents), avgRating, reviewCount, soldCount
  - boolean: isFlashSale, isDeleted
  - nested `skuAttributes`: { key, value }
  - dynamic: strict (reject unknown fields)
- [x] **[Elasticsearch]** Analyzer `vi_analyzer` = icu_tokenizer + lowercase + icu_folding
- [x] **[Elasticsearch]** Alias `products` point sang physical index
- [x] **[NestJS] IndexBootstrapService**: chạy on startup, create index nếu chưa có
- [x] **[NestJS] IndexMigratorService**: zero-downtime reindex (create v2 → bulk → atomic swap → delete v1)
- [x] **[NestJS] Admin endpoint** `POST /admin/search/reindex` (ADMIN role, body: { targetVersion?, fullBackfill? })

### 11.3 Sync Pipeline (Outbox + RabbitMQ + DLQ)
> ADR #6: Event-driven sync. At-least-once delivery + idempotent consumer.

- [x] **[Prisma]** OutboxEvent eventType `search.product.upserted` / `search.product.deleted` (payload = `{ productId }` only)
- [x] **[NestJS] ProductService** emit outbox event trong transaction create/update/delete
- [x] **[NestJS] SearchSyncConsumer** subscribe queue `search.sync.product`:
  - Idempotency: Redis SETNX `processed:${messageId}` TTL 24h
  - Read latest từ ProductDetailView (KHÔNG dùng payload data → tránh stale)
  - PUT/DELETE ES, `refresh: false`
  - Error: 5xx/timeout → nack requeue; 4xx → ack + manual_review_queue (avoid poison loop)
- [x] **[NestJS] DLQ binding** `search.sync.product.dlq` với exponential backoff (1s/5s/30s, max 5 retries)
- [x] **[NestJS] DLQWatcher cron** @EVERY_5_MINUTES → log `search_sync_dlq_size` metric, warn nếu > 100
- [x] **[NestJS] Admin endpoint** `POST /admin/search/dlq/replay` (ADMIN)
- [x] **[NestJS] BackfillService**: stream Product table → bulk index 500/batch, 4 workers parallel

> **Gap 2 (race condition) RESOLVED — Phase 11.5**: Trước đây ProductService emit
> `search.product.upserted` trong cùng tx với product insert → SearchSyncConsumer
> có thể fire TRƯỚC khi ProductViewConsumer kịp rebuild view → upsertProduct thấy
> view null → fallback delete no-op → ES thiếu doc. **Fix**: SearchSyncConsumer
> giờ subscribe `product-view.updated` event do ProductViewConsumer phát trong
> CÙNG tx với rebuild() (atomic). Happens-after semantic guaranteed. ProductService
> chỉ emit `product.created/updated/deleted` (write-side). DLQ chuyển sang
> `product-view.events.dlq`. E2E lag ~2-3s end-to-end. Files: `topology.ts`,
> `outbox-publisher.service.ts` (AGGREGATE_EXCHANGE_MAP), `product-view.consumer.ts`,
> `product-view.service.ts` (rebuild/markDeleted accept tx), `search-sync.consumer.ts`,
> `search-dlq.service.ts`, `product.service.ts` (remove SearchSync outbox emits).

> **Gap 1 (placeholder defaults) RESOLVED — Phase 11.5 Track E+F**: `thumbnailUrl`,
> `slug`, `soldCount`, `skuAttributes`, `categoryPath`, `description` đã được Track C
> denormalize vào ProductView (Phase 5.10) → Track E wire `toSearchDocument()` map
> trực tiếp từ view, **bỏ** placeholder defaults (`thumbnailUrl: ''`, `slug: view.id`,
> `soldCount: 0`, `skuAttributes: []`) và **bỏ** separate `prisma.product.findUnique`
> fetch description (cũ N+1 trong `bulkUpsert`). `flattenSkuAttributes()` chuyển
> JSON `{"Size":["S","M"]}` → array `[{key,value}]` cho ES nested mapping. Full
> reindex 50001 docs / 7s, 0 errors. Track F: FE `SearchResultCard`/`SearchAutocomplete`
> giờ render real picsum thumbnail + slug-based link; `next.config.ts` whitelist
> `picsum.photos` + `fastly.picsum.photos`. BE `GET /products/:idOrSlug` accept cả
> UUID + slug (regex detect, dispatch `productViewRepo.findById` vs `findBySlug`)
> để search results link `/products/luxurious-rubber-pants-a7e987927914` resolve
> đúng product detail. Files: `search-document.ts`, `search-sync.service.ts`
> (drop PrismaService dep), `search-fallback.service.ts` (SELECT thêm slug/
> thumbnail_url/sold_count), `product.controller.ts` (`:idOrSlug` + `isUuid`
> helper), `product-view.repository.ts` (`findBySlug`), `next.config.ts`,
> `SearchResultCard.tsx`, `SearchAutocomplete.tsx`.

### 11.4 Search API
- [x] **[NestJS] SearchService.search(dto)**:
  - `function_score` query: BM25 base × log1p(soldCount) × (avgRating/5) × (1.3 if isFlashSale)
  - multi_match `["name^3", "description"]`, fuzziness AUTO, min_should_match 75%
  - Filters: categoryPath (ancestor match), price range, avgRating, status, isDeleted
  - Aggregations: categories (terms), price_ranges (histogram 4 bucket), ratings (4★+/3-4/1-3)
  - Cursor pagination với `search_after`: [_score, productId] tie-breaker
  - Highlight `name` với `<mark>...</mark>`
  - track_total_hits: 1000 (perf cap)
- [x] **[NestJS] SearchService.suggest(q)**:
  - 2 queries song song: name.autocomplete (top 5 products) + search_queries index (top 5 query suggestions)
- [x] **[NestJS] SearchService.popular()**:
  - Daily cron @02:00 UTC+7 aggregate search_log 7 ngày → cache Redis 1h
- [x] **[NestJS] SearchService.didYouMean(q)**:
  - Term suggester `field: name, max_edits: 2, mode: popular` khi < 3 hits
- [x] **[NestJS] SearchController**:
  - GET `/search?q=&category=&minPrice=&maxPrice=&rating=&sort=&cursor=`
  - GET `/search/suggest?q=`
  - GET `/search/popular`
- [x] **[NestJS] SearchQueryDto** validate: `@MaxLength(100) @Matches(/^[\p{L}\p{N}\s\-_.,]+$/u)` (anti-injection)
- [x] **[NestJS] Sort options**: relevance, soldCount, price_asc, price_desc, newest, rating

### 11.5 Resilience (Circuit Breaker + Postgres FTS Fallback)
- [x] **[NestJS] CircuitBreaker** wrap ES queries: 5 fails → OPEN 30s → HALF_OPEN → 2 success → CLOSED
- [x] **[Prisma migration]** ALTER ProductDetailView ADD COLUMN search_vector tsvector GENERATED (unaccent(name) + unaccent(description))
- [x] **[Prisma]** GIN index `idx_pdv_search_vector` on search_vector
- [x] **[NestJS] SearchFallbackService**: Postgres FTS với `to_tsquery` + `ts_rank` + LIMIT 24
- [x] **[NestJS] Degraded response** headers `X-Search-Degraded: true`, body `{ facets: null, degraded: true }`
- [x] **[NestJS] RedisCacheService** integrate:
  - Key `search:v1:sha256(q+filters+sort+cursor)` TTL 60s
  - Key `search:suggest:v1:<q>` TTL 5min
  - Key `search:popular:v1:top20` TTL 1h
- [x] **[NestJS] Cache stampede prevention**: SETNX `lock:search:<hash>` TTL 5s, retry cache 100ms
- [x] **[NestJS] Rate limit**: 60/min anon, 120/min auth (search); 300/min suggest; 30/min popular

### 11.6 Observability (Metrics + Logs, Kibana DevTool)
> Phase 11 emits metrics + structured logs. Phase 15 wires Prometheus/Grafana/Filebeat.

- [x] **[NestJS]** `prom-client` expose `/metrics` endpoint
- [x] **[NestJS] Metrics**:
  - Counters: search_requests_total, search_results_zero_total, search_cache_hit_total, search_es_errors_total, search_sync_events_total, search_sync_dlq_size
  - Histograms: search_latency_seconds, search_sync_lag_seconds
- [x] **[NestJS] Structured logs** (Winston JSON):
  - search.executed { correlationId, userId, query, filtersHash, backend, degraded, resultCount, latencyMs, cacheHit }
  - search.zero_result, search.fallback_triggered, search.sync.failed, search.dlq.message_added
- [x] **[Docker]** Kibana service (dev/staging only) — DevTools Console, Index Management, Analyzer tester

### 11.7 Analytics Minimal (SearchLog)
- [x] **[Prisma]** `search_log` table (partition by created_at month):
  - id, userId?, sessionId?, query, filtersHash?, resultCount, clickedProductId?, source, createdAt
- [x] **[Prisma]** Indexes: `(query, created_at)`, partial `(created_at) WHERE result_count = 0`
- [x] **[Prisma]** Initial partition `search_log_2026_05`
- [x] **[NestJS] SearchLogService.log()** fire-and-forget từ SearchService
- [x] **[Cron] @02:00 UTC+7** aggregate → Redis `search:popular:v1:top20`
- [x] **[Cron] @MONTHLY** drop partition > 90 days

### 11.8 Frontend (Shopee-style)
> Global sticky search bar + hybrid autocomplete + URL-driven state + infinite scroll cursor + mobile drawer.

- [x] **[Frontend] SearchBar** global sticky header (all pages)
- [x] **[Frontend] SearchAutocomplete** hybrid dropdown:
  - Debounce 250ms, abort previous request
  - 2 sections: 📦 Sản phẩm (top 5 with image + price) + 🔍 Tìm kiếm (top 5 suggestions)
  - Keyboard navigation: ↑↓ Enter ESC
  - Highlight matched terms với `<mark>`
- [x] **[Frontend] /search page** layout 2-cột (sidebar + results)
- [x] **[Frontend] SearchFiltersSidebar**: category tree + price range + rating + sort
- [x] **[Frontend] SearchFilterChips** active filters bar (click X remove, "Xoá tất cả" button)
- [x] **[Frontend] SearchResultCard** với highlight terms
- [x] **[Frontend] SearchEmptyState** + did-you-mean + popular searches chips + popular categories
- [x] **[Frontend] SearchDegradedBanner** khi `X-Search-Degraded: true` header
- [x] **[Frontend] SearchSkeleton** loading state (no spinner)
- [x] **[Frontend] useInfiniteSearch** TanStack Query infinite + cursor `search_after`
- [x] **[Frontend] useSearchUrlState** sync URL ↔ filters (Next.js `useSearchParams`)
- [x] **[Frontend] useSearchSuggest** debounce + AbortController
- [x] **[Frontend] Mobile drawer** thay sidebar trên mobile viewport (< 768px)
- [x] **[Frontend] Homepage popular searches widget**

### 11.9 Testing
- [ ] **[Backend]** 12 smoke test scripts ở `backend/scripts/phase11-smoke/` (01-index → 12-dlq-replay)
- [ ] **[Frontend]** 14 E2E manual scenarios (spec section 8.2) — step-by-step verification

---

## Phase 12: Promotions & Vouchers [DONE]

> DEP: Phase 6 (Cart), Phase 7 (Order), Phase 8 (Payment/Refund)
> Spec: `docs/superpowers/specs/2026-05-23-phase-12-promotions-vouchers-design.md`
> Plan: `docs/superpowers/plans/2026-05-23-phase-12-promotions-vouchers.md`
> Status 2026-05-24: BE + FE end-to-end committed + pushed to origin/master (commits `337a073` feat + `3193e84` db pool fix). Smoke 00-02 verified PASS; smokes 03-10 still pending live run (require seeded fixtures + concurrent test users).

### 12.0 Schema + Permissions [DONE]
- [x] **[Prisma]** Extend `Coupon`: shopId?, kind enum, perUserLimit, version, isActive, deleted, createdAt, updatedAt — migration `20260523165351_phase_12_vouchers`
- [x] **[Prisma]** New `VoucherWallet` (userId, couponId, usedAt, orderGroupId, expiresAt) — `@@unique([userId, couponId])`
- [x] **[Prisma]** New `PaymentDiscount` (audit snapshot: groupId, couponId, code, kind, shopId, amount)
- [x] **[Prisma]** CouponKind enum (DISCOUNT, SHIPPING)
- [x] **[DB]** CHECK constraints: shipping no shop_id, usage_count ≤ usage_limit, payment_discount.amount ≥ 0
- [x] **[DB]** Partial indexes: `idx_coupons_platform_kind` (shop_id IS NULL), `idx_coupons_shop_kind` (shop_id IS NOT NULL)
- [x] **[shared-types]** 7 permission keys (voucher:read/claim/create:{platform,shop}/manage:{shop,platform}/audit) + SELLER + USER mappings

### 12.1 Discount Calculator (pure) [DONE]
- [x] **[NestJS] DiscountCalculator**: pure function `apply(input)` — Decimal math, no DB
  - Stack order: Shop discount → Platform discount (pro-rata on remaining subtotal) → Shipping (pro-rata on shippingFee)
  - PERCENTAGE / FIXED_AMOUNT compute
  - Largest-remainder Hamilton pro-rata — guarantees `sum(distributed) === total`
  - Returns: perOrder[], breakdown { platform, shop[shopId], shipping }, totalDiscount, finalAmount, warnings, blocking
- [x] **[smoke 00]** 3 cases pass (shop scope, Hamilton sum-invariant, shipping cap)

### 12.2 Voucher Service [DONE]
- [x] **[NestJS] VoucherRepository**: findActivePublic, findByCode, findById, listWallet, findWalletEntry, findByShop, findAllAdmin, auditUsage
- [x] **[NestJS] VoucherService**:
  - `listPublic` (Voucher Hub), `getByCode`, `listMy` (filter usable/used/expired), `listShopVouchers`
  - `claim(userId, code)` — INSERT wallet (409 on duplicate, 410 on expired, 409 on exhausted)
  - `validateAndCompute({ userId, orders, couponCodes, autoClaim })` — orchestrator: resolves codes → eligibility check → slot classification → delegate to DiscountCalculator
  - `consume(tx, params)` — atomic in checkout tx: conditional `UPDATE coupons SET usage_count+1, version+1 WHERE version=X` (optimistic lock, retries via fresh re-read); mark VoucherWallet used; INSERT PaymentDiscount snapshots
  - `release(tx, { groupId, userId })` — refund hook: decrement Coupon.usageCount + clear VoucherWallet.usedAt
- [x] **[NestJS] Mapper**: `toVoucherResponseDto`, `toWalletEntryDto`

### 12.3 Controllers [DONE]
- [x] **[NestJS] VoucherController** (`/vouchers`): GET / (Hub), GET /my, GET /:code, POST /claim
- [x] **[NestJS] ShopVoucherController** (`/shops`): GET /:shopId/vouchers
- [x] **[NestJS] SellerVoucherController** (`/dashboard/vouchers`): POST + auto-set `shopId=ownedShop`, GET (own), PATCH (extend-only endDate / increase usageLimit / toggle isActive), DELETE (soft), GET /:id/stats
- [x] **[NestJS] AdminVoucherController** (`/admin/vouchers`): full CRUD + filter (kind/shopId/isActive/campaignId) + GET /:id/audit (last 100 PaymentDiscount entries)
- [x] All auth: `JwtAuthGuard` + `PoliciesGuard` + `@RequirePermissions(...)`
- [x] Ownership check on seller PATCH/DELETE via `Shop.ownerId === userId`

### 12.4 Checkout Integration [DONE]
- [x] **[CheckoutDto]** add `couponCodes?: string[]` (legacy `couponCode?` kept for 1-release deprecation)
- [x] **[CheckoutService]** pre-validate vouchers before tx (fast-fail on blocking); compute per-order discount + shippingFee via DiscountCalculator; `voucher.consume(tx, ...)` inside tx writes PaymentDiscount snapshots
- [x] **[CheckoutController]** `POST /checkout/preview-discount` — realtime preview without consume (server reads active cart)

### 12.5 Refund Integration [DONE]
- [x] **[PaymentService.refund]** call `voucher.release(tx, { groupId, userId })` ON FULL REFUND only (skipped when `targetOrderId` set = partial refund). Guarded with `payment.userId` non-null check (User SetNull edge case).

### 12.6 Frontend [DONE]
- [x] **[FE module]** `frontend/src/modules/voucher/`: types, services (incl. seller/admin CRUD), hooks (`useVouchersQuery`, `useMyVouchersQuery`, `useClaimVoucherMutation`, `usePreviewDiscount`, dashboard hooks), `VoucherCard` component
- [x] **[FE pages]**
  - `/vouchers` — Voucher Hub (tabs Tất cả / Giảm giá / Freeship, "Lưu" button)
  - `/vouchers/my` — My Vouchers (tabs Có thể dùng / Đã dùng / Hết hạn)
  - `/checkout` — `VoucherSelector` modal: pick from wallet + manual code input + realtime preview (debounce 300ms)
  - `/dashboard/vouchers` — Seller CRUD: table + create modal (react-hook-form + Zod) + Bật/Tắt toggle + delete
  - `/dashboard/admin/vouchers` — Admin CRUD: extra `kind` toggle (DISCOUNT/SHIPPING), filter row (kind, isActive), shop column
- [x] **[FE header]** Link "Voucher" → /vouchers in protected layout
- [x] **[FE sidebar]** Dashboard sidebar entries gated by `voucher:create:shop` / `voucher:create:platform`

### 12.7 Smoke Scripts [DONE]
- [x] `backend/scripts/phase12-smoke/00-discount-calculator.ts` — pure function test (verified PASS)
- [x] `01-seed-vouchers.ts` — 5 platform + 5 shop + 2 shipping vouchers (idempotent)
- [x] `02-claim-voucher.ts` — happy path + duplicate 409
- [x] `03-preview-discount.ts` — stacking preview
- [x] `04-checkout-with-voucher.ts` — full checkout + DB verify (usageCount, wallet.usedAt, PaymentDiscount)
- [x] `05-concurrency-flash-voucher.ts` — 50 parallel grab limit-10 → expect 10 wins
- [x] `06-expiry-check.ts` — expired claim → 410/409
- [x] `07-refund-release.ts` — full refund → usageCount -1 + wallet released
- [x] `08-stacking-edge.ts` — 4-slot stacking preview
- [x] `09-pro-rata-rounding.ts` — Hamilton sum invariant (pure, no API)
- [x] `10-seller-scope-guard.ts` — SELLER → /admin/vouchers expect 403
- [x] `run-all.ts` runner + `package.json` scripts `smoke:phase12` + `smoke:phase12:seed`
- [ ] **All scripts EXECUTED on live backend** — pending user restart + seed
- [ ] **Manual E2E** 7 scenarios from spec §8.2 — pending user verification

### 12.x Deferred (post-launch)
- [ ] `perUserLimit > 1` (schema field exists, code enforces = 1)
- [ ] Voucher targeting rules (firstOrderOnly, tier-locked, abandoned-cart)
- [ ] Cashback / Shopee Coin reward
- [ ] Combo / Buy-X-Get-Y / Gift voucher
- [ ] Form field cluster reuse (Seller + Admin form share ~95% — extract `<VoucherFormFields>` later)
- [ ] Per-voucher edit modal (currently only Bật/Tắt toggle — BE PATCH accepts endDate + usageLimit too)
- [ ] Admin filter row: shopId + campaignId pickers (BE supports, FE only exposes kind + isActive)
- [ ] Voucher stats column on seller dashboard (BE endpoint `GET /:id/stats` exists, FE not wired)

### Decisions captured during build
- **Schema drift fix**: existing 2500 coupon rows required `DEFAULT CURRENT_TIMESTAMP` on `created_at` + `updated_at` columns (Prisma `@updatedAt` is client-side only)
- **PrismaClient driverAdapter**: smoke scripts must use `new PrismaPg({ connectionString })` adapter (project uses `@prisma/adapter-pg` preview)
- **Project guard naming**: `PoliciesGuard` (not `PermissionsGuard`); decorator `@RequirePermissions` from `check-policies.decorator`
- **No `@CurrentUser` decorator**: controllers use `@Req() req: Request` + `(req.user as AuthenticatedUser).id` inline interface
- **No `OptionalJwtAuthGuard`**: public-but-userId-aware endpoints have no guard (matches `/products` pattern)
- **Cart.status enum**: string literal `'ACTIVE'` (no constant lookup needed)
- **SHIPPING_FEE_FLAT**: `Prisma.Decimal` constant (not number)
- **Order.appliedCoupon**: now `null` when `couponCodes[]` used; PaymentDiscount is canonical source of voucher audit
- **FE conventions**: `apiClient` from `@/shared/lib/api` (not `@/lib/axios`), `sonner` toast, `Intl.DateTimeFormat` (no date-fns), `react-hook-form` + Zod resolver, native `<select>` for enums (Base UI Select primitive not used yet in project)

---

# STAGE 2: PRODUCTION HARDENING

---

## Phase 13: Error Handling & Resilience [DONE]

> DEP: Stage 1 complete
> Spec 1 (13.1, 13.2, 13.3, 13.6): docs/superpowers/specs/2026-05-24-phase-13-spec1-app-layer-resilience-design.md
> Spec 2 (13.4, 13.5): docs/superpowers/specs/2026-05-25-phase-13-spec2-infra-resilience-design.md

### 13.1 Circuit Breaker [DONE]
- [x] **[NestJS] CircuitBreakerService**: opossum-backed, per-name singleton map (`backend/src/resilience/circuit-breaker.service.ts`)
  - States: CLOSED -> OPEN -> HALF_OPEN (opossum lifecycle)
  - Config per-target: timeout/errorThresholdPercentage/volumeThreshold/rollingCountTimeout/resetTimeout
  - Wired into: Momo + VNPay providers (Pattern C, no auto-retry), SearchCircuitBreaker (migrated to delegate)

### 13.2 Retry + Jitter [DONE]
- [x] **[NestJS] RetryService**: exponential backoff + full jitter (AWS pattern) (`backend/src/resilience/retry.service.ts`)
- [x] **[NestJS] ResilientCallService**: composes CB(Retry(action)) Pattern A
  - Wired into: OutboxPublisher (rabbitmq-publish), SearchSyncService (es-bulk-index)

### 13.3 Graceful Shutdown [DONE]
- [x] **[NestJS] ShutdownService + DrainTracker + ReadinessState** (`backend/src/lifecycle/`)
  - 3-phase orchestrator: stop-accept (2s) → drain (20s) → close (5s), 27s budget < K8s 30s SIGKILL
  - DrainTracker scopes: http (middleware), mq-handler (BaseConsumer opt-in), outbox-publish, bullmq-job
  - SIGTERM + SIGINT handled in main.ts; replaces app.enableShutdownHooks()

### 13.4 PgBouncer Setup [DONE]
- [x] **[Docker Compose] PgBouncer** container (`edoburu/pgbouncer:1.22.1-p0`)
  - pool_mode = transaction
  - max_client_conn = 1000
  - default_pool_size = 20
  - reserve_pool_size = 5
  - ignore_startup_parameters = extra_float_digits,search_path
  - LISTEN_PORT = 6432 (edoburu image defaults to 5432 internally — must override)
- [x] **[Prisma] DATABASE_URL** points to PgBouncer (port 6432) with `?pgbouncer=true&connection_limit=10`
- [x] **[Prisma 7] DIRECT_URL** added to `.env` + JOI required + `prisma.config.ts` consumes it for migrations
- [x] **[Verified compat]** Codebase uses `pg_try_advisory_xact_lock` (tx-scoped) — verified through bouncer via smoke 13. No LISTEN/NOTIFY, no SET LOCAL in codebase.

### 13.5 Health Checks [DONE]
- [x] **[NestJS] HealthController** split into `/health/live` + `/health/ready` + `/health` legacy alias
  - `/health/live` — memory_heap (512MB threshold, triggers K8s pod restart if heap leak)
  - `/health/ready` — DB + Redis + RabbitMQ + ES + ReadinessState short-circuit
  - `/health` retained as alias for ready (backward compat)
- [x] Database connectivity (Prisma $queryRaw)
- [x] Redis connectivity (ioredis ping)
- [x] RabbitMQ connectivity (new `RabbitMqHealthIndicator` using AmqpConnection.connected — no broker roundtrip)
- [x] Elasticsearch connectivity (existing `ElasticsearchHealthIndicator` — Phase 11)
- [x] Memory heap check on liveness (Terminus `MemoryHealthIndicator.checkHeap`)
  - Skipped disk + RSS per Spec 2 brainstorm (low signal-to-noise without heavy disk I/O; RSS noisy due to V8+native mix)
- [x] **ReadinessState wiring**: `/health/ready` returns 503 within ~50ms of ShutdownService.Phase1 `readiness.markNotReady()` — K8s removes pod from rotation before drain begins.

### 13.6 **[NEW] Rate Limiting** [DONE]
> Implemented as custom Token Bucket (Lua-atomic Redis) instead of @nestjs/throttler — per-route auth tier + atomic distributed counter.

- [x] **[NestJS]** Custom `TokenBucketRedisStore` + `TokenBucketGuard` + `@TokenBucket()` decorator (`backend/src/throttler/`)
  - Token Bucket algorithm (vs fixed window) — burst-friendly, Stripe/AWS pattern
  - Atomic Lua script (`token-bucket.lua`) — distributed-safe, EVALSHA cache, NOSCRIPT fallback
  - Per-route config: search (60/120), suggest (300), popular (30), login (5), checkout (10) — all overridable via ENV
- [x] **[NestJS] @TokenBucket decorators** on SearchController (3 endpoints), AuthController.login, CheckoutController.create. Phase 11 TODO comments removed.
- [x] **[NestJS] IP identification**: trust proxy already on (verified Phase 1 bootstrap line 46)
- [x] **[NestJS] Custom tracker**: `req.user?.id ?? req.ip` (hybrid — auth users get higher tier on search)
- [x] **[NestJS] Distributed store**: Lua atomic in Redis (vs @nest-lab/throttler-storage-redis)
- [ ] **[Test]** Burst test deferred to user (needs Redis + running backend): `autocannon -c 70 -d 60 http://localhost:3000/api/v1/search?q=test`

---

## Phase 14: Feature Flags & Zero-downtime Deploy [DONE]

### 14.1 Feature Flags
- [x] **[PG+Redis] Feature flag storage**: PG truth (`platform.feature_flags`) + Redis 2-tier cache (L1 memory + L2 hash 60s TTL) + Pub/Sub invalidation
- [x] **[NestJS] FeatureFlagsService**: isEnabled(name, ctx) with deterministic SHA256 rollout + audit + metrics
- [x] **[NestJS] @FeatureFlag decorator + FeatureFlagGuard**: 404 info-hiding
- [x] **[NestJS] Admin API + Bootstrap endpoint**: CRUD + optimistic lock (409) + public bootstrap cho frontend SDK

### 14.2 Zero-downtime Deploy (K8s, not PM2)
- [x] **[K8s] Deployment + Rolling Update**: 3 replicas, maxUnavailable=0/maxSurge=1, Kustomize overlays dev/staging/prod
- [x] **[K8s] Ingress + probes + PDB + HPA**: cert-manager TLS, /health/{live,ready} từ Phase 13, scale 3-20
- [x] **[Database] Expand-Contract migration pattern**: doc + pre-commit guard (`check-safe-migration.sh` wired Husky) + ADR-016

---

## Phase 15: Observability [DONE]

### 15.1 Log Aggregation (ELK)
- [x] **[Docker Compose] Elasticsearch + Logstash + Kibana + APM Server**: reuse `fs-elasticsearch` (Phase 11) + add Logstash/APM Server
- [x] **[Winston] Elasticsearch transport (winston-elasticsearch)**: ship logs trực tiếp tới ES `logs-flash-sale-YYYY.MM.DD` indices; Logstash pipeline TCP:5001 + beats:5044 cho future Filebeat
- [x] **[Kibana] Dashboards + APM UI**: reuse Phase 11 Kibana, APM trace + log link qua trace_id

### 15.2 Metrics (Prometheus + Grafana)
- [x] **[Docker Compose] Prometheus + Grafana + Alertmanager + node-exporter**
- [x] **[NestJS] Prometheus metrics endpoint**: `/api/v1/metrics`
  - http_request_duration_seconds (histogram) — HttpMetricsMiddleware
  - http_requests_total (counter)
  - flash_sale_stock_remaining (gauge) — FlashSaleMetricsScheduler emit every 30s
  - flash_sale_queue_depth (gauge) — same scheduler
  - cb_state / cb_calls / retry_* (Phase 13) — registry unified
  - feature_flag_* (Phase 14) — already default register
  - flash_sale_process_* / nodejs_* — collectDefaultMetrics
  - search_* / shutdown_* / throttler_* — all unified
- [x] **[Grafana] Dashboards**: 5 placeholder dashboards provisioned; PromQL queries documented; manual UI build + export workflow

### 15.3 Alerting (Alertmanager)
- [x] **[Prometheus + Alertmanager] Alert rules**:
  - HighErrorRate >5% 5min (critical)
  - HighP99Latency >2s 5min (warning)
  - FlashSaleQueueDepthHigh >1000 10min (warning)
  - FlashSaleOversell stock <0 (critical)
  - FlashSaleKillSwitchToggled (critical)
  - CircuitBreakerOpen cb_state==2 (critical)
  - FeatureFlagEvalErrors (warning)
  - HighCpu / HighMemory / ShutdownPhaseExceeded (infra)
- [x] **[Alertmanager] Routing**: critical → Slack #flash-sale-alerts + email audit; warning → email only; inhibit critical→warning same alertname (ADR-021)

---

## Phase 16: Security Hardening [DONE]

### 16.1 Security Headers
- [x] **[NestJS] Helmet middleware**: custom apiHelmet (strict CSP `default-src 'none'`, HSTS 1y, X-Frame DENY) + swaggerHelmet (relaxed `unsafe-inline` cho /api/docs)
- [x] **[Nginx] Additional headers**: Permissions-Policy + Referrer-Policy + X-Content-Type-Options qua K8s Ingress configuration-snippet

### 16.2 CSRF Protection
- [x] **[NestJS] CSRF token**: double-submit cookie (CsrfService + CsrfGuard APP_GUARD + @CsrfExempt cho login/register/refresh + Mock webhook)
- [x] **[Frontend] Include CSRF token**: documented ADR-022 + Axios interceptor sample

### 16.3 Input Sanitization
- [x] **[NestJS] HTML sanitization**: sanitize-html với @SanitizePlain/@SanitizeRich decorators apply 15 fields qua 7 DTOs
- [x] **[NestJS] SQL injection audit**: audit-raw-sql.sh wired Husky pre-commit (project clean — Prisma ORM safe)

### 16.4 PII Handling
- [x] **[NestJS] PII sanitization** in logs: Winston piiFormat chain trên 4 transports (Console + 2 File + ES)
- [x] **[Prisma] User anonymization** on account deletion: UserAnonymizationService + USER.ANONYMIZE permission + admin endpoint POST /auth/:userId/anonymize
- [x] **[AuditLog] PII masking**: AuditService.log() pre-mask oldValue/newValue qua maskPiiDeep (ipAddress KEEP raw)

### 16.5 SAST in CI
- [x] **[GitHub Actions] Security scanning**: sast-check.sh (pnpm audit + secret patterns + dangerous code) + sast.yml.disabled skeleton (Phase 17 enable)
- [x] **[GitHub Actions] Secret scanning**: TruffleHog job trong same workflow

### 16.6 IDOR Audit
- [x] Review all endpoints for IDOR: idor-audit.sh heuristic baseline PASS
- [x] OwnershipGuard documented in docs/security/idor-audit-checklist.md với resource ownership map + pen-test sample

---

## Phase 17: Testing & Load Test [DONE — Section C/D/E/F completed 2026-06-05]

### 17.1 Unit Tests
- [x] **[Jest] Service layer tests**: AuthService, ProductService, OrderService, CartService (+ voucher, flash-sale, payment — 863 tests/50 suites)
- [x] **[Jest] Value object tests**: Money, CurrencyCode (100%)
- [x] **[Jest] Guard tests**: JwtAuthGuard, PoliciesGuard, OwnershipGuard, RateLimitGuard, RoleGuard, CsrfGuard (100% stmt/func/lines)
- [x] **[Jest] Coverage target**: payment/order/guards 100% stmt/func/lines + 80% branch; global honest floor (ADR-026)

### 17.2 Integration Tests
- [x] **[Jest+DB] API tests**: order lifecycle (5 tests), flash-sale zero-oversell invariant — 200 concurrent buyers, stock=50 → sold==50, remaining==0 (8 tests total)
- [x] **[Prisma] Test database**: `flashsale_test` DB + `prisma migrate deploy` + deterministic seed-test.ts
- [x] **[Redis] Test instance**: Redis DB=1 isolated via `REDIS_DB` env (wired into redis.service.ts)

### 17.3 E2E Tests
- [x] **[Supertest] Critical flows** — 29 tests / 5 suites (in-process AppModule + test DB):
  - auth-flow: register, login, protected, blocklist (6)
  - buyer-cart-checkout: cart CRUD, checkout, order list (5)
  - flash-sale-flow: campaign list/detail, queue join/position (5)
  - voucher-flow: create, claim, invalid, RBAC (6)
  - seller-flow: shop/me, products, role-based 403 (7)

### 17.4 Load Test
- [x] **[k6] Flash sale simulation**: script `load-test/flash-sale.js` — parameterized 10k VU headline, local default 500 VU, zero-oversell Counter threshold
- [x] **[k6] Normal order flow**: `load-test/normal-order.js` — cart→checkout→payment, 300 VU default
- [x] **[k6] Product listing**: `load-test/product-listing.js` — public GET, 1000 VU default, p95<200ms
- [x] **[k6] Endpoint map + README**: endpoints confirmed from controllers, baseline table placeholder, deferred: full 10k run → k8s staging cluster
- [x] **[Frontend] Vitest**: 33 unit tests (formatters, CampaignStatusBadge, CountdownTimer) — pass
- [x] **[Frontend] Playwright**: config + 2 E2E specs (browsers install deferred: `npx playwright install chromium`)

### 17.5 CI/CD Pipeline
- [x] **[GitHub Actions] ci.yml**: lint → backend-test (coverage gate) → frontend-build → docker-build; int/E2E TODO-commented
- [x] **[GitHub Actions] sast.yml**: enabled (pnpm audit + TruffleHog)
- [x] **[GitHub Actions] build-push.yml**: GHCR image push + deploy skeleton (if:false)
- [x] **[Docker] Dockerfiles**: backend (Phase 14, multi-stage) + frontend (multi-stage, standalone, tini)
- [ ] **[Docker Compose] Production**: docker-compose.prod.yml — deferred (out of Phase 17 scope)

---

# STAGE 3: MICROSERVICES EVOLUTION

---

## Phase 18: Extract IAM Service [NOT STARTED]

> DEP: Stage 2 complete, all tests passing
> WHY: IAM is the most independent context, easiest to extract first
> ADR: Strangler Fig pattern for gradual extraction

### 18.1 Service Setup
- [ ] **[NestJS] New project**: iam-service
- [ ] **[PostgreSQL] Separate database**: iam_db
- [ ] **[Prisma] IAM schema only**: users, permissions, role_permissions, seller_applications, user_sessions

### 18.2 JWT RS256
> ADR #13 (v1): JWT RS256 asymmetric. Auth service holds private key, others verify with public key

- [ ] **[NestJS] RS256 key pair**: generate RSA keys
- [ ] **[IAM Service] Sign tokens** with private key
- [ ] **[Main Service] Verify tokens** with public key (no shared secret)

### 18.3 gRPC Interface
- [ ] **[Protobuf] IAM service definition**:
  - ValidateToken(token) -> { valid, userId, role, permissions }
  - CheckPermission(role, permission) -> { allowed }
  - CheckOwnership(userId, resourceType, resourceId) -> { isOwner }
  - GetUser(userId) -> { user }
- [ ] **[NestJS] gRPC server** (IAM) + client (Main)

### 18.4 Event Communication
- [ ] **[RabbitMQ -> Kafka]** migration for event streaming
- [ ] **[Events]**: seller.approved, user.banned, role.changed -> consumed by Main service

### 18.5 Contract Testing
- [ ] **[Pact] Consumer-driven contracts**: Main (consumer) defines expectations, IAM (provider) verifies

---

## Phase 19: API Gateway & Service Discovery [NOT STARTED]

### 19.1 API Gateway
- [ ] **[Kong/Nginx] Gateway setup**: route /api/auth -> IAM, /api/* -> Main, /api/search -> Search
- [ ] **[Gateway] Cross-cutting**: rate limiting, JWT pre-validation, request logging, CORS

### 19.2 Distributed Tracing
- [ ] **[OpenTelemetry] Instrumentation**: auto-instrument NestJS, Prisma, Redis, RabbitMQ
- [ ] **[Jaeger] Trace visualization**: full request path across services

### 19.3 Service Health & Discovery
- [ ] **[Kubernetes] Deployment manifests**: IAM, Main, Search services
- [ ] **[Kubernetes] Service discovery**: ClusterIP services
- [ ] **[Kubernetes] Health probes**: liveness, readiness
- [ ] **[Kubernetes] HPA**: auto-scaling based on CPU/memory/custom metrics

---

# BONUS & FUTURE

## B.1 Advanced Features (post-Stage 3)
- [ ] GraphQL BFF layer (mobile vs web optimization)
- [ ] Redis Cluster (horizontal scaling)
- [ ] PostgreSQL Read Replicas
- [ ] Database sharding (by userId/shopId)
- [ ] ClickHouse for analytics (OLAP)
- [ ] Machine Learning: recommendation engine, fraud detection
- [ ] Multi-language support (i18n)
- [ ] Multi-currency support (VND, USD, ...)
- [ ] Mobile app (React Native)
- [ ] Affiliate/Referral program
- [ ] Live streaming commerce
- [ ] Chat system (buyer <-> seller)

## B.2 ADR Index
| # | Topic | Decision | Phase |
|---|-------|----------|-------|
| 1 | Flash Sale concurrency | Redis DECRBY + Lua | 9 |
| 2 | Message queue | RabbitMQ (monolith) -> Kafka (micro) | 7, 18 |
| 3 | Distributed transaction | Saga Choreography | 7 |
| 4 | Auth token management | JWT + Redis Blocklist | 2 |
| 5 | Caching strategy | Cache Aside + Multi-level | 5, 9 |
| 6 | Event publishing | Outbox Pattern | 7 |
| 7 | Read optimization | CQRS materialized table | 5 |
| 8 | Connection pooling | PgBouncer transaction mode | 13 |
| 9 | Stock decrement | Redis DECRBY vs Redlock | 9 |
| 10 | Pagination | Cursor-based (keyset) | 5 |
| 11 | Category tree | Closure Table | 5 |
| 12 | DB schema isolation | PostgreSQL schemas per context | 1 |
| 13 | FK constraints | ON in monolith, OFF in microservices | 1 |
| 14 | File dedup | Checksum + Reference counting | 5 |
| 15 | Notification | Multi-channel dispatcher | 10 |
| 16 | Payment Provider abstraction | Multi-injection Registry (vs Factory) | 8 |
| 17 | Payment ↔ Order coupling | Direct call in $transaction (monolith) | 8 |
| 18 | Payment idempotency | 3-layer defense (Idempotency-Key + DB unique × 2) | 8 |
