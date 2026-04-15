# Claude Code Workspace Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `.claude/` workspace configuration + tạo `CLAUDE.md` reference file để Claude Code tự load project instructions, đồng bộ giữa máy Ubuntu (nhà) và Windows (công ty).

**Architecture:**
- `CLAUDE.md` ở root là **thin reference** (5 dòng) trỏ tới `AGENTS.md` (single source of truth).
- `.claude/settings.json` restructure: grouped permissions + 2 hooks + deny list.
- `.claude/commands/` 7 slash commands + `.claude/hooks/` 2 shell scripts.
- Advanced features (subagents, MCP, custom skills) document blueprint trong spec, **không scaffold**.

**Tech Stack:** Bash shell scripts (cross-platform via Git Bash trên Windows), Node inline JSON parsing (tránh jq dependency), YAML frontmatter Markdown cho commands.

**Related spec:** [2026-04-16-claude-workspace-redesign-design.md](../specs/2026-04-16-claude-workspace-redesign-design.md)

---

## File Structure

### Files sẽ tạo

| Path | Purpose | Size ước tính |
|------|---------|---|
| `CLAUDE.md` | Thin pointer → AGENTS.md | ~10 dòng |
| `.claude/commands/migrate.md` | `/migrate` slash command | ~10 dòng |
| `.claude/commands/seed.md` | `/seed` slash command | ~10 dòng |
| `.claude/commands/db-reset.md` | `/db-reset` slash command | ~15 dòng |
| `.claude/commands/start-dev.md` | `/start-dev` slash command | ~10 dòng |
| `.claude/commands/phase-status.md` | `/phase-status` slash command | ~10 dòng |
| `.claude/commands/code-review-guard.md` | `/code-review-guard` slash command | ~20 dòng |
| `.claude/commands/explain-why.md` | `/explain-why` slash command | ~15 dòng |
| `.claude/hooks/post-edit-format.sh` | PostToolUse hook auto-format | ~25 dòng |
| `.claude/hooks/session-start-brief.sh` | SessionStart banner hook | ~20 dòng |

### Files sẽ sửa

| Path | Thay đổi |
|------|---------|
| `.claude/settings.json` | Rewrite: grouped permissions + hooks config + deny list |
| `.claude/settings.local.json` | Thêm prisma migrate reset permission |
| `.gitignore` | Thêm rule ignore runtime data `.claude/` |

### Files giữ nguyên
- `AGENTS.md`, `.agents/**` (Antigravity convention)
- `.claude/projects/`, `.claude/worktrees/` (runtime, sẽ được gitignore)

---

## Task 1: Foundation — `CLAUDE.md` + `.gitignore`

**Files:**
- Create: `CLAUDE.md`
- Modify: `.gitignore`

- [ ] **Step 1.1: Tạo `CLAUDE.md` thin reference file**

Ghi file `CLAUDE.md` tại root project với content:

```markdown
# Claude Code Instructions

> **Full agent instructions live in [AGENTS.md](./AGENTS.md) (Antigravity convention).**
> Read that file first — every rule, coding convention, and architecture policy is there.

This file exists so Claude Code finds project instructions on systems that don't support
symlinks (e.g. Windows without Developer Mode). Keep it as a pointer; do not duplicate content.
```

- [ ] **Step 1.2: Verify `CLAUDE.md` không phải symlink**

Run: `ls -la CLAUDE.md`
Expected: dòng đầu bắt đầu bằng `-rw-` (file thật), KHÔNG phải `lrwx` (symlink).

- [ ] **Step 1.3: Append gitignore block cho `.claude/` runtime**

Đọc `.gitignore` hiện tại bằng Read tool. Append block sau vào cuối file:

```
# Claude Code runtime (local-only)
.claude/scheduled_tasks.lock
.claude/projects/
.claude/worktrees/
.claude/settings.local.json
.claude/logs/
.claude/*.log
```

- [ ] **Step 1.4: Verify gitignore hoạt động**

Run: `git check-ignore -v .claude/scheduled_tasks.lock`
Expected: output cho biết file bị ignore bởi rule mới (VD: `.gitignore:180:.claude/scheduled_tasks.lock`).

Run: `git check-ignore -v .claude/settings.local.json`
Expected: ignored.

