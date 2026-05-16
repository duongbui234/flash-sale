#!/usr/bin/env bash
set -euo pipefail
API="${API:-http://localhost:8000/api/v1}"
ADMIN_TOKEN="${ADMIN_TOKEN:?ADMIN JWT}"
PG_USER="${PG_USER:-root}"

echo "→ S2.1 pick 3 random product"
PRODUCT_IDS=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c "
  SELECT id FROM catalog.products WHERE deleted = 0 ORDER BY RANDOM() LIMIT 3
")

for PID in $PRODUCT_IDS; do
    echo "→ rebuild $PID"
    STATUS=$(curl -sS -o /tmp/pv-rebuild.json -w "%{http_code}" -X POST "$API/admin/product-view/$PID/rebuild" \
        -H "Authorization: Bearer $ADMIN_TOKEN")
    [ "$STATUS" = "201" ] || [ "$STATUS" = "200" ] || { echo "  ✗ rebuild failed: $STATUS"; cat /tmp/pv-rebuild.json; exit 1; }

    docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -c "
      SELECT pv.id, pv.min_price, pv.max_price, pv.total_stock, pv.avg_rating
      FROM catalog.product_view pv WHERE pv.id = '$PID'::uuid
    "
done

echo "✅ Slice 2 rebuild smoke: PASS"
