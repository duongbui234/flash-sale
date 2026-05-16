#!/usr/bin/env bash
set -euo pipefail
API="${API:-http://localhost:8000/api/v1}"
PG_USER="${PG_USER:-root}"

echo "→ S4.1 default listing"
RESP=$(curl -sS "$API/products?limit=5")
echo "$RESP" | jq -e '.data.items | length > 0' >/dev/null
FIRST=$(echo "$RESP" | jq -r '.data.items[0] | "min=\(.minPrice) max=\(.maxPrice) stock=\(.totalStock) avgRating=\(.avgRating)"')
echo "  ✓ default list returns items, first: $FIRST"

echo "→ S4.2 sort=popular"
curl -sS "$API/products?sort=popular&limit=5" | jq -e '.data.items | length > 0' >/dev/null
echo "  ✓ popular sort returns rows"

echo "→ S4.3 sort=price_asc — verify monotonic ascending"
curl -sS "$API/products?sort=price_asc&limit=5" \
    | jq -e '.data.items | [.[].minPrice | tonumber? // 0] | . == sort' >/dev/null
echo "  ✓ price_asc sorted correctly"

echo "→ S4.4 filter isFlashSale=true"
COUNT=$(curl -sS "$API/products?isFlashSale=true&limit=5" | jq '.data.items | length')
echo "  ✓ flash sale filter returned $COUNT items (0 OK if no active campaigns in seed)"

echo "→ S4.5 filter categoryId"
CATEGORY_ID=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c "SELECT id FROM catalog.categories LIMIT 1")
if [ -n "$CATEGORY_ID" ]; then
    curl -sS "$API/products?categoryId=$CATEGORY_ID&limit=5" \
        | jq -e ".data.items | all(.categoryId == \"$CATEGORY_ID\")" >/dev/null
    echo "  ✓ category filter all match"
fi

echo "→ S4.6 detail 2-step"
PID=$(echo "$RESP" | jq -r '.data.items[0].id')
DETAIL=$(curl -sS "$API/products/$PID")
echo "$DETAIL" | jq -e '.data.id == "'$PID'" and .data.attributes != null and .data.skus != null' >/dev/null
echo "  ✓ detail merges view + variants"

echo "✅ Slice 4 listing smoke: PASS"
