# Grafana dashboards

Provisioned via `provisioning/dashboards/default.yml`. JSON files loaded from
`/var/lib/grafana/dashboards` inside container (volume mount).

## Dashboards

- `flash-sale-overview.json` — Active campaigns RPS / p99 / oversell / kill switch
- `api-golden-signals.json` — RED method per route (rate / errors / duration)
- `feature-flags.json` — Eval rate, cache hit ratio, invalidation, kill switch toggles
- `resilience.json` — CB state, retry exhaustion, throttler decisions, shutdown phases
- `infra-host.json` — CPU / memory / disk / network per node (node-exporter)

## Edit workflow

1. Edit in Grafana UI
2. Export JSON via Share → Export → "Save to file"
3. Replace file in this folder
4. `docker compose restart grafana` (provisioning re-applies)

## Manual import (community dashboards)

- Node Exporter Full id=1860 — comprehensive infra dashboard
- NestJS / Express id=11159 — generic HTTP service

## Phase 15 status

Placeholders shipped. **Phase 15 D1 task** = build dashboards via UI + export
JSON (per spec PromQL queries). Skeleton files exist with `"PLACEHOLDER"` title
markers. Replace via Grafana UI editing.
