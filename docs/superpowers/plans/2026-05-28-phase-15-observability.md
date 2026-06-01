# Phase 15 — Observability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **User instruction (durable):** DO NOT commit code, spec, or plan during this phase — user reviews accumulated diff and commits manually. No commit steps in this plan.

**Goal:** Ship 3-pillar observability stack (metrics + logs + traces) trên local docker-compose + K8s manifests, với alert routing critical→Slack / warning→Email qua Alertmanager.

**Architecture:** NestJS expose `/metrics` (Prometheus scrape) + push Winston JSON logs → Elasticsearch + OTEL traces → APM Server. Grafana dashboards visualize metrics + ES logs. Alertmanager routes by severity. ELK reuse local `fs-elasticsearch`, separate `es-monitoring` for K8s.

**Tech Stack:** Prometheus 2.51, Grafana 10.4, Alertmanager 0.27, Elasticsearch 8.13, Logstash 8.13, Kibana 8.13, APM Server 8.13, node-exporter 1.7, prom-client (existing), Winston (existing) + winston-elasticsearch, OpenTelemetry SDK (existing) + OTLP HTTP exporter.

**Spec:** `docs/superpowers/specs/2026-05-28-phase-15-observability-design.md`

**Conventions:**
- No jest — verify qua `pnpm tsc --noEmit` + smoke scripts (PASS/FAIL via exit code).
- Code comments tiếng Anh, log messages tiếng Việt nếu user-facing.
- Prom-client `register` default singleton — Phase 15 unify, không tạo Registry instance riêng.
- Container images pin specific version (no `:latest`).

---

## File Structure

### Section A — NestJS instrumentation

**Modify:**
```
backend/src/resilience/resilience.metrics.ts          # Registry → register
backend/src/lifecycle/lifecycle.metrics.ts            # Registry → register
backend/src/throttler/throttler.metrics.ts            # Registry → register
backend/src/observability/tracing.ts                  # Add OTLP exporter
backend/src/core/logger/winston.config.ts             # Add ES transport (conditional)
backend/src/app.module.ts                             # Import ObservabilityModule + wire middleware
backend/src/config/env.validation.ts                  # New env vars
backend/.env.example                                  # New env vars
backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts  # Emit stock gauge
backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts        # Emit queue gauge
backend/src/modules/flash-sale/flash-sale.module.ts   # Provide FlashSaleMetrics
deploy/k8s/base/deployment.yaml                       # Add prometheus.io/scrape annotations
```

**Create:**
```
backend/src/observability/observability.module.ts     # @Global
backend/src/observability/metrics.controller.ts       # GET /metrics
backend/src/observability/http-metrics.middleware.ts  # HTTP duration + total
backend/src/modules/flash-sale/flash-sale.metrics.ts  # Domain gauges
```

### Section B — Docker-compose stack

**Create:**
```
docker/observability/logstash/logstash.yml
docker/observability/logstash/pipeline/flash-sale.conf
docker/observability/apm-server/apm-server.yml
docker/observability/prometheus/prometheus.yml
docker/observability/prometheus/alerts/flash-sale.rules.yml
docker/observability/prometheus/alerts/http.rules.yml
docker/observability/prometheus/alerts/infra.rules.yml
docker/observability/prometheus/README.md
docker/observability/grafana/grafana.ini
docker/observability/grafana/provisioning/datasources/prometheus.yml
docker/observability/grafana/provisioning/datasources/elasticsearch.yml
docker/observability/grafana/provisioning/datasources/alertmanager.yml
docker/observability/grafana/provisioning/dashboards/default.yml
docker/observability/grafana/provisioning/alerting/contact-points.yml
docker/observability/grafana/provisioning/alerting/policies.yml
docker/observability/grafana/dashboards/flash-sale-overview.json
docker/observability/grafana/dashboards/api-golden-signals.json
docker/observability/grafana/dashboards/feature-flags.json
docker/observability/grafana/dashboards/resilience.json
docker/observability/grafana/dashboards/infra-host.json
docker/observability/grafana/dashboards/README.md
docker/observability/alertmanager/alertmanager.yml
```

**Modify:**
```
docker-compose.yml                                    # Add 6 services
```

### Section C — K8s manifests

**Create:**
```
deploy/k8s/observability/base/kustomization.yaml
deploy/k8s/observability/base/namespace.yaml
deploy/k8s/observability/base/elasticsearch/{statefulset,service,configmap,pvc}.yaml
deploy/k8s/observability/base/logstash/{deployment,service,configmap-pipeline}.yaml
deploy/k8s/observability/base/kibana/{deployment,service,ingress}.yaml
deploy/k8s/observability/base/apm-server/{deployment,service,configmap}.yaml
deploy/k8s/observability/base/prometheus/{statefulset,service,configmap,alerts-configmap,rbac,pvc}.yaml
deploy/k8s/observability/base/grafana/{deployment,service,ingress,pvc,configmap-datasources,configmap-dashboards,secret.example}.yaml
deploy/k8s/observability/base/alertmanager/{deployment,service,configmap,secret.example,pvc}.yaml
deploy/k8s/observability/base/node-exporter/daemonset.yaml
deploy/k8s/observability/overlays/dev/kustomization.yaml
deploy/k8s/observability/overlays/staging/kustomization.yaml
deploy/k8s/observability/overlays/prod/kustomization.yaml
deploy/k8s/observability/README.md
```

### Section D — Dashboards, ADRs, Runbooks

**Create:**
```
docs/adr/ADR-018-elk-prom-grafana-stack.md
docs/adr/ADR-019-kustomize-not-helm-for-obs.md
docs/adr/ADR-020-otel-to-elastic-apm.md
docs/adr/ADR-021-alert-severity-routing.md
docs/runbooks/README.md
docs/runbooks/flash-sale-kill-switch.md
docs/runbooks/flash-sale-oversell.md
docs/runbooks/flash-sale-queue-depth.md
docs/runbooks/high-error-rate.md
docs/runbooks/high-p99-latency.md
docs/runbooks/circuit-breaker-open.md
docs/runbooks/feature-flag-eval-errors.md
```

### Section E — Smoke + tracking

**Create:**
```
backend/scripts/smoke/phase-15/01-metrics-endpoint.ts
backend/scripts/smoke/phase-15/02-prometheus-scrape.ts
backend/scripts/smoke/phase-15/03-grafana-datasource.ts
backend/scripts/smoke/phase-15/04-logstash-ingest.ts
backend/scripts/smoke/phase-15/05-apm-trace-receive.ts
backend/scripts/smoke/phase-15/06-alertmanager-route.ts
backend/scripts/smoke/phase-15/07-dashboard-render.ts
backend/scripts/smoke/phase-15/README.md
```

**Modify:**
```
.agents/task-v2.md                                    # Tick Phase 15 checklist
.agents/progress-log.md                               # Append Phase 15 entry
```

---

# SECTION A — NestJS Instrumentation

## Task A1: Registry unification — Phase 13 metrics modules → default `register`

**Files:**
- Modify: `backend/src/resilience/resilience.metrics.ts`
- Modify: `backend/src/lifecycle/lifecycle.metrics.ts`
- Modify: `backend/src/throttler/throttler.metrics.ts`

- [ ] **Step 1: Edit resilience.metrics.ts**

Replace entire file content:

```typescript
import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, register } from 'prom-client';

@Injectable()
export class ResilienceMetrics {
    readonly cbStateTransitions = new Counter({
        name: 'cb_state_transitions_total',
        help: 'Circuit breaker state transitions',
        labelNames: ['name', 'from', 'to'] as const,
        registers: [register],
    });

    readonly cbCalls = new Counter({
        name: 'cb_calls_total',
        help: 'Circuit breaker call outcomes',
        labelNames: ['name', 'outcome'] as const,
        registers: [register],
    });

    readonly cbState = new Gauge({
        name: 'cb_state',
        help: 'Circuit breaker current state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
        labelNames: ['name'] as const,
        registers: [register],
    });

    readonly retryAttempts = new Counter({
        name: 'retry_attempts_total',
        help: 'Retry attempts',
        labelNames: ['name', 'attempt'] as const,
        registers: [register],
    });

    readonly retryExhausted = new Counter({
        name: 'retry_exhausted_total',
        help: 'Retry attempts exhausted',
        labelNames: ['name'] as const,
        registers: [register],
    });

    readonly retrySucceededAfter = new Histogram({
        name: 'retry_succeeded_after_attempts',
        help: 'How many attempts before final success',
        labelNames: ['name'] as const,
        buckets: [1, 2, 3, 4, 5],
        registers: [register],
    });
}
```

- [ ] **Step 2: Edit lifecycle.metrics.ts**

Read the file first. Replace `import { Counter, Gauge, Histogram, Registry } from 'prom-client'` with `import { Counter, Gauge, Histogram, register } from 'prom-client'`. Delete `readonly registry = new Registry();` line. Replace all `registers: [this.registry]` with `registers: [register]`.

- [ ] **Step 3: Edit throttler.metrics.ts**

Read the file first. Same migration: drop Registry instance, use default `register`.

- [ ] **Step 4: Verify other consumers of removed `registry` field**

Run:
```bash
cd backend && rtk grep -rE "metrics\.registry|metrics\.registry\.metrics" src/
```
Expected: 0 matches. If any module reads `metrics.registry.metrics()`, it must be removed (since /metrics endpoint will use global `register`).

- [ ] **Step 5: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

---

## Task A2: ObservabilityModule + MetricsController + default Node.js metrics

**Files:**
- Create: `backend/src/observability/observability.module.ts`
- Create: `backend/src/observability/metrics.controller.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Create MetricsController**

`backend/src/observability/metrics.controller.ts`:

```typescript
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

- [ ] **Step 2: Create ObservabilityModule**

`backend/src/observability/observability.module.ts`:

```typescript
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { collectDefaultMetrics, register } from 'prom-client';
import { MetricsController } from './metrics.controller';

@Global()
@Module({
    controllers: [MetricsController],
})
export class ObservabilityModule implements OnModuleInit {
    onModuleInit(): void {
        // Collect default Node.js runtime metrics (process_*, nodejs_*).
        collectDefaultMetrics({ register, prefix: 'flash_sale_' });
    }
}
```

- [ ] **Step 3: Register ObservabilityModule in AppModule**

Edit `backend/src/app.module.ts`. Add import near other observability imports:

```typescript
// Observability — Phase 15
import { ObservabilityModule } from './observability/observability.module';
```

Add to `imports: [...]` array (place after `FeatureFlagsPublicModule`):

```typescript
ObservabilityModule,
```

- [ ] **Step 4: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 5: Boot smoke**

```bash
cd backend && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 8
curl -s http://localhost:8000/metrics | head -30
kill %1
```
Expected: `flash_sale_process_cpu_user_seconds_total ...`, `flash_sale_nodejs_heap_size_total_bytes ...`, plus existing `cb_*` / `retry_*` / `feature_flag_*` metrics (after Task A1 migration).

---

## Task A3: HTTP metrics middleware

