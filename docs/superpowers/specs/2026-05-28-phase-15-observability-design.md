# Phase 15 — Observability (Design Spec)

> **Status:** Approved brainstorm (2026-05-28). Implementation plan tách riêng sau.
> **Stage:** 2 — Production Hardening
> **Dependencies:** Phase 13 (resilience + lifecycle + throttler metrics đã instrument), Phase 14 (feature-flags metrics đã instrument)
> **Stack:** ELK 8.13 (Elasticsearch + Logstash + Kibana + APM Server) + Prometheus 2.51 + Grafana 10.4 + Alertmanager 0.27 + node-exporter 1.7
> **Tools:** OpenTelemetry SDK (existing, Phase 13), prom-client (existing), winston (existing)

---

## 0. Mục tiêu

Cuối Phase 15 hệ thống có 3 pillars observability đầy đủ:

1. **Metrics** — Prometheus scrape `/metrics` endpoint + Grafana dashboards + alert rules
2. **Logs** — Winston JSON → Logstash → Elasticsearch → Kibana
3. **Traces** — OTEL SDK → APM Server → Elasticsearch → Kibana APM UI

Plus **Alerting** routing critical → Slack, warning → email qua Alertmanager.

**Out of scope** (defer to phases khác):
- Grafana Loki/Tempo (đã chọn ELK)
- Helm chart deploy (Kustomize manifests pattern Phase 14)
- NetworkPolicy hardening obs namespace (Phase 16 — Security)
- Postgres/Redis/RabbitMQ exporters (Phase 16+, low priority — golden signals đủ)
- OAuth2 auth proxy cho Grafana/Kibana (Phase 16)
- Synthetic monitoring / Blackbox exporter (Phase 17 — Load test)
- ES ILM policy automation qua Curator (built-in ILM đủ)
- Multi-tenant Grafana orgs (Stage 3 microservices)
- FinOps cost monitoring (production launch)

---

## 1. Architecture

```
            ┌──────────────────────────────────────────────────┐
            │            NestJS Backend (flash-sale-api)        │
            │  metrics: prom-client    logs: winston JSON       │
            │  traces: OTEL SDK (existing)                      │
            └──────────────────────────────────────────────────┘
                   │              │                    │
        scrape pull│         push │                    │ OTLP HTTP
                   ▼              ▼                    ▼
            ┌──────────┐  ┌──────────────┐    ┌──────────────┐
            │Prometheus│  │  Logstash    │    │  APM Server  │
            │ :9090    │  │  beats:5044  │    │  :8200       │
            └──────────┘  │  tcp:5000    │    └──────────────┘
                   │      └──────────────┘             │
                   │              │                    │
                   │              └────┐         ┌─────┘
                   │                   ▼         ▼
                   │            ┌─────────────────────┐
                   │            │   Elasticsearch     │
                   │            │   (logs + APM)      │
                   │            │   reuse local /     │
                   │            │   separate K8s      │
                   │            └─────────────────────┘
                   │                       │
                   ▼                       ▼
            ┌──────────┐            ┌──────────┐
            │ Grafana  │            │  Kibana  │
            │  :3001   │            │  :5601   │
            │ + alerts │            │ + APM UI │
            └──────────┘            └──────────┘
                   │
                   ▼
            ┌────────────────┐
            │ Alertmanager   │
            │ :9093          │
            │ Slack + Email  │
            └────────────────┘
```

### 1.1 Decisions chốt

| | Choice | Rationale |
|---|---|---|
| Stack | ELK + Prom + Grafana | User chọn ELK theo spec gốc; OTEL forward to Elastic APM |
| Deploy | Local docker-compose + K8s manifests parallel | Dev experience + production-ready |
| Tracing backend | Elastic APM (OTEL OTLP → APM Server) | Single-pane-of-glass với logs trong Kibana |
| ES cluster | Local reuse `fs-elasticsearch` / K8s separate `es-monitoring` | Tách prod nhưng tiết kiệm RAM dev |
| Alerting | Slack critical + Email warning qua Alertmanager | Tier severity, không spam |
| Manifests | Kustomize (không Helm) | Đồng bộ Phase 14 pattern |

---

