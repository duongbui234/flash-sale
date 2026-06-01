# Prometheus config

- `prometheus.yml` — scrape config + alertmanager wiring
- `alerts/*.rules.yml` — alert rule groups (flash-sale, http, infra)

## Local scrape target

`host.docker.internal:8000` works on Docker Desktop (macOS/Win). For Linux
docker-compose, add `extra_hosts: ['host.docker.internal:host-gateway']` to
the prometheus service (already in docker-compose.yml).

Path: `/api/v1/metrics` (global prefix `api/v1`).

## Reload config without restart

```bash
docker compose kill -s HUP prometheus
```

## Verify scrape

```bash
curl http://localhost:9090/api/v1/targets | jq '.data.activeTargets[] | {job: .labels.job, health: .health}'
```
