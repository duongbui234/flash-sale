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