Run: `git check-ignore .claude/settings.json || echo "NOT IGNORED (correct)"`
Expected: `NOT IGNORED (correct)` — settings.json phải được tracked.

- [ ] **Step 1.5: Untrack file auto-memory đã lỡ bị add trước đó**

Check current tracking:
```bash
git ls-files .claude/projects/
```

Nếu thấy file nào trong `.claude/projects/` (ví dụ `MEMORY.md`, `feedback_*.md`) → đây là auto-memory của Claude Code bị accidentally commit. Untrack:

```bash
git rm --cached -r .claude/projects/
```

Expected: output list các file bị untrack (file vẫn còn trên disk, chỉ không còn trong git index).

Verify:
```bash
git ls-files .claude/projects/ | wc -l
```
Expected: `0`.

---

## Task 2: Restructure `.claude/settings.json`

**Files:**
- Modify: `.claude/settings.json`

- [ ] **Step 2.1: Backup settings hiện tại**

Đọc `.claude/settings.json` để biết nội dung hiện tại (bằng Read tool) — lưu cache để có thể rollback thủ công nếu cần. KHÔNG cần tạo file backup.

- [ ] **Step 2.2: Write lại `.claude/settings.json` với layout mới**

Overwrite `.claude/settings.json` bằng content:

```json
{
  "enabledPlugins": {
    "superpowers@claude-plugins-official": true,
    "frontend-design@claude-plugins-official": true
  },
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit",
        "hooks": [
          { "type": "command", "command": ".claude/hooks/post-edit-format.sh" }
        ]
      }
    ],
    "SessionStart": [
      {
        "matcher": "startup|resume",
        "hooks": [
          { "type": "command", "command": ".claude/hooks/session-start-brief.sh" }
        ]
      }
    ]
  },
  "permissions": {
    "allow": [
      "Read(//home/ddevtk/code/**)",

      "Bash(git log:*)",
      "Bash(git status:*)",
      "Bash(git diff:*)",
      "Bash(git show:*)",
      "Bash(git branch:*)",
      "Bash(git add:*)",
      "Bash(git rm:*)",
      "Bash(git commit -m *:*)",

      "Bash(npm list:*)",
      "Bash(npm install:*)",
      "Bash(npm run:*)",
      "Bash(npx tsc:*)",
      "Bash(npx eslint:*)",
      "Bash(npx prettier:*)",

      "Bash(npx prisma validate:*)",
      "Bash(npx prisma format:*)",
      "Bash(npx prisma generate:*)",
      "Bash(npx prisma migrate status:*)",
      "Bash(npx prisma migrate dev --create-only:*)",

      "Bash(docker ps:*)",
      "Bash(docker logs:*)",
      "Bash(docker exec flashsale_postgres psql:*)",

      "Bash(grep:*)",
      "Bash(find:*)",
      "Bash(wc:*)",
      "Bash(ls:*)"
    ],
    "deny": [
      "Bash(rm -rf *)",
      "Bash(git push --force*)",
      "Bash(git reset --hard*)",
      "Bash(docker volume rm*)",
      "Bash(docker rm flashsale_postgres*)"
    ]
  }
}
```

**Lưu ý:** Trên Windows, thay đường dẫn `Read(//home/ddevtk/code/**)` bằng path tương đương (VD: `Read(//C:/Users/<user>/code/**)`). Làm việc này bằng cách chỉnh manually trên máy Windows HOẶC dùng path tương đối trong Claude Code config (phiên bản Claude Code hỗ trợ path tương đối — nếu không, để mỗi máy override qua `settings.local.json`).

- [ ] **Step 2.3: Validate JSON**

Run: `node -e "JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8')); console.log('OK')"`
Expected: `OK`

---

## Task 3: Update `.claude/settings.local.json`

**Files:**
- Modify: `.claude/settings.local.json`

- [ ] **Step 3.1: Thêm prisma reset permission**

Overwrite `.claude/settings.local.json`:

```json
{
  "permissions": {
    "allow": [
      "Bash(wc -l /home/ddevtk/code/flash-sale/.agents/implementation/*.md)",
      "Bash(PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=yes npx prisma migrate reset --force)"
    ]
  }
}
```

- [ ] **Step 3.2: Validate JSON**

Run: `node -e "JSON.parse(require('fs').readFileSync('.claude/settings.local.json','utf8')); console.log('OK')"`
Expected: `OK`

