# Runbook: FlashSaleQueueDepthHigh

**Severity:** warning
**Team:** backend
**Source metric:** `flash_sale_queue_depth > 1000`

## Triage (first 5 minutes)

- [ ] Confirm alert is real — query Redis: `ZCARD flash:queue:<campaign_id>` should match gauge
- [ ] Open Grafana dashboard `flash-sale-overview`, panel "Queue depth per campaign"
- [ ] Check campaign metadata for `queueBatchSize` + `queueIntervalMs` config
- [ ] Check BullMQ processor logs: `docker logs flashsale_rabbitmq` (queue throughput)

## Mitigation

- [ ] If campaign just started + queue building up → may self-resolve as worker processes (wait 5 min)
- [ ] If queue keeps growing > 10 min → increase batch size: update campaign meta in Redis `flash:campaign:<id>`
- [ ] If worker stuck → restart BullMQ processor: `docker compose restart` backend
- [ ] If user complaints → consider extending checkout token TTL (default 5min) for fairness
- [ ] Escalation: backend team Slack

## Postmortem checklist

- [ ] Root cause analysis (under-sized batch? slow Lua? worker scaling issue?)
- [ ] Adjust default `queueBatchSize` / `queueIntervalMs` for similar campaigns
- [ ] Consider auto-scaling worker count based on queue depth metric