## 2. NestJS-side changes (Section 1 brainstorm)

### 2.1 `/metrics` endpoint

Mỗi module Phase 13/14 đã instrument prom-client metrics nhưng **chưa expose qua HTTP**. Phải thêm controller:

**File:** `backend/src/observability/metrics.controller.ts`

```ts
import { Controller, Get, Header } from '@nestjs/common';
import { register } from 'prom-client';
import { Public } from 'src/common/decorators/public.decorator';

@Controller()
export class MetricsController {
    @Get('metrics')
    @Public()
    @Header('Content-Type', register.contentType)
    async metrics(): Promise<string> {
        return register.metrics();
    }
}
```

### 2.2 Registry unification

Hiện trạng:
- `resilience.metrics.ts`: `new Registry()` riêng + `registers: [this.registry]`
- `lifecycle.metrics.ts`: same pattern
- `throttler.metrics.ts`: same pattern
- `feature-flags.metrics.ts` (Phase 14): default `register` từ prom-client

**Migration:** Convert tất cả 3 module Phase 13 sang default `register`. Lý do: `/metrics` endpoint dùng `register.metrics()` chỉ thấy default registry. Alternative `Registry.merge()` phức tạp hơn, không cần thiết.

**Files cần edit:**
- `backend/src/resilience/resilience.metrics.ts` — bỏ `private readonly registry = new Registry()`, đổi `registers: [this.registry]` → `registers: [register]`
- `backend/src/lifecycle/lifecycle.metrics.ts` — same
- `backend/src/throttler/throttler.metrics.ts` — same

### 2.3 Default Node.js metrics

Thêm `collectDefaultMetrics({ register })` trong `ObservabilityModule.onModuleInit`:

```ts
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { collectDefaultMetrics, register } from 'prom-client';
import { MetricsController } from './metrics.controller';

@Global()
@Module({ controllers: [MetricsController] })
export class ObservabilityModule implements OnModuleInit {
    onModuleInit() {
        collectDefaultMetrics({ register, prefix: 'flash_sale_' });
    }
}
```

Tự động expose:
- `flash_sale_process_cpu_seconds_total`
- `flash_sale_nodejs_heap_size_total_bytes`
- `flash_sale_nodejs_eventloop_lag_seconds`
- `flash_sale_nodejs_active_handles`

### 2.4 HTTP metrics middleware

Task-v2 yêu cầu `http_request_duration_seconds`. Hiện chưa có. Thêm middleware:

**File:** `backend/src/observability/http-metrics.middleware.ts`

```ts
import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { Histogram, Counter, register } from 'prom-client';

@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
    private readonly duration = new Histogram({
        name: 'http_request_duration_seconds',
        help: 'HTTP request duration in seconds',
        labelNames: ['method', 'route', 'status_code'] as const,
        buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
        registers: [register],
    });

    private readonly total = new Counter({
        name: 'http_requests_total',
        help: 'Total HTTP requests',
        labelNames: ['method', 'route', 'status_code'] as const,
        registers: [register],
    });

    use(req: Request, res: Response, next: NextFunction) {
        const start = Date.now();
        res.on('finish', () => {
            const route = (req.route?.path as string | undefined) ?? req.path;
            const labels = {
                method: req.method,
                route,
                status_code: String(res.statusCode),
            };
            this.duration.observe(labels, (Date.now() - start) / 1000);
            this.total.inc(labels);
        });
        next();
    }
}
```

Wire qua `AppModule.configure(consumer)`:

```ts
consumer
    .apply(CorrelationIdMiddleware, DrainTrackerMiddleware, HttpMetricsMiddleware)
    .forRoutes('*');
```

### 2.5 Winston Logstash transport

**Package:** `winston-elasticsearch` (direct ES, không qua Logstash trung gian — đỡ 1 hop).

> **Lưu ý:** Spec task-v2 nói "Logstash transport" nhưng pattern modern là Winston → ES trực tiếp (đỡ Logstash bottleneck). Logstash vẫn deploy để xử lý logs từ K8s pods qua Filebeat. ADR-018 ghi quyết định.

**File:** `backend/src/core/logger/winston.config.ts` — append transport (conditional):

