# Runbook: FlashSaleOversell

**Severity:** critical
**Team:** oncall
**Source metric:** `flash_sale_stock_remaining < 0`

## Triage (first 5 minutes)

- [ ] Confirm alert is real — query Redis: `GET flash:stock:<campaign_id>:<sku_id>` should match Prometheus gauge value
- [ ] Open Grafana dashboard `flash-sale-overview`, panel "Stock remaining per SKU"
- [ ] Check Lua atomic logs: `grep "flashPurchase" backend/logs/combined.log | tail -50` — any logic violations?
- [ ] Count actual orders vs allocated stock: `SELECT COUNT(*) FROM orders WHERE campaign_id=? AND sku_id=? AND status IN ('PENDING','CONFIRMED')`

## Mitigation

- [ ] **Trigger kill switch immediately**: `PATCH /api/v1/admin/feature-flags/flash_sale_kill_switch enabled=false`
- [ ] Stop accepting new orders → check Redis stock decrement Lua not bypassed
- [ ] Refund/cancel over-allocated orders (oldest order > available stock)
- [ ] Run Phase 9 reconciliation: `POST /api/v1/admin/flash-sale/campaigns/<id>/reconcile`
- [ ] Notify customer service team for customer outreach
- [ ] Escalation: oncall Slack `#flash-sale-alerts` + Phase 9 design team

## Postmortem checklist

- [ ] Root cause analysis written in `docs/postmortems/<YYYY-MM-DD>-oversell.md`
- [ ] Lua script audit — verify atomic decrement still works
- [ ] DB tx vs Redis state divergence root cause
- [ ] Compensation path (DB tx fail → Redis rollback) tested
- [ ] Action items + JIRA tickets logged
