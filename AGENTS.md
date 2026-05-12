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

### 6. Khi giải thích concept
- Luôn nêu **WHY** trước HOW
- Dùng ví dụ thực tế (Shopee, Grab, Netflix...)
- Đề cập trade-offs (không có solution hoàn hảo)
- Liên hệ với câu hỏi phỏng vấn Senior khi phù hợp
- Framework: **Context → Options → Trade-offs → Decision → Regret**


<claude-mem-context>
# Memory Context

# [flash-sale] recent context, 2026-05-04 9:08pm GMT+7

Legend: 🎯session 🔴bugfix 🟣feature 🔄refactor ✅change 🔵discovery ⚖️decision 🚨security_alert 🔐security_note
Format: ID TIME TYPE TITLE
Fetch details: get_observations([IDs]) | Search: mem-search skill

Stats: 50 obs (16,134t read) | 250,830t work | 94% savings

### May 4, 2026
243 1:56p 🔵 Frontend Structure Revealed — Next.js App with Module Pattern, No Category Module Yet
244 " 🔵 Frontend apiClient Pattern and Module Barrel Structure Confirmed
245 " 🟣 Task 2 — Category Module Skeleton Started: Types, Service, Tree Hook Created
246 1:57p 🟣 Task 2 Complete — Category Module Skeleton with 3 Hooks and Barrel Export
247 " 🔵 UI Primitives (Sheet, Popover, Input) Not Found via find — Path Context Issue from /frontend Working Dir
248 " 🔵 Frontend UI Component Inventory — No Sheet Component, cn at /lib/utils.ts
249 " 🔵 Frontend Uses @base-ui/react Not @radix-ui — Major Architecture Difference for Component Building
250 1:58p 🔵 Base UI Component APIs Confirmed — data-open/data-closed Attributes, Positioner Pattern for Popover
251 " 🟣 Task 3 — CategoryTreeNode and CategorySidebarSkeleton Components Created
252 " 🟣 Task 3 Complete — CategorySidebar with Auto-Expand Path and Barrel Updated
253 " 🔵 Product Page Paths Confirmed — Public /products and Seller Dashboard Both Found
254 1:59p 🔵 Products Page Source Confirmed — Uses useProductsQuery with Infinite Scroll, No Sidebar Yet
255 " 🔵 useProductsQuery Only Accepts limit — Must Be Extended to Include categoryId in Params and Cache Key
257 " 🟣 productService.getAll() Extended with Optional categoryId Parameter
256 " 🔵 productService.getAll() Uses Manual URLSearchParams — Adding categoryId is a One-Line Extension
258 " 🟣 useProductsQuery Extended with Backward-Compatible categoryId — Overloaded Arg Signature
259 2:00p 🟣 CategoryBreadcrumb Component Created — Dual Mode (Browse/Filter) Navigation
261 " 🟣 Task 4 Complete — /products Page Redesigned with 2-Column Layout, URL Sync, and Mobile Drawer
260 " 🟣 CategoryBreadcrumb Added to Category Module Barrel Export
262 " 🟣 Tasks 4 and 5 Completed — Frontend Type-Check Passes with Zero Errors
263 2:01p 🔵 ROUTES Config Has No CATEGORIES Entry — /categories/[slug] Route Does Not Exist Yet
264 " 🟣 Task 6 — /categories/[slug] Landing Page Created with Breadcrumb, Sub-Category Grid, and Product List
S93 Kiểm tra quyền của SELLER trong permissions.ts - phát hiện thiếu quyền ORDER.UPDATE (May 4, 2:07 PM)
S94 Thêm quyền ORDER.UPDATE vào SELLER role trong permissions.ts - đã hoàn thành (May 4, 4:50 PM)
265 4:51p 🔴 SELLER role missing ORDER.UPDATE permission - now fixed
S95 Làm rõ sự khác biệt giữa hủy đơn và trả hàng/hoàn tiền trong Phase 8.10 refund flow (May 4, 4:51 PM)
S96 Xác nhận UI gap: không có button yêu cầu hoàn tiền sau khi nhận hàng - Phase 8.10 sẽ lấp lỗ hổng này (May 4, 5:03 PM)
S97 Audit code hiện tại so với Phase 8.10 plan - xác nhận toàn bộ refund flow chưa được implement (May 4, 5:09 PM)
266 5:13p 🔵 Refund module does not exist in either backend or frontend
267 " 🔵 Refund feature gap confirmed: no Prisma model, no migration, no frontend route
268 " 🔵 payment:refund permission exists but RefundRequest Prisma model and UI are absent
S98 Check git status trước khi commit - phân tích 45 files thay đổi và đề xuất tách thành 3 commits (May 4, 5:14 PM)
269 5:16p 🔵 Large uncommitted working tree includes partial Phase 8.11 category feature and product module refactor
270 " 🔵 Scratch test files reveal ListProductsDto categoryId validation was being debugged
S99 Commit 45 files of pending work vào 3 atomic commits trước khi bắt đầu Phase 8.10 refund (May 4, 5:16 PM)
271 5:17p ✅ Serena MCP and gitnexus tooling removed from project configuration
272 " ✅ Scratch debug files backend/test-pipe.js and backend/test-val.js removed or gitignored
273 " ✅ Tooling cleanup commit staged: gitnexus, Serena MCP, order specs, formatting fixes (19 files)
274 5:18p 🔵 list-products.dto.ts is a new untracked file, not a modification of an existing file
275 5:19p ✅ All 13 Phase 8.11 category frontend files unstaged - cleanup commit now isolated
276 " ✅ Tooling cleanup committed: gitnexus, Serena MCP, obsolete specs removed (commit 09b632c)
278 " 🟣 ListProductsDto supports category filter via closure table descendant lookup
277 " ✅ Phase 8.11 category browsing files staged for second commit (26 files, 923 insertions)
279 " 🔴 Pre-commit TypeScript fixes: unused Matches import removed and Transform decorator typed
280 5:20p 🟣 Phase 8.11 category browsing & filter shipped to master
281 " ✅ All 3 planned commits landed - working tree clean (commits 09b632c, aee3e49, 2013b07)
S100 Kiểm tra nhánh feature/phase-8-10-refund-flow - phát hiện Phase 8.10 đã được implement đầy đủ và sẵn sàng merge (May 4, 5:21 PM)
282 5:21p 🔵 feature/phase-8-10-refund-flow branch already exists in remote
283 " 🔵 Phase 8.10 refund flow fully implemented on feature branch with 3 commits ahead of master
284 5:22p 🔵 Phase 8.10 branch diverged from master at 4c3fe40 - needs rebase before merge
285 " 🟣 Phase 8.10 refund request workflow fully implemented in commit 4df18de (42 files, 2744 insertions)
286 " 🔵 Merge conflicts on feature/phase-8-10-refund-flow merge: 4 files conflict
S101 Merge feature/phase-8-10-refund-flow vào master và xác minh kết quả (May 4, 5:22 PM)
287 5:23p 🔵 Phase 8.10 progress-log reveals key architectural decisions and gotchas for refund implementation
288 " 🔵 permissions.ts auto-merge confirmed correct: both ORDER.UPDATE (master) and REFUND.MANAGE (feature) preserved
289 5:24p ✅ progress-log.md conflict resolved: Phase 8.11 commit hash updated, conflict markers removed
290 " ✅ progress-log.md merge conflict fully resolved - all conflict markers removed
S102 Merge feature/phase-8-10-refund-flow vào master — hoàn tất và xác minh (May 4, 5:26 PM)
291 9:02p 🔵 NestJS shutdown hooks disabled — port 8000 lingers after Ctrl+C
292 9:03p 🔵 tracing.ts SIGINT handler intercepts Ctrl+C but never calls process.exit()

Access 251k tokens of past work via get_observations([IDs]) or mem-search skill.
</claude-mem-context>

## Agent skills

### Issue tracker

Issues and PRDs live as markdown files under `.scratch/<feature-slug>/` in this repo. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical names (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) — recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` + `docs/adr/` at repo root. See `docs/agents/domain.md`.
