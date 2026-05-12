#!/usr/bin/env bash
set -euo pipefail

API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?set BUYER_TOKEN to a JWT for a buyer who has a COMPLETED order}"
COMPLETED_ORDER_ITEM_ID="${COMPLETED_ORDER_ITEM_ID:?set to an OrderItem.id from a COMPLETED order owned by that buyer}"
PENDING_ORDER_ITEM_ID="${PENDING_ORDER_ITEM_ID:?set to an OrderItem.id from a PENDING order}"

idem() { printf "%s" "$(uuidgen | tr A-F a-f)"; }

echo "→ S1.1  happy path: create review on COMPLETED order"
RESP=$(curl -sS -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$COMPLETED_ORDER_ITEM_ID\",\"rating\":5,\"comment\":\"Hàng đẹp như mô tả\"}")
echo "$RESP" | jq -e '.success == true and .data.rating == 5' >/dev/null
REVIEW_ID=$(echo "$RESP" | jq -r '.data.id')
echo "  ✓ created review $REVIEW_ID"

echo "→ S1.2  duplicate orderItemId → 409"
STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$COMPLETED_ORDER_ITEM_ID\",\"rating\":4,\"comment\":\"Lần 2\"}")
[ "$STATUS" = "409" ] || { echo "  ✗ expected 409, got $STATUS"; exit 1; }
echo "  ✓ 409 Conflict on duplicate"

echo "→ S1.3  PENDING order → 400"
STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$PENDING_ORDER_ITEM_ID\",\"rating\":5,\"comment\":\"x\"}")
[ "$STATUS" = "400" ] || { echo "  ✗ expected 400, got $STATUS"; exit 1; }
echo "  ✓ 400 on non-COMPLETED order"

echo "→ S1.4  list my reviews"
COUNT=$(curl -sS "$API/reviews/me?limit=5" \
  -H "Authorization: Bearer $BUYER_TOKEN" | jq '.data.items | length')
[ "$COUNT" -ge 1 ] || { echo "  ✗ expected at least 1, got $COUNT"; exit 1; }
echo "  ✓ list returned $COUNT items"

echo "→ S1.5  public list for product"
PRODUCT_ID=$(echo "$RESP" | jq -r '.data.productId')
curl -sS "$API/products/$PRODUCT_ID/reviews?limit=5" | jq -e '.data.items | length >= 1' >/dev/null
echo "  ✓ public list visible"

echo "→ S1.6  soft delete"
STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X DELETE "$API/reviews/$REVIEW_ID" \
  -H "Authorization: Bearer $BUYER_TOKEN")
[ "$STATUS" = "204" ] || { echo "  ✗ expected 204, got $STATUS"; exit 1; }
echo "  ✓ 204 on delete"

echo "→ S1.7  public list now excludes deleted"
INCLUDES=$(curl -sS "$API/products/$PRODUCT_ID/reviews?limit=50" \
  | jq -r --arg id "$REVIEW_ID" '.data.items[] | select(.id==$id) | .id' | wc -l | tr -d ' ')
[ "$INCLUDES" = "0" ] || { echo "  ✗ deleted review still visible"; exit 1; }
echo "  ✓ deleted review filtered out"

echo "✅ Slice 1 smoke: PASS"
