#!/usr/bin/env bash
set -euo pipefail

API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?set BUYER_TOKEN to a JWT for a buyer who has a COMPLETED order}"
ORDER_ITEM_ID="${ORDER_ITEM_ID:?set to an OrderItem.id from a COMPLETED order that has not yet been reviewed}"
PG_USER="${PG_USER:-root}"

idem() { uuidgen | tr A-F a-f; }

PRODUCT_ID=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA \
  -c "SELECT ps.product_id FROM trading.order_items oi JOIN catalog.product_skus ps ON ps.id = oi.sku_id WHERE oi.id='$ORDER_ITEM_ID'::uuid LIMIT 1")
echo "→ product: $PRODUCT_ID"

echo "→ baseline aggregate"
docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -c \
  "SELECT id, avg_rating, review_count, star_distribution FROM catalog.products WHERE id='$PRODUCT_ID'::uuid"

BEFORE_CNT=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA \
  -c "SELECT review_count FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")

echo "→ submit review (rating=4)"
curl -sS -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$ORDER_ITEM_ID\",\"rating\":4,\"comment\":\"OK\"}" | jq -e '.success == true' >/dev/null

echo "→ wait for consumer to drain (2s)"
sleep 2

echo "→ assert aggregate updated"
AVG=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c \
  "SELECT avg_rating FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
CNT=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c \
  "SELECT review_count FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
DIST=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c \
  "SELECT star_distribution::text FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")

[ "$CNT" -gt "$BEFORE_CNT" ] || { echo "  ✗ review_count did not increase ($BEFORE_CNT → $CNT)"; exit 1; }
[ -n "$AVG" ] && [ "$AVG" != " " ] || { echo "  ✗ avg_rating still NULL"; exit 1; }
echo "$DIST" | jq -e '."4" >= 1' >/dev/null || { echo "  ✗ distribution[4] not incremented (got: $DIST)"; exit 1; }

echo "  ✓ review_count: $BEFORE_CNT → $CNT"
echo "  ✓ avg_rating: $AVG"
echo "  ✓ distribution: $DIST"
echo "✅ Slice 2 aggregation smoke: PASS"
