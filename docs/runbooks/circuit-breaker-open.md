# Runbook: CircuitBreakerOpen

**Severity:** critical
**Team:** oncall
**Source metric:** `cb_state == 2` (Phase 13)

## Triage (first 5 minutes)

- [ ] Open Grafana dashboard `resilience`, panel "CB state per target"
- [ ] Identify which breaker is OPEN (label `name`)
- [ ] Check `cb_calls_total{outcome="failure"}` rate — what's causing failures?
- [ ] Targets in project: `momoCharge`, `vnpayCharge`, `rabbitmqPublish`, `esBulkIndex` — corresponding downstream service status
- [ ] Check Kibana logs filtered by service name

## Mitigation

- [ ] If MoMo/VNPay external → check provider status page, contact provider
- [ ] If RabbitMQ → check container health: `docker compose ps rabbitmq`
- [ ] If ES → check cluster: `curl http://localhost:9200/_cluster/health`
- [ ] CB tự transition OPEN → HALF_OPEN sau `resetTimeout` (default 60s). Verify nó đang test.
- [ ] Manual force-close (chỉ khi root cause đã fix): không có API trực tiếp — restart backend pod
- [ ] Escalation: oncall Slack

## Postmortem checklist

- [ ] Root cause analysis
- [ ] Verify CB thresholds (errorThresholdPercentage, volumeThreshold) phù hợp với traffic pattern
- [ ] Consider fallback strategy nếu downstream often down