```ts
import { ElasticsearchTransport } from 'winston-elasticsearch';

const transports: TransportType[] = [
    new winston.transports.Console({ format: ... }),
];

if (process.env.LOG_ELASTICSEARCH_URL) {
    transports.push(new ElasticsearchTransport({
        level: 'info',
        clientOpts: { node: process.env.LOG_ELASTICSEARCH_URL },
        indexPrefix: 'logs-flash-sale',
        indexSuffixPattern: 'YYYY.MM.DD',
        ensureMappingTemplate: true,
    }));
}
```

Env: `LOG_ELASTICSEARCH_URL=http://elasticsearch:9200` enable. Empty → console only (dev).

### 2.6 OTEL OTLP exporter → APM Server

Edit `backend/src/observability/tracing.ts`:

```ts
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

const otlpEndpoint = process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
if (otlpEndpoint) {
    sdkConfig.traceExporter = new OTLPTraceExporter({
        url: `${otlpEndpoint}/v1/traces`,
    });
}
```

Env: `OTEL_EXPORTER_OTLP_ENDPOINT=http://apm-server:8200` enable. Console exporter giữ behind `OTEL_DEV_TRACES=1` (existing).

### 2.7 Missing domain gauges (Section 4.5)

Phase 9 reconcile + Phase 15 dashboards reference 2 metrics chưa exist:

**`flash_sale_stock_remaining`** (gauge, per-campaign):
- File: `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts`
- Emit during reconcile tick (already runs periodically)
- Label: `campaign_id`

**`flash_sale_queue_depth`** (gauge, per-campaign):
- File: `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts`
- Emit qua scheduled tick (30s)
- Label: `campaign_id`

Both go in new `backend/src/modules/flash-sale/flash-sale.metrics.ts` module shared.

### 2.8 Config + env validation

Add to `backend/src/config/env.validation.ts`:

```ts
LOG_ELASTICSEARCH_URL: Joi.string().uri().optional().allow(''),
OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string().uri().optional().allow(''),
```

Add to `backend/.env.example`:

```
# Phase 15 — Observability
LOG_ELASTICSEARCH_URL=http://localhost:9200
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
```

---

## 3. Local docker-compose stack (Section 2 brainstorm)

### 3.1 Services thêm vào `docker-compose.yml`

| Service | Image | Port (host:container) | Mục đích |
|---|---|---|---|
| `logstash` | `docker.elastic.co/logstash/logstash:8.13.0` | 5044:5044, 5000:5000, 9600:9600 | Log pipeline → ES (Filebeat + TCP) |
| `apm-server` | `docker.elastic.co/apm/apm-server:8.13.0` | 8200:8200 | OTLP intake → ES |
| `prometheus` | `prom/prometheus:v2.51.0` | 9090:9090 | Metrics scrape + storage 15d |
| `grafana` | `grafana/grafana:10.4.0` | 3001:3000 | Dashboards + alerts UI |
| `alertmanager` | `prom/alertmanager:v0.27.0` | 9093:9093 | Routing Slack + Email |
| `node-exporter` | `prom/node-exporter:v1.7.0` | 9100:9100 | Host metrics |

> Phase 11 `fs-elasticsearch` + `fs-kibana` đã chạy → reuse, không restart.

### 3.2 Volumes

```yaml
volumes:
  prometheus-data:      # 15d retention
  grafana-data:         # dashboards + alerts persist
  alertmanager-data:    # alert state + silences
```

### 3.3 Healthchecks

Mỗi service có `healthcheck:` directive với curl/wget check. Docker compose waits cho `service_healthy` trước khi start backend (qua `depends_on`).

### 3.4 Config files trong repo

```
docker/observability/
├── logstash/
│   ├── logstash.yml
│   └── pipeline/flash-sale.conf
├── apm-server/apm-server.yml
├── prometheus/
│   ├── prometheus.yml
│   ├── alerts/{flash-sale,http,infra}.rules.yml
│   └── README.md
├── grafana/
│   ├── grafana.ini
│   ├── provisioning/
│   │   ├── datasources/{prometheus,elasticsearch,alertmanager}.yml
│   │   ├── dashboards/default.yml
│   │   └── alerting/{contact-points,policies}.yml
│   └── dashboards/
│       ├── flash-sale-overview.json
│       ├── api-golden-signals.json
│       ├── feature-flags.json
│       ├── resilience.json
│       ├── infra-host.json
│       └── README.md
└── alertmanager/alertmanager.yml
```

