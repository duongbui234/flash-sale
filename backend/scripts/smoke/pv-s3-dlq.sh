#!/usr/bin/env bash
set -euo pipefail

echo "→ publish malformed product.created event"
docker compose exec -T rabbitmq rabbitmqadmin -u guest -p guest publish \
    exchange=product.events routing_key=product.created \
    payload='{"eventId":"00000000-0000-0000-0000-000000000001","productId":"INVALID-NOT-UUID"}' \
    properties='{"delivery_mode":2}'

echo "→ wait 30s for retry + DLQ route"
sleep 30

echo "→ check product.events.dlq depth"
DEPTH=$(docker compose exec -T rabbitmq rabbitmqadmin -u guest -p guest \
    -f tsv -q list queues name messages | awk -v Q=product.events.dlq '$1==Q {print $2}')
DEPTH=${DEPTH:-0}
[ "$DEPTH" -ge "1" ] || { echo "  ✗ DLQ depth=$DEPTH (silent drop bug!)"; exit 1; }
echo "  ✓ DLQ retained $DEPTH message(s)"
echo "✅ Slice 3 DLQ smoke: PASS"
