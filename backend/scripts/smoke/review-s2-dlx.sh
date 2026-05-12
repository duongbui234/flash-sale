#!/usr/bin/env bash
# DLX retention smoke — verifies the review.events.dlq is bound to review.events.dlx
# so that failed messages aren't silently dropped.
#
# This is the Phase 10.x "silent drop" gap-closer test (review domain only).
#
# Usage: ensure backend dev is RUNNING and consumer is wired, then run:
#   PROD_ID=<some product uuid> bash backend/scripts/smoke/review-s2-dlx.sh
#
# Strategy:
#   1. publish a deliberately malformed review.created message (productId points to a row that doesn't exist)
#   2. consumer will throw on FOR UPDATE, dispatch will Nack(false) → DLX route
#   3. assert review.events.dlq queue depth >= 1
set -euo pipefail

PROD_ID="${PROD_ID:?set PROD_ID — any UUID works since we want the consumer to fail (we use a definitely-nonexistent one)}"
RABBIT_HOST="${RABBIT_HOST:-localhost}"
RABBIT_USER="${RABBIT_USER:-guest}"
RABBIT_PASS="${RABBIT_PASS:-guest}"

# Use a clearly bogus productId so the consumer fails
BAD_PRODUCT_ID="00000000-0000-0000-0000-000000000000"

echo "→ baseline DLQ depth"
BASELINE=$(docker compose exec -T rabbitmq rabbitmqadmin -u "$RABBIT_USER" -p "$RABBIT_PASS" \
  -f tsv -q list queues name messages | awk -v Q=review.events.dlq '$1==Q {print $2}')
BASELINE=${BASELINE:-0}
echo "  baseline depth = $BASELINE"

echo "→ publishing a malformed review.created event to review.events"
docker compose exec -T rabbitmq rabbitmqadmin -u "$RABBIT_USER" -p "$RABBIT_PASS" publish \
  exchange=review.events routing_key=review.created \
  payload="$(jq -c -n --arg pid "$BAD_PRODUCT_ID" \
    '{eventId:"00000000-0000-0000-0000-000000000001",reviewId:"00000000-0000-0000-0000-000000000002",productId:$pid,userId:"00000000-0000-0000-0000-000000000003",shopId:"00000000-0000-0000-0000-000000000004",orderId:"00000000-0000-0000-0000-000000000005",orderItemId:"00000000-0000-0000-0000-000000000006",rating:5,status:"PUBLISHED",isAutoFlag:false}')" \
  properties='{"delivery_mode":2}'

echo "→ wait for retry (5 attempts × backoff) then DLQ route"
sleep 30

echo "→ check DLQ depth"
DEPTH=$(docker compose exec -T rabbitmq rabbitmqadmin -u "$RABBIT_USER" -p "$RABBIT_PASS" \
  -f tsv -q list queues name messages | awk -v Q=review.events.dlq '$1==Q {print $2}')
DEPTH=${DEPTH:-0}

if [ "$DEPTH" -le "$BASELINE" ]; then
    echo "  ✗ DLQ depth did not increase (baseline=$BASELINE, now=$DEPTH) — silent drop bug!"
    exit 1
fi

echo "  ✓ DLQ retained at least one message ($BASELINE → $DEPTH)"
echo "✅ DLX bind verified — Phase 10.x silent-drop gap CLOSED for review.events"
