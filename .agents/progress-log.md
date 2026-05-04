# Progress Log

> **Mục đích**: Cross-session continuity — session mới đọc file này thay vì re-read toàn bộ `impl_phaseN.md`.
> **Định dạng**: mỗi phase xong append 1 entry theo template ở cuối file. Đặt entry mới **ở trên cùng** (reverse chronological).

---

## Phase 8.11 — Category Browsing & Filter (2026-05-04)

**Status**: ✅ Done (chưa commit — user review tổng diff rồi tự commit theo memory rule "phase work: KHÔNG commit từng task").
**Key deliverables**: Frontend consumption cho category tree đã có sẵn ở backend từ Phase 5.4. 1 BE extension nhỏ (`GET /products?categoryId=` filter qua closure table) + module `frontend/src/modules/category/` mới với 6 components: `CategorySidebar` (recursive tree, auto-expand path), `CategoryTreeNode`, `CategorySidebarSkeleton`, `CategoryBreadcrumb` (browse/filter mode), `CategoryPicker` (popover search + flat tree), `CategoryPickerSkeleton`. 3 hooks (`useCategoryTreeQuery`, `useCategoryBreadcrumbQuery`, `useCategoryBySlugQuery`). Page `/categories/[slug]` mới + extend `/products` 2-col layout + mobile drawer + integrate `CategoryPicker` vào ProductForm với required validation. `categoryId` thành required field trên `CreateProductDto`.

**Critical files (new)**:
- `backend/src/modules/product/dto/list-products.dto.ts` — extends `CursorPaginationDto` + `categoryId?: string` UUID
- `frontend/src/modules/category/{types,services,hooks,components}/*` — module hoàn chỉnh
- `frontend/src/app/(protected)/categories/[slug]/page.tsx` — landing page + sub-category grid + product list

**Critical files (modified)**:
- `backend/src/modules/category/category.service.ts` — thêm `getDescendantIds(rootId): Promise<string[]>` cho cross-module filter
- `backend/src/modules/product/product.service.ts` — inject `CategoryService`, `findAllCursor` nhận `ListProductsDto`, expand descendants qua closure
- `backend/src/modules/product/product.repository.ts` — `findAllCursor(cursor, limit, { categoryIds })` + `create` persist `categoryId`
- `backend/src/modules/product/dto/create-product.dto.ts` — `categoryId` required UUID (`UpdateProductDto` auto inherit optional qua PartialType)
- `backend/src/modules/product/product.module.ts` — import `CategoryModule`
- `frontend/src/modules/product/services/product.service.ts` + `hooks/useProductsQuery.ts` — `categoryId` query param, queryKey include `categoryId` để cache invalidate đúng. Hook backward-compat (`useProductsQuery(20)` vẫn ok).
- `frontend/src/app/(protected)/products/page.tsx` — 2-col + sidebar + drawer mobile (Dialog primitive override left-anchored) + breadcrumb mini
- `frontend/src/modules/product/components/ProductForm.tsx` — thêm CategoryPicker field + required validation

**Architectural decisions**:
- **Closure table descendant resolve trong service layer, không trong repo** — ProductService gọi `categoryService.getDescendantIds()` rồi pass `categoryIds: string[]` xuống repo. Repo chỉ biết Prisma `where: { in: [...] }`, không biết khái niệm "category tree". Tách concerns sạch.
- **`useCategoryBySlugQuery` client-side find từ tree, không thêm BE endpoint** — tree size nhỏ (vài chục → vài trăm node), staleTime 10 phút → request 1 lần. Tránh thêm `GET /categories/by-slug/:slug` không cần thiết. SEO meta deferred (page là `'use client'`).
- **`expandedIds` derived state thay vì useEffect+setState** — React 19 lint rule `react-hooks/set-state-in-effect` block pattern setState-trong-effect. Tách `ancestorIds` (useMemo từ breadcrumb) + `userExpanded` (useState), union khi render. Trade-off: user không collapse được auto-expanded ancestor — chấp nhận MVP.
- **Mobile drawer dùng @base-ui Dialog primitive trực tiếp** — project không có Sheet component, không muốn add abstraction speculative. Inline drawer dùng `<DialogPrimitive.Popup>` với class override `fixed top-0 left-0 h-full w-72` thay vì wrapper `Dialog` (centered). Local-only, sẽ extract thành reusable Sheet khi có use case thứ 2.
- **`categoryId` required (NOT NULL) trên CreateProductDto** — theo spec brainstorming, mọi product mới bắt buộc có category để hỗ trợ browse + filter. Nếu cần migrate legacy → tạo "uncategorized" root.
- **CategoryPicker flatten tree với label "A > B > C"** — search-as-you-type filter trên label, click leaf hoặc intermediate đều OK. Đơn giản hơn cascading 3-level dropdown.

