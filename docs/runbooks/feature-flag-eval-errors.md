# Runbook: FeatureFlagEvalErrors

**Severity:** warning
**Team:** backend
**Source metric:** `rate(feature_flag_eval_errors_total[5m]) > 0`

## Triage (first 5 minutes)

- [ ] Open Grafana dashboard `feature-flags`, panel "Eval errors"
- [ ] Identify source from label `source`: `redis` (cache layer) or `pg` (fallback)
- [ ] Check Redis/PG health: `docker compose ps redis postgres pgbouncer`
- [ ] Check Kibana logs filtered by `logger: FeatureFlagsCache` or `FeatureFlagsRepository`
- [ ] Sanity: query DB directly `SELECT count(*) FROM platform.feature_flags` — should return 5+ flags

## Mitigation

- [ ] If `source=redis` → L1 cache still serves; expected degradation. Restart Redis nếu connection issue
- [ ] If `source=pg` → critical: cache miss + PG fail → fail-closed (returns false). Restart PG/PgBouncer
- [ ] If L1 also empty (rare) → backend restart triggers warmL1() from PG
- [ ] Verify Pub/Sub channel `feature-flags:invalidate` still subscribed: check log "Subscribed to channel"
- [ ] Escalation: backend team

## Postmortem checklist

- [ ] Root cause analysis (Redis maintenance? PG migration?)
- [ ] Confirm graceful degradation behavior matches ADR-014 expectations
- [ ] Update runbook with concrete observed failure mode
