# Runbooks — Phase 15

Operational playbooks for production alerts (Prometheus → Alertmanager → Slack/Email).

## Template

Each runbook has 3 sections:
1. **Triage** — Confirm alert is real (not flaky metric). Dashboards to check.
2. **Mitigation** — Immediate actions. Escalation contacts.
3. **Postmortem checklist** — RCA + action items.

## Index

| Alert | Runbook | Severity |
|---|---|---|
| FlashSaleKillSwitchToggled | [flash-sale-kill-switch.md](flash-sale-kill-switch.md) | critical |
| FlashSaleOversell | [flash-sale-oversell.md](flash-sale-oversell.md) | critical |
| FlashSaleQueueDepthHigh | [flash-sale-queue-depth.md](flash-sale-queue-depth.md) | warning |
| HighErrorRate | [high-error-rate.md](high-error-rate.md) | critical |
| HighP99Latency | [high-p99-latency.md](high-p99-latency.md) | warning |
| CircuitBreakerOpen | [circuit-breaker-open.md](circuit-breaker-open.md) | critical |
| FeatureFlagEvalErrors | [feature-flag-eval-errors.md](feature-flag-eval-errors.md) | warning |

Stubs are placeholders — fill content when first incident hits.
