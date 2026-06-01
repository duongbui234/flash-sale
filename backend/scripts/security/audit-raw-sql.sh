#!/usr/bin/env bash
# Phase 16 — Audit raw SQL usage.
# Prisma tagged template literals auto-parameterize. *Unsafe variants bypass.
#
# Overrides:
#   - Lines in src/generated/ skipped (Prisma auto-generated client docs)
#   - Lines with @safe-sql: <reason> comment within 1 line above explicitly allowed

set -euo pipefail
SRC_DIR="${1:-backend/src}"
EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

echo "=== Phase 16 SQL injection audit ==="
echo ""
echo "Raw query call sites (informational):"
grep -rEn '\$(query|execute)Raw(Unsafe)?\(' "$SRC_DIR" --include='*.ts' --exclude-dir='generated' 2>/dev/null | grep -v '\.spec\.ts' | head -20 || echo "  (none found)"
echo ""

# Find unsafe variants, excluding generated/ and lines with @safe-sql override
unsafe_raw=$(grep -rEn '\$(query|execute)RawUnsafe\(' "$SRC_DIR" --include='*.ts' --exclude-dir='generated' 2>/dev/null || true)

if [[ -n "$unsafe_raw" ]]; then
    unsafe_filtered=""
    while IFS= read -r line; do
        # line format: file:lineno:content
        file=$(echo "$line" | cut -d: -f1)
        lineno=$(echo "$line" | cut -d: -f2)
        prev=$((lineno - 1))
        prev_line=$(sed -n "${prev}p" "$file" 2>/dev/null || echo "")
        if echo "$prev_line" | grep -q '@safe-sql:'; then
            continue
        fi
        unsafe_filtered+="$line"$'\n'
    done <<< "$unsafe_raw"

    if [[ -n "$unsafe_filtered" ]]; then
        printf "${RED}❌ DANGEROUS:${NC} \$queryRawUnsafe / \$executeRawUnsafe bypass parameterization\n"
        echo "$unsafe_filtered" | sed 's/^/   /'
        echo ""
        echo "Override: add '// @safe-sql: <reason>' comment ngay trên line, hoặc refactor sang tagged template literal."
        EXIT=1
    fi
fi

if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SQL injection audit passed.${NC}\n"
fi
exit $EXIT