### 3.5 Logstash pipeline — `docker/observability/logstash/pipeline/flash-sale.conf`

```ruby
input {
  beats { port => 5044 }
  tcp {
    port => 5000
    codec => json_lines
  }
}

filter {
  if [trace] {
    mutate { rename => { "[trace][id]" => "trace_id" } }
  }
  date {
    match => ["timestamp", "ISO8601"]
    target => "@timestamp"
  }
}

output {
  elasticsearch {
    hosts => ["http://elasticsearch:9200"]
    index => "logs-flash-sale-%{+YYYY.MM.dd}"
    ilm_enabled => true
    ilm_rollover_alias => "logs-flash-sale"
  }
}
```

ILM policy: hot 7d → warm 14d → delete 30d.

### 3.6 Prometheus config — `docker/observability/prometheus/prometheus.yml`

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: 'flash-sale-api'
    metrics_path: '/metrics'
    static_configs:
      - targets: ['host.docker.internal:8000']
  - job_name: 'node-exporter'
    static_configs:
      - targets: ['node-exporter:9100']
  - job_name: 'prometheus'
    static_configs:
      - targets: ['localhost:9090']

rule_files:
  - '/etc/prometheus/alerts/*.rules.yml'

alerting:
  alertmanagers:
    - static_configs:
        - targets: ['alertmanager:9093']
```

> `host.docker.internal:8000` works on Docker Desktop (macOS/Win). Linux: add `extra_hosts: ['host.docker.internal:host-gateway']`.

### 3.7 Port assignments

| Service | Host port | Reason |
|---|---|---|
| Grafana | **3001** | Tránh conflict với Next.js frontend (3000) |
| Prometheus | 9090 | Standard |
| Alertmanager | 9093 | Standard |
| Kibana | 5601 | Existing |
| Logstash | 5044, 5000 | beats + tcp inputs |
| APM Server | 8200 | Standard |
| node-exporter | 9100 | Standard |

---

## 4. K8s manifests (Section 3 brainstorm)

### 4.1 Layout

```
deploy/k8s/observability/
├── base/
│   ├── kustomization.yaml
│   ├── namespace.yaml                  # namespace: observability
│   ├── elasticsearch/
│   │   ├── statefulset.yaml            # 1 node base
│   │   ├── service.yaml                # es-monitoring:9200
│   │   ├── configmap.yaml
│   │   └── pvc.yaml                    # 50Gi base
│   ├── logstash/
│   │   ├── deployment.yaml             # 2 replicas
│   │   ├── service.yaml                # :5044, :5000
│   │   └── configmap-pipeline.yaml
│   ├── kibana/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   └── ingress.yaml                # kibana.flashsale.vn private
│   ├── apm-server/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   └── configmap.yaml
│   ├── prometheus/
│   │   ├── statefulset.yaml
│   │   ├── service.yaml
│   │   ├── configmap.yaml
│   │   ├── alerts-configmap.yaml
│   │   ├── rbac.yaml                   # SA + ClusterRole cho k8s SD
│   │   └── pvc.yaml
│   ├── grafana/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   ├── ingress.yaml                # grafana.flashsale.vn private
│   │   ├── pvc.yaml
│   │   ├── configmap-datasources.yaml
│   │   ├── configmap-dashboards.yaml
│   │   └── secret.example.yaml         # admin pw + Slack webhook
│   ├── alertmanager/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   ├── configmap.yaml
│   │   ├── secret.example.yaml         # SMTP + Slack
│   │   └── pvc.yaml
│   └── node-exporter/
│       └── daemonset.yaml              # 1 pod per node, hostNetwork
└── overlays/
    ├── dev/kustomization.yaml          # 1 ES, smaller resources
    ├── staging/kustomization.yaml
    └── prod/kustomization.yaml         # 3 ES nodes, full resources
