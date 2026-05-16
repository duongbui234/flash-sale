#!/usr/bin/env bash
set -euo pipefail
PG_USER="${PG_USER:-root}"

echo "→ drift check 4 fields (name, status, shop_name, rating)"
DRIFT=$(docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c "
  WITH truth AS (
    SELECT p.id, p.name AS p_name, p.status AS p_status, s.name AS p_shop_name,
           p.avg_rating AS p_avg, p.review_count AS p_cnt
    FROM catalog.products p
    JOIN catalog.shops s ON s.id = p.shop_id
    WHERE p.deleted = 0
  )
  SELECT COUNT(*) FROM catalog.product_view pv
  JOIN truth t USING (id)
  WHERE pv.name <> t.p_name
     OR pv.status <> t.p_status
     OR pv.shop_name <> t.p_shop_name
     OR COALESCE(pv.avg_rating::text, '') <> COALESCE(t.p_avg::text, '')
     OR pv.review_count <> t.p_cnt
")
[ "$DRIFT" = "0" ] || { echo "  ✗ $DRIFT row drift"; exit 1; }
echo "  ✓ no drift"
echo "✅ Slice 3 drift smoke: PASS"
