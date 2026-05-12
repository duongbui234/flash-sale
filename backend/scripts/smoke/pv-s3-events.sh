#!/usr/bin/env bash
set -euo pipefail
API="${API:-http://localhost:8000/api/v1}"
SELLER_TOKEN="${SELLER_TOKEN:?}"
PRODUCT_ID="${PRODUCT_ID:?một product seller sở hữu}"
PG_USER="${PG_USER:-root}"

echo "→ S3.1 baseline ProductView"
docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -c "
  SELECT id, name, total_stock, updated_at FROM catalog.product_view WHERE id='$PRODUCT_ID'::uuid
"

echo "→ S3.2 update product name qua API"
NEW_NAME="Updated $(date +%s)"
curl -sS -X PATCH -H "Authorization: Bearer $SELLER_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"name\":\"$NEW_NAME\"}" \
    "$API/products/$PRODUCT_ID" | jq -e ".data.name == \"$NEW_NAME\"" >/dev/null

echo "→ wait 2s for consumer drain"
sleep 2

echo "→ S3.3 verify ProductView.name synced"
CACHED_NAME=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c "
  SELECT name FROM catalog.product_view WHERE id='$PRODUCT_ID'::uuid
")
[ "$CACHED_NAME" = "$NEW_NAME" ] || { echo "  ✗ name mismatch: $CACHED_NAME"; exit 1; }
echo "  ✓ ProductView synced"

echo "✅ Slice 3 events smoke: PASS"
