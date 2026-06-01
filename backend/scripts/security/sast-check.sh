#!/usr/bin/env bash
# Phase 16 — Local SAST check. On-demand only (not pre-commit, slow).

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo "=== Phase 16 SAST scan ==="

# 1. pnpm audit — known CVE in dependencies
echo ""
echo "▶ pnpm audit (high+ severity, prod only)"
cd "$ROOT/backend"
audit_output=$(pnpm audit --audit-level=high --prod 2>&1 || true)
if echo "$audit_output" | grep -qE "(high|critical)"; then
    printf "${RED}❌ High/critical vulnerabilities in dependencies${NC}\n"
    echo "$audit_output" | tail -20
    EXIT=1
else
    printf "${GREEN}✅ No high/critical CVE in dependencies${NC}\n"
fi

# 2. Secret pattern scan
echo ""
echo "▶ Secret pattern scan"
cd "$ROOT"
secret_patterns=(
    'AKIA[0-9A-Z]{16}'
    'api[_-]?key["'\'']?\s*[:=]\s*["'\''][a-zA-Z0-9]{32,}'
    'ghp_[a-zA-Z0-9]{36}'
    'gho_[a-zA-Z0-9]{36}'
    '-----BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY-----'
    'jwt[_-]?secret["'\'']?\s*[:=]\s*["'\''][^"'\'']{16,}'
    'postgres(ql)?://[^:]+:[^@]+@'
)

secret_found=0
for pattern in "${secret_patterns[@]}"; do
    matches=$(grep -rPn "$pattern" \
        --include='*.ts' --include='*.js' --include='*.json' --include='*.yml' --include='*.yaml' \
        --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git \
        --exclude='*.example' --exclude='package-lock.json' --exclude='pnpm-lock.yaml' \
        "$ROOT" 2>/dev/null || true)
    if [[ -n "$matches" ]]; then
        printf "${YELLOW}⚠ Possible secret pattern: %s${NC}\n" "$pattern"
        echo "$matches" | head -5 | sed 's/^/   /'
        secret_found=1
    fi
done
if [[ $secret_found -eq 1 ]]; then
    EXIT=1
    printf "${RED}❌ Review secrets above — move to env or vault${NC}\n"
else
    printf "${GREEN}✅ No obvious secret patterns${NC}\n"
fi

# 3. Dangerous code patterns
echo ""
echo "▶ Dangerous code patterns"
cd "$ROOT/backend/src"

dangerous_count=0
if grep -rEn '\beval\s*\(' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' | head -5 > /tmp/sast-eval.txt && [[ -s /tmp/sast-eval.txt ]]; then
    printf "${RED}❌ eval() usage${NC}\n"
    cat /tmp/sast-eval.txt | sed 's/^/   /'
    dangerous_count=1
fi
if grep -rEn 'Math\.random\(\)' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' > /tmp/sast-random.txt && [[ -s /tmp/sast-random.txt ]]; then
    printf "${YELLOW}⚠ Math.random() — verify NOT in security contexts (token, session, OTP)${NC}\n"
    cat /tmp/sast-random.txt | head -5 | sed 's/^/   /'
fi

if [[ $dangerous_count -eq 0 ]]; then
    printf "${GREEN}✅ No eval() usage${NC}\n"
fi

echo ""
echo "============================"
if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SAST scan passed${NC}\n"
else
    printf "${RED}❌ SAST scan FAILED — fix issues above${NC}\n"
fi
echo "============================"
exit $EXIT
