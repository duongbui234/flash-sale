# Progress Log

> **Mục đích**: Cross-session continuity — session mới đọc file này thay vì re-read toàn bộ `impl_phaseN.md`.
> **Định dạng**: mỗi phase xong append 1 entry theo template ở cuối file. Đặt entry mới **ở trên cùng** (reverse chronological).

---

## Phase 6 — Cart & Checkout (2026-04-25)

**Status**: 🟡 Partial — done 6.1 + 6.2 + 6.4 basic; skip 6.3 (Guest Cart Merge), defer Payment + Outbox sang Phase 7/8
**Key deliverables**: Cart CRUD với optimistic locking (version field) + snapshot price/skuInfo/shopName, batch CartValidationService với severity BLOCKING/WARNING, multi-shop CheckoutService split 1 cart → N Orders cùng `groupId`, atomic stock reserve qua raw SQL, client-driven idempotency với per-shop key suffix
**Critical files**:
- `backend/src/modules/cart/cart.service.ts` — addItem/update/remove/toggle/clear, optimistic lock qua updateMany WHERE version
- `backend/src/modules/cart/cart-validation.service.ts` — batch query, 6 issue kinds, latestPrices map cho FE refresh
- `backend/src/modules/checkout/checkout.service.ts` — 8-step flow: validate → group by shop → tx (raw SQL reserve + create N orders + delete cart items)
- `backend/prisma/models/trading/order.prisma` — thêm `shippingAddress Json` (JSONB snapshot)
- `backend/prisma/models/trading/cart.prisma` — `version Int` optimistic lock + `expiresAt` TTL cho guest cart
- 2 migrations: `20260422160807_cart_optimistic_lock_and_ttl`, `20260425014458_order_shipping_address`
**Architectural decisions**:
- **Snapshot vs FK** cho immutable contract: Order.shippingAddress + OrderItem.skuInfo/price snapshot tại checkout — user sửa địa chỉ default không ảnh hưởng đơn cũ
- **Optimistic locking** trên CartItem.version: FE gửi `expectedVersion` từ GET cart, BE check qua `updateMany WHERE id AND version`, mismatch → 409. Tránh pessimistic lock nặng + race 2-tab
- **Atomic stock reserve raw SQL**: `UPDATE inventories SET reserved_stock += qty WHERE sku_id AND total_stock >= reserved_stock + qty` — Prisma updateMany không compare 2 cột, raw SQL leverage Postgres row-level lock implicit
- **Per-shop idempotency key suffix**: `${headerKey}_${shopId}` vì Order.idempotencyKey @unique, multi-shop checkout cần N keys; retry replay qua `findExistingByIdempotencyKey(startsWith ${key}_)`
- **Multi-shop split** Shopee model: 1 cart N shops → N Orders cùng `groupId`, mỗi Order là contract per shop
**Gotchas**:
- Prisma `String` field maps Postgres TEXT, không phải UUID native → raw SQL bind không cần `::uuid` cast (lỗi `operator does not exist: uuid = text` nếu cast nhầm)
- 150k seed orders chặn migration `NOT NULL` → fix bằng 2-step trong cùng SQL: `ADD COLUMN ... DEFAULT '{}'::jsonb` (backfill) rồi `DROP DEFAULT` (schema sạch, app layer enforce)
- `prisma migrate dev` báo "already in sync" thì KHÔNG trigger generate → cần `prisma generate` riêng nếu đổi schema mà migration đã apply trước
**Commit**: `1b4c3e2 feat(phase6): cart + checkout (6.1, 6.2, 6.4)`

---

## Phase 5.4 — Category System (2026-04-19)