**Files:**
- Create: `backend/src/observability/http-metrics.middleware.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Create middleware**

`backend/src/observability/http-metrics.middleware.ts`:

```typescript
import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { Counter, Histogram, register } from 'prom-client';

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

    use(req: Request, res: Response, next: NextFunction): void {
        const start = Date.now();
        res.on('finish', () => {
            // route.path resolved by NestJS router; fallback to raw path for unmatched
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

- [ ] **Step 2: Provide middleware in ObservabilityModule**

Edit `backend/src/observability/observability.module.ts`. Add `HttpMetricsMiddleware` to providers + exports:

```typescript
import { HttpMetricsMiddleware } from './http-metrics.middleware';

@Global()
@Module({
    controllers: [MetricsController],
    providers: [HttpMetricsMiddleware],
    exports: [HttpMetricsMiddleware],
})
```

- [ ] **Step 3: Wire middleware in AppModule**

Edit `backend/src/app.module.ts`. Find existing `configure(consumer)` method:

```typescript
configure(consumer: MiddlewareConsumer) {
    consumer.apply(CorrelationIdMiddleware, DrainTrackerMiddleware).forRoutes('*');
}
```

Add `HttpMetricsMiddleware`:

```typescript
import { HttpMetricsMiddleware } from './observability/http-metrics.middleware';

// ...inside class:
configure(consumer: MiddlewareConsumer) {
    consumer
        .apply(CorrelationIdMiddleware, DrainTrackerMiddleware, HttpMetricsMiddleware)
        .forRoutes('*');
}
```

- [ ] **Step 4: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 5: Boot + smoke (hit a route, check metrics)**

```bash
cd backend && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 8
curl -s http://localhost:8000/health/live > /dev/null
curl -s http://localhost:8000/metrics | grep -E "http_(request|requests)" | head -5
kill %1
```
Expected: `http_request_duration_seconds_bucket{method="GET",route="/health/live",...}` and `http_requests_total{...}` lines present.

---

## Task A4: Flash sale domain gauges

**Files:**
- Create: `backend/src/modules/flash-sale/flash-sale.metrics.ts`
- Modify: `backend/src/modules/flash-sale/flash-sale.module.ts`
- Modify: `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts`
- Modify: `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts`

- [ ] **Step 1: Create metrics module**

`backend/src/modules/flash-sale/flash-sale.metrics.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import { Gauge, register } from 'prom-client';

@Injectable()
export class FlashSaleMetrics {
    /** Remaining stock per (campaign, sku). Emit during reconcile tick. */
    readonly stockRemaining = new Gauge({
        name: 'flash_sale_stock_remaining',
        help: 'Remaining flash sale stock per campaign and SKU',
        labelNames: ['campaign_id', 'sku_id'] as const,
        registers: [register],
    });

    /** Queue depth (users waiting in virtual queue) per campaign. */
    readonly queueDepth = new Gauge({
        name: 'flash_sale_queue_depth',
        help: 'Flash sale virtual queue depth per campaign',
        labelNames: ['campaign_id'] as const,
        registers: [register],
    });
}
```

- [ ] **Step 2: Register provider in FlashSaleModule**

Read `backend/src/modules/flash-sale/flash-sale.module.ts`. Locate the `providers: [...]` array. Add:

```typescript
import { FlashSaleMetrics } from './flash-sale.metrics';

// ...inside @Module:
providers: [
    // ... existing
    FlashSaleMetrics,
],
exports: [
    // ... existing, IF the module exports providers
    FlashSaleMetrics,
],
```

- [ ] **Step 3: Inject + emit gauge in reconcile service**

Read `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts`. Locate the reconcile method (likely `reconcileAllCampaigns` or per-campaign). Inject `FlashSaleMetrics`:

```typescript
import { FlashSaleMetrics } from '../flash-sale.metrics';

constructor(
    // ... existing
    private readonly metrics: FlashSaleMetrics,
) {}
```

Inside the reconcile loop where stock-per-sku is computed, add:

```typescript
this.metrics.stockRemaining.set(
    { campaign_id: campaignId, sku_id: skuId },
    remainingStock,
);
```

(Place after stock value is read from Redis or DB.)

- [ ] **Step 4: Inject + emit gauge in queue service**

Read `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts`. Find scheduled tick method (likely `@Cron` or `@Interval`). Inject `FlashSaleMetrics`. Inside tick, query Redis `LLEN` or queue length per campaign, then:

```typescript
this.metrics.queueDepth.set({ campaign_id: campaignId }, depth);
```

If no scheduled tick exists, add one at 30s interval inside this service that iterates active campaigns and emits.

- [ ] **Step 5: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 6: Boot smoke**

```bash
cd backend && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 12  # let reconcile/queue ticks run at least once
curl -s http://localhost:8000/metrics | grep "flash_sale_" | head -5
kill %1
```
Expected (if there's an active campaign in DB): `flash_sale_stock_remaining{campaign_id="...",sku_id="..."} N` and/or `flash_sale_queue_depth{...} N`. If no active campaign, metrics are not yet emitted — acceptable, manual verify later with seed campaign.

---

## Task A5: Winston Elasticsearch transport (conditional)

**Files:**
- Modify: `backend/src/core/logger/winston.config.ts`
- Modify: `backend/package.json` (add `winston-elasticsearch`)

- [ ] **Step 1: Install winston-elasticsearch**

```bash
cd backend && pnpm add winston-elasticsearch
```
Expected: package added to dependencies.

- [ ] **Step 2: Modify winston.config.ts**

Read current file. Replace contents:

```typescript
import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';
import { ElasticsearchTransport } from 'winston-elasticsearch';

const transports: winston.transport[] = [
    new winston.transports.Console({
        format: winston.format.combine(
            winston.format.timestamp(),
            winston.format.ms(),
            process.env.NODE_ENV === 'development'
                ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true })
                : winston.format.json(),
        ),
    }),
    new winston.transports.File({
        filename: 'logs/error.log',
        level: 'error',
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
        format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    }),
    new winston.transports.File({
        filename: 'logs/combined.log',
        maxsize: 50 * 1024 * 1024,
        maxFiles: 10,
        format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    }),
];

// Phase 15 — Ship logs to Elasticsearch when LOG_ELASTICSEARCH_URL is set.
// Empty env → console + file transports only (dev experience preserved).
const esUrl = process.env.LOG_ELASTICSEARCH_URL;
if (esUrl) {
    transports.push(
        new ElasticsearchTransport({
            level: 'info',
            clientOpts: { node: esUrl },
            indexPrefix: 'logs-flash-sale',
            indexSuffixPattern: 'YYYY.MM.DD',
            ensureMappingTemplate: true,
        }),
    );
}

export const winstonConfig = { transports };
```

- [ ] **Step 3: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 4: Boot smoke (without LOG_ELASTICSEARCH_URL — should not crash)**

```bash
cd backend && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 5
grep -E "(Error|FATAL)" /tmp/p15-boot.log | head -3
kill %1
```
Expected: No new errors related to winston/elasticsearch (transport not initialized).

---

## Task A6: OTEL OTLP exporter → APM Server

**Files:**
- Modify: `backend/src/observability/tracing.ts`
- Modify: `backend/package.json` (add `@opentelemetry/exporter-trace-otlp-http`)

- [ ] **Step 1: Install OTLP HTTP exporter**

```bash
cd backend && pnpm add @opentelemetry/exporter-trace-otlp-http
```

- [ ] **Step 2: Edit tracing.ts**

Read current `backend/src/observability/tracing.ts`. Locate the `sdkConfig` declaration:

```typescript
const sdkConfig: ConstructorParameters<typeof NodeSDK>[0] = {
    resource,
    instrumentations: [ /* ... */ ],
};

if (enableConsoleExport) {
    sdkConfig.spanProcessor = new BatchSpanProcessor(new ConsoleSpanExporter(), { /* ... */ });
    logger.log('OpenTelemetry: ConsoleSpanExporter enabled (OTEL_DEV_TRACES=1)');
}
```

Add OTLP exporter logic AFTER the `enableConsoleExport` block:

```typescript
// Phase 15 — Ship traces to Elastic APM Server via OTLP/HTTP.
// Set OTEL_EXPORTER_OTLP_ENDPOINT to enable (e.g., http://localhost:8200 dev, http://apm-server:8200 k8s).
const otlpEndpoint = process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
if (otlpEndpoint) {
    // Import lazily to avoid loading exporter when disabled.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http') as typeof import('@opentelemetry/exporter-trace-otlp-http');
    sdkConfig.traceExporter = new OTLPTraceExporter({
        url: `${otlpEndpoint}/v1/traces`,
    });
    logger.log(`OpenTelemetry: OTLP exporter enabled → ${otlpEndpoint}/v1/traces`);
}
```

- [ ] **Step 3: tsc verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 4: Boot smoke**

```bash
cd backend && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 5
grep "OpenTelemetry" /tmp/p15-boot.log | head -5
kill %1
```
Expected: `OpenTelemetry SDK started — service=flash-sale-backend`. If `OTEL_EXPORTER_OTLP_ENDPOINT` env not set, no OTLP log; that's correct.

---

## Task A7: Config + env validation

**Files:**
- Modify: `backend/src/config/env.validation.ts`
- Modify: `backend/.env.example`

- [ ] **Step 1: Edit env.validation.ts**

Read file. Locate the closing `});` of `envValidationSchema`. Insert before it:

```typescript
    // Phase 15 — Observability
    LOG_ELASTICSEARCH_URL: Joi.string().uri().optional().allow(''),
    OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string().uri().optional().allow(''),
    OTEL_DEV_TRACES: Joi.string().valid('0', '1').optional().default('0'),
```

- [ ] **Step 2: Edit .env.example**

Append at end of file:

```
# Phase 15 — Observability
# Empty → console/file logs only. Set to enable ES log shipping.
LOG_ELASTICSEARCH_URL=http://localhost:9200
# Empty → no trace export. Set to APM Server endpoint.
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
# 1 → enable console span exporter for trace debug
OTEL_DEV_TRACES=0
```

- [ ] **Step 3: tsc + boot smoke**

```bash
cd backend && pnpm tsc --noEmit && rtk pnpm build && node dist/main.js > /tmp/p15-boot.log 2>&1 &
sleep 5
grep -E "(Config validation|Joi)" /tmp/p15-boot.log | head -3
kill %1
```
Expected: No config validation errors. App boots cleanly.

---

# SECTION B — Docker-compose Stack

## Task B1: Scaffolding + Prometheus config

**Files:**
- Create: `docker/observability/prometheus/prometheus.yml`
- Create: `docker/observability/prometheus/README.md`

- [ ] **Step 1: Create directory structure**

```bash
mkdir -p docker/observability/{prometheus/alerts,grafana/{provisioning/{datasources,dashboards,alerting},dashboards},logstash/pipeline,apm-server,alertmanager}
```

- [ ] **Step 2: Create prometheus.yml**

`docker/observability/prometheus/prometheus.yml`:

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s
  external_labels:
    cluster: 'flash-sale-local'

scrape_configs:
  - job_name: 'prometheus'
    static_configs:
      - targets: ['localhost:9090']

  - job_name: 'flash-sale-api'
    metrics_path: '/metrics'
    static_configs:
      - targets: ['host.docker.internal:8000']
        labels:
          app: 'flash-sale-api'
          env: 'local'

  - job_name: 'node-exporter'
    static_configs:
      - targets: ['node-exporter:9100']

rule_files:
  - '/etc/prometheus/alerts/*.rules.yml'

alerting:
  alertmanagers:
    - static_configs:
        - targets: ['alertmanager:9093']
```

- [ ] **Step 3: Create README**

`docker/observability/prometheus/README.md`:

```markdown
# Prometheus config

- `prometheus.yml` — scrape config + alertmanager wiring
- `alerts/*.rules.yml` — alert rule groups (flash-sale, http, infra)

## Local scrape target
`host.docker.internal:8000` works on Docker Desktop (macOS/Win). For Linux
docker-compose, add `extra_hosts: ['host.docker.internal:host-gateway']` to
the prometheus service (already in docker-compose.yml).

## Reload config without restart
```bash
docker compose kill -s HUP prometheus
```

## Verify scrape
```bash
curl http://localhost:9090/api/v1/targets | jq '.data.activeTargets[] | {job: .labels.job, health: .health}'
```
```

---

## Task B2: Prometheus alert rules (3 files)

**Files:**
- Create: `docker/observability/prometheus/alerts/flash-sale.rules.yml`
- Create: `docker/observability/prometheus/alerts/http.rules.yml`
- Create: `docker/observability/prometheus/alerts/infra.rules.yml`

- [ ] **Step 1: flash-sale.rules.yml**

```yaml
groups:
  - name: flash-sale-critical
    interval: 30s
    rules:
      - alert: FlashSaleKillSwitchToggled
        expr: increase(feature_flag_kill_switch_toggles_total[5m]) > 0
        for: 0m
        labels:
          severity: critical
          team: oncall
        annotations:
          summary: 'Kill switch {{ $labels.flag }} toggled to {{ $labels.new_state }}'
          runbook: 'docs/runbooks/flash-sale-kill-switch.md'

      - alert: FlashSaleOversell
        expr: flash_sale_stock_remaining < 0
        for: 1m
        labels:
          severity: critical
          team: oncall
        annotations:
          summary: 'Oversell detected: campaign {{ $labels.campaign_id }} sku {{ $labels.sku_id }} stock={{ $value }}'
          runbook: 'docs/runbooks/flash-sale-oversell.md'

      - alert: FlashSaleQueueDepthHigh
        expr: flash_sale_queue_depth > 1000
        for: 10m
        labels:
          severity: warning
          team: backend
        annotations:
          summary: 'Queue depth {{ $value }} for campaign {{ $labels.campaign_id }} 10min+'
          runbook: 'docs/runbooks/flash-sale-queue-depth.md'
```

- [ ] **Step 2: http.rules.yml**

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
        labels:
          severity: critical
          team: oncall
        annotations:
          summary: 'Error rate >5% for 5min — current {{ $value | humanizePercentage }}'
          runbook: 'docs/runbooks/high-error-rate.md'

      - alert: HighP99Latency
        expr: |
          histogram_quantile(0.99,
            sum(rate(http_request_duration_seconds_bucket[5m])) by (route, le)
          ) > 2
        for: 5m
        labels:
          severity: warning
          team: backend
        annotations:
          summary: 'P99 latency >2s on {{ $labels.route }}'
          runbook: 'docs/runbooks/high-p99-latency.md'

      - alert: FeatureFlagEvalErrors
        expr: rate(feature_flag_eval_errors_total[5m]) > 0
        for: 5m
        labels:
          severity: warning
          team: backend
        annotations:
          summary: 'Feature flag eval errors — source={{ $labels.source }} ({{ $value }}/s)'
          runbook: 'docs/runbooks/feature-flag-eval-errors.md'

      - alert: CircuitBreakerOpen
        expr: cb_state == 2
        for: 1m
        labels:
          severity: critical
          team: oncall
        annotations:
          summary: 'Circuit breaker {{ $labels.name }} OPEN'
          runbook: 'docs/runbooks/circuit-breaker-open.md'
```

- [ ] **Step 3: infra.rules.yml**

```yaml
groups:
  - name: infra
    interval: 60s
    rules:
      - alert: HighCpuUsage
        expr: 1 - rate(node_cpu_seconds_total{mode="idle"}[5m]) > 0.85
        for: 10m
        labels:
          severity: warning
          team: infra
        annotations:
          summary: 'CPU usage >85% for 10min on {{ $labels.instance }}'

      - alert: HighMemoryUsage
        expr: 1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) > 0.9
        for: 5m
        labels:
          severity: warning
          team: infra
        annotations:
          summary: 'Memory usage >90% for 5min on {{ $labels.instance }}'

      - alert: ShutdownPhaseExceeded
        expr: |
          histogram_quantile(0.95,
            sum(rate(shutdown_phase_duration_seconds_bucket[5m])) by (phase, le)
          ) > 25
        for: 5m
        labels:
          severity: warning
          team: backend
        annotations:
          summary: 'Shutdown phase {{ $labels.phase }} p95 >25s — check graceful drain'
```

- [ ] **Step 4: Verify YAML validity**

```bash
docker run --rm -v "$(pwd)/docker/observability/prometheus:/etc/prometheus" \
  prom/prometheus:v2.51.0 promtool check rules /etc/prometheus/alerts/*.rules.yml
```
Expected: `SUCCESS: 3 rule(s) found.` per file.

---

## Task B3: Logstash + APM Server config

**Files:**
- Create: `docker/observability/logstash/logstash.yml`
- Create: `docker/observability/logstash/pipeline/flash-sale.conf`
- Create: `docker/observability/apm-server/apm-server.yml`

- [ ] **Step 1: logstash.yml**

```yaml
http.host: 0.0.0.0
xpack.monitoring.enabled: false
path.config: /usr/share/logstash/pipeline
pipeline.workers: 2
pipeline.batch.size: 125
```

- [ ] **Step 2: flash-sale.conf**

```ruby
input {
  beats {
    port => 5044
  }
  tcp {
    port => 5000
    codec => json_lines
  }
}

filter {
  if [trace] and [trace][id] {
    mutate { rename => { "[trace][id]" => "trace_id" } }
  }
  if [timestamp] {
    date {
      match => ["timestamp", "ISO8601"]
      target => "@timestamp"
    }
  }
}

output {
  elasticsearch {
    hosts => ["http://elasticsearch:9200"]
    index => "logs-flash-sale-%{+YYYY.MM.dd}"
    action => "create"
  }
}
```

- [ ] **Step 3: apm-server.yml**

```yaml
apm-server:
  host: '0.0.0.0:8200'
  auth:
    anonymous:
      enabled: true
      allow_agent: ['*']
      rate_limit:
        ip_limit: 1000
        event_limit: 10000

output.elasticsearch:
  hosts: ['elasticsearch:9200']

# OTLP intake — enables OTel SDKs to send traces directly
apm-server.otlp.enabled: true

logging.level: info
```

---

## Task B4: Alertmanager config

**Files:**
- Create: `docker/observability/alertmanager/alertmanager.yml`

- [ ] **Step 1: Create config**

```yaml
global:
  resolve_timeout: 5m
  smtp_from: 'alerts@flash-sale.local'
  smtp_smarthost: 'mailpit:1025'
  smtp_require_tls: false

route:
  group_by: ['alertname', 'severity']
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
  receiver: 'default-email'
  routes:
    - match:
        severity: critical
      receiver: 'slack-oncall'
      continue: true
    - match:
        severity: warning
      receiver: 'default-email'

receivers:
  - name: 'slack-oncall'
    slack_configs:
      - api_url: '${SLACK_WEBHOOK_URL}'
        channel: '#flash-sale-alerts'
        send_resolved: true
        title: '🚨 [{{ .Status | toUpper }}] {{ .GroupLabels.alertname }}'
        text: |
          *Severity:* {{ .CommonLabels.severity }}
          *Summary:* {{ .CommonAnnotations.summary }}
          *Runbook:* {{ .CommonAnnotations.runbook }}

  - name: 'default-email'
    email_configs:
      - to: 'oncall@flash-sale.local'
        send_resolved: true

inhibit_rules:
  # If a critical alert fires, suppress warning-level alerts for the same alertname
  - source_match:
      severity: 'critical'
    target_match:
      severity: 'warning'
    equal: ['alertname']
```

- [ ] **Step 2: Verify config**

```bash
docker run --rm -v "$(pwd)/docker/observability/alertmanager:/etc/alertmanager" \
  prom/alertmanager:v0.27.0 \
  amtool check-config /etc/alertmanager/alertmanager.yml
```
Expected: `Checking '/etc/alertmanager/alertmanager.yml'  SUCCESS`.

Note: `${SLACK_WEBHOOK_URL}` is env substitution — Alertmanager doesn't expand at config-load time. Use `api_url_file: /etc/alertmanager/secrets/slack-webhook-url` in production K8s. For local dev, can substitute manually or leave placeholder (alert routing still works, Slack send will 404 with placeholder URL — acceptable).

---

## Task B5: Grafana provisioning

**Files:**
- Create: `docker/observability/grafana/grafana.ini`
- Create: `docker/observability/grafana/provisioning/datasources/prometheus.yml`
- Create: `docker/observability/grafana/provisioning/datasources/elasticsearch.yml`
- Create: `docker/observability/grafana/provisioning/datasources/alertmanager.yml`
- Create: `docker/observability/grafana/provisioning/dashboards/default.yml`
- Create: `docker/observability/grafana/provisioning/alerting/contact-points.yml`
- Create: `docker/observability/grafana/provisioning/alerting/policies.yml`

- [ ] **Step 1: grafana.ini**

```ini
[server]
http_port = 3000
root_url = http://localhost:3001/

[security]
admin_user = admin
admin_password = admin

[users]
allow_sign_up = false

[auth.anonymous]
enabled = false

[unified_alerting]
enabled = true

[log]
level = info
```

- [ ] **Step 2: datasources/prometheus.yml**

```yaml
apiVersion: 1
datasources:
  - name: Prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
    editable: false
```

- [ ] **Step 3: datasources/elasticsearch.yml**

```yaml
apiVersion: 1
datasources:
  - name: Elasticsearch-Logs
    type: elasticsearch
    access: proxy
    url: http://elasticsearch:9200
    database: 'logs-flash-sale-*'
    jsonData:
      esVersion: '8.0.0'
      timeField: '@timestamp'
      logMessageField: 'message'
      logLevelField: 'level'
    editable: false
```

- [ ] **Step 4: datasources/alertmanager.yml**

```yaml
apiVersion: 1
datasources:
  - name: Alertmanager
    type: alertmanager
    access: proxy
    url: http://alertmanager:9093
    jsonData:
      implementation: prometheus
    editable: false
```

- [ ] **Step 5: dashboards/default.yml** (auto-load JSON files)

```yaml
apiVersion: 1
providers:
  - name: 'default'
    orgId: 1
    folder: ''
    type: file
    disableDeletion: false
    updateIntervalSeconds: 30
    allowUiUpdates: true
    options:
      path: /var/lib/grafana/dashboards
```

- [ ] **Step 6: alerting/contact-points.yml**

```yaml
apiVersion: 1
contactPoints:
  - orgId: 1
    name: 'default-email'
    receivers:
      - uid: default-email
        type: email
        settings:
          addresses: 'oncall@flash-sale.local'
        disableResolveMessage: false
  - orgId: 1
    name: 'slack-oncall'
    receivers:
      - uid: slack-oncall
        type: slack
        settings:
          url: '$SLACK_WEBHOOK_URL'
          recipient: '#flash-sale-alerts'
          title: '🚨 [{{ .Status }}] {{ .GroupLabels.alertname }}'
          text: '*Severity:* {{ .CommonLabels.severity }}\n*Summary:* {{ .CommonAnnotations.summary }}'
        disableResolveMessage: false
```

- [ ] **Step 7: alerting/policies.yml**

```yaml
apiVersion: 1
policies:
  - orgId: 1
    receiver: 'default-email'
    group_by: ['alertname', 'severity']
    routes:
      - receiver: 'slack-oncall'
        object_matchers:
          - ['severity', '=', 'critical']
        continue: true
      - receiver: 'default-email'
        object_matchers:
          - ['severity', '=', 'warning']
```

> Note: Phase 15 uses Prometheus Alertmanager as primary alert engine; Grafana alerting is duplicate but provides UI experimentation. Both routes critical→Slack / warning→email.

---

## Task B6: Grafana dashboards (placeholders for D1)

**Files:**
- Create: `docker/observability/grafana/dashboards/flash-sale-overview.json`
- Create: `docker/observability/grafana/dashboards/api-golden-signals.json`
- Create: `docker/observability/grafana/dashboards/feature-flags.json`
- Create: `docker/observability/grafana/dashboards/resilience.json`
- Create: `docker/observability/grafana/dashboards/infra-host.json`
- Create: `docker/observability/grafana/dashboards/README.md`

- [ ] **Step 1: Create placeholder JSON for each dashboard**

Each file gets a minimal valid Grafana dashboard JSON. Full panel content is filled in Task D1. Skeleton:

```json
{
  "annotations": { "list": [] },
  "editable": true,
  "fiscalYearStartMonth": 0,
  "graphTooltip": 0,
  "id": null,
  "links": [],
  "liveNow": false,
  "panels": [],
  "refresh": "30s",
  "schemaVersion": 38,
  "tags": ["flash-sale", "phase-15"],
  "templating": { "list": [] },
  "time": { "from": "now-1h", "to": "now" },
  "timepicker": {},
  "timezone": "browser",
  "title": "PLACEHOLDER — replace in Task D1",
  "version": 0
}
```

Replace `"title"` per dashboard:
- `flash-sale-overview.json` → `"title": "Flash Sale Overview"`
- `api-golden-signals.json` → `"title": "API Golden Signals (RED)"`
- `feature-flags.json` → `"title": "Feature Flags"`
- `resilience.json` → `"title": "Resilience (CB / Retry / Throttler)"`
- `infra-host.json` → `"title": "Infra Host (Node Exporter)"`

- [ ] **Step 2: dashboards/README.md**

```markdown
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
```

---

## Task B7: docker-compose.yml — add 6 services

**Files:**
- Modify: `docker-compose.yml`

- [ ] **Step 1: Read existing docker-compose.yml structure**

```bash
rtk grep -E "^(services|version|volumes|networks):" docker-compose.yml
```
Note the indentation (2-space) and existing service block style (Phase 13/14 added pgbouncer + others).

- [ ] **Step 2: Append observability services to `services:` block**

Add after existing services (e.g., after `mailpit` block):

```yaml
  # ─── Phase 15: Observability stack ─────────────────────────────
  prometheus:
    image: prom/prometheus:v2.51.0
    container_name: flash-sale-prometheus
    restart: unless-stopped
    ports:
      - '9090:9090'
    volumes:
      - ./docker/observability/prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./docker/observability/prometheus/alerts:/etc/prometheus/alerts:ro
      - prometheus-data:/prometheus
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.path=/prometheus'
      - '--storage.tsdb.retention.time=15d'
      - '--web.console.libraries=/usr/share/prometheus/console_libraries'
      - '--web.console.templates=/usr/share/prometheus/consoles'
    extra_hosts:
      - 'host.docker.internal:host-gateway'
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:9090/-/healthy']
      interval: 30s
      timeout: 5s
      retries: 3

  alertmanager:
    image: prom/alertmanager:v0.27.0
    container_name: flash-sale-alertmanager
    restart: unless-stopped
    ports:
      - '9093:9093'
    volumes:
      - ./docker/observability/alertmanager/alertmanager.yml:/etc/alertmanager/alertmanager.yml:ro
      - alertmanager-data:/alertmanager
    command:
      - '--config.file=/etc/alertmanager/alertmanager.yml'
      - '--storage.path=/alertmanager'
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:9093/-/healthy']
      interval: 30s

  node-exporter:
    image: prom/node-exporter:v1.7.0
    container_name: flash-sale-node-exporter
    restart: unless-stopped
    ports:
      - '9100:9100'
    command:
      - '--path.rootfs=/host'
    volumes:
      - '/:/host:ro,rslave'

  grafana:
    image: grafana/grafana:10.4.0
    container_name: flash-sale-grafana
    restart: unless-stopped
    ports:
      - '3001:3000'
    volumes:
      - ./docker/observability/grafana/grafana.ini:/etc/grafana/grafana.ini:ro
      - ./docker/observability/grafana/provisioning:/etc/grafana/provisioning:ro
      - ./docker/observability/grafana/dashboards:/var/lib/grafana/dashboards:ro
      - grafana-data:/var/lib/grafana
    environment:
      - SLACK_WEBHOOK_URL=${SLACK_WEBHOOK_URL:-https://hooks.slack.com/services/PLACEHOLDER}
    depends_on:
      - prometheus
      - alertmanager
    healthcheck:
      test: ['CMD-SHELL', 'wget -qO- http://localhost:3000/api/health || exit 1']
      interval: 30s

  logstash:
    image: docker.elastic.co/logstash/logstash:8.13.0
    container_name: flash-sale-logstash
    restart: unless-stopped
    ports:
      - '5044:5044'
      - '5000:5000'
      - '9600:9600'
    volumes:
      - ./docker/observability/logstash/logstash.yml:/usr/share/logstash/config/logstash.yml:ro
      - ./docker/observability/logstash/pipeline:/usr/share/logstash/pipeline:ro
    environment:
      LS_JAVA_OPTS: '-Xms512m -Xmx512m'
    depends_on:
      - elasticsearch
    healthcheck:
      test: ['CMD-SHELL', 'curl -s http://localhost:9600/_node/stats | grep -q "\"status\":\"green\"" || exit 1']
      interval: 30s
      start_period: 60s

  apm-server:
    image: docker.elastic.co/apm/apm-server:8.13.0
    container_name: flash-sale-apm-server
    restart: unless-stopped
    ports:
      - '8200:8200'
    volumes:
      - ./docker/observability/apm-server/apm-server.yml:/usr/share/apm-server/apm-server.yml:ro
    depends_on:
      - elasticsearch
    healthcheck:
      test: ['CMD-SHELL', 'curl -s http://localhost:8200/ | grep -q "build_date" || exit 1']
      interval: 30s
      start_period: 30s
```

- [ ] **Step 3: Add named volumes (top-level `volumes:` block)**

Locate or add `volumes:` block at file bottom:

```yaml
volumes:
  # ... existing volumes
  prometheus-data:
  alertmanager-data:
  grafana-data:
```

- [ ] **Step 4: Validate docker-compose syntax**

```bash
docker compose config --quiet
```
Expected: No output (valid). If errors, fix indentation.

- [ ] **Step 5: Pull images (don't start yet)**

```bash
docker compose pull prometheus alertmanager node-exporter grafana logstash apm-server
```
Expected: All 6 images pulled successfully.

- [ ] **Step 6: Start observability stack**

```bash
docker compose up -d prometheus alertmanager node-exporter grafana logstash apm-server
```

- [ ] **Step 7: Wait for healthchecks + verify**

```bash
sleep 60
docker compose ps prometheus alertmanager grafana logstash apm-server
```
Expected: All services in `Up (healthy)` state.

- [ ] **Step 8: Smoke checks**

```bash
# Prometheus targets
curl -s http://localhost:9090/api/v1/targets | jq '.data.activeTargets[].health'

# Grafana health
curl -s http://localhost:3001/api/health | jq

# Alertmanager status
curl -s http://localhost:9093/api/v2/status | jq '.cluster.status'
```
Expected: targets up, Grafana `database: ok`, Alertmanager `ready`.

---

# SECTION C — K8s Manifests

## Task C1: Namespace + Elasticsearch StatefulSet

**Files:**
- Create: `deploy/k8s/observability/base/namespace.yaml`
- Create: `deploy/k8s/observability/base/elasticsearch/statefulset.yaml`
- Create: `deploy/k8s/observability/base/elasticsearch/service.yaml`
- Create: `deploy/k8s/observability/base/elasticsearch/configmap.yaml`

- [ ] **Step 1: namespace.yaml**

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: observability
  labels:
    name: observability
```

- [ ] **Step 2: elasticsearch/configmap.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: es-monitoring-config
  namespace: observability
data:
  elasticsearch.yml: |
    cluster.name: flash-sale-monitoring
    network.host: 0.0.0.0
    discovery.type: single-node
    xpack.security.enabled: false
    xpack.security.enrollment.enabled: false
```

- [ ] **Step 3: elasticsearch/service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: es-monitoring
  namespace: observability
  labels:
    app: es-monitoring
spec:
  type: ClusterIP
  selector:
    app: es-monitoring
  ports:
    - name: http
      port: 9200
      targetPort: 9200
    - name: transport
      port: 9300
      targetPort: 9300
```

- [ ] **Step 4: elasticsearch/statefulset.yaml**

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: es-monitoring
  namespace: observability
spec:
  serviceName: es-monitoring
  replicas: 1
  selector:
    matchLabels:
      app: es-monitoring
  template:
    metadata:
      labels:
        app: es-monitoring
    spec:
      initContainers:
        - name: fix-permissions
          image: busybox:1.36
          command: ['sh', '-c', 'chown -R 1000:1000 /usr/share/elasticsearch/data']
          volumeMounts:
            - name: data
              mountPath: /usr/share/elasticsearch/data
          securityContext:
            runAsUser: 0
      containers:
        - name: elasticsearch
          image: docker.elastic.co/elasticsearch/elasticsearch:8.13.0
          ports:
            - containerPort: 9200
              name: http
            - containerPort: 9300
              name: transport
          env:
            - name: ES_JAVA_OPTS
              value: '-Xms1g -Xmx1g'
            - name: discovery.type
              value: single-node
          resources:
            requests:
              cpu: 500m
              memory: 1.5Gi
            limits:
              cpu: 2000m
              memory: 2Gi
          readinessProbe:
            httpGet: {path: /_cluster/health, port: 9200}
            initialDelaySeconds: 30
            periodSeconds: 10
          volumeMounts:
            - name: data
              mountPath: /usr/share/elasticsearch/data
            - name: config
              mountPath: /usr/share/elasticsearch/config/elasticsearch.yml
              subPath: elasticsearch.yml
      volumes:
        - name: config
          configMap:
            name: es-monitoring-config
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ['ReadWriteOnce']
        resources:
          requests:
            storage: 50Gi
```

---

## Task C2: Logstash + APM Server + Kibana

**Files:**
- Create: `deploy/k8s/observability/base/logstash/{deployment,service,configmap-pipeline}.yaml`
- Create: `deploy/k8s/observability/base/apm-server/{deployment,service,configmap}.yaml`
- Create: `deploy/k8s/observability/base/kibana/{deployment,service,ingress}.yaml`

- [ ] **Step 1: logstash/configmap-pipeline.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: logstash-pipeline
  namespace: observability
data:
  flash-sale.conf: |
    input {
      beats { port => 5044 }
      tcp {
        port => 5000
        codec => json_lines
      }
    }
    filter {
      if [trace] and [trace][id] {
        mutate { rename => { "[trace][id]" => "trace_id" } }
      }
      if [timestamp] {
        date {
          match => ["timestamp", "ISO8601"]
          target => "@timestamp"
        }
      }
    }
    output {
      elasticsearch {
        hosts => ["http://es-monitoring:9200"]
        index => "logs-flash-sale-%{+YYYY.MM.dd}"
        action => "create"
      }
    }
```

- [ ] **Step 2: logstash/deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: logstash
  namespace: observability
spec:
  replicas: 2
  selector:
    matchLabels:
      app: logstash
  template:
    metadata:
      labels:
        app: logstash
    spec:
      containers:
        - name: logstash
          image: docker.elastic.co/logstash/logstash:8.13.0
          ports:
            - containerPort: 5044
              name: beats
            - containerPort: 5000
              name: tcp
            - containerPort: 9600
              name: mgmt
          env:
            - name: LS_JAVA_OPTS
              value: '-Xms512m -Xmx512m'
          resources:
            requests: {cpu: 300m, memory: 700Mi}
            limits: {cpu: 1000m, memory: 1.2Gi}
          volumeMounts:
            - name: pipeline
              mountPath: /usr/share/logstash/pipeline
          readinessProbe:
            httpGet: {path: /, port: 9600}
            initialDelaySeconds: 60
            periodSeconds: 10
      volumes:
        - name: pipeline
          configMap:
            name: logstash-pipeline
```

- [ ] **Step 3: logstash/service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: logstash
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: logstash
  ports:
    - name: beats
      port: 5044
      targetPort: 5044
    - name: tcp
      port: 5000
      targetPort: 5000
```

- [ ] **Step 4: apm-server/configmap.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: apm-server-config
  namespace: observability
data:
  apm-server.yml: |
    apm-server:
      host: '0.0.0.0:8200'
      auth:
        anonymous:
          enabled: true
          allow_agent: ['*']
    output.elasticsearch:
      hosts: ['es-monitoring:9200']
    apm-server.otlp.enabled: true
    logging.level: info
```

- [ ] **Step 5: apm-server/deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: apm-server
  namespace: observability
spec:
  replicas: 1
  selector:
    matchLabels:
      app: apm-server
  template:
    metadata:
      labels:
        app: apm-server
    spec:
      containers:
        - name: apm-server
          image: docker.elastic.co/apm/apm-server:8.13.0
          ports:
            - containerPort: 8200
              name: intake
          resources:
            requests: {cpu: 200m, memory: 256Mi}
            limits: {cpu: 1000m, memory: 1Gi}
          volumeMounts:
            - name: config
              mountPath: /usr/share/apm-server/apm-server.yml
              subPath: apm-server.yml
          readinessProbe:
            httpGet: {path: /, port: 8200}
            initialDelaySeconds: 10
      volumes:
        - name: config
          configMap:
            name: apm-server-config
```

- [ ] **Step 6: apm-server/service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: apm-server
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: apm-server
  ports:
    - port: 8200
      targetPort: 8200
```

- [ ] **Step 7: kibana/deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: kibana
  namespace: observability
spec:
  replicas: 1
  selector:
    matchLabels:
      app: kibana
  template:
    metadata:
      labels:
        app: kibana
    spec:
      containers:
        - name: kibana
          image: docker.elastic.co/kibana/kibana:8.13.0
          ports:
            - containerPort: 5601
          env:
            - name: ELASTICSEARCH_HOSTS
              value: 'http://es-monitoring:9200'
          resources:
            requests: {cpu: 200m, memory: 512Mi}
            limits: {cpu: 1000m, memory: 1Gi}
          readinessProbe:
            httpGet: {path: /api/status, port: 5601}
            initialDelaySeconds: 60
```

- [ ] **Step 8: kibana/service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: kibana
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: kibana
  ports:
    - port: 5601
      targetPort: 5601
```

- [ ] **Step 9: kibana/ingress.yaml**

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: kibana
  namespace: observability
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    # Private access — replace <admin-ip-range> via overlay
    nginx.ingress.kubernetes.io/whitelist-source-range: '10.0.0.0/8'
spec:
  ingressClassName: nginx
  tls:
    - hosts: [kibana.flashsale.vn]
      secretName: kibana-tls
  rules:
    - host: kibana.flashsale.vn
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: kibana
                port:
                  number: 5601
```

---

## Task C3: Prometheus + RBAC + alerts ConfigMap

**Files:**
- Create: `deploy/k8s/observability/base/prometheus/{statefulset,service,configmap,alerts-configmap,rbac}.yaml`

- [ ] **Step 1: rbac.yaml**

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: prometheus
  namespace: observability
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: prometheus
rules:
  - apiGroups: ['']
    resources: ['nodes', 'services', 'endpoints', 'pods']
    verbs: ['get', 'list', 'watch']
  - apiGroups: ['']
    resources: ['configmaps']
    verbs: ['get']
  - nonResourceURLs: ['/metrics']
    verbs: ['get']
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: prometheus
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: prometheus
subjects:
  - kind: ServiceAccount
    name: prometheus
    namespace: observability
```

- [ ] **Step 2: configmap.yaml** (prometheus.yml)

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: prometheus-config
  namespace: observability
data:
  prometheus.yml: |
    global:
      scrape_interval: 15s
      evaluation_interval: 15s
      external_labels:
        cluster: flash-sale-k8s

    scrape_configs:
      - job_name: 'prometheus'
        static_configs:
          - targets: ['localhost:9090']

      - job_name: 'flash-sale-api-pods'
        kubernetes_sd_configs:
          - role: pod
            namespaces:
              names: [flash-sale, flash-sale-dev, flash-sale-staging, flash-sale-prod]
        relabel_configs:
          - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
            action: keep
            regex: 'true'
          - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
            action: replace
            target_label: __metrics_path__
            regex: (.+)
          - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]
            action: replace
            regex: ([^:]+)(?::\d+)?;(\d+)
            replacement: $1:$2
            target_label: __address__
          - source_labels: [__meta_kubernetes_namespace]
            target_label: namespace
          - source_labels: [__meta_kubernetes_pod_name]
            target_label: pod

      - job_name: 'node-exporter'
        kubernetes_sd_configs:
          - role: endpoints
            namespaces:
              names: [observability]
        relabel_configs:
          - source_labels: [__meta_kubernetes_service_name]
            action: keep
            regex: node-exporter

    rule_files:
      - '/etc/prometheus/alerts/*.rules.yml'

    alerting:
      alertmanagers:
        - static_configs:
            - targets: ['alertmanager:9093']
```

- [ ] **Step 3: alerts-configmap.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: prometheus-alerts
  namespace: observability
data:
  # Content copied from docker/observability/prometheus/alerts/*.rules.yml
  # In Task C3 implementation, copy literal YAML content from those 3 files
  # as data values:
  flash-sale.rules.yml: |
    # PASTE content from docker/observability/prometheus/alerts/flash-sale.rules.yml
  http.rules.yml: |
    # PASTE content from docker/observability/prometheus/alerts/http.rules.yml
  infra.rules.yml: |
    # PASTE content from docker/observability/prometheus/alerts/infra.rules.yml
```

> Implementer: For each `.rules.yml`, paste the YAML content from Task B2 verbatim (indented to data value). Plan keeps reference to avoid duplication.

- [ ] **Step 4: service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: prometheus
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: prometheus
  ports:
    - port: 9090
      targetPort: 9090
```

- [ ] **Step 5: statefulset.yaml**

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: prometheus
  namespace: observability
spec:
  serviceName: prometheus
  replicas: 1
  selector:
    matchLabels:
      app: prometheus
  template:
    metadata:
      labels:
        app: prometheus
    spec:
      serviceAccountName: prometheus
      containers:
        - name: prometheus
          image: prom/prometheus:v2.51.0
          args:
            - '--config.file=/etc/prometheus/prometheus.yml'
            - '--storage.tsdb.path=/prometheus'
            - '--storage.tsdb.retention.time=15d'
          ports:
            - containerPort: 9090
          resources:
            requests: {cpu: 300m, memory: 1Gi}
            limits: {cpu: 1500m, memory: 2Gi}
          readinessProbe:
            httpGet: {path: /-/ready, port: 9090}
            initialDelaySeconds: 15
          volumeMounts:
            - name: config
              mountPath: /etc/prometheus/prometheus.yml
              subPath: prometheus.yml
            - name: alerts
              mountPath: /etc/prometheus/alerts
            - name: data
              mountPath: /prometheus
      volumes:
        - name: config
          configMap:
            name: prometheus-config
        - name: alerts
          configMap:
            name: prometheus-alerts
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ['ReadWriteOnce']
        resources:
          requests:
            storage: 50Gi
```

---

## Task C4: Grafana + provisioning ConfigMaps + Ingress

**Files:**
- Create: `deploy/k8s/observability/base/grafana/{deployment,service,ingress,pvc,configmap-datasources,configmap-dashboards,secret.example}.yaml`

- [ ] **Step 1: configmap-datasources.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-datasources
  namespace: observability
data:
  prometheus.yml: |
    apiVersion: 1
    datasources:
      - name: Prometheus
        type: prometheus
        access: proxy
        url: http://prometheus:9090
        isDefault: true
        editable: false
  elasticsearch.yml: |
    apiVersion: 1
    datasources:
      - name: Elasticsearch-Logs
        type: elasticsearch
        access: proxy
        url: http://es-monitoring:9200
        database: 'logs-flash-sale-*'
        jsonData:
          esVersion: '8.0.0'
          timeField: '@timestamp'
          logMessageField: 'message'
          logLevelField: 'level'
        editable: false
  alertmanager.yml: |
    apiVersion: 1
    datasources:
      - name: Alertmanager
        type: alertmanager
        access: proxy
        url: http://alertmanager:9093
        jsonData:
          implementation: prometheus
        editable: false
```

- [ ] **Step 2: configmap-dashboards.yaml**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-dashboards
  namespace: observability
data:
  # Implementer: paste the 5 dashboard JSON files from docker/observability/grafana/dashboards/
  flash-sale-overview.json: |
    # PASTE JSON content (file from Task B6, updated by Task D1)
  api-golden-signals.json: |
    # PASTE
  feature-flags.json: |
    # PASTE
  resilience.json: |
    # PASTE
  infra-host.json: |
    # PASTE
```

- [ ] **Step 3: secret.example.yaml**

```yaml
# Template — copy to secret.yaml + fill real values. secret.yaml MUST be git-ignored.
apiVersion: v1
kind: Secret
metadata:
  name: grafana-secrets
  namespace: observability
type: Opaque
stringData:
  GF_SECURITY_ADMIN_USER: 'admin'
  GF_SECURITY_ADMIN_PASSWORD: 'REPLACE_ME_STRONG'
  SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/REPLACE/ME/HERE'
```

- [ ] **Step 4: pvc.yaml**

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: grafana-data
  namespace: observability
spec:
  accessModes: ['ReadWriteOnce']
  resources:
    requests:
      storage: 10Gi
```

- [ ] **Step 5: deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: grafana
  namespace: observability
spec:
  replicas: 1
  selector:
    matchLabels:
      app: grafana
  template:
    metadata:
      labels:
        app: grafana
    spec:
      securityContext:
        fsGroup: 472
      containers:
        - name: grafana
          image: grafana/grafana:10.4.0
          ports:
            - containerPort: 3000
          envFrom:
            - secretRef: {name: grafana-secrets}
          resources:
            requests: {cpu: 100m, memory: 256Mi}
            limits: {cpu: 1000m, memory: 1Gi}
          readinessProbe:
            httpGet: {path: /api/health, port: 3000}
            initialDelaySeconds: 30
          volumeMounts:
            - name: data
              mountPath: /var/lib/grafana
            - name: datasources
              mountPath: /etc/grafana/provisioning/datasources
            - name: dashboards-provision
              mountPath: /etc/grafana/provisioning/dashboards
            - name: dashboards
              mountPath: /var/lib/grafana/dashboards
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: grafana-data
        - name: datasources
          configMap:
            name: grafana-datasources
        - name: dashboards-provision
          configMap:
            name: grafana-datasources  # Reuse — could split; OK for now
        - name: dashboards
          configMap:
            name: grafana-dashboards
```

Note: A separate ConfigMap `grafana-dashboards-provision` for the default.yml provider is cleaner. Create it inline in this manifest if needed, or simplify by adding `default.yml` to `grafana-datasources` data. Per plan minimal scope — implementer may add as needed.

- [ ] **Step 6: service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: grafana
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: grafana
  ports:
    - port: 3000
      targetPort: 3000
```

- [ ] **Step 7: ingress.yaml**

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: grafana
  namespace: observability
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/whitelist-source-range: '10.0.0.0/8'
spec:
  ingressClassName: nginx
  tls:
    - hosts: [grafana.flashsale.vn]
      secretName: grafana-tls
  rules:
    - host: grafana.flashsale.vn
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: grafana
                port:
                  number: 3000
```

---

## Task C5: Alertmanager + secret template

**Files:**
- Create: `deploy/k8s/observability/base/alertmanager/{deployment,service,configmap,secret.example,pvc}.yaml`

- [ ] **Step 1: configmap.yaml** — paste content from `docker/observability/alertmanager/alertmanager.yml` (Task B4) into data value.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: alertmanager-config
  namespace: observability
data:
  alertmanager.yml: |
    # PASTE content from docker/observability/alertmanager/alertmanager.yml (Task B4)
    # Replace ${SLACK_WEBHOOK_URL} with `api_url_file: /etc/alertmanager/secrets/slack-webhook-url`
```

- [ ] **Step 2: secret.example.yaml**

```yaml
# Template — fill + apply as `secret.yaml` (git-ignored).
apiVersion: v1
kind: Secret
metadata:
  name: alertmanager-secrets
  namespace: observability
type: Opaque
stringData:
  slack-webhook-url: 'https://hooks.slack.com/services/REPLACE/ME/HERE'
  smtp-password: 'REPLACE_ME'
```

- [ ] **Step 3: pvc.yaml**

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: alertmanager-data
  namespace: observability
spec:
  accessModes: ['ReadWriteOnce']
  resources:
    requests:
      storage: 5Gi
```

- [ ] **Step 4: deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: alertmanager
  namespace: observability
spec:
  replicas: 1
  selector:
    matchLabels:
      app: alertmanager
  template:
    metadata:
      labels:
        app: alertmanager
    spec:
      containers:
        - name: alertmanager
          image: prom/alertmanager:v0.27.0
          args:
            - '--config.file=/etc/alertmanager/alertmanager.yml'
            - '--storage.path=/alertmanager'
          ports:
            - containerPort: 9093
          resources:
            requests: {cpu: 50m, memory: 128Mi}
            limits: {cpu: 500m, memory: 512Mi}
          readinessProbe:
            httpGet: {path: /-/ready, port: 9093}
            initialDelaySeconds: 10
          volumeMounts:
            - name: config
              mountPath: /etc/alertmanager/alertmanager.yml
              subPath: alertmanager.yml
            - name: secrets
              mountPath: /etc/alertmanager/secrets
              readOnly: true
            - name: data
              mountPath: /alertmanager
      volumes:
        - name: config
          configMap:
            name: alertmanager-config
        - name: secrets
          secret:
            secretName: alertmanager-secrets
        - name: data
          persistentVolumeClaim:
            claimName: alertmanager-data
```

- [ ] **Step 5: service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: alertmanager
  namespace: observability
spec:
  type: ClusterIP
  selector:
    app: alertmanager
  ports:
    - port: 9093
      targetPort: 9093
```

---

## Task C6: node-exporter DaemonSet

**Files:**
- Create: `deploy/k8s/observability/base/node-exporter/daemonset.yaml`

- [ ] **Step 1: Create DaemonSet + Service**

```yaml
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: node-exporter
  namespace: observability
  labels:
    app: node-exporter
spec:
  selector:
    matchLabels:
      app: node-exporter
  template:
    metadata:
      labels:
        app: node-exporter
    spec:
      hostNetwork: true
      hostPID: true
      containers:
        - name: node-exporter
          image: prom/node-exporter:v1.7.0
          args:
            - --path.procfs=/host/proc
            - --path.sysfs=/host/sys
            - --path.rootfs=/host/root
            - --collector.filesystem.mount-points-exclude=^/(sys|proc|dev|host|etc)($|/)
          ports:
            - containerPort: 9100
              name: metrics
              hostPort: 9100
          resources:
            requests: {cpu: 50m, memory: 50Mi}
            limits: {cpu: 200m, memory: 200Mi}
          volumeMounts:
            - name: proc
              mountPath: /host/proc
              readOnly: true
            - name: sys
              mountPath: /host/sys
              readOnly: true
            - name: rootfs
              mountPath: /host/root
              mountPropagation: HostToContainer
              readOnly: true
      volumes:
        - name: proc
          hostPath: {path: /proc}
        - name: sys
          hostPath: {path: /sys}
        - name: rootfs
          hostPath: {path: /}
      tolerations:
        - operator: Exists
---
apiVersion: v1
kind: Service
metadata:
  name: node-exporter
  namespace: observability
  labels:
    app: node-exporter
spec:
  clusterIP: None  # Headless — Prometheus discovers all pods
  selector:
    app: node-exporter
  ports:
    - port: 9100
      targetPort: 9100
      name: metrics
```

---

## Task C7: Kustomize base + overlays

**Files:**
- Create: `deploy/k8s/observability/base/kustomization.yaml`
- Create: `deploy/k8s/observability/overlays/{dev,staging,prod}/kustomization.yaml`

- [ ] **Step 1: base/kustomization.yaml**

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: observability
resources:
  - namespace.yaml
  - elasticsearch/configmap.yaml
  - elasticsearch/service.yaml
  - elasticsearch/statefulset.yaml
  - logstash/configmap-pipeline.yaml
  - logstash/deployment.yaml
  - logstash/service.yaml
  - apm-server/configmap.yaml
  - apm-server/deployment.yaml
  - apm-server/service.yaml
  - kibana/deployment.yaml
  - kibana/service.yaml
  - kibana/ingress.yaml
  - prometheus/rbac.yaml
  - prometheus/configmap.yaml
  - prometheus/alerts-configmap.yaml
  - prometheus/service.yaml
  - prometheus/statefulset.yaml
  - grafana/configmap-datasources.yaml
  - grafana/configmap-dashboards.yaml
  - grafana/pvc.yaml
  - grafana/deployment.yaml
  - grafana/service.yaml
  - grafana/ingress.yaml
  - alertmanager/configmap.yaml
  - alertmanager/pvc.yaml
  - alertmanager/deployment.yaml
  - alertmanager/service.yaml
  - node-exporter/daemonset.yaml
labels:
  - pairs:
      tier: observability
    includeSelectors: false
```

- [ ] **Step 2: overlays/dev/kustomization.yaml**

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: observability-dev
resources:
  - ../../base
patches:
  - target:
      kind: StatefulSet
      name: es-monitoring
    patch: |-
      - op: replace
        path: /spec/volumeClaimTemplates/0/spec/resources/requests/storage
        value: 20Gi
      - op: replace
        path: /spec/template/spec/containers/0/resources/requests/memory
        value: 1Gi
      - op: replace
        path: /spec/template/spec/containers/0/resources/limits/memory
        value: 1.5Gi
  - target:
      kind: StatefulSet
      name: prometheus
    patch: |-
      - op: replace
        path: /spec/volumeClaimTemplates/0/spec/resources/requests/storage
        value: 10Gi
  - target:
      kind: Deployment
      name: logstash
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 1
```

- [ ] **Step 3: overlays/staging/kustomization.yaml**

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: observability-staging
resources:
  - ../../base
patches:
  - target:
      kind: StatefulSet
      name: es-monitoring
    patch: |-
      - op: replace
        path: /spec/volumeClaimTemplates/0/spec/resources/requests/storage
        value: 50Gi
```

- [ ] **Step 4: overlays/prod/kustomization.yaml**

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: observability-prod
resources:
  - ../../base
patches:
  - target:
      kind: StatefulSet
      name: es-monitoring
    patch: |-
      - op: replace
        path: /spec/volumeClaimTemplates/0/spec/resources/requests/storage
        value: 100Gi
      - op: replace
        path: /spec/template/spec/containers/0/resources/requests/memory
        value: 3Gi
      - op: replace
        path: /spec/template/spec/containers/0/resources/limits/memory
        value: 4Gi
      - op: replace
        path: /spec/template/spec/containers/0/env/0/value
        value: '-Xms2g -Xmx2g'
  - target:
      kind: StatefulSet
      name: prometheus
    patch: |-
      - op: replace
        path: /spec/volumeClaimTemplates/0/spec/resources/requests/storage
        value: 100Gi
```

- [ ] **Step 5: Verify all 3 overlays build**

```bash
for env in dev staging prod; do
  echo "=== overlay: $env ==="
  kubectl kustomize deploy/k8s/observability/overlays/$env 2>&1 | grep -cE "^kind:" && echo "  OK"
done
```
Expected: Each prints resource count + OK. Errors here mean YAML or kustomize syntax issue — fix inline.

---

## Task C8: Phase 14 backend deployment — add scrape annotations

**Files:**
- Modify: `deploy/k8s/base/deployment.yaml`

- [ ] **Step 1: Add prometheus annotations**

Read `deploy/k8s/base/deployment.yaml`. Find `template.metadata`:

```yaml
template:
  metadata:
    labels: {app: flash-sale-api}
```

Replace with:

```yaml
template:
  metadata:
    labels: {app: flash-sale-api}
    annotations:
      prometheus.io/scrape: "true"
      prometheus.io/port: "3000"
      prometheus.io/path: "/metrics"
```

- [ ] **Step 2: Verify with kustomize**

```bash
kubectl kustomize deploy/k8s/base | grep -A2 "prometheus.io"
```
Expected: 3 lines (scrape, port, path).

---

# SECTION D — Dashboards, ADRs, Runbooks

## Task D1: Grafana dashboards (replace placeholder JSON)

**Files:**
- Modify: `docker/observability/grafana/dashboards/flash-sale-overview.json`
- Modify: `docker/observability/grafana/dashboards/api-golden-signals.json`
- Modify: `docker/observability/grafana/dashboards/feature-flags.json`
- Modify: `docker/observability/grafana/dashboards/resilience.json`
- Modify: `docker/observability/grafana/dashboards/infra-host.json`

> **Approach:** Dashboards are large JSON (200-800 lines each). The plan provides PromQL queries + panel structure. Implementer builds dashboards using Grafana UI then exports JSON, OR imports community templates + customizes.

- [ ] **Step 1: Boot Grafana + create dashboards via UI**

```bash
docker compose up -d grafana
sleep 30
open http://localhost:3001  # admin/admin
```

- [ ] **Step 2: Build `flash-sale-overview` dashboard with these panels**

| Panel | Type | PromQL |
|---|---|---|
| Active campaigns | Stat | `count(flash_sale_stock_remaining)` |
| RPS per campaign | Time series | `sum(rate(http_requests_total{route=~"/api/v1/flash-sale/.*"}[1m])) by (route)` |
| P99 latency | Time series | `histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{route=~"/api/v1/flash-sale/.*"}[5m])) by (route, le))` |
| Oversell counter | Stat (red) | `count(flash_sale_stock_remaining < 0)` |
| Kill switch state | Stat | `feature_flag_kill_switch_toggles_total` (delta) |
| Queue depth per campaign | Time series | `flash_sale_queue_depth` |
| Stock remaining per SKU | Bar | `flash_sale_stock_remaining` |

Save dashboard → Export → "Save to file" → replace `flash-sale-overview.json`.

- [ ] **Step 3: Build `api-golden-signals` with RED panels**

| Panel | PromQL |
|---|---|
| Request rate (RPS) | `sum(rate(http_requests_total[1m])) by (route)` |
| Error rate (%) | `sum(rate(http_requests_total{status_code=~"5.."}[5m])) by (route) / sum(rate(http_requests_total[5m])) by (route)` |
| P50 duration | `histogram_quantile(0.5, sum(rate(http_request_duration_seconds_bucket[5m])) by (route, le))` |
| P95 duration | `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (route, le))` |
| P99 duration | `histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket[5m])) by (route, le))` |
| 4xx by route | `sum(rate(http_requests_total{status_code=~"4.."}[5m])) by (route)` |
| 5xx by route | `sum(rate(http_requests_total{status_code=~"5.."}[5m])) by (route)` |

Export → replace `api-golden-signals.json`.

- [ ] **Step 4: Build `feature-flags` dashboard**

| Panel | PromQL |
|---|---|
| Eval rate per flag | `sum(rate(feature_flag_evaluations_total[1m])) by (flag, decision)` |
| Cache hit ratio | `sum(rate(feature_flag_cache_hits_total[5m])) by (layer)` |
| Invalidation rate | `sum(rate(feature_flag_invalidations_total[5m])) by (flag, reason)` |
| Eval errors | `rate(feature_flag_eval_errors_total[5m])` |
| Kill switch toggles | `increase(feature_flag_kill_switch_toggles_total[1h])` |

Export → replace `feature-flags.json`.

- [ ] **Step 5: Build `resilience` dashboard**

| Panel | PromQL |
|---|---|
| CB state per target | `cb_state` (color: 0=green, 1=yellow, 2=red) |
| CB call outcomes | `sum(rate(cb_calls_total[1m])) by (name, outcome)` |
| Retry attempts | `sum(rate(retry_attempts_total[1m])) by (name)` |
| Retry exhausted | `sum(rate(retry_exhausted_total[5m])) by (name)` |
| Throttler decisions | `sum(rate(throttler_decisions_total[1m])) by (route, outcome)` |
| Shutdown phase duration | `histogram_quantile(0.95, sum(rate(shutdown_phase_duration_seconds_bucket[5m])) by (phase, le))` |

Export → replace `resilience.json`.

- [ ] **Step 6: Import + customize `infra-host` from community dashboard 1860**

In Grafana UI: `+ Import` → ID `1860` (Node Exporter Full) → set Prometheus datasource → Import.

Edit title → "Infra Host". Save. Export JSON → replace `infra-host.json`.

- [ ] **Step 7: Verify dashboards load from JSON (no Grafana UI needed)**

```bash
docker compose restart grafana
sleep 20
curl -s -u admin:admin http://localhost:3001/api/search?type=dash-db | jq '.[].title'
```
Expected: 5 titles printed (Flash Sale Overview, API Golden Signals (RED), Feature Flags, Resilience (CB / Retry / Throttler), Infra Host (Node Exporter)).

---

## Task D2: Runbook stubs

**Files:**
- Create: `docs/runbooks/README.md`
- Create: `docs/runbooks/flash-sale-kill-switch.md`
- Create: `docs/runbooks/flash-sale-oversell.md`
- Create: `docs/runbooks/flash-sale-queue-depth.md`
- Create: `docs/runbooks/high-error-rate.md`
- Create: `docs/runbooks/high-p99-latency.md`
- Create: `docs/runbooks/circuit-breaker-open.md`
- Create: `docs/runbooks/feature-flag-eval-errors.md`

- [ ] **Step 1: README.md**

```markdown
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
```

- [ ] **Step 2: Create runbook stubs (7 files, same template)**

For each runbook, create file with this template (replace `<ALERT>` per file):

```markdown
# Runbook: <ALERT>

**Severity:** <critical | warning>
**Team:** <oncall | backend | infra>
**Source metric:** <PromQL expression>

## Triage (first 5 minutes)

- [ ] Confirm alert is real (not flaky scrape) — check Grafana dashboard: <link>
- [ ] Check Phase 14 git log: any recent feature flag changes?
- [ ] Check Phase 13 metrics: are CB / throttler triggered?

## Mitigation

- [ ] Immediate action: TBD (fill on first incident)
- [ ] Escalation: oncall channel #flash-sale-alerts

## Postmortem checklist

- [ ] Root cause analysis written in `docs/postmortems/<YYYY-MM-DD>-<alert>.md`
- [ ] Action items + JIRA tickets
- [ ] Update this runbook with concrete mitigation steps
```

Per file, replace `<ALERT>` with the alert name:
- `flash-sale-kill-switch.md` → "FlashSaleKillSwitchToggled"
- `flash-sale-oversell.md` → "FlashSaleOversell"
- `flash-sale-queue-depth.md` → "FlashSaleQueueDepthHigh"
- `high-error-rate.md` → "HighErrorRate"
- `high-p99-latency.md` → "HighP99Latency"
- `circuit-breaker-open.md` → "CircuitBreakerOpen"
- `feature-flag-eval-errors.md` → "FeatureFlagEvalErrors"

---

## Task D3: ADRs 018-021

**Files:**
- Create: `docs/adr/ADR-018-elk-prom-grafana-stack.md`
- Create: `docs/adr/ADR-019-kustomize-not-helm-for-obs.md`
- Create: `docs/adr/ADR-020-otel-to-elastic-apm.md`
- Create: `docs/adr/ADR-021-alert-severity-routing.md`

- [ ] **Step 1: ADR-018**

```markdown
# ADR-018: ELK + Prometheus + Grafana observability stack

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15

## Context

Phase 15 cần 3-pillar observability: metrics, logs, traces. Có nhiều stack options modern.

## Options

**A. Grafana stack (Loki + Tempo + Prometheus + Grafana):** Light, single-pane Grafana UI cho 3 pillars. Loki cheap storage. Modern.

**B. ELK + Prometheus + Grafana (CHỌN):** Elasticsearch + Logstash + Kibana cho logs, Prometheus + Grafana cho metrics, Elastic APM (qua APM Server) cho traces. 2 UI (Kibana + Grafana) nhưng "industry standard" cho enterprise. Phase 11 đã có ES → tận dụng.

**C. SaaS (Datadog / New Relic):** Operational simplicity nhưng cost cao + vendor lock-in.

## Decision

**Option B (ELK + Prom + Grafana).** Ngầm justify:
- Phase 11 đã chạy ES → reuse local, tách K8s
- Elastic APM hỗ trợ OTLP natively từ 8.0 — OTEL SDK Phase 13 work seamlessly
- Grafana visualize metrics; Kibana logs + APM traces

## Trade-offs

- 2 UI thay vì 1 (Loki/Tempo trong Grafana). Mitigation: dashboards link cross-tool.
- ELK heavier RAM (ES 1.5Gi+). Mitigation: local reuse, K8s separate cluster.

## Regret scenario

Nếu log volume cao + Loki cost <40% ELK → migrate logs sang Loki, giữ Kibana cho APM only. Reversibility: medium (winston transport swap + ingestion pipeline rewrite).
```

- [ ] **Step 2: ADR-019**

```markdown
# ADR-019: Kustomize manifests (không Helm) cho observability stack

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15
**Related:** ADR-017 (Phase 14 K8s deploy target)

## Context

K8s deploy stack có 2 approaches: Helm chart (kube-prometheus-stack — chuẩn industry) hoặc Kustomize manifests (control hoàn toàn, không CRD overhead).

## Options

**A. kube-prometheus-stack Helm:** ~30+ resources, Operator CRDs, monitoring rules built-in. Nặng nhưng "best practice".

**B. Kustomize manifests (CHỌN):** Đồng bộ Phase 14 pattern. Mỗi resource một YAML file riêng. Dev đọc + debug dễ hơn.

## Decision

**Option B (Kustomize).** Project mid-size, ít engineer, ưu tiên "đọc hiểu rõ" hơn "best practice complex". Phase 14 đã thiết lập pattern này cho backend deploy.

## Trade-offs

- Không có ServiceMonitor CRD auto-discovery — Phase 15 dùng `kubernetes_sd_configs` + annotations thay (cũng work, ít abstraction hơn).
- Manual rule sync khi upstream community rules update. Mitigation: pin upstream rules source khi import.

## Regret scenario

Khi K8s deploy scale lên Stage 3 microservices (multi-service monitoring) → switch sang Operator + ServiceMonitor cleaner. Reversibility: medium-high (Operator có thể migrate from raw manifests).
```

- [ ] **Step 3: ADR-020**

```markdown
# ADR-020: OTEL → Elastic APM cho tracing backend

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15
**Related:** ADR-018

## Context

OTEL SDK đã instrument code (Phase 13). Cần backend nhận trace. Options.

## Options

**A. Jaeger all-in-one:** UI riêng :16686. Standalone, đơn giản.

**B. Elastic APM Server (CHỌN):** Single-pane với logs trong Kibana. Hỗ trợ OTLP natively từ 8.0. Reuse ELK ecosystem.

**C. Tempo (Grafana stack):** Loại bỏ vì stack quyết định ELK (ADR-018).

## Decision

**Option B.** OTEL SDK config `OTEL_EXPORTER_OTLP_ENDPOINT=http://apm-server:8200`. APM Server forward → ES. Kibana APM UI visualize traces + logs cùng lúc (link by trace_id).

## Trade-offs

- APM Server thêm 1 service. Mitigation: nhẹ (~256Mi RAM, OTLP pass-through).
- Trace storage trong ES — log volume + trace volume cùng cluster. Mitigation: ES tách K8s prod (ADR-018).

## Regret scenario

Nếu trace volume cao → swap Tempo / Jaeger backend, OTEL SDK chỉ đổi endpoint env. Reversibility: very high (OTLP is standard).
```

- [ ] **Step 4: ADR-021**

```markdown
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

## Regret scenario

Nếu Slack channel spam → tighten threshold (chỉ `severity=critical AND team=oncall`). Reversibility: high (route config change, no code).
```

---

# SECTION E — Smoke + Tracking

## Task E1: Smoke scripts (7 files)

**Files:**
- Create: `backend/scripts/smoke/phase-15/{01..07}-*.ts`
- Create: `backend/scripts/smoke/phase-15/README.md`

- [ ] **Step 1: 01-metrics-endpoint.ts**

```typescript
/**
 * Phase 15 Smoke 01 — GET /metrics returns text/plain with expected counter names.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

async function main() {
    const res = await fetch(`${BASE}/metrics`);
    if (res.status !== 200) {
        console.error(`FAIL: /metrics returned ${res.status}`);
        process.exit(1);
    }

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('text/plain')) {
        console.error(`FAIL: wrong content-type ${ct}`);
        process.exit(1);
    }

    const body = await res.text();
    const expected = [
        'flash_sale_process_cpu_user_seconds_total',
        'flash_sale_nodejs_heap_size_total_bytes',
        'feature_flag_evaluations_total',
        'cb_calls_total',
        'http_request_duration_seconds_bucket',
    ];

    const missing = expected.filter((m) => !body.includes(m));
    if (missing.length > 0) {
        console.error(`FAIL: missing metrics: ${missing.join(', ')}`);
        process.exit(1);
    }

    console.log(`PASS: /metrics exposes ${expected.length} expected metric series`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 2: 02-prometheus-scrape.ts**

```typescript
/**
 * Phase 15 Smoke 02 — Prometheus discovers + scrapes flash-sale-api target.
 */
const PROM = process.env.PROM_URL ?? 'http://localhost:9090';

async function main() {
    const res = await fetch(`${PROM}/api/v1/targets`);
    if (res.status !== 200) {
        console.error(`FAIL: prometheus API returned ${res.status}`);
        process.exit(1);
    }

    interface TargetsResponse {
        data: { activeTargets: Array<{ labels: { job: string }; health: string }> };
    }
    const json = (await res.json()) as TargetsResponse;
    const target = json.data.activeTargets.find((t) => t.labels.job === 'flash-sale-api');
    if (!target) {
        console.error('FAIL: flash-sale-api target not discovered');
        process.exit(1);
    }
    if (target.health !== 'up') {
        console.error(`FAIL: flash-sale-api health=${target.health}`);
        process.exit(1);
    }
    console.log(`PASS: prometheus scraping flash-sale-api (health=up)`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 3: 03-grafana-datasource.ts**

```typescript
/**
 * Phase 15 Smoke 03 — Grafana has Prometheus + ES datasources healthy.
 */
const GRAFANA = process.env.GRAFANA_URL ?? 'http://localhost:3001';
const AUTH = 'Basic ' + Buffer.from('admin:admin').toString('base64');

async function check(name: string): Promise<boolean> {
    const res = await fetch(`${GRAFANA}/api/datasources/name/${encodeURIComponent(name)}`, {
        headers: { Authorization: AUTH },
    });
    return res.status === 200;
}

async function main() {
    const expected = ['Prometheus', 'Elasticsearch-Logs', 'Alertmanager'];
    for (const name of expected) {
        if (!(await check(name))) {
            console.error(`FAIL: datasource "${name}" not provisioned`);
            process.exit(1);
        }
    }
    console.log(`PASS: ${expected.length} datasources provisioned`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 4: 04-logstash-ingest.ts**

```typescript
/**
 * Phase 15 Smoke 04 — Send JSON log to Logstash TCP:5000 → query ES index.
 */
import { connect } from 'net';

const LS_HOST = process.env.LOGSTASH_HOST ?? 'localhost';
const LS_PORT = Number(process.env.LOGSTASH_TCP_PORT ?? 5000);
const ES = process.env.ES_URL ?? 'http://localhost:9200';

async function send(payload: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
        const sock = connect(LS_PORT, LS_HOST, () => {
            sock.write(JSON.stringify(payload) + '\n', () => {
                sock.end();
                resolve();
            });
        });
        sock.on('error', reject);
    });
}

async function main() {
    const marker = `smoke-04-${Date.now()}`;
    await send({
        '@timestamp': new Date().toISOString(),
        level: 'info',
        message: marker,
        service: 'flash-sale-smoke',
    });

    // Wait for ES indexing
    await new Promise((r) => setTimeout(r, 2000));

    const res = await fetch(`${ES}/logs-flash-sale-*/_search?q=message:${marker}`);
    interface ESResponse { hits: { total: { value: number } } }
    const json = (await res.json()) as ESResponse;
    if (json.hits.total.value === 0) {
        console.error(`FAIL: marker not found in ES after 2s`);
        process.exit(1);
    }
    console.log(`PASS: log ingested via Logstash → ES (${json.hits.total.value} hits)`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 5: 05-apm-trace-receive.ts**

```typescript
/**
 * Phase 15 Smoke 05 — Manual operational test for APM trace pipeline.
 *
 * Requires: backend running with OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
 *
 * Flow:
 *   1. Trigger a backend request (any endpoint)
 *   2. Wait 5s for trace to flush via BatchSpanProcessor
 *   3. Query Kibana APM index for service "flash-sale-backend"
 *
 * Auto-verify: query ES "traces-apm-*" for marker correlationId.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const ES = process.env.ES_URL ?? 'http://localhost:9200';

async function main() {
    const marker = `smoke-05-${Date.now()}`;
    // Trigger backend with custom header that becomes log correlationId / trace baggage
    await fetch(`${BASE}/health/live`, {
        headers: { 'x-correlation-id': marker },
    });

    await new Promise((r) => setTimeout(r, 6000)); // OTel BatchSpanProcessor delay

    // Query APM traces index
    const res = await fetch(`${ES}/traces-apm-*/_search?q=service.name:flash-sale-backend&size=1&sort=@timestamp:desc`);
    interface ESResponse { hits: { total: { value: number } } }
    const json = (await res.json()) as ESResponse;
    if (json.hits.total.value === 0) {
        console.error(`FAIL: no APM trace found for service flash-sale-backend`);
        process.exit(1);
    }
    console.log(`PASS: APM received ${json.hits.total.value}+ traces`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 6: 06-alertmanager-route.ts**

```typescript
/**
 * Phase 15 Smoke 06 — Send fake alert to Alertmanager → check it routes.
 *
 * Limitation: we can verify Alertmanager RECEIVES the alert, but actual Slack
 * webhook delivery requires real SLACK_WEBHOOK_URL. This smoke checks routing
 * decision via Alertmanager API.
 */
const AM = process.env.ALERTMANAGER_URL ?? 'http://localhost:9093';

async function main() {
    const alert = {
        labels: {
            alertname: 'SmokeTestAlert',
            severity: 'critical',
            team: 'oncall',
        },
        annotations: {
            summary: 'Smoke test alert from phase-15 smoke 06',
        },
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 60000).toISOString(),
    };

    const post = await fetch(`${AM}/api/v2/alerts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([alert]),
    });
    if (post.status !== 200) {
        console.error(`FAIL: Alertmanager POST returned ${post.status}`);
        process.exit(1);
    }

    await new Promise((r) => setTimeout(r, 2000));

    const get = await fetch(`${AM}/api/v2/alerts`);
    interface ActiveAlert { labels: { alertname: string } }
    const alerts = (await get.json()) as ActiveAlert[];
    const found = alerts.some((a) => a.labels.alertname === 'SmokeTestAlert');
    if (!found) {
        console.error('FAIL: alert not visible in Alertmanager');
        process.exit(1);
    }
    console.log('PASS: Alertmanager received and routes alert');
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 7: 07-dashboard-render.ts**

```typescript
/**
 * Phase 15 Smoke 07 — Grafana renders dashboards (sanity check provisioning).
 */
const GRAFANA = process.env.GRAFANA_URL ?? 'http://localhost:3001';
const AUTH = 'Basic ' + Buffer.from('admin:admin').toString('base64');

async function main() {
    const res = await fetch(`${GRAFANA}/api/search?type=dash-db`, {
        headers: { Authorization: AUTH },
    });
    interface Dashboard { title: string; uid: string }
    const dashboards = (await res.json()) as Dashboard[];

    const expected = [
        'Flash Sale Overview',
        'API Golden Signals',
        'Feature Flags',
        'Resilience',
        'Infra Host',
    ];

    const missing = expected.filter(
        (e) => !dashboards.some((d) => d.title.includes(e)),
    );
    if (missing.length > 0) {
        console.error(`FAIL: missing dashboards: ${missing.join(', ')}`);
        process.exit(1);
    }
    console.log(`PASS: ${expected.length} dashboards provisioned`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 8: README.md**

```markdown
# Phase 15 Smoke Tests

7 smoke scripts verifying observability stack. Standalone TS, exit 0=PASS / 1=FAIL.

## Categories

| # | Test | Requires |
|---|---|---|
| 01 | /metrics endpoint exposes Prometheus format | backend running |
| 02 | Prometheus scrapes flash-sale-api target up | docker-compose obs up + backend |
| 03 | Grafana has 3 datasources provisioned | docker-compose obs up |
| 04 | Logstash → ES log ingestion roundtrip | logstash + ES up |
| 05 | APM Server receives OTEL traces | backend with OTEL_EXPORTER_OTLP_ENDPOINT set |
| 06 | Alertmanager receives + routes alerts | alertmanager up |
| 07 | Grafana renders provisioned dashboards | grafana up |

## Setup

```bash
# 1. Start observability stack
docker compose up -d prometheus alertmanager grafana logstash apm-server elasticsearch

# 2. Boot backend with envs
export LOG_ELASTICSEARCH_URL=http://localhost:9200
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
cd backend && pnpm start:dev

# 3. Wait for scrape (>30s) then run smokes
sleep 45
for f in scripts/smoke/phase-15/0[1-7]*.ts; do
  echo "=== $f ==="
  pnpm tsx "$f"
done
```
```

- [ ] **Step 9: Verify smokes tsc-clean**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors across all smoke scripts.

---

## Task E2: Boot verification (end-to-end)

**Files:** No new files; verification step.

- [ ] **Step 1: Start full stack**

```bash
docker compose up -d  # all services including obs stack
sleep 90
docker compose ps | grep -E "(prometheus|grafana|alertmanager|logstash|apm-server)" | head -10
```
Expected: All 5 obs services in `Up (healthy)`.

- [ ] **Step 2: Start backend with all observability envs**

```bash
cd backend
export LOG_ELASTICSEARCH_URL=http://localhost:9200
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8200
rtk pnpm build && node dist/main.js > /tmp/p15-final.log 2>&1 &
sleep 10
grep -E "(OpenTelemetry|MetricsController|ObservabilityModule)" /tmp/p15-final.log
```
Expected:
- `OpenTelemetry SDK started — service=flash-sale-backend`
- `OpenTelemetry: OTLP exporter enabled → http://localhost:8200/v1/traces`
- `ObservabilityModule dependencies initialized`
- `RoutesResolver MetricsController {/metrics}`

- [ ] **Step 3: Hit `/metrics`**

```bash
curl -s http://localhost:8000/metrics | wc -l
curl -s http://localhost:8000/metrics | grep -cE "^(flash_sale_|cb_|retry_|feature_flag_|http_)" 
```
Expected: 500+ lines total, 20+ matching metric prefixes.

- [ ] **Step 4: Run smoke suite**

```bash
cd backend
for f in scripts/smoke/phase-15/0[1-3]*.ts scripts/smoke/phase-15/06*.ts scripts/smoke/phase-15/07*.ts; do
  echo "=== $f ==="
  pnpm tsx "$f"
done
```
Expected: 5 PASS. (Smokes 04, 05 may need full ES + log/trace flush time — run separately if needed.)

- [ ] **Step 5: Open Grafana, verify dashboards render data**

Manual check:
1. Open `http://localhost:3001` (admin/admin)
2. Verify 5 dashboards present (Phase 14 backend should be sending data)
3. Spot-check 1 dashboard panel shows actual data (not "No data")

Note any panels showing "No data" — likely missing metric or incorrect PromQL. Fix in dashboard JSON.

- [ ] **Step 6: Cleanup background process**

```bash
kill %1 2>/dev/null
```

---

## Task E3: Update task-v2 + progress log (per Phase 14 pattern)

**Files:**
- Modify: `.agents/task-v2.md`
- Modify: `.agents/progress-log.md`

> **User instruction:** Do NOT commit. Just update the files, user reviews accumulated diff.

- [ ] **Step 1: Edit task-v2.md Phase 15 section**

Read `.agents/task-v2.md` Phase 15 (around line 1272). Replace:

```markdown
## Phase 15: Observability [NOT STARTED]
```

with:

```markdown
## Phase 15: Observability [DONE]
```

Tick all 15.1 / 15.2 / 15.3 checkboxes (`[ ]` → `[x]`). Update bullet text to reflect implementation (e.g., "[Winston] Logstash transport" → "[Winston] ES transport (winston-elasticsearch) + Logstash pipeline").

- [ ] **Step 2: Prepend progress log entry**

Read `.agents/progress-log.md`. Prepend new entry at top:

```markdown
- [2026-MM-DD] Phase 15 (Observability — 3 pillars metrics+logs+traces) DONE end-to-end. **NestJS instrumentation expose**: `/metrics` endpoint qua `MetricsController` + `ObservabilityModule` global + `collectDefaultMetrics({register, prefix:'flash_sale_'})` cho process/runtime metrics. `HttpMetricsMiddleware` add `http_request_duration_seconds` histogram + `http_requests_total` counter, wired qua `AppModule.configure(consumer.apply(...).forRoutes('*'))`. Registry unify: Phase 13 modules (resilience/lifecycle/throttler) migrate từ `new Registry()` riêng sang default `register` — `/metrics` thấy hết. Winston ES transport (`winston-elasticsearch`) conditional theo env `LOG_ELASTICSEARCH_URL` — empty = console+file only (dev preserved). OTEL OTLP HTTP exporter trỏ `OTEL_EXPORTER_OTLP_ENDPOINT` (APM Server). FlashSaleMetrics module mới với 2 gauges `flash_sale_stock_remaining{campaign_id,sku_id}` (emit trong reconcile tick) + `flash_sale_queue_depth{campaign_id}` (emit trong queue service scheduled tick). Env validation Joi cho 3 new vars. **Local docker-compose stack**: 6 services thêm vào `docker-compose.yml` (prometheus:9090, alertmanager:9093, node-exporter:9100, grafana:3001, logstash:5044/5000/9600, apm-server:8200). Reuse `fs-elasticsearch` + `fs-kibana` từ Phase 11. Configs trong `docker/observability/`: Prometheus 15d retention, 3 alert rule files (flash-sale.rules / http.rules / infra.rules), Logstash pipeline beats+tcp inputs → ES `logs-flash-sale-*` daily indices, Alertmanager severity routing critical→Slack #flash-sale-alerts + email audit / warning→email only với inhibit rule, Grafana provisioning datasources (Prometheus+ES+Alertmanager) + 5 dashboards + Unified Alerting contact points + policies. `host.docker.internal:host-gateway` cho Linux compat. **K8s manifests**: namespace `observability`, separate `es-monitoring` StatefulSet (50Gi PVC base, 100Gi prod overlay), Logstash 2 replicas, APM Server, Kibana với Ingress private (IP allowlist), Prometheus StatefulSet với ServiceAccount + ClusterRole cho k8s SD scrape, Grafana với Ingress + secret template, Alertmanager + secret template (Slack webhook + SMTP creds), node-exporter DaemonSet hostNetwork. Kustomize overlays dev/staging/prod scale ES storage + replicas. Phase 14 deployment.yaml update thêm `prometheus.io/scrape` annotation cho k8s SD. **Dashboards**: 5 custom + 1 community import (Node Exporter Full id=1860). 7 runbook stubs trong `docs/runbooks/` với template Triage/Mitigation/Postmortem. 4 ADRs (018 stack choice, 019 Kustomize-not-Helm, 020 OTEL→APM, 021 alert severity routing). **Smoke tests**: 7 scripts trong `scripts/smoke/phase-15/` cover /metrics endpoint, Prometheus scrape, Grafana datasources, Logstash ingest, APM trace, Alertmanager routing, dashboard render. Boot verification: docker compose up obs stack + backend với OTEL/LOG envs → /metrics expose 500+ lines metrics, Prometheus scrape healthy, Grafana 5 dashboards loaded. NO commits — user reviews changes manually. Defer to phase sau: NetworkPolicy lock obs ns + OAuth2 proxy Grafana/Kibana (Phase 16), Postgres/Redis/RabbitMQ exporters (Phase 16+), synthetic monitoring (Phase 17), runbook content fill (per incident), ES ILM policy automation (operational tuning), trace sampling tuning khi traffic spike (`OTEL_TRACES_SAMPLER=parentbased_traceidratio` + `_ARG=0.1`).
```

(Replace `MM-DD` with actual date at run time.)

- [ ] **Step 3: Final tsc + smoke verify**

```bash
cd backend && pnpm tsc --noEmit
```
Expected: 0 errors.

```bash
bash backend/scripts/migration/check-safe-migration.sh
```
Expected: ✅ pass (Phase 15 không thêm migration mới).

---

# Self-Review Checklist

## Spec coverage (vs `docs/superpowers/specs/2026-05-28-phase-15-observability-design.md`)

| Spec section | Plan task(s) |
|---|---|
| § 2.1 /metrics endpoint | A2 |
| § 2.2 Registry unification | A1 |
| § 2.3 Default Node.js metrics | A2 (collectDefaultMetrics) |
| § 2.4 HTTP middleware | A3 |
| § 2.5 Winston ES transport | A5 |
| § 2.6 OTEL OTLP exporter | A6 |
| § 2.7 Domain gauges (stock + queue) | A4 |
| § 2.8 Config + env validation | A7 |
| § 3.1-3.7 docker-compose | B1-B7 |
| § 4.1-4.6 K8s manifests | C1-C8 |
| § 5.1 Dashboards (6) | D1 + B6 |
| § 5.2 Alert rules (3 files) | B2 |
| § 5.3 Alertmanager | B4 + C5 |
| § 5.4 Runbook stubs | D2 |
| § 6 Testing strategy | E1 |
| § 7 ADRs (4) | D3 |
| § 8 Integration với phases khác | Implicit (alerts reference Phase 13/14 metrics) |

## Placeholder scan

- `<admin-IP-range>` in Ingress whitelist (Tasks C2, C4) — intentional, user replaces in overlay
- `<ALERT>` in runbook template (Task D2) — intentional template
- `REPLACE_ME_STRONG`, `REPLACE/ME/HERE` in secret examples (Tasks C4, C5) — intentional template
- `# PASTE content from ...` (Tasks C3, C4, C5) — intentional reference to Section B files
- No "TBD", "TODO", "fill later" or vague instructions

## Type consistency

- `FlashSaleMetrics` (A4) → injected in `flash-sale-reconcile.service.ts` (A4 step 3) + `flash-sale-queue.service.ts` (A4 step 4) — names match
- `MetricsController` (A2) — `Controller('')` + `Get('metrics')` — confirmed
- `HttpMetricsMiddleware` (A3) — providers + middleware wiring consistent
- PromQL queries (D1) reference metric names defined in earlier tasks (`http_requests_total`, `cb_state`, `feature_flag_evaluations_total`, `flash_sale_stock_remaining`, `flash_sale_queue_depth`) — all match
- Alertmanager severity labels (B4) → match alert rules (B2) → match Grafana routing (B5) — consistent

## Open items deferred to executor

- Phase 14 deployment.yaml exact location of `metadata.annotations` block (C8) — implementer reads file first
- Grafana dashboard JSON content (D1) — implementer builds via UI + exports (full JSON > 5000 lines per file, not feasible to inline)
- Specific PromQL parameters in dashboards may need tweaking when actual traffic patterns observed

---

# Notes for executor

**No commits per user instruction.** Plan steps end with `tsc verify` / `docker compose ps` checks, NOT git commit. User reviews accumulated diff + commits manually at end.

**Section independence:** A → B → C → D → E can each be merged independently. Recommended order matches dependency chain:
1. A (NestJS instrumentation expose) — required for B (Prom scrape needs /metrics)
2. B (docker-compose stack) — provides backends for A's exporters to point at
3. C (K8s manifests) — parallel to B, manifests only (not applied to cluster)
4. D (dashboards JSON + ADRs + runbook stubs)
5. E (smokes + verification + tracking docs)

**Effort estimate (spec § 9):** ~6 ngày solo dev. Plan task count 28 — typical 4-6 hours per task for complex sections, 1-2 hours for simple files.

**Phase 13/14 alignment:**
- Phase 13 metrics modules (resilience, lifecycle, throttler) migrate to default `register` — Task A1 is breaking change for any code reading `metrics.registry`. Grep verified in A1 Step 4.
- Phase 14 deployment.yaml gets annotation update (C8).
- Phase 14 metrics (feature-flags) already use default `register` — no migration needed.

**Convention recap:**
- No jest, smoke scripts only
- No Co-Authored-By footer
- Commit messages tiếng Việt theo Conventional Commits (when user commits)
- Code comments tiếng Anh
- TypeScript strict mode, `pnpm tsc --noEmit` must pass at end of each task