```

### 4.2 ES separate (per decision)

Khác local (reuse). K8s `es-monitoring` riêng trong namespace `observability`. Phase 11 search ES vẫn ở namespace `flash-sale`. **Lý do:** log volume cao → tách prevent impact search latency.

### 4.3 Prometheus k8s service discovery

```yaml
scrape_configs:
  - job_name: 'flash-sale-api-pods'
    kubernetes_sd_configs:
      - role: pod
        namespaces:
          names: [flash-sale, flash-sale-dev, flash-sale-staging, flash-sale-prod]
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: 'true'
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_port]
        action: replace
        target_label: __address__
        regex: (.+)
        replacement: ${1}:$1
      - source_labels: [__meta_kubernetes_namespace]
        target_label: namespace
      - source_labels: [__meta_kubernetes_pod_name]
        target_label: pod
```

### 4.4 Backend deployment update (Phase 14 file)

Edit `deploy/k8s/base/deployment.yaml`:

```yaml
spec:
  template:
    metadata:
      labels: {app: flash-sale-api}
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "3000"
        prometheus.io/path: "/metrics"
```

### 4.5 Ingress private access

Kibana + Grafana ingress với annotation `nginx.ingress.kubernetes.io/whitelist-source-range: <admin-IP-range>`. Production: thêm OAuth2 proxy (Phase 16).

### 4.6 RBAC cho Prometheus

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: {name: prometheus}
rules:
  - apiGroups: ['']
    resources: [nodes, services, endpoints, pods]
    verbs: [get, list, watch]
  - apiGroups: ['']
    resources: [configmaps]
    verbs: [get]
  - nonResourceURLs: ['/metrics']
    verbs: [get]
```

---

## 5. Dashboards & Alert rules (Section 4 brainstorm)

### 5.1 Grafana dashboards (6)

| Dashboard | Source | Key panels |
|---|---|---|
| **flash-sale-overview** | Prom + ES | Active campaigns, RPS per campaign, p99 latency, oversell counter, kill switch state |
| **api-golden-signals** | Prom | RED method: rate/errors/duration per route. RED stands for Rate / Errors / Duration. |
| **feature-flags** | Prom | Eval rate per flag, cache hit ratio (L1/L2/PG), invalidation rate, kill switch toggle timeline |
| **resilience** | Prom | CB state per target, retry attempts/exhaustion, throttler decisions, shutdown phase duration |
| **infra-host** | Prom (node-exporter) | CPU, memory, disk I/O, network per node |
| **logs-explorer** | ES | Free-text search + filters (level, correlationId, userId, traceId) |

Provisioned via Grafana provisioning — auto-load JSON files at boot.

### 5.2 Alert rules

#### `flash-sale.rules.yml` — domain-critical

```yaml
groups:
  - name: flash-sale-critical
    interval: 30s
    rules:
      - alert: FlashSaleKillSwitchToggled
        expr: increase(feature_flag_kill_switch_toggles_total[5m]) > 0
        for: 0m
        labels: {severity: critical, team: oncall}
        annotations:
          summary: 'Kill switch {{ $labels.flag }} toggled to {{ $labels.new_state }}'
          runbook: 'https://wiki/runbooks/flash-sale-kill-switch'

      - alert: FlashSaleOversell
        expr: flash_sale_stock_remaining < 0
        for: 1m
        labels: {severity: critical, team: oncall}
        annotations:
          summary: 'Oversell detected: campaign {{ $labels.campaign_id }} stock={{ $value }}'

      - alert: FlashSaleQueueDepthHigh
        expr: flash_sale_queue_depth > 1000
        for: 10m
        labels: {severity: warning, team: backend}
        annotations:
          summary: 'Queue depth {{ $value }} for campaign {{ $labels.campaign_id }} 10min+'
```

#### `http.rules.yml` — golden signals