**Gotchas**:
- Plan paths sai (`@/shared/components/ui/sheet`, `@/shared/lib/utils`) — project thực tế dùng `@/components/ui/*` và `@/lib/utils`. Không có Sheet component.
- Project dùng `@base-ui/react` (không phải Radix UI). Popover API hơi khác — `PopoverContent` width dùng `--anchor-width` thay vì `--radix-popover-trigger-width`.
- TS strict mode reject arity mismatch `(id: string) => void` cho callback signature `(id, slug) => void` — phải giữ cả 2 param. Dùng `void _slug` để suppress unused-vars warning vì project lint config không auto-ignore underscore prefix.
- `ProductForm` dùng plain `useState` (không react-hook-form/Zod như plan giả định) — adapt sang manual validation `if (!categoryId)`.

**Smoke test pending** (per spec "no unit tests"):
- Click sidebar "Điện thoại" → list filter qua descendants
- Direct URL `/products?categoryId=xyz` → sidebar auto-expand path
- Mobile drawer trigger → chọn category → drawer đóng
- `/categories/<slug>` load + breadcrumb + sub-category grid
- Seller form: bỏ trống category → error "Vui lòng chọn danh mục"

**Commit**: `aee3e49 feat(phase8.11): category browsing & filter`.

---

## Phase 8.10 — Refund Flow (2026-05-04)

**Status**: ✅ Done (commits `4df18de`, `a1c15e1`; tracker commit pending).
**Key deliverables**: Buyer self-service refund request flow for DELIVERED/COMPLETED orders within 7 days; admin approve/reject queue in dashboard; RefundRequest workflow layer delegates payment money movement to `PaymentService.refund()` with explicit fulfilled-order workflow option.
**Critical files**:
- `backend/prisma/models/trading/refund-request.prisma` + migration `20260503205735_phase_8_10_refund_request` — RefundRequest model/enums, indexes, FK to Order/User
- `backend/src/modules/refund/` — buyer endpoints, admin endpoints, DTOs, mapper, service workflow, outbox + audit integration
- `backend/src/modules/payment/payment.service.ts` — added `RefundPaymentInput.allowFulfilledOrders/targetOrderId` so legacy admin refund remains pre-shipping while RefundRequest workflow can refund one fulfilled order per group-payment
- `frontend/src/modules/refund/` — types, API service, React Query hooks, modal/card/badge/admin detail modal
- `frontend/src/app/(protected)/orders/[id]/page.tsx` — refund request CTA + status banner
- `frontend/src/app/(protected)/refund-requests/{me,[id]}/page.tsx` and `frontend/src/app/(dashboard)/dashboard/refund-requests/page.tsx` — buyer tracking + admin queue
**Architectural decisions**:
- MVP follows approved spec: full-payment refund, one refundable order per payment group; partial/item-level refund remains out of scope.
- Admin UI route uses existing dashboard shell `/dashboard/refund-requests` instead of bare `/admin/refund-requests`; API routes remain `/admin/refund-requests`.
- `OrderStatus.COMPLETED -> REFUNDED` transition added because refund window includes COMPLETED; no SKU restock on refund per spec.
- `refund:manage` added to shared permission registry; DB permission sync happens through existing AuthzService startup diff-sync (no separate seed file exists).
**Gotchas**:
- Existing `PaymentService.refund()` originally rejected shipped/delivered/completed groups. Do not remove legacy guard; workflow must opt in with `allowFulfilledOrders`.
- Prisma has no `Order.payment` relation; Payment is soft-linked by `Order.groupId -> Payment.groupId`.
- `@@unique([orderId, status])` does not enforce "REJECTED final"; service explicitly rejects new requests when PENDING/APPROVED/REJECTED exists.
- Full repo lint still has unrelated baseline failures in frontend and a few backend files; targeted lint for touched files passes. Full `tsc --noEmit` passes for backend/frontend/shared.
**Commit**: `4df18de feat(phase8.10): refund request workflow`; `a1c15e1 chore: restore backend file line endings`.

