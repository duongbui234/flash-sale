# Matt Pocock Skills — Hướng dẫn dùng

Bộ skill engineering từ [mattpocock/skills](https://github.com/mattpocock/skills), đã được setup cho repo này.

## Setup đã có

Setup chạy 1 lần qua `/setup-matt-pocock-skills`, đã tạo:

- `AGENTS.md` → section `## Agent skills` (cuối file)
- `docs/agents/issue-tracker.md` → issues lưu ở `.scratch/<feature>/` (local markdown, không phải GitHub Issues)
- `docs/agents/triage-labels.md` → 5 canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`
- `docs/agents/domain.md` → single-context layout (1 `CONTEXT.md` + `docs/adr/` ở root)

**Không xen kẽ với `superpowers` skills.** Hai bộ độc lập, mỗi bộ có flow riêng. Chọn 1, không trộn.

---

## Quick lookup — bạn nói gì → gọi skill nào

| Khi bạn nói... | Dùng |
|---|---|
| "Viết PRD từ idea này" / "Spec hoá ý tưởng" | `/to-prd` |
| "Grill tôi xem plan có lỗ hổng" / "Phỏng vấn tôi về design" | `/grill-me` |
| "Plan này ổn chưa" / "Plan có conflict với domain không" | `/grill-with-docs` |
| "Chia plan thành ticket" / "Bẻ PRD ra issues" | `/to-issues` |
| "Pickup ticket nào tiếp theo" / "Triage backlog" | `/triage` |
| "Build feature Y" / "Code TDD" (⚠️ disable jest) | `/tdd` |
| "Bug Z khó debug" / "Performance regression ở đâu" | `/diagnose` |
| "Thử UI vài kiểu" / "Test data model trước khi commit" | `/prototype` |
| "Refactor backend" / "Code có deepening opportunity gì" | `/improve-codebase-architecture` |
| "Code này làm gì" / "Cho góc nhìn rộng hơn" | `/zoom-out` |
| "Session sắp hết, lưu state cho agent khác" | `/handoff` |
| "Bớt nói nhiều" / "Trả lời ngắn lại" | `/caveman` |
| "Tạo skill mới cho repo" | `/write-a-skill` |
| "Đổi issue tracker / reset config" | `/setup-matt-pocock-skills` |

---

## Danh sách skill

| Skill | Mục đích | Output |
|---|---|---|
| `to-prd` | Biến cuộc trò chuyện thành PRD chính thức | `.scratch/<feature>/PRD.md` |
| `to-issues` | Bẻ PRD thành vertical-slice issues độc lập | `.scratch/<feature>/issues/NN-*.md` |
| `grill-me` | Phỏng vấn relentlessly cho đến khi mọi nhánh decision được resolve | Shared understanding (không file) |
| `grill-with-docs` | Challenge plan với domain hiện tại, viết glossary + ADR khi chốt | `CONTEXT.md`, `docs/adr/NNNN-*.md` |
| `tdd` | Red → green → refactor loop | Code + test |
| `diagnose` | Loop reproduce → minimise → hypothesise → instrument → fix | Bug fix + regression test |
| `prototype` | Build throwaway prototype để thử nghiệm trước khi commit design | Prototype code (xoá sau) |
| `triage` | Pipeline state machine cho issues incoming | Update `Status:` line trong issue files |
| `improve-codebase-architecture` | Tìm deepening opportunities dựa trên `CONTEXT.md` + ADRs | Refactor proposal |
| `handoff` | Compact conversation thành handoff doc cho agent khác | Handoff markdown |
| `zoom-out` | Yêu cầu agent bước ra ngoài, cho góc nhìn rộng hơn | Higher-level explanation |
| `caveman` | Cắt ~75% token bằng cách bỏ filler/articles | Output ngắn gọn |
| `write-a-skill` | Tạo skill mới với progressive disclosure đúng chuẩn | `.agents/skills/<name>/SKILL.md` |
| `setup-matt-pocock-skills` | Setup ban đầu (đã chạy rồi, không cần chạy lại) | `docs/agents/*.md` |

---

## Workflow điển hình: tính năng mới từ A → Z

```
[grill-me]  →  to-prd  →  grill-with-docs  →  to-issues  →  tdd
 optional      PRD.md     CONTEXT.md+ADRs     issues/*.md   code
```

**Không có bước "writing plan" riêng** — trong bộ này, issues = plan. Đọc tuần tự `01 → 02 → 03` chính là thứ tự thực thi.

### Ví dụ cụ thể: Phase 5.6 CQRS Read Model

1. **Brainstorm (skip nếu outline rõ rồi):**
   ```
   /grill-me Phase 5.6 CQRS read model
   ```

2. **Viết PRD từ outline có sẵn:**
   ```
   /to-prd Phase 5.6 CQRS, seed từ task-v2.md:301-316
   ```
   → tạo `.scratch/phase-5-6-cqrs-read-model/PRD.md`

3. **Stress-test PRD với domain hiện tại:**
   ```
   /grill-with-docs đọc .scratch/phase-5-6-cqrs-read-model/PRD.md
   ```
   → append vào `CONTEXT.md`, tạo `docs/adr/0001-cqrs-read-model-strategy.md`

4. **Bẻ thành issues:**
   ```
   /to-issues .scratch/phase-5-6-cqrs-read-model/PRD.md
   ```
   → tạo `.scratch/phase-5-6-cqrs-read-model/issues/01-*.md` ... `07-*.md`

5. **Code từng issue:**
   ```
   /tdd .scratch/phase-5-6-cqrs-read-model/issues/01-product-detail-view-model.md
   ```

---

## Workflow phụ

**Bug nặng:**
```
/diagnose order refund trừ đúp inventory
```
Loop reproduce → hypothesis → instrument → fix. Đọc `CONTEXT.md` + ADRs trước để tránh fix mâu thuẫn decision cũ.

**Thử design state machine / data model:**
```
/prototype Order status transitions (PENDING → PAID → SHIPPED → COMPLETED)
```
Build terminal app chạy được, không phải toy code. Xoá sau khi chốt.

**Refactor tìm opportunity:**
```
/improve-codebase-architecture backend/src/modules/order
```
Đọc `CONTEXT.md` + ADRs, đề xuất deepening (gom concept, tách responsibility, làm testable).

**Bí lúc đọc code:**
```
/zoom-out
```
Agent bước ra, giải thích big picture trước khi đi sâu.

**Bàn giao session cho agent khác:**
```
/handoff
```
Compact toàn bộ context hiện tại thành 1 file để agent mới đọc tiếp.

---

## Quy ước file (theo `docs/agents/*.md`)

### Cấu trúc 1 feature

```
.scratch/<feature-slug>/
├── PRD.md                          # to-prd tạo
└── issues/
    ├── 01-<slug>.md                # to-issues tạo
    ├── 02-<slug>.md
    └── ...
```

Mỗi issue có heading `## Status:` với 1 trong 5 giá trị:
- `needs-triage` — chưa đánh giá
- `needs-info` — đang chờ reporter
- `ready-for-agent` — đủ context cho AFK agent pickup
- `ready-for-human` — cần người làm
- `wontfix` — không làm

### Domain docs (lazy-create)

`CONTEXT.md` và `docs/adr/` **không tạo upfront**. `grill-with-docs` tự tạo khi lần đầu có concept hoặc decision được chốt. Skill khác (`tdd`, `diagnose`, `improve-codebase-architecture`) đọc nếu có, **proceed silently** nếu chưa có.

---

## Gotchas cho repo này

- **Không viết jest spec** — `tdd` mặc định sinh `.spec.ts`. Override khi gọi: `/tdd <issue> — verify bằng tsc + smoke test thay vì jest`. Xem [feedback memory](../../.claude/projects/-Users-ddevtk-code-flash-sale/memory/feedback_no_jest.md).
- **Không Co-Authored-By footer** — nếu skill nào tự append vào commit message, xoá đi.
- **Money/Decimal rule** — bất kỳ hypothesis hoặc test nào động đến tiền phải dùng `Decimal`, không float. ADR đầu tiên nên ghi điều này.
- **Soft FK cross-schema** phải verify kiểu primary key nguồn — sai kiểu fail âm thầm. Áp dụng khi `grill-with-docs` chốt model mới.

---

## Khi nào KHÔNG dùng bộ này

- Task < 30 phút, fix trivial → code thẳng, đừng tạo PRD
- Outline trong `task-v2.md` đã đủ chi tiết, không cần PRD chuẩn → skip `to-prd`, đi thẳng `to-issues`
- Bạn đang theo phase plan trong `docs/superpowers/plans/` rồi → giữ nguyên, không chuyển hệ giữa chừng

Re-run `setup-matt-pocock-skills` chỉ khi muốn đổi issue tracker (vd chuyển sang GitHub Issues) hoặc reset config.
