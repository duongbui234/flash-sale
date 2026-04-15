# Phase 15: Observability — Logs, Metrics, Dashboards & Alerting

> **DEP:** Phase 0 (Winston Structured Logging — DONE), Phase 11 (Elasticsearch — DONE)
> **Stack:** NestJS, Winston, ELK Stack (Elasticsearch + Logstash + Kibana), Prometheus, Grafana, Docker Compose
> **Patterns:** Three Pillars of Observability, RED Method, USE Method, Structured Logging, Alert Routing
> **Stage:** Production Hardening (Stage 2)

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [15.1 Ba trụ cột của Observability](#151-ba-trụ-cột-của-observability)
2. [15.2 Log Aggregation (ELK Stack)](#152-log-aggregation-elk-stack)
3. [15.3 Metrics (Prometheus + NestJS)](#153-metrics-prometheus--nestjs)
4. [15.4 Grafana Dashboards](#154-grafana-dashboards)
5. [15.5 Alerting](#155-alerting)
6. [15.6 Custom Application Logs — Best Practices](#156-custom-application-logs--best-practices)
7. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
8. [Pitfalls & Gotchas](#pitfalls--gotchas)
9. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

### Tại sao cần Observability khi đã có Winston logging?

Hệ thống Flash Sale đã có structured logging từ Phase 0 — Winston ghi JSON vào console và file. Tuy nhiên, khi chạy production với nhiều instance:

| Vấn đề | Hệ quả |
|---|---|
| Logs nằm local trên từng container | Phải SSH vào từng instance để đọc → thiếu toàn cảnh |
| Không có metrics aggregated | Không biết P95 latency, error rate, throughput tổng thể |
| Không có alerting | Lỗi xảy ra nhưng đội dev không biết cho đến khi khách hàng report |
| Không correlate được request | Request đi qua nhiều module → không biết bottleneck ở đâu |

**Observability = khả năng hiểu bên trong hệ thống chỉ dựa trên output bên ngoài (logs, metrics, traces).**

### Luồng dữ liệu tổng quan

```
┌──────────────────────────────────────────────────────────────┐
│                 NestJS Backend (N instances)                   │
│  ┌──────────┐   ┌───────────────┐   ┌──────────────────┐     │
│  │ Winston   │   │ MetricsService│   │ OpenTelemetry    │     │
│  │ (JSON)    │   │ (counters,    │   │ (Phase 19)       │     │
│  └─────┬─────┘   │ histograms)  │   └──────────────────┘     │
│        │ TCP     └──────┬────────┘                            │
└────────┼────────────────┼────────────────────────────────────┘
         ▼                ▼
┌────────────────┐ ┌──────────────┐
│   Logstash     │ │  Prometheus  │ (scrape /metrics mỗi 15s)
│   (filter)     │ └──────┬───────┘
└───────┬────────┘        ▼
        ▼          ┌──────────────┐
┌────────────────┐ │   Grafana    │ ◄── Alert Rules
│ Elasticsearch  │ └──────────────┘
└───────┬────────┘        ▲
        ▼                 │
┌────────────────┐        │
│  Kibana        │────────┘ (ES cũng là data source cho Grafana)
└────────────────┘
```

---

## 15.1 Ba trụ cột của Observability

### Logs — Discrete Events

Bản ghi rời rạc của sự kiện tại thời điểm cụ thể. High volume, rich context, dùng cho debug và audit trail.

### Metrics — Aggregated Numbers Over Time

Giá trị số aggregate theo thời gian (sum, avg, percentile). Low volume, fixed storage cost, dùng cho dashboard và alerting.

| Loại | Mô tả | Ví dụ |
|---|---|---|
| **Counter** | Chỉ tăng, reset khi restart | `http_requests_total`, `orders_total` |
| **Gauge** | Tăng hoặc giảm tự do | `queue_depth`, `stock_remaining` |
| **Histogram** | Phân phối giá trị vào buckets | `http_request_duration_seconds` (P50, P95, P99) |

### Traces — Distributed Request Flow

Theo dõi request từ đầu đến cuối qua nhiều service/module. **Chưa triển khai** — sẽ làm Phase 19 (OpenTelemetry + Jaeger).

### Workflow xử lý incident

1. **Metrics** phát hiện: Alert "Error rate > 5%" → đội dev biết CÓ VẤN ĐỀ
2. **Logs** chẩn đoán: Filter `level=error AND timestamp=last_5_min` → biết LỖI GÌ
3. **Traces** định vị: Trace ID → thấy bottleneck ở đâu → biết SỬA Ở ĐÂU

---

## 15.2 Log Aggregation (ELK Stack)

### 15.2.1 Docker Compose — ELK services

**File:** `docker-compose.yml` — SỬA (thêm vào phần services)

```yaml
  elasticsearch-logs:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.12.0
    container_name: flash-sale-es-logs
    environment:
      - discovery.type=single-node
      - xpack.security.enabled=false
      - "ES_JAVA_OPTS=-Xms512m -Xmx512m"
      - cluster.name=flash-sale-logs
    ports:
      - "9201:9200"   # 9201 to avoid conflict with Phase 11 ES
    volumes:
      - es-logs-data:/usr/share/elasticsearch/data
    networks:
      - flash-sale-network
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:9200/_cluster/health || exit 1"]
      interval: 30s
      timeout: 10s
      retries: 5
    deploy:
      resources:
        limits:
          memory: 1g

  logstash:
    image: docker.elastic.co/logstash/logstash:8.12.0
    container_name: flash-sale-logstash
    volumes:
      - ./logstash/pipeline/logstash.conf:/usr/share/logstash/pipeline/logstash.conf:ro
      - ./logstash/config/logstash.yml:/usr/share/logstash/config/logstash.yml:ro
    ports:
      - "5000:5000/tcp"
      - "9600:9600"
    environment:
      - "LS_JAVA_OPTS=-Xms256m -Xmx256m"
    depends_on:
      elasticsearch-logs:
        condition: service_healthy
    networks:
      - flash-sale-network

  kibana:
    image: docker.elastic.co/kibana/kibana:8.12.0
    container_name: flash-sale-kibana
    environment:
      - ELASTICSEARCH_HOSTS=http://elasticsearch-logs:9200
      - xpack.security.enabled=false
    ports:
      - "5601:5601"
    depends_on:
      elasticsearch-logs:
        condition: service_healthy
    networks:
      - flash-sale-network
```

**Lưu ý:** Port `9201` tránh conflict với Elasticsearch Phase 11. `xpack.security.enabled=false` chỉ cho dev — production PHẢI bật.

### 15.2.2 Logstash Config

**File:** `logstash/config/logstash.yml` — TẠO MỚI

```yaml
http.host: "0.0.0.0"
xpack.monitoring.elasticsearch.hosts: ["http://elasticsearch-logs:9200"]
pipeline.workers: 2
pipeline.batch.size: 125
pipeline.batch.delay: 50
```

**File:** `logstash/pipeline/logstash.conf` — TẠO MỚI

```ruby
input {
  tcp {
    port => 5000
    codec => json_lines
    # json_lines: each log entry = one JSON line terminated by \n
  }
}

filter {
  mutate {
    add_field => { "environment" => "${NODE_ENV:development}" }
  }

  if [timestamp] {
    date {
      match => ["timestamp", "ISO8601"]
      target => "@timestamp"
      remove_field => ["timestamp"]
    }
  }

  if [correlationId] {
    mutate { add_tag => ["traced"] }
  }

  if [level] == "error" {
    mutate { add_tag => ["error"] }
  }

  if [responseTime] and [responseTime] > 1000 {
    mutate { add_tag => ["slow_request"] }
  }

  # Defense-in-depth: remove PII that might leak
  mutate {
    remove_field => ["password", "token", "accessToken", "refreshToken", "creditCard"]
  }

  if [ip] {
    geoip {
      source => "ip"
      target => "geoip"
      fields => ["country_name", "city_name", "latitude", "longitude"]
    }
  }

  if ![service] {
    mutate { add_field => { "service" => "flash-sale-backend" } }
  }
}

output {
  elasticsearch {
    hosts => ["http://elasticsearch-logs:9200"]
    index => "app-logs-%{+YYYY.MM.dd}"
    # Daily index: dễ quản lý retention, delete old index bằng ILM
  }
}
```

### 15.2.3 Winston — Thêm Logstash Transport

**File:** `backend/src/core/logger/winston.config.ts` — SỬA

```typescript
import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';

const createLogstashTransport = () => {
  if (!process.env.LOGSTASH_HOST) return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const LogstashTransport = require('winston-logstash-transport');
    return new LogstashTransport({
      host: process.env.LOGSTASH_HOST || 'logstash',
      port: parseInt(process.env.LOGSTASH_PORT || '5000', 10),
      ssl_enable: process.env.LOGSTASH_SSL === 'true',
      max_connect_retries: -1, // Retry forever — Logstash may start after backend
      timeout_connect_retries: 5000,
      node_name: process.env.HOSTNAME || 'flash-sale-backend',
    });
  } catch {
    console.warn('winston-logstash-transport not installed, skipping');
    return null;
  }
};

export const winstonConfig = {
  transports: [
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
    createLogstashTransport(),
  ].filter(Boolean),
};
```

**Thiết kế:** Transport Logstash chỉ bật khi có `LOGSTASH_HOST` env var. Developer chạy local không cần ELK vẫn hoạt động. `max_connect_retries: -1` vì trong Docker Compose, backend có thể start trước Logstash.

### 15.2.4 Index Lifecycle Management (ILM)

Trong production, cần ILM để tự động quản lý retention:

```json
PUT _ilm/policy/app-logs-policy
{
  "policy": {
    "phases": {
      "hot": {
        "actions": { "rollover": { "max_size": "10gb", "max_age": "1d" } }
      },
      "warm": {
        "min_age": "7d",
        "actions": {
          "shrink": { "number_of_shards": 1 },
          "forcemerge": { "max_num_segments": 1 }
        }
      },
      "delete": {
        "min_age": "30d",
        "actions": { "delete": {} }
      }
    }
  }
}
```

---

## 15.3 Metrics (Prometheus + NestJS)

### 15.3.1 Docker Compose — Prometheus + Grafana

**File:** `docker-compose.yml` — SỬA (thêm tiếp)

```yaml
  prometheus:
    image: prom/prometheus:v2.50.0
    container_name: flash-sale-prometheus
    volumes:
      - ./prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./prometheus/alert-rules.yml:/etc/prometheus/alert-rules.yml:ro
      - prometheus-data:/prometheus
    ports:
      - "9090:9090"
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.retention.time=15d'
      - '--web.enable-lifecycle'
    networks:
      - flash-sale-network

  grafana:
    image: grafana/grafana:10.3.0
    container_name: flash-sale-grafana
    environment:
      - GF_SECURITY_ADMIN_USER=admin
      - GF_SECURITY_ADMIN_PASSWORD=${GRAFANA_ADMIN_PASSWORD:-admin}
      - GF_USERS_ALLOW_SIGN_UP=false
    volumes:
      - grafana-data:/var/lib/grafana
      - ./grafana/provisioning:/etc/grafana/provisioning:ro
      - ./grafana/dashboards:/var/lib/grafana/dashboards:ro
    ports:
      - "3001:3000"   # 3001 to avoid conflict with NestJS
    depends_on:
      - prometheus
    networks:
      - flash-sale-network
```

### 15.3.2 Prometheus Scrape Config

**File:** `prometheus/prometheus.yml` — TẠO MỚI

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s
  scrape_timeout: 10s

rule_files:
  - "alert-rules.yml"

scrape_configs:
  - job_name: "prometheus"
    static_configs:
      - targets: ["localhost:9090"]

  - job_name: "flash-sale-backend"
    metrics_path: "/metrics"
    static_configs:
      - targets: ["backend:3000"]
        labels:
          environment: "development"
```

### 15.3.3 NestJS Prometheus Module

Cài đặt: `npm install @willsoto/nestjs-prometheus prom-client`

**File:** `backend/src/core/metrics/metrics.module.ts` — TẠO MỚI

```typescript
import { Module } from '@nestjs/common';
import {
  PrometheusModule,
  makeCounterProvider,
  makeHistogramProvider,
  makeGaugeProvider,
} from '@willsoto/nestjs-prometheus';
import { MetricsService } from './metrics.service';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';
import { APP_INTERCEPTOR } from '@nestjs/core';

@Module({
  imports: [
    PrometheusModule.register({
      path: '/metrics',
      defaultMetrics: {
        enabled: true,
        config: { prefix: 'flash_sale_' },
      },
      defaultLabels: { app: 'flash-sale-backend' },
    }),
  ],
  providers: [
    MetricsService,
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },

    // HTTP
    makeHistogramProvider({
      name: 'http_request_duration_seconds',
      help: 'Duration of HTTP requests in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    }),
    makeCounterProvider({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status_code'],
    }),
    // Database
    makeHistogramProvider({
      name: 'db_query_duration_seconds',
      help: 'Duration of database queries in seconds',
      labelNames: ['operation', 'model'],
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
    }),
    makeCounterProvider({
      name: 'db_query_errors_total',
      help: 'Total number of database query errors',
      labelNames: ['operation', 'model', 'error_code'],
    }),
    // Cache
    makeCounterProvider({
      name: 'cache_hits_total',
      help: 'Total cache hits',
      labelNames: ['cache_name'],
    }),
    makeCounterProvider({
      name: 'cache_misses_total',
      help: 'Total cache misses',
      labelNames: ['cache_name'],
    }),
    // Queue
    makeGaugeProvider({
      name: 'queue_depth',
      help: 'Current jobs in queue',
      labelNames: ['queue_name', 'state'],
    }),
    makeCounterProvider({
      name: 'queue_jobs_completed_total',
      help: 'Total completed queue jobs',
      labelNames: ['queue_name'],
    }),
    makeCounterProvider({
      name: 'queue_jobs_failed_total',
      help: 'Total failed queue jobs',
      labelNames: ['queue_name', 'error_type'],
    }),
    // Flash Sale
    makeGaugeProvider({
      name: 'flash_sale_stock_remaining',
      help: 'Remaining stock for flash sale items',
      labelNames: ['campaign_id', 'sku_id'],
    }),
    makeCounterProvider({
      name: 'flash_sale_orders_total',
      help: 'Total flash sale orders',
      labelNames: ['campaign_id', 'status'],
    }),
    makeHistogramProvider({
      name: 'flash_sale_purchase_duration_seconds',
      help: 'Time from Buy click to order confirmed',
      labelNames: ['campaign_id'],
      buckets: [0.1, 0.25, 0.5, 1, 2, 5],
    }),
    // Payment
    makeCounterProvider({
      name: 'payment_total',
      help: 'Total payment attempts',
      labelNames: ['provider', 'status'],
    }),
    makeCounterProvider({
      name: 'payment_failure_total',
      help: 'Payment failures by reason',
      labelNames: ['provider', 'reason'],
    }),
    makeHistogramProvider({
      name: 'payment_processing_duration_seconds',
      help: 'Payment processing duration',
      labelNames: ['provider'],
      buckets: [0.5, 1, 2, 5, 10, 30],
    }),
    // Auth
    makeCounterProvider({
      name: 'auth_login_total',
      help: 'Total login attempts',
      labelNames: ['method', 'status'],
    }),
  ],
  exports: [MetricsService],
})
export class MetricsModule {}
```

### 15.3.4 MetricsService — Facade

**File:** `backend/src/core/metrics/metrics.service.ts` — TẠO MỚI

```typescript
import { Injectable } from '@nestjs/common';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import { Counter, Histogram, Gauge } from 'prom-client';

@Injectable()
export class MetricsService {
  constructor(
    @InjectMetric('http_request_duration_seconds') private readonly httpDuration: Histogram<string>,
    @InjectMetric('http_requests_total') private readonly httpTotal: Counter<string>,
    @InjectMetric('db_query_duration_seconds') private readonly dbDuration: Histogram<string>,
    @InjectMetric('db_query_errors_total') private readonly dbErrors: Counter<string>,
    @InjectMetric('cache_hits_total') private readonly cacheHits: Counter<string>,
    @InjectMetric('cache_misses_total') private readonly cacheMisses: Counter<string>,
    @InjectMetric('queue_depth') private readonly queueDepth: Gauge<string>,
    @InjectMetric('queue_jobs_completed_total') private readonly queueCompleted: Counter<string>,
    @InjectMetric('queue_jobs_failed_total') private readonly queueFailed: Counter<string>,
    @InjectMetric('flash_sale_stock_remaining') private readonly fsStock: Gauge<string>,
    @InjectMetric('flash_sale_orders_total') private readonly fsOrders: Counter<string>,
    @InjectMetric('flash_sale_purchase_duration_seconds') private readonly fsDuration: Histogram<string>,
    @InjectMetric('payment_total') private readonly paymentTotal: Counter<string>,
    @InjectMetric('payment_failure_total') private readonly paymentFailure: Counter<string>,
    @InjectMetric('payment_processing_duration_seconds') private readonly paymentDuration: Histogram<string>,
    @InjectMetric('auth_login_total') private readonly authLogin: Counter<string>,
  ) {}

  // --- HTTP ---
  recordHttpRequest(method: string, route: string, statusCode: number, durationMs: number): void {
    const labels = { method, route: this.normalizeRoute(route), status_code: String(statusCode) };
    this.httpDuration.observe(labels, durationMs / 1000);
    this.httpTotal.inc(labels);
  }

  // --- Database ---
  recordDbQuery(operation: string, model: string, durationMs: number): void {
    this.dbDuration.observe({ operation, model }, durationMs / 1000);
  }
  recordDbError(operation: string, model: string, errorCode: string): void {
    this.dbErrors.inc({ operation, model, error_code: errorCode });
  }

  // --- Cache ---
  recordCacheHit(cacheName: string): void { this.cacheHits.inc({ cache_name: cacheName }); }
  recordCacheMiss(cacheName: string): void { this.cacheMisses.inc({ cache_name: cacheName }); }

  // --- Queue ---
  setQueueDepth(queueName: string, state: string, depth: number): void {
    this.queueDepth.set({ queue_name: queueName, state }, depth);
  }
  recordQueueJobCompleted(queueName: string): void { this.queueCompleted.inc({ queue_name: queueName }); }
  recordQueueJobFailed(queueName: string, errorType: string): void {
    this.queueFailed.inc({ queue_name: queueName, error_type: errorType });
  }

  // --- Flash Sale ---
  setFlashSaleStock(campaignId: string, skuId: string, remaining: number): void {
    this.fsStock.set({ campaign_id: campaignId, sku_id: skuId }, remaining);
  }
  recordFlashSaleOrder(campaignId: string, status: string): void {
    this.fsOrders.inc({ campaign_id: campaignId, status });
  }
  recordFlashSalePurchaseDuration(campaignId: string, durationMs: number): void {
    this.fsDuration.observe({ campaign_id: campaignId }, durationMs / 1000);
  }

  // --- Payment ---
  recordPayment(provider: string, status: 'success' | 'failure'): void {
    this.paymentTotal.inc({ provider, status });
  }
  recordPaymentFailure(provider: string, reason: string): void {
    this.paymentFailure.inc({ provider, reason });
  }
  recordPaymentDuration(provider: string, durationMs: number): void {
    this.paymentDuration.observe({ provider }, durationMs / 1000);
  }

  // --- Auth ---
  recordLogin(method: string, status: 'success' | 'failure'): void {
    this.authLogin.inc({ method, status });
  }

  /**
   * Normalize route to prevent high-cardinality labels.
   * /products/550e8400-... → /products/:id
   */
  private normalizeRoute(route: string): string {
    if (!route) return 'unknown';
    return route
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
      .replace(/\/\d+/g, '/:id')
      .split('?')[0];
  }
}
```

**`normalizeRoute()` CỰC KỲ QUAN TRỌNG:** Nếu không normalize, `/products/uuid-1`, `/products/uuid-2`, ... × 1 triệu products = 1 triệu time series → Prometheus OOM.

### 15.3.5 HTTP Metrics Interceptor

**File:** `backend/src/core/metrics/http-metrics.interceptor.ts` — TẠO MỚI

```typescript
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { MetricsService } from './metrics.service';
import { Request, Response } from 'express';

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  constructor(private readonly metricsService: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const request = context.switchToHttp().getRequest<Request>();
    if (request.path === '/metrics') return next.handle(); // Skip self-measurement

    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const response = context.switchToHttp().getResponse<Response>();
          this.metricsService.recordHttpRequest(
            request.method,
            request.route?.path || request.path,
            response.statusCode,
            Date.now() - startTime,
          );
        },
        error: (error) => {
          this.metricsService.recordHttpRequest(
            request.method,
            request.route?.path || request.path,
            error?.status || 500,
            Date.now() - startTime,
          );
        },
      }),
    );
  }
}
```

### 15.3.6 Tích hợp Prisma Middleware cho DB Metrics

**File:** `backend/src/core/database/prisma.service.ts` — SỬA (thêm middleware)

```typescript
// Inside PrismaService.onModuleInit():
this.$use(async (params, next) => {
  const startTime = Date.now();
  try {
    const result = await next(params);
    if (this.metricsService) {
      this.metricsService.recordDbQuery(params.action, params.model || 'unknown', Date.now() - startTime);
    }
    return result;
  } catch (error) {
    if (this.metricsService) {
      this.metricsService.recordDbQuery(params.action, params.model || 'unknown', Date.now() - startTime);
      this.metricsService.recordDbError(params.action, params.model || 'unknown', error.code || 'UNKNOWN');
    }
    throw error;
  }
});
```

---

## 15.4 Grafana Dashboards

### 15.4.1 Provisioning — Auto-load Datasource

**File:** `grafana/provisioning/datasources/datasource.yml` — TẠO MỚI

```yaml
apiVersion: 1
datasources:
  - name: Prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
  - name: Elasticsearch-Logs
    type: elasticsearch
    access: proxy
    url: http://elasticsearch-logs:9200
    database: "app-logs-*"
    jsonData:
      timeField: "@timestamp"
      esVersion: "8.12.0"
      logMessageField: "message"
      logLevelField: "level"
```

**File:** `grafana/provisioning/dashboards/dashboard.yml` — TẠO MỚI

```yaml
apiVersion: 1
providers:
  - name: "Flash Sale Dashboards"
    orgId: 1
    folder: "Flash Sale"
    type: file
    options:
      path: /var/lib/grafana/dashboards
```

### 15.4.2 Dashboard PromQL Queries

Mỗi dashboard là một JSON file trong `grafana/dashboards/`. Dưới đây là PromQL cho từng panel quan trọng.

#### HTTP Performance (`http-performance.json`)

| Panel | PromQL | Giải thích |
|---|---|---|
| Request Rate | `sum(rate(http_requests_total[5m]))` | Tổng requests/giây |
| Error Rate % | `sum(rate(http_requests_total{status_code=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) * 100` | Tỷ lệ 5xx |
| Latency P95 | `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le))` | 95% requests nhanh hơn giá trị này |
| Latency P99 | `histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket[5m])) by (le))` | SLA metric quan trọng nhất |
| Top 10 Slow Routes | `topk(10, histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route)))` | Xác định bottleneck |

#### Database Performance (`database-performance.json`)

| Panel | PromQL |
|---|---|
| Query P95 by Model | `histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket[5m])) by (le, model))` |
| Query Rate by Operation | `sum(rate(db_query_duration_seconds_count[5m])) by (operation)` |
| DB Errors | `sum(rate(db_query_errors_total[5m])) by (model, error_code)` |

#### Cache Performance (`cache-performance.json`)

| Panel | PromQL |
|---|---|
| Hit Rate % | `sum(rate(cache_hits_total[5m])) by (cache_name) / (sum(rate(cache_hits_total[5m])) by (cache_name) + sum(rate(cache_misses_total[5m])) by (cache_name)) * 100` |

Mục tiêu: > 80% cho product cache, > 90% cho session cache.

#### Flash Sale Real-time (`flash-sale-realtime.json`)

Dashboard **QUAN TRỌNG NHẤT** — hiển thị trên màn hình lớn khi flash sale đang diễn ra.

| Panel | PromQL | Lưu ý |
|---|---|---|
| Stock Remaining | `flash_sale_stock_remaining` | Gauge panel, đỏ khi = 0 |
| Orders/sec | `sum(rate(flash_sale_orders_total{status="success"}[1m]))` | Dùng `[1m]` cho granularity cao |
| Purchase Latency P95 | `histogram_quantile(0.95, sum(rate(flash_sale_purchase_duration_seconds_bucket[1m])) by (le))` | SLA: < 2s |
| Success Rate % | `sum(rate(flash_sale_orders_total{status="success"}[1m])) / sum(rate(flash_sale_orders_total[1m])) * 100` | |

#### Business KPIs (`business-kpis.json`)

| Panel | PromQL |
|---|---|
| Orders/min | `sum(rate(flash_sale_orders_total{status="success"}[5m])) * 60` |
| Payment Success Rate | `sum(rate(payment_total{status="success"}[5m])) / sum(rate(payment_total[5m])) * 100` |
| Payment Failures | `sum(rate(payment_failure_total[5m])) by (provider, reason)` |

---

## 15.5 Alerting

### 15.5.1 Nguyên tắc Alert

- **Chỉ alert khi CẦN HÀNH ĐỘNG** — không alert "thông tin"
- **Severity rõ ràng:** Critical = xử lý trong 15 phút. Warning = xem xét trong ngày
- **Mỗi alert kèm runbook_url** — hướng dẫn xử lý cụ thể
- **Grouping:** Gom alerts cùng root cause thành 1 notification

### 15.5.2 Alert Rules

**File:** `prometheus/alert-rules.yml` — TẠO MỚI

```yaml
groups:
  - name: http_alerts
    rules:
      - alert: HighErrorRate
        expr: >
          sum(rate(http_requests_total{status_code=~"5.."}[5m]))
          / sum(rate(http_requests_total[5m])) > 0.05
        for: 5m
        labels: { severity: critical, team: backend }
        annotations:
          summary: "Error rate > 5% trong 5 phút"
          description: "Tỷ lệ HTTP 5xx: {{ $value | humanizePercentage }}"
          runbook_url: "https://wiki.internal/runbooks/high-error-rate"

      - alert: HighLatencyP99
        expr: >
          histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket[5m])) by (le)) > 2
        for: 5m
        labels: { severity: warning, team: backend }
        annotations:
          summary: "P99 latency > 2s trong 5 phút"

  - name: database_alerts
    rules:
      - alert: HighDbErrorRate
        expr: sum(rate(db_query_errors_total[5m])) > 1
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Database error rate > 1/s"

      - alert: SlowDbQueries
        expr: >
          histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket[5m])) by (le, model)) > 1
        for: 10m
        labels: { severity: warning }
        annotations:
          summary: "Model {{ $labels.model }} có P95 query > 1s"

  - name: queue_alerts
    rules:
      - alert: HighQueueDepth
        expr: queue_depth{state="waiting"} > 1000
        for: 10m
        labels: { severity: warning }
        annotations:
          summary: "Queue {{ $labels.queue_name }} có > 1000 jobs chờ"

      - alert: HighQueueFailureRate
        expr: sum(rate(queue_jobs_failed_total[5m])) by (queue_name) > 0.5
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Queue {{ $labels.queue_name }} fail > 0.5 jobs/s"

  - name: flash_sale_alerts
    rules:
      - alert: FlashSaleHighLatency
        expr: >
          histogram_quantile(0.95, sum(rate(flash_sale_purchase_duration_seconds_bucket[1m])) by (le)) > 2
        for: 2m
        labels: { severity: critical }
        annotations:
          summary: "Flash sale purchase P95 > 2s — hệ thống quá tải"

      - alert: FlashSaleHighFailureRate
        expr: >
          sum(rate(flash_sale_orders_total{status="failure"}[1m]))
          / sum(rate(flash_sale_orders_total[1m])) > 0.1
        for: 2m
        labels: { severity: critical }
        annotations:
          summary: "Flash sale failure rate > 10%"

  - name: payment_alerts
    rules:
      - alert: PaymentSuccessRateLow
        expr: >
          sum(rate(payment_total{status="success"}[5m]))
          / sum(rate(payment_total[5m])) < 0.95
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Payment success rate < 95%"
          runbook_url: "https://wiki.internal/runbooks/payment-failure"

      - alert: PaymentGatewayDown
        expr: >
          sum(rate(payment_total{status="success"}[5m])) by (provider) == 0
          and sum(rate(payment_total{status="failure"}[5m])) by (provider) > 0
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Provider {{ $labels.provider }} có vẻ down"

  - name: infrastructure_alerts
    rules:
      - alert: HighMemoryUsage
        expr: process_resident_memory_bytes / 1024 / 1024 > 512
        for: 10m
        labels: { severity: warning }
        annotations:
          summary: "NestJS process > 512MB RAM — có thể memory leak"

      - alert: HighEventLoopLag
        expr: nodejs_eventloop_lag_seconds > 0.1
        for: 5m
        labels: { severity: warning }
        annotations:
          summary: "Event loop lag > 100ms"

      - alert: TargetDown
        expr: up == 0
        for: 1m
        labels: { severity: critical }
        annotations:
          summary: "{{ $labels.instance }} đã down"