---

## Phase 8.8 + 8.9 — Order Management (2026-05-04)

**Status**: ✅ Done (commit `86e9d90`).
**Key deliverables**: Đóng vòng buyer ↔ seller cho lifecycle PAID → PROCESSING → SHIPPED → DELIVERED → COMPLETED. Seller dashboard `/dashboard/orders` (list + tabs + StatsCardsBanner Redis-cached + detail + confirm + ship dialog 4 carriers). Buyer flow `/orders` (list 5 tabs) + `/orders/[id]` (detail + TrackingDisplay + cancel modal + confirm-delivered button) + header link "Đơn mua". BE thêm 1 endpoint mới `POST /orders/:id/confirm-delivered`, 1 cron auto-complete 7 ngày, 1 stats endpoint Redis 60s, multi-status filter `statuses=PAID,PROCESSING`.

**Critical files (new)**:
- `backend/prisma/migrations/20260503190155_add_order_delivered_at/migration.sql` — `delivered_at TIMESTAMP(3) NULL`
- `backend/src/modules/order/order-stats.service.ts` + spec — Redis-cached counts (PAID/PROCESSING/SHIPPED7d) + invalidate hook
- `backend/src/modules/order/order-auto-complete.service.ts` + spec — `@Cron(EVERY_HOUR)` + Redis SETNX distrib lock, batch 100
- `frontend/src/app/(protected)/orders/[id]/page.tsx` — buyer detail + tracking + cancel + confirm-delivered (3-branch loading/error/render)
- `frontend/src/app/(dashboard)/dashboard/orders/[id]/page.tsx` — seller detail + ShipOrderForm dialog
- `frontend/src/modules/order/components/{TrackingDisplay,CancelOrderModal,OrderCard,OrderTimeline,OrderStatusBadge,ShipOrderForm,StatsCardsBanner}.tsx`
- `frontend/src/modules/order/types/tracking-providers.ts` — 4 carriers + `buildTrackingUrl()` với `default` fallback

**Critical files (modified)**:
- `backend/prisma/models/trading/order.prisma` — thêm `deliveredAt DateTime?`
- `backend/src/modules/order/dto/order-list-query.dto.ts` — `OrderListScope` + `statuses[]` (comma-separated)
- `backend/src/modules/order/order.controller.ts` — branch seller scope + GET `/seller/stats` (role-guarded) + POST `/:id/confirm-delivered`
- `backend/src/modules/order/order.repository.ts` — `findManyByShopOwner()` + ưu tiên `statuses` trước `status`
- `backend/src/modules/order/order.service.ts` — `transition()` set `deliveredAt` atomic khi DELIVERED + invalidate stats post-commit best-effort

**Architectural decisions**:
- **`deliveredAt` set inline trong `transition()` tx** — tránh 2-write gap khiến cron auto-complete không pick up (review I1 caught). Pattern giống COMPLETED → confirmSold ở step 6.
- **Multi-status filter `statuses=PAID,PROCESSING`** — buyer tab "Đang xử lý" gộp 2 status. BE DTO dùng `@Transform` split comma; repository ưu tiên `statuses` hơn `status`. Không break backward compat.
- **Stats banner cache invalidation post-commit best-effort** — invalidate trong `try/catch` SAU `$transaction` commit, không block tx. Idempotency layer protect duplicate transitions.
- **FE 409 gate trên `e.response?.status` không phải `code`** — BE exception filter strip `code` field, chỉ message reach FE. Pattern áp dụng cho mọi mutation hook (confirm/ship/cancel).
- **Role guard cho `/seller/stats`** — `RequirePermissions('order:read')` không đủ (buyer cũng có); thêm explicit `user.role !== 'SELLER' && user.role !== 'ADMIN'` → 403.

**Gotchas**:
- `@base-ui/react/button` không có `asChild` — dùng `<a className={buttonVariants()}>` cho link styled-as-button. Dialog dùng `open`/`onOpenChange` controlled pattern (không phải Radix `asChild` trigger).
- `RedisService` chỉ expose `getClient()` → `cron.processBatch` dùng `redis.getClient().set/del`. Test mock cũng phải `{ getClient: () => fakeRedis }`.
- Spec files cần `import { describe, it, expect, jest, beforeEach } from '@jest/globals'` để pre-commit ESLint pass — global jest globals bị `@typescript-eslint/no-unsafe-call` block.
- Template literal `${err}` với `err: unknown` bị eslint `restrict-template-expressions` reject → cast `String(err)`.

