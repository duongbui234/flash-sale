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

# [flash-sale] recent context, 2026-05-03 2:35am GMT+7

Legend: 🎯session 🔴bugfix 🟣feature 🔄refactor ✅change 🔵discovery ⚖️decision 🚨security_alert 🔐security_note
Format: ID TIME TYPE TITLE
Fetch details: get_observations([IDs]) | Search: mem-search skill

Stats: 50 obs (21,569t read) | 1,128,338t work | 98% savings

### May 2, 2026
120 12:38p 🔵 Frontend API client uses dual axios instances — apiClient with interceptors and rawClient for token refresh
121 " 🔵 Cart API confirmed working — GET /api/v1/cart returns empty active cart with full security headers
122 " 🔵 Frontend implements JWT refresh with queue-based retry and lazy store import to avoid circular dependency
123 " 🔵 Product service uses cursor-based pagination with shared ResponseDto and CursorPaginatedData types
124 " 🔵 Cart service implements optimistic concurrency control via expectedVersion on item updates
125 12:39p 🔄 cart.service.ts refactored with unwrap&lt;T&gt; helper to correctly handle interceptor response unwrapping
126 " 🔵 Checkout service sends Idempotency-Key header and returns grouped order structure with per-shop breakdown
127 12:40p 🔄 payment.service.ts refactored with unwrap() helper; order and payment service architecture documented
128 " 🔄 unwrap() pattern applied to all service files — order.service.ts refactored and TypeScript clean
129 12:48p 🔵 Backend order management API fully implemented for seller workflow
130 " 🔵 Seller dashboard orders page is a stub placeholder — not yet implemented
S28 Review phases 3–7 in task-v2.md to identify incomplete or missed work items in the flash-sale project (May 2, 12:49 PM)
131 12:51p 🔵 Flash-sale task-v2.md Phase Status Review (Phases 3–7)
132 " 🔵 Flash-sale Project: Remaining Incomplete Work in Phases 3–7
S29 User requested "thêm task cho phase 8.8 vào" — add Phase 8.8 Seller Order Management tasks to task-v2.md (May 2, 12:52 PM)
133 12:53p 🔵 Order Controller Missing Seller View Endpoint; Dashboard Orders Page is Stub
134 12:58p 🔵 Project task tracker task-v2.md is 1023 lines with ADR index documenting 18 architectural decisions
135 " 🔵 Phase 8 task structure in task-v2.md — phases 8.6 and 8.7 status, Phase 8.8 insertion point found
136 " ✅ Phase 8.8 Seller Order Management Dashboard added to task-v2.md
S30 Phase 3-8 audit of task-v2.md tick accuracy + gap analysis, then write Phase 8.8 Seller Order Management implementation plan (May 2, 12:59 PM)
137 1:00p ⚖️ User prefers UI-first development workflow over backend-first
138 " ✅ UI-first workflow preference saved to project memory
S31 User expressed UI-first development philosophy preference; Claude delivered full Phase 3-8 audit showing stale ticks and real gaps (May 2, 1:00 PM)
S34 User chose option 2 (keep task-v2.md + create screen-first plan markdown); prior turn also included deep discussion on senior engineering thinking patterns (vertical slice, contract-first, risk-driven, domain-first) (May 2, 1:06 PM)
S32 User expressed UI-first development philosophy; primary session saved it to project memory and updated MEMORY.md index (May 2, 1:06 PM)
S33 User feedback on UI-first vs BE-first planning; session explained the root cause, saved memory, and proposed 3 options for Phase 8.8 plan organization (May 2, 1:06 PM)
139 1:06p 🔵 Root cause of feature incompleteness: DDD backend built without matching UI to close each loop
S35 User diagnosed root cause: DDD domain-first backend without matching UI leaves business flows unfinished (e.g., buyer pays but seller has no UI to process the order); discussion on senior engineering thinking modes and vertical slice approach (May 2, 1:07 PM)
S36 User diagnosed "Code-complete ≠ Feature-complete" antipattern: Phase 7 marked DONE but 5/6 steps of buyer-to-seller order lifecycle have no UI — business value is only 16% (May 2, 1:18 PM)
140 1:22p 🔵 Audit of UI consumers for backend features across Phases 0-8
141 " ✅ Task tracking status definition v3 — distinguish code-complete from feature-complete
S37 Audit all phases 0-8 to identify "code-complete" vs "feature-complete" features using Status v3 system (BE-only vs DONE), and refactor Phase 8.8 from horizontal architecture-first to vertical-slice user-journey organization (May 2, 1:23 PM)
142 11:42p 🔵 TypeScript Error TS2882 for CSS Side-Effect Import
143 " 🔵 Flash-Sale Monorepo Project Architecture and Current State
144 " 🔵 TypeScript TS2882 CSS Import Error Investigation — File Locations Confirmed
145 11:43p 🔵 Root Cause of TS2882: TypeScript 5.9.3 Activates noUncheckedSideEffectImports Under strict Mode
146 " 🔵 Flash-Sale Frontend Phase 8.7 — Significant Uncommitted Work in Progress
148 " 🔵 New Debug Issue: PATCH /api/v1/cart/items/:id Returns 500 After >30s — Timeout Investigation Needed
147 11:44p 🔵 TypeScript 5.9 Breaking Change: noUncheckedSideEffectImports Default Changed to true
### May 3, 2026
149 12:19a 🔵 NestJS Backend Has No Global Request Timeout — Cart PATCH 500 Source Narrowed to Prisma Transaction
150 12:21a 🔵 TanStack React Query — user asked for explanation of cart hooks
151 12:43a 🔵 flash-sale project phase status: v3 tracking system, Phases 0–8.6 done
152 " 🔵 senior-mentor skill: strict rules preventing AI from generating code without explicit command
153 12:44a 🔵 Cart frontend: TanStack React Query architecture with optimistic updates and version-conflict handling
154 1:26a 🔵 PATCH /cart/items/:id fires inside mutationFn — after onMutate optimistic update completes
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

Access 1128k tokens of past work via get_observations([IDs]) or mem-search skill.
</claude-mem-context>