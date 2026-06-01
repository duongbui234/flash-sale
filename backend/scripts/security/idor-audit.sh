#!/usr/bin/env bash
# Phase 16 — IDOR audit. Heuristic flag mutation routes (POST/PATCH/PUT/DELETE)
# on user-owned resources WITHOUT OwnershipGuard/PoliciesGuard protection.

set -euo pipefail
SRC="${1:-backend/src/modules}"
EXIT=0

echo "=== Phase 16 IDOR audit ==="
echo ""

controllers=$(find "$SRC" -name '*.controller.ts' -not -path '*/node_modules/*')
unsafe_endpoints=()

for ctrl in $controllers; do
    # Skip admin/system controllers (already gated by RequirePermissions)
    if [[ "$ctrl" == *admin* ]] || [[ "$ctrl" == *health* ]]; then continue; fi

    # Capture class-level guards
    class_guards=$(awk '/@Controller/,/export class/' "$ctrl" 2>/dev/null | grep -oE 'UseGuards\([^)]+\)' || echo "")

    # Find mutation methods with :id param
    methods=$(grep -nE "@(Post|Patch|Put|Delete)\(['\"][^'\"]*:\\w+Id?['\"]" "$ctrl" || true)
    if [[ -z "$methods" ]]; then continue; fi

    while IFS=':' read -r line_no rest; do
        if [[ -z "$line_no" ]]; then continue; fi
        # Look at the 5 lines BEFORE and AFTER the method definition for decorator
        start=$((line_no > 5 ? line_no - 5 : 1))
        context=$(sed -n "${start},$((line_no + 5))p" "$ctrl")
        if echo "$context" | grep -qE "(RequirePermissions|OwnsResource|OwnershipGuard|PoliciesGuard)"; then
            continue
        fi
        if echo "$class_guards" | grep -qE "(PoliciesGuard|OwnershipGuard)"; then
            continue
        fi
        unsafe_endpoints+=("$ctrl:$line_no — ${rest##*( )}")
    done <<< "$methods"
done

if [[ ${#unsafe_endpoints[@]} -gt 0 ]]; then
    echo "❌ Potentially unsafe (mutation with :id param, no authz guard/decorator visible):"
    printf '   %s\n' "${unsafe_endpoints[@]}"
    echo ""
    echo "Action: manually verify each endpoint either (a) has service-level"
    echo "ownership check, or (b) add @RequirePermissions / @UseGuards(OwnershipGuard)."
    EXIT=1
else
    echo "✅ All mutation endpoints with :id param appear protected by decorator/guard"
fi
exit $EXIT
