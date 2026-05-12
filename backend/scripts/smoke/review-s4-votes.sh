#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Slice 4 smoke — helpful votes toggle
#
# Covers:
#   1. Toggle (POST) → first call votes (voted=true, count >= 1)
#   2. Toggle (POST) → second call unvotes (voted=false)
#   3. Double-toggle (vote → vote) ends in coherent state
#   4. Explicit DELETE /votes is idempotent no-op when not voted
#
# Required env:
#   USER_TOKEN   — JWT của user có permission review:vote
#   REVIEW_ID    — id của 1 review PUBLISHED (chưa soft-deleted)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
API="${API:-http://localhost:3000/api/v1}"
USER_TOKEN="${USER_TOKEN:?set USER_TOKEN}"
REVIEW_ID="${REVIEW_ID:?set REVIEW_ID (an existing PUBLISHED review id)}"

echo "→ S4.1  toggle vote (vote)"
R=$(curl -sS -X POST "$API/reviews/$REVIEW_ID/votes" -H "Authorization: Bearer $USER_TOKEN")
echo "$R" | jq -e '.voted == true and .helpfulCount >= 1' >/dev/null
echo "  ✓ voted; helpfulCount=$(echo "$R" | jq -r '.helpfulCount')"

echo "→ S4.2  toggle vote (unvote)"
R=$(curl -sS -X POST "$API/reviews/$REVIEW_ID/votes" -H "Authorization: Bearer $USER_TOKEN")
echo "$R" | jq -e '.voted == false' >/dev/null
echo "  ✓ unvoted; helpfulCount=$(echo "$R" | jq -r '.helpfulCount')"

echo "→ S4.3  double-toggle returns coherent state"
curl -sS -X POST "$API/reviews/$REVIEW_ID/votes" -H "Authorization: Bearer $USER_TOKEN" -o /dev/null
R=$(curl -sS -X POST "$API/reviews/$REVIEW_ID/votes" -H "Authorization: Bearer $USER_TOKEN")
echo "$R" | jq -e '.voted == false and (.helpfulCount | type == "number")' >/dev/null
echo "  ✓ idempotent"

echo "→ S4.4  explicit unvote when not voted (no-op)"
R=$(curl -sS -X DELETE "$API/reviews/$REVIEW_ID/votes" -H "Authorization: Bearer $USER_TOKEN")
echo "$R" | jq -e '.helpfulCount | type == "number"' >/dev/null
echo "  ✓ explicit unvote idempotent"

echo "✅ Slice 4 votes smoke: PASS"