```yaml
groups:
  - name: api-golden-signals
    interval: 30s
    rules:
      - alert: HighErrorRate
        expr: |
          sum(rate(http_requests_total{status_code=~"5.."}[5m]))
          / sum(rate(http_requests_total[5m])) > 0.05
        for: 5m
        labels: {severity: critical, team: oncall}
        annotations:
          summary: 'Error rate >5% for 5min — current {{ $value | humanizePercentage }}'

      - alert: HighP99Latency
        expr: |
          histogram_quantile(0.99,
            sum(rate(http_request_duration_seconds_bucket[5m])) by (route, le)
          ) > 2
        for: 5m
        labels: {severity: warning, team: backend}
        annotations:
          summary: 'P99 latency >2s on {{ $labels.route }} for 5min'

      - alert: FeatureFlagEvalErrors
        expr: rate(feature_flag_eval_errors_total[5m]) > 0
        for: 5m
        labels: {severity: warning, team: backend}

      - alert: CircuitBreakerOpen
        expr: cb_state == 2
        for: 1m
        labels: {severity: critical, team: oncall}
        annotations:
          summary: 'Circuit breaker {{ $labels.target }} OPEN'
```

#### `infra.rules.yml` — host/process

```yaml
groups:
  - name: infra
    interval: 60s
    rules:
      - alert: HighCpuUsage
        expr: (1 - rate(node_cpu_seconds_total{mode="idle"}[5m])) > 0.85
        for: 10m
        labels: {severity: warning, team: infra}

      - alert: HighMemoryUsage
        expr: 1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) > 0.9
        for: 5m
        labels: {severity: warning, team: infra}

      - alert: ShutdownPhaseExceeded
        expr: |
          histogram_quantile(0.95,
            sum(rate(shutdown_phase_duration_seconds_bucket[5m])) by (phase, le)
          ) > 25
        for: 5m
        labels: {severity: warning, team: backend}
```

### 5.3 Alertmanager routing — `alertmanager.yml`

```yaml
global:
  resolve_timeout: 5m
  smtp_from: 'alerts@flash-sale.local'
  smtp_smarthost: 'mailpit:1025'

route:
  group_by: ['alertname', 'severity']
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
  receiver: 'default-email'
  routes:
    - match: { severity: critical }
      receiver: 'slack-oncall'
      continue: true
    - match: { severity: warning }
      receiver: 'default-email'

receivers:
  - name: 'slack-oncall'
    slack_configs:
      - api_url_file: /etc/alertmanager/secrets/slack-webhook-url
        channel: '#flash-sale-alerts'
        title: '🚨 [{{ .Status }}] {{ .GroupLabels.alertname }}'
        text: |
          *Severity:* {{ .CommonLabels.severity }}
          *Summary:* {{ .CommonAnnotations.summary }}
          *Runbook:* {{ .CommonAnnotations.runbook }}

  - name: 'default-email'
    email_configs:
      - to: 'oncall@flash-sale.local'
        send_resolved: true
```

### 5.4 Runbook stubs

```
docs/runbooks/
├── README.md
├── flash-sale-kill-switch.md
├── flash-sale-oversell.md
├── flash-sale-queue-depth.md
├── high-error-rate.md
├── high-p99-latency.md
├── circuit-breaker-open.md
└── feature-flag-eval-errors.md
```

Template format (3 phần):

```markdown
# <Alert name>

## Triage (first 5 minutes)
- Steps to confirm alert is real (vs flaky metric)
- Dashboards to check: <links>
- Recent deploys: `git log` / k8s rollout history

## Mitigation
- Immediate actions (kill switch, rollback, scale)
- Escalation contacts

## Postmortem checklist
- Root cause analysis
- Action items + tickets
```

Stubs are placeholders. Fill content when first incident hits.

---

## 6. Testing strategy (Section 5.4)

Smoke scripts theo project convention (no jest):

```
backend/scripts/smoke/phase-15/
├── 01-metrics-endpoint.ts          # GET /metrics returns text/plain với expected counter names
├── 02-prometheus-scrape.ts          # GET prometheus:9090/api/v1/targets — flash-sale-api up
├── 03-grafana-datasource.ts         # Grafana API check Prometheus + ES datasource healthy
├── 04-logstash-ingest.ts            # Send log via TCP:5000 → query ES "logs-flash-sale-*"
├── 05-apm-trace-receive.ts          # Trigger backend request → query Kibana APM
├── 06-alertmanager-route.ts         # POST fake alert → check Slack webhook OR email log
└── 07-dashboard-render.ts           # Grafana API render PNG snapshot
```

K8s smoke tests defer until real cluster apply.

---

## 7. ADRs