---

## Task 4: Create `.claude/commands/` (7 slash commands)

**Files:**
- Create: `.claude/commands/migrate.md`
- Create: `.claude/commands/seed.md`
- Create: `.claude/commands/db-reset.md`
- Create: `.claude/commands/start-dev.md`
- Create: `.claude/commands/phase-status.md`
- Create: `.claude/commands/code-review-guard.md`
- Create: `.claude/commands/explain-why.md`

- [ ] **Step 4.1: Tạo thư mục `.claude/commands/`**

Run: `mkdir -p .claude/commands`

- [ ] **Step 4.2: Write `.claude/commands/migrate.md`**

```markdown
---
description: Prisma migrate dev --create-only (sinh file migration, không apply)
argument-hint: <migration_name>
allowed-tools: Bash, Read
---

Mục tiêu: sinh migration mới từ schema drift hiện tại, KHÔNG tự apply.

Bước 1: Chạy `cd backend && npx prisma migrate dev --name $ARGUMENTS --create-only`
Bước 2: Đọc file migration.sql vừa tạo (tìm trong `backend/prisma/migrations/<timestamp>_$ARGUMENTS/`).
Bước 3: Review SQL với user, giải thích từng statement.
Bước 4: DỪNG, chờ user confirm trước khi apply (KHÔNG tự chạy `migrate dev` không flag).
```

- [ ] **Step 4.3: Write `.claude/commands/seed.md`**

```markdown
---
description: Chạy seed script (seed.ts) — full seed ~8 phút
allowed-tools: Bash
---

Chạy `cd backend && node --import tsx prisma/seed.ts` ở background (full seed mất ~8 phút, 50k users / 150k orders / 400k order items).
Report task_id. Kiểm tra count bằng `docker exec flashsale_postgres psql -U root -d flashsale -c "SELECT COUNT(*) FROM users;"` sau khi task complete.

NOTE: seed.ts hiện không support flag `--minimal`. Nếu muốn subset data, cần sửa seed.ts hoặc chạy cleanup rồi seed từng module.
```

- [ ] **Step 4.4: Write `.claude/commands/db-reset.md`**

```markdown
---
description: Reset DB + re-seed (DESTRUCTIVE — yêu cầu xác nhận)
allowed-tools: Bash
---

CẢNH BÁO: Lệnh này XÓA TOÀN BỘ DATA trong DB `flashsale` (local).
Yêu cầu user gõ 'xác nhận reset' trong chat trước khi tiếp tục.

Sau khi user xác nhận:
1. `cd backend && PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=yes npx prisma migrate reset --force`
2. Nếu seed KHÔNG auto-run (check output), chạy thủ công: `node --import tsx prisma/seed.ts` (background).
3. Verify: `docker exec flashsale_postgres psql -U root -d flashsale -c "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM shops) AS shops;"`.
```

- [ ] **Step 4.5: Write `.claude/commands/start-dev.md`**

```markdown
---
description: Start backend + frontend dev servers
allowed-tools: Bash
---

1. Kiểm tra `docker ps` — cần up 3 service: `flashsale_postgres`, `flashsale_redis`, `flashsale_rabbitmq` (theo docker-compose.yml). Nếu thiếu: `docker-compose up -d`.
2. Start backend background: `cd backend && npm run start:dev` (run_in_background=true).
3. Start frontend background: `cd frontend && npm run dev` (run_in_background=true).
4. Báo URLs: backend http://localhost:3001, frontend http://localhost:3000.
```

- [ ] **Step 4.6: Write `.claude/commands/phase-status.md`**

```markdown
---
description: Show phase progress từ .agents/task-v2.md
allowed-tools: Read, Grep, Bash
---

1. Read `.agents/task-v2.md`.
2. Grep markers theo format thực tế: `[x]` done, `[/]` in-progress, `[ ]` todo, `[DONE]` / `[WIP]` ở phase heading.
3. List `.agents/implementation/impl_phase*.md` sort theo ngày modify (mới nhất trước) — dùng `ls -lt .agents/implementation/`.
4. Tóm tắt: số task done/wip/todo; phase nào có `[/]` (đang làm); phase tiếp theo dự kiến (phase gần nhất có toàn `[ ]`).
```

