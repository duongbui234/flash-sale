# Runbook: HighP99Latency

**Severity:** warning
**Team:** backend
**Source metric:** `histogram_quantile(0.99, http_request_duration_seconds_bucket) > 2` (per route, 5min window)

## Triage (first 5 minutes)

- [ ] Open Grafana dashboard `api-golden-signals`, panel "P99 duration"
- [ ] Identify slow route from label `route`
- [ ] Open Kibana APM, filter by `service.name=flash-sale-backend` + `transaction.duration > 2000ms` — see breakdown
- [ ] Check DB slow queries: `SELECT * FROM pg_stat_activity WHERE state='active' AND now() - query_start > '2s' ORDER BY query_start`
- [ ] Check Redis latency: `redis-cli --latency-history -i 1`

## Mitigation

- [ ] If DB → check missing index, query plan with `EXPLAIN ANALYZE`
- [ ] If ES → check Phase 11 search circuit breaker, query complexity
- [ ] If external API (MoMo/VNPay) → check Phase 13 CB metrics
- [ ] If GC pressure → check `flash_sale_nodejs_gc_duration_seconds`
- [ ] Escalation: backend team

## Postmortem checklist

- [ ] Root cause analysis
- [ ] Add tracing span around hotspot if missing
- [ ] Consider caching layer for hot read paths
