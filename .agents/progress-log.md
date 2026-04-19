# Progress Log

> **Mục đích**: Cross-session continuity — session mới đọc file này thay vì re-read toàn bộ `impl_phaseN.md`.
> **Định dạng**: mỗi phase xong append 1 entry theo template ở cuối file. Đặt entry mới **ở trên cùng** (reverse chronological).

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