- [ ] **Step 4.7: Write `.claude/commands/code-review-guard.md`**

```markdown
---
description: Review diff theo 5 AGENTS.md rules
argument-hint: [base-ref, default HEAD~1]
allowed-tools: Bash, Read, Grep
---

Review diff giữa $ARGUMENTS (default `HEAD~1`) và working tree theo 5 rule trong AGENTS.md:

1. **SOLID**: Class có >1 responsibility? Injection qua constructor, không `new()`?
2. **Money policy**: Field tiền dùng `Float/Number` thay vì `Decimal/Integer cents`?
3. **Logging**: Có `console.log` (phải dùng `this.logger.log()`)? Có log `password/token/email raw`?
4. **PII leak**: `Email/phone/CMND` log raw → phải mask.
5. **Error handling**: `throw new Error(...)` generic → phải dùng custom exception class.

Chạy `git diff ${ARGUMENTS:-HEAD~1}` rồi phân tích. Output:
- PASS/FAIL cho từng rule
- File:line của mỗi vi phạm
- Gợi ý fix (KHÔNG tự fix, chỉ report)
```

- [ ] **Step 4.8: Write `.claude/commands/explain-why.md`**

```markdown
---
description: Giải thích concept theo framework Context → Options → Trade-offs → Decision → Regret
argument-hint: <concept>
allowed-tools: Read, WebFetch
---

Giải thích `$ARGUMENTS` theo framework từ AGENTS.md section 6:

1. **Context**: Bối cảnh thực tế (scenario Shopee/Grab/Netflix/VNG nếu phù hợp).
2. **Options**: 2-3 cách giải quyết khác nhau.
3. **Trade-offs**: Pro/con mỗi option (performance, complexity, consistency).
4. **Decision**: Lựa chọn phổ biến trong industry + lý do.
5. **Regret**: Những tình huống lựa chọn đó KHÔNG phù hợp.

Liên hệ câu hỏi phỏng vấn Senior Backend nếu concept này hay được hỏi.
```

- [ ] **Step 4.9: Verify 7 files tồn tại**

Run: `ls .claude/commands/ | wc -l`
Expected: `7`

Run: `ls .claude/commands/`
Expected output chứa: `code-review-guard.md  db-reset.md  explain-why.md  migrate.md  phase-status.md  seed.md  start-dev.md`

---

## Task 5: Create `.claude/hooks/` (2 hook scripts)

**Files:**
- Create: `.claude/hooks/post-edit-format.sh`
- Create: `.claude/hooks/session-start-brief.sh`

- [ ] **Step 5.1: Tạo thư mục `.claude/hooks/`**

Run: `mkdir -p .claude/hooks`

- [ ] **Step 5.2: Write `.claude/hooks/post-edit-format.sh`**

```bash
#!/usr/bin/env bash
# Auto-format files edited by Claude Code
# Uses Node (not jq) to parse hook payload → cross-platform, no extra deps
set -e

file_path=$(node -e '
  let d = "";
  process.stdin.on("data", c => d += c);
  process.stdin.on("end", () => {
    try { console.log(JSON.parse(d).tool_input?.file_path || ""); }
    catch { console.log(""); }
  });
')

[[ -z "$file_path" ]] && exit 0
cd "$CLAUDE_PROJECT_DIR" 2>/dev/null || exit 0

case "$file_path" in
  *.ts|*.tsx|*.js|*.jsx|*.json|*.yml|*.yaml)
    npx prettier --write "$file_path" --log-level=silent 2>/dev/null || true ;;
  *.prisma)
    (cd backend && npx prisma format 2>/dev/null) || true ;;
esac
exit 0
```

- [ ] **Step 5.3: Write `.claude/hooks/session-start-brief.sh`**

