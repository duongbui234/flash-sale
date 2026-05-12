#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Slice 7 smoke — Per-endpoint rate limit cho POST /reviews (3/hour/user).
#
# Covers:
#   S7.1 — Tạo 3 review liên tiếp (mỗi review cho 1 OrderItem khác nhau) → all 200/201
#   S7.2 — Lần thứ 4 trong cùng giờ → 429 Too Many Requests
#
# Required env:
#   BUYER_TOKEN — JWT của buyer có permission review:create
#   ORDER_ITEMS — chuỗi CSV gồm 4 OrderItem.id FRESH (chưa review, order DELIVERED đủ window)
#
# Note:
#   Rate limit window = 1h, key = `rate_limit:<userId>:/api/v1/reviews` trong Redis.
#   Để re-run smoke trong cùng giờ, manually `DEL` Redis key hoặc đổi BUYER.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?set BUYER_TOKEN}"
ORDER_ITEMS="${ORDER_ITEMS:?set ORDER_ITEMS as CSV of 4 fresh OrderItem.id}"

idem() { uuidgen | tr '[:upper:]' '[:lower:]'; }

IFS=',' read -r -a ITEMS <<< "$ORDER_ITEMS"
if [ "${#ITEMS[@]}" -lt 4 ]; then
    echo "✗ ORDER_ITEMS phải gồm 4 IDs (got ${#ITEMS[@]})"
    exit 1
fi

echo "→ S7.1  POST 3 reviews liên tiếp (expect 200/201)"
for i in 0 1 2; do
    STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/reviews" \
        -H "Authorization: Bearer $BUYER_TOKEN" \
        -H "Idempotency-Key: $(idem)" \
        -H "Content-Type: application/json" \
        -d "{\"orderItemId\":\"${ITEMS[$i]}\",\"rating\":5}")
    if [ "$STATUS" != "201" ] && [ "$STATUS" != "200" ]; then
        echo "  ✗ #$((i+1)) unexpected status $STATUS for orderItemId=${ITEMS[$i]}"
        exit 1
    fi
done
echo "  ✓ first 3 accepted"

echo "→ S7.2  POST 4th review trong cùng giờ (expect 429)"
STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/reviews" \
    -H "Authorization: Bearer $BUYER_TOKEN" \
    -H "Idempotency-Key: $(idem)" \
    -H "Content-Type: application/json" \
    -d "{\"orderItemId\":\"${ITEMS[3]}\",\"rating\":5}")
if [ "$STATUS" != "429" ]; then
    echo "  ✗ 4th expected 429, got $STATUS"
    exit 1
fi
echo "  ✓ 4th rejected with 429"

echo "✅ Slice 7 rate-limit smoke: PASS"
