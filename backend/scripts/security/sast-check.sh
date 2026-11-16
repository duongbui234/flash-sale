#!/usr/bin/env bash
# Audit và source scan đều fail-closed; không in giá trị secret tìm được.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT/backend"
pnpm audit --audit-level=high --prod
node "$ROOT/backend/scripts/security/sast-scan.mjs" "$ROOT"
