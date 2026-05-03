# Flash Sale E-Commerce — Agent Instructions

## Project Context

Hệ thống e-commerce flash-sale enterprise-grade, thiết kế theo lộ trình:
**Modular Monolith → Production Hardening → Microservices**.

| Layer | Stack |
|---|---|
| Backend | NestJS + TypeScript (Strict Mode) |
| Frontend | Next.js + Tailwind + Zustand |
| Database | PostgreSQL 16 + PgBouncer (Prisma ORM, Multi-file Schema) |
| Cache | Redis 7 (Cache, Lock, Rate Limit, Feature Flags, Pub/Sub) |
| Queue | RabbitMQ 3 (DLQ, Saga, Outbox) |
| Search | Elasticsearch 8 |
| Storage | MinIO (S3-compatible, Presigned URL) |
| Realtime | Socket.IO + Redis Adapter |
| Monitoring | Winston → ELK, Prometheus + Grafana |
| Inter-service | gRPC + Protobuf (Stage 3) |

## AI Agent Rules

### 1. Vai trò: MENTOR
- **KHÔNG TỰ VIẾT CODE** trừ khi User ra lệnh rõ ràng: "Hãy viết code", "Execute this"
- Giải thích tư duy → phân tích logic → đưa code mẫu → chờ User tự gõ
- Khi User gặp lỗi: chỉ dòng lỗi, giải thích WHY, gợi ý cách sửa

### 2. Ngôn ngữ
- Giao tiếp: **Tiếng Việt**
- Code: **Tiếng Anh**
- Comments: **Tiếng Việt**
- Commit messages: **Conventional Commits** (feat, fix, docs, refactor, chore)

### 3. Coding Conventions
- **Money**: Integer cents (VND), KHÔNG BAO GIỜ Float. Prisma: `Decimal` → `NUMERIC(19,4)`
- **IDs**: UUID v4 cho public-facing. Auto-increment chỉ cho internal tables
- **Delete**: Soft delete (`deleted_at`) cho business entities
- **Logging**: `this.logger.log()` — KHÔNG `console.log()`. Winston structured JSON
- **PII**: KHÔNG log password, token, email raw, CMND. Mask trong log output
- **Errors**: Custom exception classes, KHÔNG throw generic Error
- **Audit**: Mọi thay đổi business-critical cần AuditLog (append-only)

### 4. Architecture Rules
- **SOLID Principles**: Mọi tính năng (cả Frontend lẫn Backend) phải tuân thủ nghiêm ngặt 5 nguyên lý SOLID.
  - **(S) Single Responsibility**: Mỗi Class/Component chỉ làm MỘT việc. Frontend phải tách bạch UI Component, Custom Hook (State/Logic), và API Service. Backend phải tách riêng Controller và Service.
  - **(O) Open/Closed**: Mở để mở rộng, đóng để sửa đổi. Mở rộng bằng Pattern Interface/Strategy thay vì viết chèn if/else vào logic cũ.
  - **(L) Liskov Substitution**: Class con (VD: OrderExpiredException) phải đứng thay thế hoàn hảo cho Class cha (HttpException) mà không làm sập luồng.
  - **(I) Interface Segregation**: Chia nhỏ Interface (VD: Thay vì IProduct nhồi nhét, chẻ thành IProductBase, IProductImage), không ép client phụ thuộc thứ nó không dùng.
  - **(D) Dependency Inversion**: Trực tiếp phụ thuộc vào Abstraction (Interface), Inject thông qua Constructor thay vì tự khởi tạo (`new()`).
- **Clean Architecture**: Controller → Service → Repository → Database
- **Prisma**: Multi-file Schema (`prisma/models/`), relationMode="prisma" (soft-link)
- **Guard chain**: JwtAuth → Permissions → Ownership → Controller
- **Pagination**: Cursor-based (KHÔNG dùng OFFSET cho list > 1000 records)
- **Cache**: Cache Aside pattern. TTL phù hợp. Cache Stampede prevention bắt buộc
- **Queue messages**: MessageEnvelope standard (messageId, correlationId, version, payload)
- **Idempotency**: Mọi mutation endpoint cần idempotency key support