```

### 15.5.3 Grafana Alert Routing

**File:** `grafana/provisioning/alerting/alerting.yml` — TẠO MỚI

```yaml
apiVersion: 1
contactPoints:
  - orgId: 1
    name: slack-backend
    receivers:
      - uid: slack-backend-uid
        type: slack
        settings:
          url: "${SLACK_WEBHOOK_URL}"
          channel: "#backend-alerts"
  - orgId: 1
    name: pagerduty-critical
    receivers:
      - uid: pagerduty-uid
        type: pagerduty
        settings:
          integrationKey: "${PAGERDUTY_INTEGRATION_KEY}"
          severity: critical

policies:
  - orgId: 1
    receiver: slack-backend
    group_by: ['alertname', 'team']
    group_wait: 30s
    group_interval: 5m
    repeat_interval: 4h
    routes:
      - receiver: pagerduty-critical
        matchers:
          - severity = critical
        continue: true   # Also send to Slack
```

Routing logic: Tất cả alerts → Slack. Critical alerts → thêm PagerDuty. `continue: true` đảm bảo gửi cả 2 kênh.

---

## 15.6 Custom Application Logs — Best Practices

### Structured Logging

```typescript
// WRONG — string concatenation
logger.info(`User ${userId} placed order ${orderId} for ${total}`);

