# Phase 15 Smoke Tests

7 smoke scripts verifying observability stack. Standalone TS, exit 0=PASS / 1=FAIL.

## Categories

| # | Test | Requires |
|---|---|---|
| 01 | /api/v1/metrics endpoint exposes Prometheus format | backend running |
| 02 | Prometheus scrapes flash-sale-api target up | docker-compose obs up + backend |
| 03 | Grafana has 3 datasources provisioned | docker-compose obs up |
| 04 | Logstash → ES log ingestion roundtrip | logstash + ES up |
| 05 | APM Server receives OTEL traces | backend với OTEL_EXPORTER_OTLP_ENDPOINT + APM integration installed |
| 06 | Alertmanager receives + routes alerts | alertmanager up |
| 07 | Grafana renders provisioned dashboards | grafana up |

## Setup

```bash
# 1. Start observability stack
docker compose up -d prometheus alertmanager grafana logstash apm-server elasticsearch

# 2. Boot backend với envs
export LOG_ELASTICSEARCH_URL=http://localhost:9200
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
cd backend && pnpm start:dev

# 3. Wait for scrape (>30s) rồi run smokes
sleep 45
for f in scripts/smoke/phase-15/0[1-7]*.ts; do
  echo "=== $f ==="
  pnpm tsx "$f"
done
```

## Notes

- Smoke 04 uses Logstash TCP port **5001** (host) → 5000 (container). Port 5000 mặc định conflict với macOS AirPlay Receiver.
- Smoke 05 will print SKIP nếu APM integration chưa cài (cần Kibana UI bước này first-time setup).
- All HTTP smokes use unique markers với `Date.now()` để avoid collision.