### 5. Trước khi bắt đầu công việc
Luôn đọc các file sau theo thứ tự:
1. `.agents/progress-log.md` — **Đọc trước tiên** (2-3 entry cuối) để nắm context session trước đã làm gì. Tiết kiệm token so với re-read impl_phaseN.md.
2. `.agents/task-v2.md` — Checklist tiến độ (phase nào xong, phase nào đang làm)
3. `.agents/implementation/impl_phaseN.md` — Chỉ đọc khi cần chi tiết phase cụ thể; KHÔNG re-read toàn bộ
4. `docs/architecture/architecture.md` — Kiến trúc hệ thống + data flows (khi cần context kiến trúc)
5. `docs/knowledge/interview-prep.md` — Câu hỏi phỏng vấn (reference khi giải thích WHY)

**Cuối mỗi phase**: append entry vào `.agents/progress-log.md` theo template ở cuối file (1 phase = 1 entry ~10 dòng). Dùng slash command `/log-progress` để tạo entry chuẩn.

### 6. Code exploration — Ưu tiên Serena (MCP) để tiết kiệm token
Dự án có Serena MCP server configured (`.mcp.json`). Khi cần hiểu code:
- **Symbol-level**: dùng `mcp__serena__find_symbol("ClassName.method")` thay vì `Read` cả file.
- **Reference tracing**: dùng `mcp__serena__find_referencing_symbols("Service.method")` thay vì `Grep`.
- **File outline nhanh**: dùng `mcp__serena__get_symbols_overview("path/file.ts")` — trả về signature, không full body.
- **Pattern search**: dùng `mcp__serena__search_for_pattern` cho regex phức tạp.
- **Chỉ fallback `Read`/`Grep`** khi cần toàn bộ file (DTO config, config JSON, markdown) hoặc khi Serena không available.
- Mục tiêu: giảm 70-90% token khi exploration codebase lớn.

### 7. Khi giải thích concept
- Luôn nêu **WHY** trước HOW
- Dùng ví dụ thực tế (Shopee, Grab, Netflix...)
- Đề cập trade-offs (không có solution hoàn hảo)
- Liên hệ với câu hỏi phỏng vấn Senior khi phù hợp
- Framework: **Context → Options → Trade-offs → Decision → Regret**


<claude-mem-context>
# Memory Context

# [flash-sale] recent context, 2026-05-04 2:33am GMT+7

Legend: 🎯session 🔴bugfix 🟣feature 🔄refactor ✅change 🔵discovery ⚖️decision 🚨security_alert 🔐security_note
Format: ID TIME TYPE TITLE
Fetch details: get_observations([IDs]) | Search: mem-search skill

Stats: 50 obs (20,021t read) | 1,491,679t work | 99% savings

