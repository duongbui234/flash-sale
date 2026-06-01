# Runbook: HighErrorRate

**Severity:** critical
**Team:** oncall
**Source metric:** `sum(rate(http_requests_total{status_code=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) > 0.05`

## Triage (first 5 minutes)

- [ ] Open Grafana dashboard `api-golden-signals`, panel "5xx by route"
- [ ] Identify which route is failing — concentrated or broad?
- [ ] Check Kibana logs filtered by `level: ERROR` within last 10 min
- [ ] Check recent deploys: `git log --since="30 minutes ago"` — anything suspicious?
- [ ] Check Phase 13 CB state: any breaker OPEN? `cb_state` gauge

## Mitigation

- [ ] If specific route → check downstream dependency (DB, Redis, MoMo, VNPay, ES)
- [ ] If broad → check infra (DB connection pool exhausted? Redis OOM?)
- [ ] If recent deploy → rollback: `kubectl rollout undo deployment/flash-sale-api -n flash-sale-prod`
- [ ] If CB OPEN → wait for half-open transition OR force close after fixing root cause
- [ ] Escalation: oncall Slack

## Postmortem checklist

- [ ] Root cause analysis written
- [ ] Add alert refinement (per-route error rate?)
- [ ] Add downstream health checks if missing