**Status**: ✅ Done
**Key deliverables**: Closure Table cho category tree 3 tầng (18 nodes / 40 closures), CRUD + tree/descendants/breadcrumb/move endpoints, seed 18 categories + `Product.categoryId` nullable FK Restrict
**Critical files**:
- `backend/prisma/models/catalog/category.prisma` (new)
- `backend/prisma/models/catalog/product.prisma` — thêm `categoryId` + `@@index([categoryId])`
- `backend/src/modules/category/` — service, controller, 3 DTOs (create/update/move)
- `backend/prisma/seeds/seed-categories.ts` (new) — demo tree Điện tử/Thời trang/Gia dụng
- `backend/prisma/seeds/seed-products.ts` — pick random LEAF category gán cho mỗi product
- `backend/prisma/seeds/cleanup.ts` — thêm `categoryClosure.deleteMany()` trước `category.deleteMany()`
- `packages/shared-types/src/permissions.ts` — thêm `CATEGORY: defineResource('category')`
- Migration: `20260419145845_add_category_and_closure`
**Architectural decisions**:
- **Closure Table** (ADR #11): mỗi node có self-row (depth=0) để `getDescendants` / `getBreadcrumb` bao gồm chính nó
- **Move algorithm (Bill Karwin)**: DELETE closures nối ancestors-ngoài-subtree × descendants-trong-subtree, INSERT cross product `(ancestors của parent mới) × (descendants của node) + depth_offset + 1`. Guard chặn move vào subtree con (cycle)
- **Level recompute** sau move bằng `MAX(depth) GROUP BY descendant_id` — không cần traverse
- **Delete guards**: 409 nếu còn products (`Product.categoryId` trỏ vào) hoặc còn descendants
- `Product.categoryId` **nullable** để tương thích với data hiện có; FK `onDelete: Restrict` buộc xoá category sạch trước
**Gotchas**:
- `seed-products` chạy **trước** `seed-categories` trong lần seed đầu → products hiện tại `categoryId=null`. Lần full seed tiếp theo (`npm run seed`) sẽ có thứ tự đúng (orchestrator đã sửa)
- Prisma 7 export `Prisma` namespace từ `src/generated/prisma/client`, **không** từ `@prisma/client`

---

## Phase 5.7 — Cursor Pagination (2026-04-19)

**Status**: 🟡 Partial (áp dụng cho `GET /products`; orders/reviews/notifications defer tới Phase 7/5.5/10)
**Key deliverables**: Cursor helper (base64url, composite `id + createdAt`), `CursorPaginationDto`, `ProductRepository.findAllCursor` keyset pagination, frontend `useInfiniteQuery` + nút "Tải thêm"
**Critical files**:
- `backend/src/shared/utils/cursor.ts` (new) — `encodeCursor` / `decodeCursor` (null-safe)
- `backend/src/shared/dto/cursor-pagination.dto.ts` (new)
- `backend/src/modules/product/product.repository.ts` — `findAllCursor` dùng `OR [{ createdAt: lt }, { createdAt: eq, id: lt }]`
- `backend/src/modules/product/product.service.ts` — decode + `take: limit+1` → detect `hasMore`
- `backend/src/modules/product/product.controller.ts` — `GET /products` đổi từ `PaginationDto` sang `CursorPaginationDto` (**breaking**)
- `frontend/src/modules/product/services/product.service.ts` — `getAll({ cursor, limit })`
- `frontend/src/modules/product/hooks/useProductsQuery.ts` — `useInfiniteQuery`, `queryKey: productKeys.list(limit)` (bỏ `page`)
- `frontend/src/app/(protected)/products/page.tsx` + `(dashboard)/dashboard/products/page.tsx` — nút "Tải thêm", `data.pages.flatMap(...)`
**Architectural decisions**:
- **Composite cursor** `{ id, createdAt }` — phá tie khi nhiều rows cùng `createdAt` (seed data có hàng chục nghìn products share cùng timestamp → tie rất phổ biến)
- **`take: limit+1`** để detect `hasMore` trong 1 query thay vì `count()` riêng
- **Invalid cursor → 400** thay vì silent fallback (fail-fast)
- Giữ `ProductRepository.findAll` cũ để backward-compat nội bộ (dashboard admin có thể dùng sau này)
- Xoá `ProductListResponse` type FE (dead code sau migrate)
**Gotchas**:
- Breaking API change `GET /products`: response shape `{ data, total }` → `{ items, nextCursor, hasMore }`. FE update cùng commit, không có user prod nên OK.

---

## Phase 4.2 — Shop Management (2026-04-19)

**Status**: ✅ Done
**Key deliverables**: Shop CRUD (seller/public/admin), ShopOwnershipStrategy, cascade filter shop.status=1 trên public product queries
**Critical files**:
- `backend/src/modules/shop/` (controller, service, repository, 5 DTOs)
- `backend/src/modules/authz/strategies/ownership/shop-ownership.strategy.ts`
- `backend/src/modules/product/product.repository.ts` (thêm `findOnePublic`)
**Architectural decisions**:
- `Shop.ownerId @unique` (1 user = 1 shop — enforce ở DB thay vì app-only)
- Seller `/shops/me/*`, public `/shops/:id`, admin `/shops/admin/*`
- 2-step logo upload: presigned URL + confirm (tái dùng MinioService)
- Banned shop → product tự ẩn khỏi public listing (cascade filter)
**Gotchas**:
- Seed `seed-shops.ts` dùng `pickRandom` → tạo duplicate ownerId → migration `@unique` fail. Fix: sample distinct userIds.
- CRLF/LF mixed do `.vscode/settings.json` set `files.eol=\r\n` — gây diff bẩn, cần `sed -i 's/\r$//'` trước commit.
**Commit**: `dc5d01b feat(shop): add seller/public/admin shop CRUD + ownership + status (phase 4.2)`

---

## Phase 4.1 — Seller Application (earlier)

**Status**: ✅ Done (commit `eb59073`)
**Key deliverables**: `SellerApplication` model PENDING/APPROVED/REJECTED, admin approve/reject workflow, atomic transaction tạo Shop + upgrade role USER→SELLER
**Critical files**:
- `backend/src/modules/seller-application/seller-application.service.ts` — `approve()` dùng `$transaction` + `updateMany WHERE status=PENDING` (row-level lock chống double-approve)
- `backend/prisma/models/iam/seller-application.prisma`
**Architectural decisions**:
- Event emission `seller_application.approved/rejected` qua `EventEmitter2` (in-process, non-persistent) — khe cắm sau này thay bằng outbox + RabbitMQ
- AuditLog ghi oldValue/newValue trước khi emit event (fire-and-forget)
- Pattern "Maker-Checker" chưa implement (đánh dấu deferred)

---

## Phase 3 — Authorization & Access Control (earlier)

**Status**: ✅ Done (commit `0fd369f`, `98cdffb`, `a7be62c`, `9d78fbc`)
**Key deliverables**: CASL permission + Casbin → DB+Redis migration, OwnershipGuard + Strategy pattern, semantic key permissions (`product:read`), shared-types package
**Critical files**:
- `backend/src/modules/authz/` — AuthzService, PoliciesGuard, OwnershipGuard
- `backend/src/modules/authz/strategies/ownership/` — ProductOwnershipStrategy (template)
- `packages/shared-types/src/permissions.ts` — single source of truth cho permissions, AppPermission union type
**Architectural decisions**:
- Permission keys: `resource:action` (semantic) thay vì API path
- Role hierarchy: ADMIN inherits SELLER inherits USER
- ADMIN bypass ownership check (hardcoded trong OwnershipGuard)
- Strategy dispatch qua switch case trong `OwnershipGuard.getStrategy()` — thêm resource mới: thêm case + strategy class + đăng ký AuthzModule

---

## Phase 2 — API Standards & Authentication (earlier)

**Status**: ✅ Done (commit `d76ae8b` sid-based session, `d470143` per-endpoint rate limit Phase 2.4)
**Key deliverables**: JWT global guard với @Public() opt-out, Passport strategies, sid-based concurrent session limits, rate limit decorator per-endpoint
**Critical files**:
- `backend/src/common/guards/jwt-auth.guard.ts` (global qua APP_GUARD)
- `backend/src/modules/auth/` — AuthService, RefreshTokenService với sid/jti
- `backend/src/common/decorators/public.decorator.ts`
**Architectural decisions**:
- Token pair: access (15m) + refresh (7d, httpOnly cookie)
- Session ID (`sid`) track trong Redis — limit N concurrent sessions/user
- Global JwtAuthGuard + opt-out bằng `@Public()` (simpler vs opt-in per endpoint)

---

## Phase 1.4+ — Database Architecture (2026-03-29)

**Status**: ✅ Done (commits `9131858`, `fc7e87a`, `9431b09`)
**Key deliverables**: FK constraints + onDelete rules (Migration 1), CHECK constraints + partial unique index (Migration 2), split schema into 5 Postgres schemas iam/catalog/trading/marketing/platform (Migration 3)
**Architectural decisions**:
- Prisma Multi-file Schema (`prisma/models/`), `relationMode=prisma` initially, later moved to real FKs (ADR #13)
- 5 schemas: iam (user, roles), catalog (shop, product), trading (order, cart), marketing (campaign, coupon), platform (audit, file)
- FK onDelete strategy: Restrict cho ownership (Shop.owner_id), Cascade cho parent-child (Product.shop_id)

---

## Phase 1.5 & 1.6 — Frontend foundation (earlier)

**Status**: ✅ Done (commit `8e6d46e`)
**Key deliverables**: React Query setup, error boundary, shared DTOs/enums via `@flash-sale/shared-types`, TanStack Table integration
**Critical files**:
- `frontend/src/shared/lib/query-client.ts`
- `frontend/src/shared/components/ErrorBoundary.tsx`
- `packages/shared-types/` (monorepo package)

---

## Backfill cutoff

Entries Phase 0 và 1.1–1.3 xem `git log` trước commit `9131858`. Nếu cần chi tiết: `.agents/implementation/impl_phaseN.md` còn đầy đủ.

---

## Template (copy khi append entry mới)

```markdown
## Phase X.Y — [Tên phase] (YYYY-MM-DD)

**Status**: ✅ Done | 🟡 Partial | 🔴 Blocked
**Key deliverables**: [1-2 câu nói đã build gì]
**Critical files**:
- `path/to/file.ts` — [role của file]
**Architectural decisions**:
- [quyết định thiết kế + lý do]
**Gotchas** (nếu có):
- [bug/pitfall phát hiện trong quá trình + workaround]
**Commit**: `<hash> <subject>`
```