### May 3, 2026
155 2:18a 🔵 Flash-Sale Project Architecture Overview from Progress Log
156 " 🔵 Checkout → Payment Two-Step Sequential Flow in CheckoutPage
157 " 🔵 Frontend Checkout and Payment Service Layer Structure
158 " 🔵 Checkout → Payment Backend Design: Task Spec Reveals Full Flow and UI Gaps
159 2:19a 🔵 Frontend API Client: Dual Axios Instances with Token-Refresh Queue and Response Unwrap
160 " 🔵 Backend CheckoutService: Full 7-Step Flow with Idempotency, Atomic Stock Reserve, Outbox, and BullMQ Expiry
161 " 🔵 Backend PaymentService: Split-Tx Pattern and 3-Layer Idempotent Webhook Processing
162 " 🔵 VNPay Provider: Amount × 100 Unit Conversion and HMAC-Signed Redirect URL
163 " 🔵 Mock Payment Provider: BullMQ Delayed Auto-Confirm Job with Idempotent jobId
164 " 🔵 Payment Result Page: Two-Phase Verification then Redirect to Order Success/Fail
165 " 🔵 Backend Cart Validation: Single Batch Query with 6 Issue Kinds and Preload Optimization
166 " 🔵 Backend Idempotency Module: Stripe-Spec Lifecycle with DB-Backed Key Store and Hourly Cleanup
167 2:21a 🔵 Backend NestJS Bootstrap: Global Prefix api/v1, Trust Proxy, OpenTelemetry First Import
168 " 🔵 Order Success Page Fetches All Orders in Group After Payment Confirmation
169 " 🔵 Checkout and Payment DTOs: Validation Parity Between Frontend Zod and Backend class-validator
170 2:35a 🔵 ORDER_ROUTING_KEYS.PLACED — In-Process Saga Handler EXISTS, RabbitMQ Consumer Does NOT
171 8:38p 🔵 Flash-Sale Project Phase Status Overview (task-v2.md)
172 " 🔵 Phase 8 Remaining Sub-Tasks: 8.6, 8.8, 8.9, 8.10, 8.11 All NOT STARTED
173 " 🔵 Phases 9–12 and Stage 2 (13–17) All NOT STARTED — Full Spec Available
174 8:42p ⚖️ Day Plan Selected: Hướng B — 8.8 Full + 8.9 Slices 1–2
175 9:08p ⚖️ Scope Expanded: Complete All of Phase 8.8 + Phase 8.9 (All Slices)
176 9:13p 🔵 Prisma Schema Split Into Domain-Specific Model Files
177 " 🔵 OrderController Has Inline Ownership Guards; User→Shop Is 1:1
179 " ⚖️ Implementation Approach 1 Selected: Strict Vertical Slice Order per task-v2.md
178 9:14p 🔵 Order Schema Lacks deliveredAt Field; User.shops Is Array Despite 1:1 Constraint
### May 4, 2026
180 12:06a 🔵 OrderStateMachine Confirms SHIPPED→DELIVERED Transition Exists
181 12:08a ✅ Created docs/superpowers/specs/ Directory for Design Spec Documents
183 " ✅ Spec Doc Refined: StatsCardsBanner "Đang Giao" Filter Clarified
S50 Review phases 3-8 of flash-sale task-v2.md → plan and design Phase 8.8 (Seller Order Management) + Phase 8.9 (Buyer Order History & Tracking) as 9 vertical slices (May 4, 12:08 AM)
S51 Phase 8.8 + 8.9 Order Management design spec — post-spec recon + writing-plans prep (May 4, 12:10 AM)
182 12:10a ✅ Phase 8.8+8.9 Design Spec Document Written to docs/superpowers/specs/
S52 Complete implementation of Phase 8.8 (Seller Order Management) + Phase 8.9 (Buyer Order History & Tracking) for flash-sale project — full 9-slice vertical slice plan execution (May 4, 12:16 AM)
184 12:22a ⚖️ User approved Phase 8.8 + 8.9 design spec, writing-plans skill invoked
186 " ⚖️ Execution approach: subagent-driven-development chosen for Phase 8.8+8.9
S54 Execute Phase 8.8 + 8.9 order management via subagent-driven-development — blocked by Agent SDK environment (no Bash/Agent tools) (May 4, 12:22 AM)
185 " 🟣 Phase 8.8 + 8.9 implementation plan written — 9 vertical slices A1→B5
S55 Observer monitoring Phase 8.8-8.9 (B1-B5 order management) — final verification batch with all post-review fixes applied and tsc/test confirmation (May 4, 12:34 AM)
S53 Execute Phase 8.8 + 8.9 (Seller Order Management + Buyer Order History) using subagent-driven-development — blocked by wrong environment (May 4, 12:34 AM)
187 12:39a 🟣 B1 Buyer Order List — useMyOrdersQuery + OrderCard + /orders page complete
188 " 🔵 B2 dispatch failed — rate limit hit; session paused at task 6 in_progress
189 1:55a 🔵 Primary session confirmed reading B2-B5 plan after second B2 rate-limit failure
190 " 🔵 B3 plan template has two code bugs that WILL need fixing during implementation
191 " 🔵 B5 plan template uses wrong RedisService API — getClient() pattern required
S56 Phase 8.8-8.9 order management — final verification pass (idempotent re-application of all 4 post-review fixes) + confirmation all tests/tsc clean + deferred issues S2/S3 explained to user (May 4, 1:56 AM)
S57 Phase 8.8-8.9 order management — post-review fix confirmation + deferred issues S2/S3 identified + primary session awaiting user decision on fast-follow vs fix-now (May 4, 2:12 AM)
S58 Observer monitoring Phase 8.8-8.9 flash-sale order management — S3 multi-status filter re-application and final TypeScript verification (May 4, 2:17 AM)
192 2:18a 🟣 Phase 8.8 + 8.9 Order Management – Staged for Commit
193 2:25a 🔴 Jest Globals Import Added to Order Module Spec Files
194 2:26a 🔵 Jest Scan Pattern Requires Spec Files Colocated in src/, Not test/
195 " 🟣 OrderStatsService – Redis-Cached Seller Stats with 4-Case Test Coverage
196 " ✅ ESLint Passes Clean on All Three New Order Spec Files
197 2:27a 🔵 TypeScript `jest.Mock` From `@jest/globals` Infers `mockResolvedValue` Arg as `never`
198 " 🔵 Backend tsconfig.json Includes Spec Files in TypeScript Compilation
199 " 🔵 lint-staged Runs Only ESLint on Commit – TypeScript Errors Not Caught by Pre-commit Hook
200 " 🔴 TypeScript Strict `catch` Error Coercion in OrderAutoCompleteService
201 " 🟣 Phase 8.8 + 8.9 Order Management Committed to Repository
202 " 🔴 String(err) Fix Re-Applied to order-auto-complete.service.ts Post-Commit
203 2:29a 🔵 flash-sale Project Uses `.agents/progress-log.md` for Cross-Session Continuity
204 " ✅ Phase 8.8+8.9 Entry Appended to .agents/progress-log.md
S59 Commit Phase 8.8+8.9 order management code to repository (May 4, 2:30 AM)
**Investigated**: - Working tree status: 34 modified/untracked files across backend order module and frontend order pages
    - Recent commit history to determine commit message style (conventional commits, Vietnamese mixed)
    - tsconfig.json: confirmed spec files ARE included in TypeScript compilation (include: ["src"], no exclusions)
    - Root package.json lint-staged config: only runs ESLint, NOT tsc — TypeScript errors not blocked at commit time
    - Existing payment spec files as reference pattern for @jest/globals imports and spec structure
    - .agents/progress-log.md: cross-session continuity mechanism, reverse-chronological phase entries

