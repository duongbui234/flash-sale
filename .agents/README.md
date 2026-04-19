# `.agents/` — AI Agent State & Workflows

Thư mục này chứa **state và workflow cho AI agents** (Claude Code, Cursor, Antigravity). Không phải tài liệu cho người đọc.

## Nội dung

| Path | Mục đích |
|---|---|
| `task-v2.md` | Checklist tiến độ theo phase — AI đọc đầu session qua hook `.claude/hooks/session-start-brief.sh` |
| `implementation-v2.md` | Index hướng dẫn implementation |
| `implementation/impl_phaseN.md` | Hướng dẫn chi tiết per-phase (phase 1 → 19) |
| `skills/` | Custom AI skills (senior-mentor, prisma-architect, nestjs-security, api-design-principles, brainstorming) |
| `workflows/setup-local.md` | Workflow Docker setup cho dev local |
| `prompts.md` | Prompt templates "thần thánh" dùng khi pair-program với AI |

## Tài liệu cho người đọc (không ở đây)

- **Kiến trúc hệ thống**: [`docs/architecture/architecture.md`](../docs/architecture/architecture.md)
- **Review notes phase 0-5**: [`docs/architecture/review-notes-phase-0-5.md`](../docs/architecture/review-notes-phase-0-5.md)
- **Knowledge docs** (auth, database, Next.js, glossary, interview prep, phase 1 notes): [`docs/knowledge/`](../docs/knowledge/)
- **Spec & plan của superpowers workflow**: [`docs/superpowers/`](../docs/superpowers/)

## Cách dùng

Mở session với Claude Code / Cursor và gõ:

> *"Áp dụng skill **`senior-mentor`**, đọc **`.agents/task-v2.md`** và tiếp tục phase đang làm."*

Xem thêm prompt templates tại [`prompts.md`](./prompts.md).
