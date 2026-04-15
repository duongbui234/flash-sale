---
description: Show phase progress từ .agents/task-v2.md
allowed-tools: Read, Grep, Bash
---

1. Read `.agents/task-v2.md`.
2. Grep markers theo format thực tế: `[x]` done, `[/]` in-progress, `[ ]` todo, `[DONE]` / `[WIP]` ở phase heading.
3. List `.agents/implementation/impl_phase*.md` sort theo ngày modify (mới nhất trước) — dùng `ls -lt .agents/implementation/`.
4. Tóm tắt: số task done/wip/todo; phase nào có `[/]` (đang làm); phase tiếp theo dự kiến (phase gần nhất có toàn `[ ]`).