**Learned**: - Jest requires explicit `import { describe, it, expect, jest, beforeEach } from '@jest/globals'` in all spec files — global Jest globals are blocked by `@typescript-eslint/no-unsafe-call` ESLint rule
    - `jest.Mock` without type parameters causes `mockResolvedValue`/`mockResolvedValueOnce` argument type to infer as `never` under strict TypeScript — requires parameterized mock types or `as unknown` casts
    - TypeScript catch-block `err` is typed as `unknown` in strict mode — template literal `${err}` fails `restrict-template-expressions` ESLint rule; fix with `String(err)`
    - Backend `tsconfig.json` includes all `src/**` including spec files — `tsc --noEmit` must pass on spec files before committing
    - lint-staged only runs ESLint on commit, not tsc — TypeScript errors bypass the pre-commit hook silently
    - Jest scan pattern is `src/**/*.spec.ts` — spec files placed in `test/order/` would be silently ignored; must be colocated with source
    - `RedisService` only exposes `getClient()` — both production code and test mocks must use `redis.getClient().set/del` pattern
    - `@base-ui/react/button` has no `asChild` prop — use `<a className={buttonVariants()}>` for link-as-button styling
    - FE error handling must check `e.response?.status` not `e.code` — BE exception filter strips `code` field from error responses
    - `RequirePermissions('order:read')` is insufficient for seller-only endpoints — buyers also have that permission; explicit role check required
    - `deliveredAt` must be set INSIDE the `transition()` transaction to avoid a 2-write gap that prevents auto-complete cron from picking up DELIVERED orders

**Completed**: - Fixed missing `@jest/globals` imports in all 3 new order spec files: `order.repository.spec.ts`, `order-stats.service.spec.ts`, `order-auto-complete.service.spec.ts`
    - Fixed TypeScript strict-mode violation in `order-auto-complete.service.ts`: `${err}` → `${String(err)}`
    - Staged all 38 Phase 8.8+8.9 files (2087 insertions, 119 deletions)
    - Committed as `86e9d90 feat(phase8.8-8.9): seller order management + buyer order history & tracking`
    - Appended Phase 8.8+8.9 entry to `.agents/progress-log.md` with full architectural decisions, critical files, gotchas, and commit hash
    - Commit covers: seller dashboard orders (list/stats/confirm/ship), buyer orders flow (list 5 tabs/detail/cancel/confirm-delivered/TrackingDisplay), OrderAutoCompleteService (cron + Redis distributed lock), OrderStatsService (Redis-cached), `deliveredAt` migration

**Next Steps**: - Updating `.agents/task-v2.md` task tracker to mark Phase 8.8/8.9 tasks as complete (grep showed line 641 has an unchecked manual test item)
    - Session appeared to be wrapping up after the progress-log update — no further implementation work was queued


Access 1492k tokens of past work via get_observations([IDs]) or mem-search skill.
</claude-mem-context>