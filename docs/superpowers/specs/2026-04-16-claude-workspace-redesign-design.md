# Claude Code Workspace Redesign — Design Spec

- **Date**: 2026-04-16
- **Status**: Approved (pending user review of written spec)
- **Owner**: Duong Bui
- **Relates to**: [AGENTS.md](../../../AGENTS.md), [.agents/](../../../.agents/)

## 1. Problem statement

Cấu trúc `.claude/` hiện tại tồn tại dưới dạng file `settings.json` phẳng (16 permission entries không phân nhóm) và `settings.local.json` tối thiểu. Không có `CLAUDE.md` ở root. `.gitignore` chưa ignore runtime data của Claude Code (`scheduled_tasks.lock`, `projects/`, `worktrees/`). Không có slash commands, hooks, subagents, MCP servers, hay custom skills nào được setup. Kết quả: mỗi session với Claude Code user phải lặp lại cùng thao tác (migrate, seed, reset DB, review diff...) và không có cơ chế enforcement cho 5 AGENTS.md rules (SOLID, Money policy, Logging, PII, Custom exceptions).

User làm việc trên **hai máy**: Ubuntu (ở nhà) và Windows (ở công ty). Mọi thiết kế phải cross-platform.

## 2. Goals & non-goals

### Goals
1. Tạo `CLAUDE.md` ở root sao cho Claude Code tự động load project instructions khi start session (dù Ubuntu hay Windows).
2. Restructure `.claude/` thành workspace config sạch, có thể commit share giữa các máy qua git.
3. Cung cấp **slash commands** cho các tác vụ hàng ngày (DB ops, dev startup, phase tracking, code review).
4. Cung cấp **hooks** tự động hoá việc format code và brief session context.
5. Roadmap rõ ràng cho các advanced features (subagents, MCP, custom skills) để triển khai sau khi có pain point thực tế.

### Non-goals
- **Không triển khai** subagents/MCP/custom skills trong session này (defer to on-demand).
- **Không sửa** nội dung `AGENTS.md` (chỉ thêm layer Claude Code config ở ngoài).
- **Không sửa** `.agents/` (Antigravity convention, giữ nguyên).
- **Không setup** Windows-specific tooling (symlink, Developer Mode) — tránh dependency vào OS feature bằng thiết kế cross-platform.

## 3. Architecture overview

### 3.1 Principles

1. **Single source of truth cho AI instructions**: `AGENTS.md` là canonical; `CLAUDE.md` chỉ là "pointer" file mỏng tham chiếu sang `AGENTS.md`.
2. **Settings tiered theo scope**: cá nhân (`settings.local.json`, gitignore) vs team/shared (`settings.json`, commit).
3. **Runtime data luôn gitignore**: `scheduled_tasks.lock`, `projects/`, `worktrees/`.
4. **Cross-platform**: Không dùng symlink (không hoạt động trên Windows default). Dùng file thật + reference.
5. **MVP first, advanced deferred**: Chỉ triển khai những thứ dùng hàng ngày; subagents/MCP/custom skills có blueprint nhưng không scaffold.

### 3.2 Final layout

```
flash-sale/
├── AGENTS.md                       # (đã có) Single source AI agent instructions
├── CLAUDE.md                       # (MỚI) Thin reference file → AGENTS.md
├── .agents/                        # (giữ nguyên) Antigravity convention
├── .claude/
│   ├── settings.json               # (restructure) Grouped permissions + hooks + plugins
│   ├── settings.local.json         # (giữ nguyên) Personal + destructive permissions
│   ├── commands/                   # (MỚI)
│   │   ├── migrate.md
│   │   ├── seed.md
│   │   ├── db-reset.md
│   │   ├── start-dev.md
│   │   ├── phase-status.md
│   │   ├── code-review-guard.md
│   │   └── explain-why.md
│   ├── hooks/                      # (MỚI)
│   │   ├── post-edit-format.sh
│   │   └── session-start-brief.sh
│   ├── projects/                   # (gitignore, runtime)
│   ├── worktrees/                  # (gitignore, runtime)
│   └── scheduled_tasks.lock        # (gitignore, runtime)
└── .gitignore                      # (update) Thêm rule .claude/ runtime
```

### 3.3 Deferred (design only, không scaffold)
- `.claude/agents/` — subagents project-specific (3 ứng viên: `prisma-reviewer`, `nestjs-architect`, `security-auditor`)
- `.claude/skills/` — custom skills (3 ứng viên: `writing-prisma-migration`, `creating-nestjs-module`, `applying-money-policy`)
- `.mcp.json` — MCP Postgres readonly server (blueprint có sẵn, chưa scaffold file)

