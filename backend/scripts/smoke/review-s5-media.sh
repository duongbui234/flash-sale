#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Slice 5 smoke — review media upload + URL validator
#
# Notes — bucket setup:
#   Project dùng MỘT bucket shared `flashsale` (xem MINIO_BUCKET trong .env),
#   không phải `review-images` / `review-videos` riêng. Bucket này đã được
#   khởi tạo từ bootstrap MinIO compose nên KHÔNG cần `mc mb` ở đây.
#   Nếu cần re-init thủ công:
#     docker compose exec minio mc alias set local http://localhost:9000 rootadmin rootpassword
#     docker compose exec minio mc mb local/flashsale || true
#     docker compose exec minio mc anonymous set download local/flashsale
#
# Covers:
#   1. POST /upload/review-image happy path → trả presignedUrl + objectKey
#   2. POST /upload/review-image với MIME sai → 400
#   3. POST /upload/review-video với MIME sai → 400
#   4. POST /reviews với videoUrl host ngoại lai → 400 (assertMediaUrl)
#
# Required env:
#   BUYER_TOKEN          — JWT có permission review:create
#   ORDER_ITEM_ID        — OrderItem.id COMPLETED chưa review (cho test 4)
#   MINIO_BUCKET         — default 'flashsale'
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

API="${API:-http://localhost:3000/api/v1}"
BUYER_TOKEN="${BUYER_TOKEN:?set BUYER_TOKEN}"
ORDER_ITEM_ID="${ORDER_ITEM_ID:?set ORDER_ITEM_ID (COMPLETED order item, chưa review)}"
MINIO_BUCKET="${MINIO_BUCKET:-flashsale}"

idem() { uuidgen | tr A-F a-f; }

# ─── Test 1: presigned URL for review image (happy path) ────────────────────
echo "═══ TEST 1: POST /upload/review-image happy path ═══"
R=$(curl -sS -X POST "$API/upload/review-image" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"originalName\": \"smoke.jpg\",
    \"mimeType\": \"image/jpeg\",
    \"size\": 102400,
    \"checksum\": \"$(uuidgen)\"
  }")
echo "$R" | jq .
echo "$R" | jq -e '(.presignedUrl // .url) and (.fileObjectId)' >/dev/null \
  || { echo "  ✗ response missing presignedUrl / fileObjectId"; exit 1; }
echo "  ✓ presigned URL issued"

# ─── Test 2: review-image rejects non-image MIME ───────────────────────────
echo "═══ TEST 2: review-image rejects video/mp4 ═══"
HTTP=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/upload/review-image" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"originalName\": \"bad.mp4\",
    \"mimeType\": \"video/mp4\",
    \"size\": 102400,
    \"checksum\": \"$(uuidgen)\"
  }")
[ "$HTTP" = "400" ] || { echo "  ✗ expected 400 for video MIME on image endpoint, got $HTTP"; exit 1; }
echo "  ✓ 400 on wrong MIME"

# ─── Test 3: review-video rejects non-video MIME ───────────────────────────
echo "═══ TEST 3: review-video rejects image/jpeg ═══"
HTTP=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/upload/review-video" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"originalName\": \"bad.jpg\",
    \"mimeType\": \"image/jpeg\",
    \"size\": 102400,
    \"checksum\": \"$(uuidgen)\"
  }")
[ "$HTTP" = "400" ] || { echo "  ✗ expected 400, got $HTTP"; exit 1; }
echo "  ✓ 400 on wrong MIME"

# ─── Test 4: review create rejects foreign-host video URL ───────────────────
echo "═══ TEST 4: ReviewService.assertMediaUrl rejects foreign host ═══"
HTTP=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$API/reviews" \
  -H "Authorization: Bearer $BUYER_TOKEN" \
  -H "Idempotency-Key: $(idem)" \
  -H "Content-Type: application/json" \
  -d "{
    \"orderItemId\": \"$ORDER_ITEM_ID\",
    \"rating\": 5,
    \"comment\": \"smoke\",
    \"videoUrl\": \"https://evil.example.com/$MINIO_BUCKET/clip.mp4\"
  }")
[ "$HTTP" = "400" ] || { echo "  ✗ expected 400 for foreign host, got $HTTP"; exit 1; }
echo "  ✓ 400 on foreign host"

echo "✅ Slice 5 media smoke: PASS"
