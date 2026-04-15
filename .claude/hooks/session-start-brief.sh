#!/usr/bin/env bash
cd "$CLAUDE_PROJECT_DIR" || exit 0
branch=$(git branch --show-current 2>/dev/null)
uncommitted=$(git status --porcelain 2>/dev/null | wc -l)

# task-v2.md dùng checkbox markers: [x]=done, [/]=đang làm, [ ]=chưa làm
# Dùng awk thay grep -c để tránh double-output khi không match (grep -c exit=1 trigger fallback)
done_count=$(awk '/^- \[x\]/{c++} END{print c+0}' .agents/task-v2.md 2>/dev/null)
todo_count=$(awk '/^- \[ \]/{c++} END{print c+0}' .agents/task-v2.md 2>/dev/null)
wip_count=$(awk '/^- \[\/\]/{c++} END{print c+0}' .agents/task-v2.md 2>/dev/null)
in_progress_phase=$(grep -B2 "^- \[/\]" .agents/task-v2.md 2>/dev/null | grep -m1 "^## Phase" | head -c 80)

cat <<EOF
═══ Flash Sale Session ═══
Branch       : $branch
Uncommitted  : $uncommitted files
Tasks done   : $done_count   in-progress: $wip_count   todo: $todo_count
WIP phase    : ${in_progress_phase:-"(none)"}
═════════════════════════
EOF
exit 0