---

## 4. Component design

### 4.1 `CLAUDE.md` — thin reference file

**File thật** 5-10 dòng, không duplicate content. Claude Code auto-load khi start session, thấy reference sẽ read sang `AGENTS.md`.

**Nội dung `CLAUDE.md`:**
```markdown
# Claude Code Instructions

> **Full agent instructions live in [AGENTS.md](./AGENTS.md) (Antigravity convention).**
> Read that file first — every rule, coding convention, and architecture policy is there.

This file exists so Claude Code finds project instructions on systems that don't support
symlinks (e.g. Windows without Developer Mode). Keep it as a pointer; do not duplicate content.
```

**Rationale (lịch sử quyết định):**
- Option A (symlink) bị reject do Windows không hỗ trợ symlink mặc định.
- Option B (git hook sync 2 file) bị reject do rủi ro lệch content nếu quên trigger hook.
- Option C (thin reference) được chọn: đơn giản, cross-platform, 1 lần setup.

### 4.2 `.claude/settings.json` restructure

**Target** — grouped permissions (theo thứ tự trong array, JSON không support comments):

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

**Key decisions:**
- `npx prisma migrate dev --create-only` được allow; `npx prisma migrate dev` (apply) KHÔNG allow → yêu cầu confirm mỗi lần để tránh accidental reset.
- `docker exec flashsale_postgres psql:*` allow cho debug query — chấp nhận trade-off vì dev DB.
- `deny list` là defense in depth: match trước `allow`, chặn các pattern destructive phổ biến.
- `git push` KHÔNG allow: commit local OK, push cần explicit confirm (blast radius rộng).

### 4.3 `.claude/settings.local.json` (machine-specific, gitignore)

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

Destructive permission `prisma migrate reset` giữ ở local: machine-specific, risky, không share team.

### 4.4 Slash commands (7 files)

Mỗi command là file Markdown trong `.claude/commands/` với YAML frontmatter + body prompt.

#### 4.4.1 `/migrate`
```markdown
---
description: Prisma migrate dev --create-only (sinh file migration, không apply)
argument-hint: <migration_name>
allowed-tools: Bash, Read
---

Mục tiêu: sinh migration mới từ schema drift hiện tại.

Bước 1: `cd backend && npx prisma migrate dev --name $ARGUMENTS --create-only`
Bước 2: Read file migration.sql vừa tạo, review với user.
Bước 3: Dừng chờ user confirm trước khi apply (KHÔNG tự động apply).
```

#### 4.4.2 `/seed`
```markdown
---
description: Chạy seed script (seed.ts) — full seed ~8 phút
allowed-tools: Bash
---

Chạy `cd backend && node --import tsx prisma/seed.ts` ở background (full seed mất ~8 phút, 50k users / 150k orders / 400k order items).
Report task_id. Kiểm tra count bằng `docker exec flashsale_postgres psql -U root -d flashsale -c "SELECT COUNT(*) FROM users;"` sau khi task complete.

NOTE: seed.ts hiện không support flag `--minimal`. Nếu muốn subset data, cần sửa seed.ts hoặc chạy cleanup rồi seed từng module.
```

#### 4.4.3 `/db-reset`
```markdown
---
description: Reset DB + re-seed (DESTRUCTIVE)
allowed-tools: Bash
---

CẢNH BÁO: Lệnh này xóa toàn bộ data trong DB `flashsale`.
Yêu cầu user gõ 'xác nhận reset' trong chat trước khi tiếp tục.

Sau khi user xác nhận:
1. `cd backend && PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=yes npx prisma migrate reset --force`
2. Nếu seed không auto-run, chạy: `node --import tsx prisma/seed.ts`
3. Verify: docker exec count users/shops/products.
```

#### 4.4.4 `/start-dev`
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

#### 4.4.5 `/phase-status`
```markdown
---
description: Show phase progress từ .agents/task-v2.md
allowed-tools: Read, Grep
---

1. Read `.agents/task-v2.md`.
2. Grep markers theo format thực tế: `[x]` done, `[/]` in-progress, `[ ]` todo, `[DONE]` / `[WIP]` ở phase heading.
3. List `.agents/implementation/impl_phase*.md` sort theo ngày modify (mới nhất trước).
4. Tóm tắt: số task done/wip/todo; phase nào có `[/]` (đang làm); phase tiếp theo dự kiến (phase gần nhất có toàn `[ ]`).
```