**Commit**: `86e9d90` feat(phase8.8-8.9): seller order management + buyer order history & tracking.

---

## Phase 8.7 — MoMo Payment Provider (2026-05-02)

**Status**: ✅ Done (NOT committed — user review tổng diff cùng Phase 8.6).
**Key deliverables**: MoMoProvider implements IPaymentProvider qua Registry pattern (Open/Closed — không sửa PaymentService/Controller); HMAC-SHA256 signer với 4 methods (createPayment/IPN verify/refund/query) + `crypto.timingSafeEqual`; MoMoWebhookController POST JSON IPN với `HttpCode(204)`; GET /payments/providers endpoint dynamic (filter MOCK ở prod); Frontend `PaymentMethodPicker` refactor dynamic dùng TanStack Query hook (`usePaymentProviders`, 5min stale).

**Critical files (new)**:
- `backend/prisma/migrations/20260501204348_add_momo_provider/migration.sql` — `ALTER TYPE ADD VALUE 'MOMO'`
- `backend/src/modules/payment/providers/momo/momo.config.ts` — 8 env vars (shared sandbox credentials)
- `backend/src/modules/payment/providers/momo/momo.signer.ts` + spec (16 tests, vector deterministic)
- `backend/src/modules/payment/providers/momo/momo.provider.ts` + spec (11 tests, mock HttpService)
- `backend/src/modules/payment/providers/momo/momo.types.ts`, `momo-response-codes.ts`
- `backend/src/modules/payment/webhooks/momo-webhook.controller.ts` + spec (5 tests, HttpCode 204)
- `backend/src/modules/payment/dto/payment-provider-info.dto.ts`
- `frontend/src/modules/payment/hooks/usePaymentProviders.ts` (TanStack Query)

**Critical files (modified)**:
- `backend/prisma/models/trading/payment.prisma` — enum `PaymentProvider` thêm `MOMO`
- `backend/src/modules/payment/payment.module.ts` — register MoMoConfig/Signer/Provider/WebhookController
- `backend/src/modules/payment/payment.controller.ts` — thêm `GET /providers` (TRƯỚC `:id` để route order đúng)
- `backend/src/modules/payment/payment.service.ts` — `listProviders()` + union type extend MOMO
- `backend/src/modules/payment/dto/create-payment.dto.ts` — enum `['VNPAY', 'MOCK', 'MOMO']`
- `frontend/src/modules/checkout/components/PaymentMethodPicker.tsx` — REFACTOR sang dynamic, fallback VNPAY khi API fail
- `frontend/src/modules/payment/{services/payment.service.ts, types/payment.types.ts, schemas/create-payment.schema.ts, index.ts}`

