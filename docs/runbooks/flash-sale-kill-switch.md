# Runbook: FlashSaleKillSwitchToggled

**Severity:** critical
**Team:** oncall
**Source metric:** `increase(feature_flag_kill_switch_toggles_total[5m]) > 0`

## Triage (first 5 minutes)

- [ ] Confirm alert is real — open Grafana dashboard `feature-flags`, panel "Kill switch toggles"
- [ ] Check audit log: `SELECT * FROM platform.audit_logs WHERE action='feature_flag.updated' AND entityId IN (SELECT id FROM feature_flags WHERE killSwitch=true) ORDER BY createdAt DESC LIMIT 5`
- [ ] Identify who toggled (`updated_by_id`) and which flag (label `flag`)
- [ ] Verify intentional admin action vs unauthorized access

## Mitigation

- [ ] If unauthorized → revoke admin session, rotate JWT secret, force re-login
- [ ] If intentional kill switch ON (disabling) → verify root cause justifies (oversell? oversold campaign?)
- [ ] If intentional kill switch OFF (re-enabling) → confirm root issue fixed (no further oversell expected)
- [ ] Escalation: oncall Slack channel `#flash-sale-alerts`

## Postmortem checklist

- [ ] Root cause analysis written in `docs/postmortems/<YYYY-MM-DD>-kill-switch-toggle.md`
- [ ] Action items + JIRA tickets logged
- [ ] Update this runbook with concrete mitigation steps based on incident learning