```
docs/adr/
├── ADR-018-elk-prom-grafana-stack.md
├── ADR-019-kustomize-not-helm-for-obs.md
├── ADR-020-otel-to-elastic-apm.md
└── ADR-021-alert-severity-routing.md
```

Format Context → Options → Trade-offs → Decision → Regret (project convention).

---

## 8. Integration với phases khác

| Phase | Integration |
|---|---|
| **9** (Flash Sale, DONE) | Emit `flash_sale_stock_remaining` + `flash_sale_queue_depth` gauges (Section 2.7) |
| **10** (Notifications, DONE) | Mailpit SMTP relay cho Alertmanager email (dev) |
| **13** (Resilience, DONE) | Existing CB/retry/throttler/shutdown metrics scraped + dashboards |
| **14** (Feature Flags, DONE) | FF metrics scraped, kill_switch_toggles alert wired |
| **16** (Security, NEXT) | NetworkPolicy lock down obs ns + OAuth2 proxy + secret management |
| **17** (Load test) | Baseline khi có dashboards (load → observe → tune) |

---

## 9. Effort estimate

| Section | Effort |
|---|---|
| Section 2 (NestJS-side: /metrics, registry unify, HTTP middleware, Logstash transport, OTLP exporter, new gauges, env config) | 1.5 ngày |
| Section 3 (docker-compose stack + config files) | 1 ngày |
| Section 4 (K8s manifests) | 1.5 ngày |
| Section 5 (dashboards + alert rules + Alertmanager + runbook stubs) | 1.5 ngày |
| Section 6+7 (smoke scripts + ADRs) | 0.5 ngày |
| **Total** | **~6 ngày solo dev** |

---

## 10. Open questions cho implementation plan

- **Slack webhook URL provisioning**: Bạn có workspace + channel `#flash-sale-alerts` sẵn không? Nếu không, để placeholder env `SLACK_WEBHOOK_URL` và bạn fill sau khi setup workspace.
- **ES storage size cho K8s prod**: Default plan dùng 50Gi base, 100Gi cho prod overlay. Adjust nếu traffic ước tính khác.
- **Grafana dashboard JSON**: Build from scratch hay import community dashboards (Node Exporter Full id=1860 cho infra-host)? Plan đề xuất:
  - **Custom**: flash-sale-overview, feature-flags, resilience (project-specific metrics)
  - **Import + customize**: api-golden-signals (modify standard HTTP dashboard), infra-host (Node Exporter Full)

---

## 11. Pitfalls đã tính trước

1. **Registry isolation** — Existing Phase 13 modules dùng `new Registry()` riêng → `/metrics` không thấy. Section 2.2 chuyển sang default `register`.
2. **`host.docker.internal` trên Linux** — Docker Desktop only macOS/Win. Linux cần `extra_hosts: ['host.docker.internal:host-gateway']` trong prometheus service.
3. **Log volume impact search** — Phase 11 search ES + Phase 15 logs ES cùng cluster local. Monitor disk; tách K8s production.
4. **APM Server compatibility** — Elastic APM 8.x supports OTLP natively (since 8.0). Verify với version 8.13.
5. **Grafana provisioning paths** — file paths trong provisioning YAML phải khớp container mount paths (`/etc/grafana/provisioning/...`).
6. **Alertmanager state persistence** — `alertmanager-data` PVC để keep silences + alert history qua restart. Don't skip volume.
7. **Logs PII redaction** — Winston đã có redaction (Phase 0 — không log password/token raw). Re-verify trước khi ship logs to ES (compliance).
8. **Trace sampling** — Production traffic cao có thể overflow APM Server. Add `OTEL_TRACES_SAMPLER=parentbased_traceidratio` + `OTEL_TRACES_SAMPLER_ARG=0.1` (10% sample) khi gần load test.

---

## 12. Phase 14 alignment notes

- Phase 14 deployment.yaml chưa có `prometheus.io/scrape` annotation → Phase 15 update.
- Phase 14 metrics module dùng default `register` → đã compatible, không cần migrate (chỉ Phase 13 modules cần).
- `feature_flag_kill_switch_toggles_total` từ Phase 14 → critical alert wired Section 5.2.