#### 4.4.6 `/code-review-guard`
```markdown
---
description: Review diff theo 5 AGENTS.md rules
argument-hint: [base-ref, default HEAD~1]
allowed-tools: Bash, Read, Grep
---

Review diff giữa $ARGUMENTS (default HEAD~1) và working tree theo 5 rule trong AGENTS.md:

1. **SOLID**: Class có >1 responsibility? Injection qua constructor?
2. **Money policy**: Field tiền dùng Float/Number thay vì Decimal/Integer cents?
3. **Logging**: Có console.log? Có log password/token/email raw?
4. **PII leak**: Email/phone/CMND log raw?
5. **Error handling**: `throw new Error(...)` generic? Phải dùng custom exception.

Chạy `git diff $ARGUMENTS` rồi phân tích. Output:
- PASS/FAIL cho từng rule
- File:line của mỗi vi phạm
- Gợi ý fix (KHÔNG tự fix)
```

#### 4.4.7 `/explain-why`
```markdown
---
description: Giải thích concept theo framework Context → Options → Trade-offs → Decision → Regret
argument-hint: <concept>
allowed-tools: Read, WebFetch
---

Giải thích $ARGUMENTS theo framework từ AGENTS.md section 6:

1. **Context**: Bối cảnh thực tế (scenario Shopee/Grab/Netflix nếu phù hợp).
2. **Options**: 2-3 cách giải quyết.
3. **Trade-offs**: Pro/con mỗi option.
4. **Decision**: Lựa chọn được dùng phổ biến.
5. **Regret**: Những tình huống lựa chọn đó KHÔNG hoạt động.

Liên hệ câu hỏi phỏng vấn Senior nếu phù hợp.
```

### 4.5 Hooks (2 scripts)

#### 4.5.1 `.claude/hooks/post-edit-format.sh`

**Trigger:** `PostToolUse` matching `Edit|Write|MultiEdit`.

**Behavior:** Đọc `tool_input.file_path` từ stdin JSON, chạy prettier/prisma format phù hợp.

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

**Pre-requisites:**
- Node.js (đã có vì đây là Node project)
- `chmod +x` — cần set trong implementation. Windows: dùng Git Bash hoặc WSL để execute `.sh` (mặc định đã có nếu dev Node). KHÔNG dùng `jq` để tránh cài deps cross-platform.

#### 4.5.2 `.claude/hooks/session-start-brief.sh`

**Trigger:** `SessionStart` matching `startup|resume`.

**Behavior:** In banner tóm tắt branch + uncommitted + phase ra stdout. Claude Code chèn vào system reminder đầu session.

