# ADR-021: Alert severity routing — critical→Slack+Email, warning→Email

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15

## Context

Cần routing rules cho Alertmanager. Tránh alert spam, đảm bảo critical đến oncall ngay.

## Options

**A. All-channel for everything:** Slack + Email + PagerDuty cho mọi severity. Spam.

**B. Severity-based routing (CHỌN):** critical → Slack #flash-sale-alerts + email audit; warning → email only.

**C. Custom per-alert routing:** Mỗi alert một policy. Flexible nhưng maintenance burden.

## Decision

**Option B.** Alertmanager `route` rules match severity label:
- `severity=critical` → Slack (urgent paging) + Email (audit copy, `continue: true`)
- `severity=warning` → Email only (no Slack noise)

Group dedupe theo `(alertname, severity)` 5min window. `repeat_interval: 4h` (don't re-page unless 4h passed).

Inhibit rule: critical fires → warning của cùng alertname suppress.

## Trade-offs

- Cần thẳng tay label severity trong alert rules. Mitigation: review trong PR + alert lint.
- Email-only warnings có thể bị bỏ sót nếu inbox bận. Mitigation: weekly review dashboards.
- Slack webhook URL placeholder cho local dev — production phải fill real webhook + provision K8s secret.

## Regret scenario

Nếu Slack channel spam → tighten threshold (chỉ `severity=critical AND team=oncall`). Reversibility: high (route config change, no code).