```bash
#!/usr/bin/env bash
cd "$CLAUDE_PROJECT_DIR" || exit 0
branch=$(git branch --show-current 2>/dev/null)
uncommitted=$(git status --porcelain 2>/dev/null | wc -l)

# task-v2.md dùng checkbox markers: [x]=done, [/]=đang làm, [ ]=chưa làm
in_progress_phase=$(grep -B2 "^- \[/\]" .agents/task-v2.md 2>/dev/null | grep -m1 "^## Phase" | head -c 80)
done_count=$(grep -c "^- \[x\]" .agents/task-v2.md 2>/dev/null || echo "?")
todo_count=$(grep -c "^- \[ \]" .agents/task-v2.md 2>/dev/null || echo "?")
wip_count=$(grep -c "^- \[/\]" .agents/task-v2.md 2>/dev/null || echo "?")

cat <<EOF
═══ Flash Sale Session ═══
Branch       : $branch
Uncommitted  : $uncommitted files
Tasks done   : $done_count   in-progress: $wip_count   todo: $todo_count
WIP phase    : ${in_progress_phase:-"(none)"}
═════════════════════════
EOF
exit 0
```

- [ ] **Step 5.4: `chmod +x` cho cả 2 scripts**

Run: `chmod +x .claude/hooks/post-edit-format.sh .claude/hooks/session-start-brief.sh`

Verify: `ls -l .claude/hooks/`
Expected: cả 2 file có `-rwxr-xr-x` hoặc tương tự (bit x bật).

- [ ] **Step 5.5: Smoke test hook `session-start-brief.sh`**

Run từ project root:
```bash
CLAUDE_PROJECT_DIR="$(pwd)" .claude/hooks/session-start-brief.sh
```

Expected output:
```
═══ Flash Sale Session ═══
Branch       : master
Uncommitted  : N files
Tasks done   : <some number>   in-progress: <some number>   todo: <some number>
WIP phase    : (none hoặc tên phase)
═════════════════════════
```

Nếu output rỗng hoặc có lỗi → debug trước khi tiếp tục.

- [ ] **Step 5.6: Smoke test hook `post-edit-format.sh` với dummy payload**

Run từ project root:
```bash
echo '{"tool_input":{"file_path":"backend/prisma/schema.prisma"}}' | \
  CLAUDE_PROJECT_DIR="$(pwd)" .claude/hooks/post-edit-format.sh
```

Expected: exit code 0, không có output (prisma format chạy silent). Nếu Prettier/prisma chưa cài, script không crash (has `|| true` fallback).

Test lần 2 với empty payload:
```bash
echo '{}' | CLAUDE_PROJECT_DIR="$(pwd)" .claude/hooks/post-edit-format.sh
```

Expected: exit 0, không chạy gì (vì `file_path` rỗng).

---

## Task 6: Verification (end-to-end smoke tests)

**Files:** không tạo/sửa.

- [ ] **Step 6.1: Verify CLAUDE.md nội dung đúng**

Run: `cat CLAUDE.md`
Expected: 5-10 dòng, có link `[AGENTS.md](./AGENTS.md)`, không duplicate content từ AGENTS.md.

- [ ] **Step 6.2: Verify settings.json JSON hợp lệ + có hooks**

Run: `node -e "const s=JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8')); console.log('hooks:', Object.keys(s.hooks||{}).join(',')); console.log('deny:', s.permissions?.deny?.length||0);"`
Expected: `hooks: PostToolUse,SessionStart` và `deny: 5`.

- [ ] **Step 6.3: Verify permission deny chặn destructive command**

Note: deny list có hiệu lực **trong Claude Code session**, không phải trong terminal thủ công. Test chỉ có thể làm trong session mới. Ghi note TODO cho task 6.5.

- [ ] **Step 6.4: Git status check — các file đã ready để commit**

Run: `git status`
Expected output list các file mới/sửa:
- Modified: `.claude/settings.json`, `.gitignore`
- Deleted (từ index — file vẫn trên disk): `.claude/projects/.../MEMORY.md`, các file auto-memory khác bị untrack ở Step 1.5
- New: `CLAUDE.md`, `.claude/commands/*.md` (7 files), `.claude/hooks/*.sh` (2 files)
- Runtime files (`.claude/scheduled_tasks.lock`, `.claude/projects/`, `.claude/worktrees/`, `.claude/settings.local.json`) PHẢI không xuất hiện ở "Untracked" section (đã được gitignore).

Nếu runtime files xuất hiện → gitignore chưa hoạt động, quay lại step 1.3.

- [ ] **Step 6.5: Session-level tests (manual — trong session Claude Code mới)**

Khi restart Claude Code session sau khi commit, verify các điểm sau. Đây là **manual checks** không tự chạy được trong plan.