// RIGHT — structured JSON
logger.info('Order placed', {
  event: 'order.placed',
  userId: hashedUserId,
  orderId,
  total: total.toString(),
  itemCount: items.length,
  correlationId,
});
```

### Log Levels

| Level | Khi nào | Ví dụ |
|---|---|---|
| **error** | Cần hành động ngay | Payment gateway timeout, DB connection lost |
| **warn** | Anomaly, có thể thành error | Queue depth cao, retry attempt 3/5 |
| **info** | Business event quan trọng | Order placed, user registered |
| **debug** | Chi tiết kỹ thuật | SQL query, cache key (chỉ staging) |

**Quy tắc:** Validation error → `warn` (không phải `error`). Production chạy level `info`.

### Không log PII

| Thông tin | Thay thế |
|---|---|
| Email | `sha256(email).substring(0, 8)` |
| Số điện thoại | `****1234` |
| Password | TUYỆT ĐỐI KHÔNG log |
| Credit card | Last 4: `****4242` |

### Key Business Events phải log

| Event | Fields |
|---|---|
| `auth.login.success` | userId, method, ip |
| `auth.login.failed` | emailHash, reason, ip |
| `order.placed` | orderId, userId, shopId, total, itemCount |
| `payment.confirmed` | paymentId, orderId, provider |
| `payment.failed` | paymentId, provider, reason |
| `flash_sale.purchase` | campaignId, skuId, userId, remaining |
| `flash_sale.sold_out` | campaignId, skuId, totalSold |
| `inventory.low_stock` | skuId, remaining, threshold |

---

## Danh sách file & Thứ tự triển khai

### Files

| File | Hành động | Mục đích |
|------|-----------|----------|
| `docker-compose.yml` | SỬA | Thêm ES-logs, logstash, kibana, prometheus, grafana |
| `logstash/config/logstash.yml` | TẠO MỚI | Logstash global config |
| `logstash/pipeline/logstash.conf` | TẠO MỚI | Pipeline: TCP → filter → ES |
| `prometheus/prometheus.yml` | TẠO MỚI | Scrape config |
| `prometheus/alert-rules.yml` | TẠO MỚI | Alert rules |
| `grafana/provisioning/datasources/datasource.yml` | TẠO MỚI | Auto-config datasources |
| `grafana/provisioning/dashboards/dashboard.yml` | TẠO MỚI | Auto-import dashboards |
| `grafana/provisioning/alerting/alerting.yml` | TẠO MỚI | Alert routing |
| `grafana/dashboards/*.json` | TẠO MỚI | Dashboard JSON files |
| `backend/src/core/logger/winston.config.ts` | SỬA | Thêm Logstash transport |
| `backend/src/core/metrics/metrics.module.ts` | TẠO MỚI | Prometheus metrics providers |
| `backend/src/core/metrics/metrics.service.ts` | TẠO MỚI | Metrics facade |
| `backend/src/core/metrics/http-metrics.interceptor.ts` | TẠO MỚI | Auto HTTP metrics |
| `backend/src/core/database/prisma.service.ts` | SỬA | DB metrics middleware |
| `backend/src/core/cache/redis.service.ts` | SỬA | Cache hit/miss metrics |
| `backend/src/app.module.ts` | SỬA | Import MetricsModule |

### Thứ tự

1. **Infrastructure:** Docker Compose ELK + Prometheus + Grafana → verify tất cả UP
2. **Log Shipping:** `npm install winston-logstash-transport` → sửa winston config → verify logs trong Kibana
3. **NestJS Metrics:** `npm install @willsoto/nestjs-prometheus prom-client` → tạo module/service/interceptor → verify `/metrics`
4. **Tích hợp:** Prisma middleware + Redis cache metrics + Flash sale metrics + Payment metrics
5. **Dashboards:** Provisioning configs + dashboard JSONs → restart Grafana
6. **Alerting:** Alert rules + contact points → test bằng trigger condition giả

**Thời gian ước tính:** 2-3 ngày

---

## Pitfalls & Gotchas

### 1. High Cardinality Labels

```
SAI:  http_requests_total{userId="abc-123", route="/products/uuid-456"}
      → Hàng triệu unique combinations → Prometheus OOM

ĐÚNG: http_requests_total{method="GET", route="/products/:id", status_code="200"}
      → Vài trăm combinations → ổn định
```

**Quy tắc:** Mỗi label KHÔNG quá ~100 unique values. Per-user data → dùng logs.

### 2. Log PII trong Production

```
SAI:  logger.info('Login', { email: 'user@example.com' })  → GDPR violation

ĐÚNG: logger.info('Login', { userId: 'usr-123', emailHash: 'a1b2c3d4' })
```

Logstash `remove_field` là backup, KHÔNG phải primary protection.

### 3. Alert Fatigue

```
SAI:  Alert error rate > 0.1% → 50 alerts/ngày → team ignore tất cả
ĐÚNG: Error rate > 5% sustained 5 min → Critical (có runbook)
```

Review alert rules monthly. Bỏ alerts không ai hành động trong 30 ngày.

### 4. Elasticsearch Disk Space

```
SAI:  Log debug level ở production → 100GB/ngày → disk full
ĐÚNG: Production = info level + ILM policy (hot 7d → warm 30d → delete)
```

### 5. Chậm /metrics Endpoint

```
SAI:  /metrics query DB → Prometheus coi target DOWN → false alert
ĐÚNG: /metrics chỉ return in-memory counters (microseconds)
```

### 6. Counter vs Gauge nhầm lẫn

```
SAI:  Counter cho queue_depth → chỉ tăng, không giảm khi jobs xong
ĐÚNG: Counter = chỉ tăng (requests, errors). Gauge = tăng/giảm (depth, stock).
```

---

## Interview HOT Questions

### Q1: Logs vs Metrics khác nhau thế nào?

| Tiêu chí | Logs | Metrics |
|---|---|---|
| Dạng dữ liệu | Text/JSON events rời rạc | Con số aggregated theo thời gian |
| Volume | Cao (MB-GB/ngày) | Thấp (KB/ngày) |
| Storage cost | Đắt (full text) | Rẻ (chỉ số) |
| Dùng cho | Debug cụ thể, audit trail | Dashboard, alerting, trend |

**Nguyên tắc:** Metrics để PHÁT HIỆN vấn đề (alert). Logs để CHẨN ĐOÁN vấn đề (debug).

### Q2: High cardinality metrics có vấn đề gì?

Cardinality = số unique label combinations. Label `userId` với 1 triệu users × 5 methods × 20 routes = 100 triệu time series → Prometheus OOM, query timeout, storage 1.5TB/ngày.

**Giải pháp:** Không dùng unbounded values làm labels. Normalize paths. Per-user data → logs.

### Q3: Alert fatigue xử lý ra sao?

Quá nhiều alerts → mất sensitivity → ignore tất cả → miss critical incident.

**Xử lý:** (1) Review monthly — bỏ alerts không ai action. (2) Actionable only — mỗi alert trả lời "ai làm gì?" (3) Runbook bắt buộc. (4) Proper severity. (5) Grouping cùng root cause. (6) Tuning threshold khi false positive nhiều.

### Q4: ELK Stack mỗi component làm gì?

- **Logstash:** Nhận logs từ nhiều nguồn (TCP, HTTP, Filebeat) → parse/filter/enrich → output tới Elasticsearch
- **Elasticsearch:** Full-text search engine. Lưu JSON documents, tự động index mọi field. Cluster mode cho HA
- **Kibana:** Giao diện web: search logs (Discover), dashboard (Visualize), query trực tiếp (Dev Tools)

### Q5: Pull vs Push monitoring — khác nhau thế nào?

| | Pull (Prometheus) | Push (StatsD/Datadog) |
|---|---|---|
| Ai khởi tạo | Prometheus scrape app | App push tới monitoring |
| Health check | Scrape fail = DOWN (miễn phí) | Cần check riêng |
| Short-lived jobs | Khó (job xong trước khi scrape) | Tốt (push trước khi exit) |
| Backpressure | Monitoring control rate | App control → có thể flood |

### Q6: RED Method và USE Method?

**RED** — cho request-driven services: **R**ate (requests/sec), **E**rrors (error rate), **D**uration (latency P50/P95/P99).

**USE** — cho resources (CPU, DB pool, Redis): **U**tilization (% used), **S**aturation (queue length), **E**rrors.

Kết hợp: RED cho application-level + USE cho infrastructure = toàn cảnh health.

### Q7: Histogram buckets chọn thế nào?

Buckets quyết định độ chính xác percentile. Nhiều buckets quanh vùng SLA quan tâm. 10-15 buckets là đủ.

```
API latency:    [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
Payment:        [0.5, 1, 2, 5, 10, 30]
DB query:       [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5]
```

**Sai lầm:** Dùng default buckets cho mọi metric. Default thiên về giá trị nhỏ — không phù hợp cho payment (2-10s).