**Architectural decisions**:
- **Registry pattern reuse** — MoMoProvider register qua `{ provide: PAYMENT_PROVIDER, useExisting: MoMoProvider, multi: true }`, không cần sửa Registry class hay PaymentService (Open/Closed via ADR #16)
- **MoMo signature khác hoàn toàn VNPay**: HMAC-SHA256 (vs SHA512), raw string (vs query string), POST JSON IPN (vs GET query). Signer pure function, secretKey nhận qua param — không bind vào DI config
- **HTTP 204 cho IPN** — MoMo spec: 204 = ACK; 200/4xx/5xx → MoMo retry với backoff. Body parser default JSON OK (signature tính trên field values, không cần raw body như VNPay)
- **Dynamic provider list** — BE expose `GET /payments/providers`; FE dùng TanStack Query (5min stale) thay vì hardcode. Fallback VNPAY-only khi API fail (graceful degrade)
- **Frontend TanStack Query thay RTK Query** — codebase không có Redux, dùng `@tanstack/react-query` consistent. User ban đầu yêu cầu RTK Query nhưng đó là nhầm lẫn tên thư viện
- **Defensive guard `INVALID_TXN_ID`** trong refund — MoMo API yêu cầu transId integer, parse fail → return `RefundResult { success: false }` không throw (đúng spec interface)
- **Locale conversion** — `CreatePaymentRequest.locale: 'vn' | 'en'` (VNPay convention) → MoMo `lang: 'vi' | 'en'`. Map `vn → vi`

**Gotchas**:
- `IPaymentProvider.verifyWebhook(payload: Record<string, string>)` — interface signature giữ `string`, controller phải convert mọi field IPN (number, null) sang string trước khi pass: `Object.fromEntries(...).map([k,v] => [k, v == null ? '' : String(v)])`
- Route order BẮT BUỘC `GET /providers` TRƯỚC `GET /:id` — nếu để sau, NestJS match `:id = 'providers'` → ParseUUIDPipe fail
- `PaymentProvider` enum trong Prisma generate trả `PaymentProviderEnum[]` (Prisma type), không phải string union — phải cast khi assign vào DTO type
- Plan ban đầu list `crypto.randomUUID()` cho requestId — Node 20+ built-in, không cần `uuid` package
- Frontend `PaymentMethod` type alias = `PaymentProviderName` qua re-export — không break Phase 8.6 page logic vì `'MOCK'` check vẫn còn, MOMO redirect qua `paymentUrl` chung path

**Commit**: KHÔNG commit — user review tổng diff cùng Phase 8.6 changes (per workflow rule).

---

## Phase 8 — Payment Integration (2026-05-02)

**Status**: ✅ Done backend (commits: `0aba2dc` schema → `5da79fb` constraints → `60fac68` permissions → `bc1cd91` interface → `9d94fd4` registry → `7a60046` core). Saga orchestrator + Frontend (8.6) defer.
**Key deliverables**: Payment + PaymentTransaction schema (FK SetNull/Cascade + 4 enums + CHECK + partial unique `WHERE status=PENDING`), VNPayProvider (HMAC-SHA512 + amount × 100 + UTC+7 + 13 response codes) + MockProvider (BullMQ delayed auto-confirm + HMAC-SHA256 + fail rate config), PaymentService với 3-layer idempotent webhook (status check + providerRef UNIQUE + optimistic version) + atomic Payment+N Orders+N OutboxEvents trong cùng `$transaction` qua `OrderService.transition({tx})`, full refund flow (admin-only + VNPay refund pipe-delimited HMAC), 15-min timeout cron với Redis SETNX distributed lock + Lua atomic release.

**Critical files**:
- `backend/prisma/models/trading/payment.prisma` — Payment + PaymentTransaction + 4 native enums
- `backend/src/modules/payment/payment.service.ts` — createPayment (split-tx) + handleWebhook (3-layer idempotent) + refund + expireSinglePayment
- `backend/src/modules/payment/providers/vnpay/vnpay.signer.ts` — pure HMAC class (5 encoding rules) + UTC+7 formatVNDate
- `backend/src/modules/payment/providers/mock/mock-confirm.processor.ts` — BullMQ worker auto-fire webhook, configurable fail rate distribution
- `backend/src/modules/payment/payment-expiry.service.ts` — cron `@EVERY_MINUTE` + multi-instance lock
- `backend/src/modules/payment/payment.module.ts` — conditional Mock registration (`NODE_ENV !== 'production'`)
- 2 migrations: `20260430163500_add_payment_tables`, `20260430NNNNNN_add_payment_constraints`

**Architectural decisions**:
- **Payment ↔ Order direct coupling trong monolith**: `PaymentService` import `OrderService.transition({tx})` qua optional tx param — atomic cross-aggregate, không qua EventBus (race risk). Phase 18 microservice replace bằng gRPC, giữ pattern (ADR #17)
- **Provider abstraction qua multi-injection Registry** thay Factory: thêm provider không sửa Registry class, conditional `useExisting` cho Mock chỉ ở dev (ADR #16). PaymentProviderRegistry constructor defensive — handle array vs single vs undefined (NestJS multi-injection edge case)
- **3-layer idempotent webhook defense**: (1) `Idempotency-Key` HTTP header reuse Phase 7, (2) `PaymentTransaction.providerRef` UNIQUE catch P2002 → IdempotentReplayException, (3) optimistic `version` ở UPDATE Payment catch race với cron expire (ADR #18)
- **Split-tx pattern cho createPayment**: provider call OUTSIDE `$transaction` (slow API ≤ 30s) → tránh long-running tx lock. Compensate FAILED nếu provider throw. Tx 2 ngắn cho audit + providerTxnId update
- **`SkipResponseTransform` decorator** cho VNPay IPN return `{ RspCode, Message }` exact format (provider spec) — không wrap qua `ResponseDto` global interceptor
- **Saga orchestrator defer** — Phase 7 `SagaState.aggregateId=orderId` không có groupId column, query JSONB phức tạp → Phase 12 revisit. Phase 8 chỉ emit CQRS events, saga state advance defer

**Gotchas**:
- Multi-TS version conflict: ts-jest dùng root TS 6.0.2 (yêu cầu `ignoreDeprecations: "6.0"`) còn `npx tsc` dùng backend TS 5.9.3 (chỉ accept `"5.0"`). Fix: `ignoreDeprecations: "5.0"` trong tsconfig + `diagnostics.ignoreCodes: [5101]` trong jest config
- Prisma 7 generate ESM imports với `.js` extension → Jest không resolve → cần `moduleNameMapper: '^(\\.{1,2}/.*)\\.js$': '$1'`
- @types/jest globals không pickup với `module: "nodenext"` → spec files phải explicit `import { describe, it, expect } from '@jest/globals'`
- Prisma `updated_at` NOT NULL không có DEFAULT (Prisma `@updatedAt` app-level) → raw SQL INSERT bypass Prisma fail NOT NULL trước khi tới CHECK
- ESLint `require-await` strict: provider methods sync-only (Mock/VNPay createPayment, getPaymentStatus) phải drop `async` keyword + return `Promise.resolve(...)`. Pattern này đụng 5 method
- NestJS multi-injection Symbol token với `multi: true` → Provider type missing `multi` field ở @nestjs/common (TS narrowing issue) → cast `as Provider` workaround. Test dùng array `useValue: [...]` thay multi tránh hoàn toàn

**Commit**: Main `7a60046 feat(phase8): payment integration backend` (44 files, +2248/-61). Plus 5 incremental commits cho schema/permissions/interface/registry. Spec + plan tại `docs/superpowers/specs/2026-04-30-phase-8-payment-design.md` + `docs/superpowers/plans/2026-04-30-phase-8-payment-implementation-plan.md`.


## Phase 7 — Order Processing & Saga (2026-04-27)

**Status**: ✅ Done (commits: refactor `9307acc` + Phase 7 incremental commits per User nhịp riêng)
**Key deliverables**:
- ID strategy enterprise refactor: UUID v4 → UUID v7 (RFC 9562) + BigInt + Int + composite PK theo classification
- Outbox pattern (SKIP LOCKED publisher + W3C trace context bridging) — at-least-once delivery
- Inbox pattern (ProcessedEvent dedup + BaseConsumer abstract class) — consumer idempotent
- Idempotency-Key Stripe spec (request hash + 30s soft lock + 24h TTL + cleanup cron)
- StockService extracted với InventoryLedger append-only audit + sorted-SKU lock chống deadlock
- OrderStateMachine pure function 8 states (+ COMPLETED enum) với 100% unit test coverage
- OrderService.transition() atomic tx (optimistic version + history + outbox + EventBus emit)
- Order REST API 7 endpoints + dev mark-paid stub + buyer/seller dual ownership
- SagaOrchestrator + SagaState repo + @nestjs/cqrs @Saga RxJS handler
- Order auto-cancel cron 15min30s grace + advisory lock pattern (Step 15)
- BullMQ delayed job belt-and-suspenders với cron (Step 16)
- OpenTelemetry SDK init load trước NestFactory (W3C traceparent propagation)
- RabbitMQ Golevelup topology (orders.events topic + orders.dlx + queue stock-reservation.q + DLX retry)

**Critical files**:
- `backend/src/modules/order/order-state-machine.ts` — pure func transition map + assertTransition
- `backend/src/modules/order/order.service.ts` — atomic transition() với optimistic version
- `backend/src/modules/order/order-expiry.service.ts` — cron auto-cancel + grace period
- `backend/src/modules/order/order.controller.ts` — 7 REST endpoints
- `backend/src/modules/outbox/outbox-publisher.service.ts` — SKIP LOCKED + amqp.connected check
- `backend/src/modules/outbox/outbox-writer.service.ts` — capture trace context vào JSONB
- `backend/src/modules/messaging/consumers/base-consumer.ts` — Template Method dedup + tx + DLX
- `backend/src/modules/messaging/consumers/stock-reservation.consumer.ts` — release stock async
- `backend/src/modules/idempotency/idempotency.interceptor.ts` — Stripe spec full lifecycle
- `backend/src/modules/stock/stock.service.ts` — reserve/release/confirmSold + ledger
- `backend/src/modules/saga/order-saga.orchestrator.ts` — @Saga RxJS handler
- `backend/src/modules/jobs/processors/reservation-expiry.processor.ts` — BullMQ delayed
- `backend/src/observability/tracing.ts` — OTel SDK init (load trước NestFactory)
- 1 fresh migration (729 dòng): `20260425234401_initial_schema_v7_uuid_bigint`
- Migration bổ sung: `add_order_status_completed`

**Architectural decisions**:
- **UUID v7 native @db.Uuid** thay TEXT v4: 50% smaller index, sequential time-ordered no page split. Postgres 16 chưa có built-in `uuidv7()` → custom plpgsql function (RFC 9562 compliant), drop khi nâng PG 18+
- **BigInt cho hot append-only tables** (OutboxEvent, InventoryLedger): tiết kiệm 50% storage so UUID, internal-only không expose API
- **Int cho lookup table** (Permission/RolePermission): JOIN-heavy, 4 byte inline trong execution plan
- **Outbox publisher SKIP LOCKED + @nestjs/schedule** thay BullMQ: multi-pod natively shard, không phụ thuộc Redis cho hot path, không split-brain
- **Idempotency layer architecture**: Stripe-spec module (HTTP layer) + Order.idempotencyKey @unique (DB constraint Phase 6) — 2 layer chồng nhau scope khác
- **Optimistic locking trên Order.version** thay SELECT FOR UPDATE: no raw SQL trong transition(), concurrent loser nhận 409 → client retry
- **Side effects: CANCELLED async (consumer) + COMPLETED sync (inline tx)**: rate-driven decision, COMPLETED rare event (sau 7 ngày) tx ngắn OK
- **Saga choreography qua @nestjs/cqrs @Saga**: in-process EventBus + Outbox cross-process. EventBus emit AFTER tx commit (tránh subscribe react với event mà DB rollback)
- **Belt-and-suspenders cron + BullMQ**: cron periodic scan (DB-based, fail-safe), BullMQ time-precise (Redis-based, low-latency). Race-safe qua optimistic version
- **Trace context bridge HTTP → DB column → AMQP header**: outbox.trace_context JSONB lưu W3C traceparent, publisher re-inject vào AMQP message → 1 trace tree end-to-end
- **DLX policy**: queue declare `x-dead-letter-exchange='orders.dlx'`, consumer Nack(false) sau N retry → poison message vào DLX, defer alerting Phase 14

**Gotchas**:
- `amqp-connection-manager` auto-buffer khi broker disconnect: `publish()` Promise NEVER RESOLVES → `publishOne()` await forever → tx hold infinity → cron tick sau SKIP LOCKED skip locked rows → cron "không chạy". Fix: `if (!amqp.connected) return false` trước publish
- Global guards/interceptors crash khi nhận AMQP message context: `request.headers` undefined trong RabbitMQ context. Fix: `if (context.getType() !== 'http') return true/next.handle()` ở 3 file (jwt-auth, rate-limit, logging)
- `connectionInitOptions.wait: true + reject: true` → app crash boot khi RabbitMQ offline. Fix: `wait: false` cho dev resilience
- `@nestjs/schedule` cron không tự stop khi Ctrl+C: thiếu `app.enableShutdownHooks()` trong main.ts. Fix: 1-line edit
- OpenTelemetry `Resource` v2.x type-only: `new Resource(...)` fail. Fix: `resourceFromAttributes(...)`
- Prisma raw SQL `INTERVAL '$1 minutes'` lỗi 42P18 — Postgres không bind parameter trong INTERVAL literal. Fix: compute Date ở app side, pass qua `${cutoff}` bind
- DTO `@IsUUID('4')` reject UUID v7 từ seed mới. Fix: `@IsUUID('all')` — đã schedule audit agent 2026-05-04 (`trig_012W5Hbptsc4aXH6iumXet1f`)
- ConsoleSpanExporter quá noisy dev: gate sau env `OTEL_DEV_TRACES=1`

**Commit**: User commit theo nhịp riêng (mentor mode, không tự commit). Refactor commit `9307acc` đã ship; Phase 7 incremental commits TBD bởi User.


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