```bash
#!/usr/bin/env bash
cd "$CLAUDE_PROJECT_DIR" || exit 0
branch=$(git branch --show-current 2>/dev/null)
uncommitted=$(git status --porcelain 2>/dev/null | wc -l)

# task-v2.md dùng checkbox markers: [x]=done, [/]=đang làm, [ ]=chưa làm
# Tìm phase heading có ít nhất 1 [/] hoặc next-up [ ] trong 3 dòng kế cận (heuristic)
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

### 4.6 `.gitignore` updates

Thêm block sau vào cuối file `.gitignore`:
```
# Claude Code runtime (local-only)
.claude/scheduled_tasks.lock
.claude/projects/
.claude/worktrees/
.claude/settings.local.json
.claude/logs/
.claude/*.log
```

**Commit (share qua git):**
- `.claude/settings.json`, `.claude/commands/*.md`, `.claude/hooks/*.sh`
- `CLAUDE.md`

**KHÔNG commit:**
- `.claude/settings.local.json`, runtime folders, logs

---

## 5. Deferred roadmap (blueprint only)

### 5.1 Subagents

| Agent | Purpose | When to implement |
|-------|---------|---|
| `prisma-reviewer` | Review Prisma schema: naming, FK, index, Money→Decimal | Khi chuẩn bị sửa schema lớn (VD: Migration 2/3 Phase 1.4) |
| `nestjs-architect` | Review NestJS module: Controller/Service/Repo, Guard chain | Khi tạo module mới ở Phase 5+ |
| `security-auditor` | Check OWASP, authz bypass, PII leak | Trước merge feature auth/payment (Phase 7, 10) |

File format: `.claude/agents/<name>.md` với YAML frontmatter (name, description, tools, model) + system prompt body.

### 5.2 MCP Postgres (readonly)

**Steps khi triển khai:**
1. Tạo readonly PostgreSQL role:
   ```sql
   CREATE ROLE ai_readonly WITH LOGIN PASSWORD '<strong_password>';
   GRANT CONNECT ON DATABASE flashsale TO ai_readonly;
   GRANT USAGE ON SCHEMA public TO ai_readonly;
   GRANT SELECT ON ALL TABLES IN SCHEMA public TO ai_readonly;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ai_readonly;
   ```
2. Thêm vào `backend/.env`: `DATABASE_URL_READONLY="postgresql://ai_readonly:...@localhost:5432/flashsale"`.
3. Tạo `.mcp.json` ở root:
   ```json
   {
     "mcpServers": {
       "flashsale-pg-readonly": {
         "command": "npx",
         "args": ["-y", "@modelcontextprotocol/server-postgres", "${DATABASE_URL_READONLY}"]
       }
     }
   }
   ```
4. Enable qua `claude mcp` CLI, test `SELECT COUNT(*) FROM users`.

**Trigger implement:** khi debug query performance hoặc cần explore production-like data shape cho migration mới.

### 5.3 Custom skills

| Skill | Purpose | When to implement |
|-------|---------|---|
| `writing-prisma-migration` | Workflow: create-only → review SQL → test transaction → apply/reset → commit | Ngay sau session này (đã có workflow đúc kết từ Phase 1.4) |
| `creating-nestjs-module` | Scaffold module NestJS theo pattern | Khi bắt đầu tạo module nào đó ở Phase 5+ |
| `applying-money-policy` | Checklist khi thêm field tiền | Khi mở rộng schema money-related |

File format: `.claude/skills/<name>/SKILL.md` với frontmatter (name, description) + body workflow.

---

## 6. Testing strategy

Sau khi implement MVP:

1. **`CLAUDE.md` load test**: Start Claude Code session mới, verify project instructions từ `AGENTS.md` hiển thị trong system reminder.
2. **Permission test**: Try chạy `git push` (phải fail - không trong allow), `rm -rf /tmp/test` (phải fail - deny list).
3. **Hook test**:
   - Sửa 1 file `.ts` qua Claude → verify file được Prettier format (check whitespace/trailing semicolon).
   - Sửa 1 file `.prisma` qua Claude → verify `prisma format` chạy (check indentation của model).
   - Start session mới → verify banner in ra.
4. **Slash command smoke test**:
   - `/phase-status` → output tóm tắt phase
   - `/code-review-guard HEAD~1` → output PASS/FAIL cho 5 rules
   - `/migrate test_dry_run` → sinh migration file (create-only), KHÔNG apply
5. **Cross-platform sanity** (máy Windows tiếp theo): clone repo, verify `CLAUDE.md` tồn tại dưới dạng file thật (không phải symlink), hooks `.sh` chạy được qua Git Bash / WSL.

---

## 7. Rollout plan

Implementation trong **1 PR duy nhất** (dễ rollback nếu hook/permission gây disruption):

1. Tạo `CLAUDE.md` reference file.
2. Tạo thư mục `.claude/commands/` + 7 command files.
3. Tạo thư mục `.claude/hooks/` + 2 hook scripts (+ chmod +x).
4. Restructure `.claude/settings.json` (backup old content vào comment PR).
5. Update `.claude/settings.local.json` thêm prisma reset permission.
6. Update `.gitignore` cho `.claude/` runtime.
7. Smoke test (mục 6).
8. Commit với scope `chore(claude): redesign workspace config`.

Rollback: `git revert` nếu hook gây vấn đề.

---

## 8. Open questions

- [ ] Khi nào implement subagent `prisma-reviewer` — có chờ tới Migration 2/3 (CHECK constraints + PG schemas) không? **Decision:** chờ tới lúc làm Migration 2/3, re-evaluate.
- [ ] MCP Postgres — có cần scaffold `.mcp.json` skeleton commit sẵn, hay để cho session tương lai tự tạo? **Decision:** không scaffold — user có thể nhìn spec này là đủ blueprint.

---

## 9. References

- [AGENTS.md](../../../AGENTS.md) — Project agent instructions (source of truth)
- [.agents/](../../../.agents/) — Antigravity knowledge base
- Claude Code docs: https://docs.claude.com/en/docs/claude-code/settings
- Anthropic MCP docs: https://modelcontextprotocol.io/