- [ ] Claude Code start session → thấy banner từ `session-start-brief.sh` hiện ra (check log hoặc đầu message).
- [ ] Yêu cầu Claude sửa 1 file `.ts` → verify Prettier format chạy (whitespace/semicolon đúng convention).
- [ ] Gõ `/phase-status` → output đúng summary phase.
- [ ] Gõ `/code-review-guard HEAD~1` → output PASS/FAIL cho 5 rules.
- [ ] Yêu cầu Claude chạy `git push` → phải bị refused (không trong allow, không có confirm).
- [ ] Yêu cầu Claude chạy `rm -rf /tmp/test` → phải bị refused bởi deny list.

---

## Task 7: Commit

**Files:** commit các thay đổi.

- [ ] **Step 7.1: Review diff lần cuối**

Run: `git diff --stat` (unstaged) và `git status`
Expected: thấy `CLAUDE.md` mới, `.gitignore` sửa, `.claude/settings.json` sửa, `.claude/settings.local.json` sửa, 7 command files, 2 hook scripts.

Xem diff từng file quan trọng:
- `git diff .gitignore`
- `git diff .claude/settings.json` (nếu tracked trước đó)
- `git diff .claude/settings.local.json`

- [ ] **Step 7.2: Stage các file**

Run:
```bash
git add CLAUDE.md .gitignore
git add .claude/settings.json .claude/commands/ .claude/hooks/
```

Note: `.claude/settings.local.json` **KHÔNG stage** — file này được gitignore từ đầu (chưa từng tracked). Permission `prisma migrate reset` là machine-specific, mỗi máy tự setup sau khi clone. Có thể document trong `AGENTS.md` section "Setup" nếu muốn đồng bộ các máy.

File `.claude/projects/*` (auto-memory) đã untrack ở Step 1.5, không cần stage lại.

- [ ] **Step 7.3: Commit**

Run:
```bash
git commit -m "$(cat <<'EOF'
chore(claude): redesign workspace config + add CLAUDE.md

- Thêm CLAUDE.md (thin reference → AGENTS.md, cross-platform)
- Restructure .claude/settings.json (grouped permissions + PostToolUse/SessionStart hooks + deny list)
- Thêm .claude/commands/ với 7 slash command: migrate, seed, db-reset, start-dev, phase-status, code-review-guard, explain-why
- Thêm .claude/hooks/ với 2 scripts: post-edit-format.sh (auto Prettier/prisma format), session-start-brief.sh (banner branch+phase)
- Update .gitignore: ignore .claude/{scheduled_tasks.lock, projects/, worktrees/, settings.local.json, logs/}
- Deferred (design only): custom subagents, MCP Postgres, custom skills — blueprint ở docs/superpowers/specs/2026-04-16-claude-workspace-redesign-design.md

Co-Authored-By: Claude Opus 4.6 (1M context) <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 7.4: Verify commit thành công**

Run: `git log -1 --stat`
Expected: thấy commit vừa tạo với 11+ file changes (1 CLAUDE.md + 1 .gitignore + 1 settings.json + 7 commands + 2 hooks, plus deletions từ untrack auto-memory).

---

## Done criteria

- [ ] `CLAUDE.md` tồn tại ở root, là file thật (không symlink), nội dung reference `AGENTS.md`.
- [ ] `.claude/settings.json` có grouped permissions + hooks + deny list, JSON hợp lệ.
- [ ] 7 slash commands tồn tại trong `.claude/commands/`, có frontmatter + body.
- [ ] 2 hooks tồn tại trong `.claude/hooks/`, `chmod +x`, smoke test pass.
- [ ] `.gitignore` ignore `.claude/` runtime data.
- [ ] 1 commit duy nhất cho tất cả thay đổi.
- [ ] Session-level smoke tests (step 6.5) pass trong session Claude Code mới.

## Out of scope (deferred roadmap)

Các feature sau được design trong spec nhưng **KHÔNG implement** ở plan này:
- Subagents (`.claude/agents/`) — triển khai on-demand khi gặp use case.
- MCP Postgres readonly — triển khai khi cần debug query performance.
- Custom skills (`.claude/skills/`) — triển khai khi có workflow đã đúc kết cần encode.

Blueprint cho từng item xem [spec §5](../specs/2026-04-16-claude-workspace-redesign-design.md#5-deferred-roadmap-blueprint-only).
