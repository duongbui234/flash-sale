#!/usr/bin/env bash
# Phase 14 — Pre-commit guard for Prisma migration safety.
# Scans backend/prisma/migrations/**/*.sql for dangerous patterns.
# Exit 0 = safe; Exit 1 = dangerous patterns found.
#
# Wired into .husky/pre-commit. Override (per-migration justified):
#   git commit --no-verify

set -euo pipefail

# Resolve script-relative path to migrations dir
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="${1:-$SCRIPT_DIR/../../prisma/migrations}"

if [[ ! -d "$MIGRATIONS_DIR" ]]; then
  echo "INFO: migrations dir not found at $MIGRATIONS_DIR — skipping check"
  exit 0
fi

EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

scan() {
  local pattern="$1"
  local reason="$2"
  local matches
  # -P: PCRE regex; -i: case-insensitive; -n: line numbers; -r: recursive
  matches=$(grep -rPin --include='*.sql' "$pattern" "$MIGRATIONS_DIR" 2>/dev/null || true)
  if [[ -n "$matches" ]]; then
    printf "${RED}❌ DANGEROUS:${NC} %s\n" "$reason"
    echo "$matches" | sed 's/^/   /'
    echo ""
    EXIT=1
  fi
}

scan 'RENAME COLUMN' \
  'RENAME COLUMN không backward-compat. Dùng Expand-Contract 4 phases (docs/architecture/expand-contract-migration.md).'

scan 'DROP COLUMN' \
  'DROP COLUMN: chỉ chạy khi 100% pods dùng code mới (CONTRACT phase).'

scan 'SET NOT NULL' \
  'SET NOT NULL: verify backfill xong (SELECT COUNT WHERE col IS NULL = 0) trước khi thêm constraint.'

scan 'CREATE INDEX(?! CONCURRENTLY)' \
  'CREATE INDEX cần CONCURRENTLY để tránh lock table. Tách migration riêng cho CONCURRENTLY.'

scan 'ALTER COLUMN .* TYPE' \
  'ALTER COLUMN TYPE: có thể lock-rewrite. Add-new-col + backfill + contract thường an toàn hơn.'

if [[ $EXIT -eq 0 ]]; then
  printf "${GREEN}✅ Migration safety check passed.${NC}\n"
fi

exit $EXIT
