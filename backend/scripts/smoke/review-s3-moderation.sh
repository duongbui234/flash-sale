#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Slice 3 smoke — moderation flow
#
# Covers:
#   1. Profanity auto-FLAG at create-time (review with banned word → FLAGGED status)
#   2. User-report endpoint (3 reports in 24h → auto-FLAG)
#   3. Admin queue (GET /admin/reviews/queue) returns FLAGGED rows
#   4. Admin moderate (PATCH /admin/reviews/:id/status) PUBLISHED↔HIDDEN
#      → emits review.status_changed → aggregator adjusts avg_rating + review_count
#
# Required env:
#   BUYER_TOKEN          — JWT của buyer có COMPLETED order
#   ORDER_ITEM_ID_PROFAN — OrderItem.id (chưa review) dùng cho test profanity
#   ORDER_ITEM_ID_REPORT — OrderItem.id (chưa review) dùng cho test user-report
#   REPORTER_TOKEN_1,2,3 — 3 JWT của 3 user khác (không trùng owner) để report
#   ADMIN_TOKEN          — JWT có permission review:moderate
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?set BUYER_TOKEN}"
ORDER_ITEM_ID_PROFAN="${ORDER_ITEM_ID_PROFAN:?set ORDER_ITEM_ID_PROFAN}"
ORDER_ITEM_ID_REPORT="${ORDER_ITEM_ID_REPORT:?set ORDER_ITEM_ID_REPORT}"
REPORTER_TOKEN_1="${REPORTER_TOKEN_1:?set REPORTER_TOKEN_1}"
REPORTER_TOKEN_2="${REPORTER_TOKEN_2:?set REPORTER_TOKEN_2}"
REPORTER_TOKEN_3="${REPORTER_TOKEN_3:?set REPORTER_TOKEN_3}"
ADMIN_TOKEN="${ADMIN_TOKEN:?set ADMIN_TOKEN}"
PG_USER="${PG_USER:-root}"

idem() { uuidgen | tr A-F a-f; }

q() { docker compose exec -T postgres psql -U "$PG_USER" -d flashsale -tA -c "$1"; }

# ─── Test 1: profanity auto-FLAG ────────────────────────────────────────────
echo "═══ TEST 1: profanity auto-FLAG ═══"

echo "→ POST /reviews with banned word 'fuck' (heavy → should FLAG)"
PROFAN_REVIEW=$(curl -sS -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$ORDER_ITEM_ID_PROFAN\",\"rating\":1,\"comment\":\"This product is fuck terrible\"}")
echo "$PROFAN_REVIEW" | jq .

PROFAN_REVIEW_ID=$(echo "$PROFAN_REVIEW" | jq -r '.data.id')
PROFAN_STATUS=$(echo "$PROFAN_REVIEW" | jq -r '.data.status')
[ "$PROFAN_STATUS" = "FLAGGED" ] || { echo "  ✗ expected FLAGGED, got $PROFAN_STATUS"; exit 1; }

echo "→ verify profanityHits persisted in DB"
HITS=$(q "SELECT profanity_hits::text FROM catalog.product_reviews WHERE id='$PROFAN_REVIEW_ID'::uuid")
echo "  profanityHits: $HITS"
echo "$HITS" | jq -e '.hits | length > 0' >/dev/null || { echo "  ✗ profanity_hits empty"; exit 1; }

echo "  ✓ auto-FLAG profanity works"

# ─── Test 2: user-report → auto-FLAG at 3 reports ─────────────────────────
echo "═══ TEST 2: user-report auto-FLAG ═══"

echo "→ create a clean review (no profanity → PUBLISHED)"
CLEAN_REVIEW=$(curl -sS -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{\"orderItemId\":\"$ORDER_ITEM_ID_REPORT\",\"rating\":3,\"comment\":\"meh\"}")
CLEAN_ID=$(echo "$CLEAN_REVIEW" | jq -r '.data.id')
[ "$(echo "$CLEAN_REVIEW" | jq -r '.data.status')" = "PUBLISHED" ] || { echo "  ✗ clean review not PUBLISHED"; exit 1; }
echo "  → reviewId=$CLEAN_ID PUBLISHED"

echo "→ submit 3 reports from 3 different users"
for TOK in "$REPORTER_TOKEN_1" "$REPORTER_TOKEN_2" "$REPORTER_TOKEN_3"; do
  curl -sS -X POST "$API/reviews/$CLEAN_ID/reports" \
    -H "Authorization: Bearer $TOK" \
    -H "Content-Type: application/json" \
    -d '{"reason":"SPAM","detail":"smoke test"}' -o /dev/null -w "  → POST /reports HTTP %{http_code}\n"
done

echo "→ wait 1s + check status"
sleep 1
STATUS_NOW=$(q "SELECT status FROM catalog.product_reviews WHERE id='$CLEAN_ID'::uuid")
[ "$STATUS_NOW" = "FLAGGED" ] || { echo "  ✗ expected FLAGGED after 3 reports, got $STATUS_NOW"; exit 1; }
echo "  ✓ auto-FLAG at 3 reports"

# ─── Test 3: admin queue ────────────────────────────────────────────────────
echo "═══ TEST 3: admin moderation queue ═══"

QUEUE=$(curl -sS "$API/admin/reviews/queue" -H "Authorization: Bearer $ADMIN_TOKEN")
echo "$QUEUE" | jq '.data.items | length'
echo "$QUEUE" | jq -e ".data.items | map(.id) | index(\"$PROFAN_REVIEW_ID\")" >/dev/null \
  || { echo "  ✗ profanity-flagged review not in queue"; exit 1; }
echo "$QUEUE" | jq -e ".data.items | map(.id) | index(\"$CLEAN_ID\")" >/dev/null \
  || { echo "  ✗ report-flagged review not in queue"; exit 1; }
echo "  ✓ both FLAGGED reviews visible in admin queue"

# ─── Test 4: admin moderate → status_changed → aggregate ──────────────────
echo "═══ TEST 4: admin PATCH → HIDDEN → status_changed ═══"

PRODUCT_ID=$(q "SELECT product_id FROM catalog.product_reviews WHERE id='$PROFAN_REVIEW_ID'::uuid")
echo "→ product: $PRODUCT_ID"

# Restore profanity review to PUBLISHED first so we can test PUBLISHED→HIDDEN delta
echo "→ PATCH admin/reviews/$PROFAN_REVIEW_ID/status = PUBLISHED (restore)"
curl -sS -X PATCH "$API/admin/reviews/$PROFAN_REVIEW_ID/status" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"PUBLISHED"}' | jq '.data.status'
sleep 2

BEFORE_CNT=$(q "SELECT review_count FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
echo "  review_count after PUBLISH: $BEFORE_CNT"

echo "→ PATCH admin/reviews/$PROFAN_REVIEW_ID/status = HIDDEN"
curl -sS -X PATCH "$API/admin/reviews/$PROFAN_REVIEW_ID/status" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"HIDDEN"}' | jq '.data.status'
sleep 2

AFTER_CNT=$(q "SELECT review_count FROM catalog.products WHERE id='$PRODUCT_ID'::uuid")
echo "  review_count after HIDE: $AFTER_CNT"

[ "$AFTER_CNT" -lt "$BEFORE_CNT" ] || { echo "  ✗ review_count did not decrease after HIDE"; exit 1; }
echo "  ✓ status_changed → aggregator removed review on HIDE"

echo "✅ Slice 3 moderation smoke: PASS"
