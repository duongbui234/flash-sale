#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Slice 6 smoke — Review edit window (PATCH /reviews/:id)
#
# Covers:
#   S6.1 — Create a fresh review (rating=5) and record product avg_rating
#   S6.2 — PATCH rating 5→1, verify avg_rating dropped via aggregator
#   S6.3 — editCount cap: edits #2, #3 OK (200); edit #4 rejected (400)
#
# Required env:
#   BUYER_TOKEN    — JWT có review:create + review:update:own
#   ORDER_ITEM_ID  — COMPLETED order item chưa review (fresh)
#   PG_USER        — Postgres user cho `psql` (default 'root')
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?}"
ORDER_ITEM_ID="${ORDER_ITEM_ID:?fresh, no review yet}"
PG_USER="${PG_USER:-root}"

idem() { uuidgen | tr A-F a-f; }

echo "→ S6.1  create review (rating=5)"
RESP=$(curl -sS -X POST "$API/reviews" \
    -H "Authorization: Bearer $BUYER_TOKEN" -H "Idempotency-Key: $(idem)" -H "Content-Type: application/json" \
    -d "{\"orderItemId\":\"$ORDER_ITEM_ID\",\"rating\":5,\"comment\":\"OK\"}")
REVIEW_ID=$(echo "$RESP" | jq -r '.data.id')
PRODUCT_ID=$(echo "$RESP" | jq -r '.data.productId')
sleep 2
BEFORE_AVG=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA \
  -c "SELECT avg_rating FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
echo "  ✓ created; product avg=$BEFORE_AVG"

echo "→ S6.2  edit rating 5→1"
curl -sS -X PATCH "$API/reviews/$REVIEW_ID" \
    -H "Authorization: Bearer $BUYER_TOKEN" -H "Content-Type: application/json" \
    -d '{"rating":1}' | jq -e '.data.rating == 1' >/dev/null
sleep 2
AFTER_AVG=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA \
  -c "SELECT avg_rating FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
[ "$(echo "$AFTER_AVG < $BEFORE_AVG" | bc -l 2>/dev/null || echo 0)" = "1" ] || { echo "  ✗ avg did not drop ($BEFORE_AVG → $AFTER_AVG)"; exit 1; }
echo "  ✓ avg moved $BEFORE_AVG → $AFTER_AVG"

echo "→ S6.3  edit count cap (4th edit → 400)"
for i in 2 3 4; do
  STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -X PATCH "$API/reviews/$REVIEW_ID" \
      -H "Authorization: Bearer $BUYER_TOKEN" -H "Content-Type: application/json" \
      -d "{\"rating\":$i}")
  if [ "$i" -lt 4 ]; then
    [ "$STATUS" = "200" ] || { echo "  ✗ edit $i unexpected $STATUS"; exit 1; }
  else
    [ "$STATUS" = "400" ] || { echo "  ✗ 4th edit expected 400, got $STATUS"; exit 1; }
  fi
done
echo "  ✓ editCount cap enforced"

echo "✅ Slice 6 edit smoke: PASS"
