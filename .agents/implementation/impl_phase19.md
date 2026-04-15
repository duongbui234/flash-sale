# Phase 19: API Gateway & Service Discovery

> **DEP:** Phase 18 (IAM Service đã được tách)
> **Stack:** Kong/Nginx, OpenTelemetry, Jaeger, Kubernetes, cert-manager
> **Patterns:** API Gateway, Service Discovery, Distributed Tracing, Sidecar

---

## Tại sao Phase này quan trọng

Sau Phase 18, hệ thống đã có 2 services (IAM + Main). Tương lai sẽ có thêm Search, Catalog, Order... Client không nên phải biết về topology nội bộ — cần **API Gateway** làm single entry point.

Thêm vào đó:
- Khi 1 request chậm, không biết bottleneck ở service nào → cần **Distributed Tracing**
- Scale từng service độc lập theo tải → cần **Kubernetes + HPA**
- Auto-discovery service instances khi scale in/out → cần **Service Discovery**

Đây là foundation của microservices ecosystem — nếu thiếu, team sẽ tốn rất nhiều thời gian debug cross-service issues.

---

## Trạng thái hiện tại

| Item | Status |
|------|--------|
| IAM Service extracted | ✅ Phase 18 |
| API Gateway (Kong/Nginx) | ❌ NOT STARTED |
| Distributed Tracing (OTel + Jaeger) | ❌ NOT STARTED |
| Kubernetes deployment | ❌ NOT STARTED |
| HPA auto-scaling | ❌ NOT STARTED |
| Ingress + TLS | ❌ NOT STARTED |

---

## 19.1: API Gateway

### WHY

**Không có Gateway:**
```
Client --> IAM Service (port 3001)
       --> Main Service (port 3000)
       --> Search Service (port 3002)
```
Client phải biết từng port, từng service. CORS config lặp đi lặp lại. Auth check ở từng service. Rate limit mỗi nơi 1 kiểu.

**Có Gateway:**
```
Client --> Gateway (port 443)
              |--> IAM Service
              |--> Main Service
              |--> Search Service
```
Client chỉ biết 1 URL. Gateway xử lý cross-cutting concerns tập trung: auth pre-validation, rate limit, CORS, TLS termination, logging, correlation ID.

### So sánh các lựa chọn

| Tool | Điểm mạnh | Điểm yếu |
|------|-----------|----------|
| **Nginx** | Nhẹ, nhanh, declarative config, đã quen thuộc | Không có built-in plugins (auth, rate limit qua Lua/ngx_http_limit_req) |
| **Kong** | Built on Nginx + Lua plugins, admin API, plugin ecosystem (JWT, OAuth, rate limit) sẵn có | Phức tạp hơn, cần DB (Postgres) cho declarative |
| **Traefik** | Auto-discovery qua Docker/K8s labels, TLS auto từ Let's Encrypt | Cấu hình phân tán qua labels, khó trace |
| **AWS API Gateway / Azure APIM** | Managed, không tự host | Vendor lock-in, chi phí cao khi scale |

**Khuyến nghị cho dự án:**
- **Kong** nếu cần plugins (JWT, OAuth, rate limit theo plan)
- **Nginx** nếu muốn đơn giản, team đã biết Nginx

### Kong Setup

Docker Compose:

```yaml
services:
  kong-postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: kong
      POSTGRES_USER: kong
      POSTGRES_PASSWORD: kong
    volumes:
      - kong_db:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD', 'pg_isready', '-U', 'kong']
      interval: 10s
      timeout: 5s
      retries: 5

  kong-migrations:
    image: kong:3.5
    command: kong migrations bootstrap
    environment:
      KONG_DATABASE: postgres
      KONG_PG_HOST: kong-postgres
      KONG_PG_USER: kong
      KONG_PG_PASSWORD: kong
    depends_on:
      kong-postgres:
        condition: service_healthy

  kong:
    image: kong:3.5
    environment:
      KONG_DATABASE: postgres
      KONG_PG_HOST: kong-postgres
      KONG_PG_USER: kong
      KONG_PG_PASSWORD: kong
      KONG_PROXY_ACCESS_LOG: /dev/stdout
      KONG_ADMIN_ACCESS_LOG: /dev/stdout
      KONG_PROXY_ERROR_LOG: /dev/stderr
      KONG_ADMIN_ERROR_LOG: /dev/stderr
      KONG_ADMIN_LISTEN: 0.0.0.0:8001
      KONG_PROXY_LISTEN: 0.0.0.0:8000
    ports:
      - '8000:8000'  # Proxy (traffic thật)
      - '8001:8001'  # Admin API (chỉ nội bộ)
    depends_on:
      - kong-migrations

volumes:
  kong_db:
```

Declarative config (kong.yml):

```yaml
_format_version: '3.0'

services:
  - name: iam-service
    url: http://iam-service:3001
    routes:
      - name: iam-auth-route
        paths: ['/api/auth']
        strip_path: false
      - name: iam-users-route
        paths: ['/api/users']
        strip_path: false
    plugins:
      - name: rate-limiting
        config:
          minute: 100
          policy: redis
          redis_host: redis
      - name: cors
        config:
          origins: ['https://example.com', 'https://app.example.com']
          methods: ['GET', 'POST', 'PATCH', 'DELETE']
          credentials: true
      - name: request-transformer
        config:
          add:
            headers: ['X-Forwarded-By:kong']

  - name: main-service
    url: http://main-service:3000
    routes:
      - name: main-products-route
        paths: ['/api/products', '/api/orders', '/api/cart', '/api/checkout']
        strip_path: false
    plugins:
      - name: jwt
        config:
          key_claim_name: kid
          claims_to_verify: ['exp']
      - name: rate-limiting
        config:
          minute: 200
          policy: redis
          redis_host: redis

  - name: flash-sale-service
    url: http://main-service:3000
    routes:
      - name: flash-sale-route
        paths: ['/api/flash-sale']
    plugins:
      - name: rate-limiting
        config:
          second: 10   # Strict: 10 req/s per consumer cho flash sale
          policy: redis
```

Load config:
```bash
curl -X POST http://localhost:8001/config -F config=@kong.yml
```

### Nginx Alternative (đơn giản hơn)

```nginx
# /etc/nginx/conf.d/api-gateway.conf

upstream iam_backend {
    least_conn;
    server iam-service-1:3001 max_fails=3 fail_timeout=30s;
    server iam-service-2:3001 max_fails=3 fail_timeout=30s;
    keepalive 32;
}

upstream main_backend {
    least_conn;
    server main-service-1:3000 max_fails=3 fail_timeout=30s;
    server main-service-2:3000 max_fails=3 fail_timeout=30s;
    keepalive 64;
}

# Rate limit zones
limit_req_zone $binary_remote_addr zone=api_per_ip:10m rate=10r/s;
limit_req_zone $http_authorization zone=api_per_user:10m rate=20r/s;
limit_req_zone $binary_remote_addr zone=flash_sale:10m rate=5r/s;

server {
    listen 443 ssl http2;
    server_name api.example.com;

    # TLS config
    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;

    # Security headers (delegated to gateway)
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;

    # Correlation ID: generate if not provided
    set $correlation_id $http_x_correlation_id;
    if ($correlation_id = '') {
        set $correlation_id $request_id;
    }

    # Common proxy headers
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Correlation-ID  $correlation_id;
    proxy_http_version 1.1;
    proxy_set_header Connection '';

    # Routes
    location /api/auth/ {
        limit_req zone=api_per_ip burst=20 nodelay;
        proxy_pass http://iam_backend;
    }

    location /api/users/ {
        limit_req zone=api_per_user burst=30 nodelay;
        proxy_pass http://iam_backend;
    }

    location /api/flash-sale/ {
        limit_req zone=flash_sale burst=10 nodelay;
        proxy_pass http://main_backend;
    }

    location /api/ {
        limit_req zone=api_per_ip burst=40 nodelay;
        proxy_pass http://main_backend;
    }

    # Health check endpoint (internal only)
    location /health {
        access_log off;
        return 200 "ok\n";
    }
}

server {
    listen 80;
    server_name api.example.com;
    return 301 https://$host$request_uri;
}
```

### Cross-cutting Concerns tại Gateway

| Concern | Gateway xử lý | Service xử lý |
|---------|----------------|----------------|
| Auth pre-validation | Gateway gọi IAM /validate, cache kết quả 60s | Service trust header từ gateway |
| Rate limit | Per-IP, per-user, per-endpoint | Business-level limit (VD: 1 voucher/user) |
| CORS | Centralized config | Không cần duplicate |
| TLS termination | Gateway handle SSL | Internal traffic plain HTTP (nhanh hơn) |
| Compression | gzip/brotli tại gateway | Không cần duplicate |
| Request logging | Log mọi request với correlationId | Business log |
| Circuit breaker cho upstream | Nginx `max_fails` + `fail_timeout` | Circuit breaker cho external calls (Phase 13) |

---

## 19.2: Distributed Tracing (OpenTelemetry + Jaeger)

### WHY

Request flow sau khi tách services:
```
Client
  └─> Gateway (nginx)
       └─> Main Service HTTP handler
            └─> IAM Service gRPC (ValidateToken)
            └─> PostgreSQL query
            └─> Redis GET
            └─> RabbitMQ publish
            └─> Main Service HTTP response
```

Khi request mất 3s: ở bước nào? DB query chậm? gRPC call chậm? Redis network blip?

**Distributed tracing** show từng span (operation), latency, error — visualize full request flow.

### Components

```
┌──────────────┐     ┌──────────────────────┐     ┌────────────┐
│ App Services │────>│ OpenTelemetry        │────>│   Jaeger   │
│ (SDK)        │ OTLP│ Collector            │     │   (UI +    │
│              │     │ (batch, sample,      │     │   storage) │
│              │     │  export)             │     │            │
└──────────────┘     └──────────────────────┘     └────────────┘
```

- **OpenTelemetry SDK**: instrument code (HTTP, DB, Redis, gRPC, RabbitMQ)
- **OTel Collector**: nhận traces từ services, batch, sampling, forward
- **Jaeger**: storage (Cassandra/ES/memory) + UI

### Docker Compose

```yaml
services:
  jaeger:
    image: jaegertracing/all-in-one:1.54
    environment:
      COLLECTOR_OTLP_ENABLED: 'true'
    ports:
      - '16686:16686'  # UI
      - '4317:4317'    # OTLP gRPC (collector receiver)
      - '4318:4318'    # OTLP HTTP
    restart: unless-stopped

  otel-collector:
    image: otel/opentelemetry-collector-contrib:0.91.0
    command: ['--config=/etc/otel-config.yaml']
    volumes:
      - ./infra/otel-collector/otel-config.yaml:/etc/otel-config.yaml:ro
    ports:
      - '4319:4317'  # OTLP gRPC từ services
    depends_on:
      - jaeger
```

OTel Collector config:

```yaml
# infra/otel-collector/otel-config.yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  batch:
    timeout: 1s
    send_batch_size: 1024
  
  tail_sampling:
    decision_wait: 10s
    policies:
      - name: errors
        type: status_code
        status_code: { status_codes: [ERROR] }
      - name: slow
        type: latency
        latency: { threshold_ms: 500 }
      - name: normal-sample
        type: probabilistic
        probabilistic: { sampling_percentage: 10 }  # 10% sample
  
  resource:
    attributes:
      - key: environment
        value: production
        action: insert

exporters:
  otlp/jaeger:
    endpoint: jaeger:4317
    tls: { insecure: true }

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch, tail_sampling, resource]
      exporters: [otlp/jaeger]
```

### NestJS Auto-Instrumentation

Tracing phải load **TRƯỚC** main app:

```typescript
// src/tracing.ts — KHÔNG import app ở đây
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc';
import { Resource } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';

const sdk = new NodeSDK({
  resource: new Resource({
    [SemanticResourceAttributes.SERVICE_NAME]: process.env.SERVICE_NAME ?? 'main-service',
    [SemanticResourceAttributes.SERVICE_VERSION]: process.env.SERVICE_VERSION ?? '1.0.0',
    [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: process.env.NODE_ENV ?? 'development',
  }),
  traceExporter: new OTLPTraceExporter({
    url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://otel-collector:4317',
  }),
  instrumentations: [
    getNodeAutoInstrumentations({
      // Disable quá noisy hoặc không cần thiết
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      // HTTP instrumentation tự động capture request/response
      '@opentelemetry/instrumentation-http': {
        ignoreIncomingRequestHook: (req) => req.url === '/health',
      },
      // Prisma tự động được trace qua @prisma/instrumentation
    }),
  ],
});

sdk.start();

process.on('SIGTERM', () => {
  sdk.shutdown().finally(() => process.exit(0));
});
```

Load trong main.ts:

```typescript
// src/main.ts
import './tracing';  // PHẢI là import đầu tiên
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
bootstrap();
```

### Custom Spans cho Business Operations

```typescript
import { trace, SpanKind, SpanStatusCode } from '@opentelemetry/api';

const tracer = trace.getTracer('flash-sale-app');

@Injectable()
export class FlashSaleOrderService {
  async placeFlashSaleOrder(userId: string, campaignId: string, skuId: string, quantity: number) {
    return tracer.startActiveSpan(
      'FlashSaleOrderService.placeFlashSaleOrder',
      { kind: SpanKind.INTERNAL },
      async (span) => {
        span.setAttribute('user.id', userId);
        span.setAttribute('campaign.id', campaignId);
        span.setAttribute('sku.id', skuId);
        span.setAttribute('quantity', quantity);

        try {
          // Step 1: Verify campaign ACTIVE
          const campaign = await tracer.startActiveSpan('verifyCampaign', async (s) => {
            const result = await this.campaignService.getFromRedis(campaignId);
            s.end();
            return result;
          });

          // Step 2: Lua script exec (atomic)
          const luaResult = await tracer.startActiveSpan('lua.flashPurchase', async (s) => {
            s.setAttribute('redis.script', 'flash_purchase');
            const result = await this.redisService.evalLuaScript(...);
            s.setAttribute('lua.result', result);
            s.end();
            return result;
          });

          if (luaResult === -1) {
            span.setStatus({ code: SpanStatusCode.ERROR, message: 'OUT_OF_STOCK' });
            throw new ConflictException('Hết hàng');
          }

          // Step 3: Create order transaction
          const order = await this.createOrderTransaction(...);

          span.setStatus({ code: SpanStatusCode.OK });
          span.setAttribute('order.id', order.id);
          return order;
        } catch (err) {
          span.recordException(err);
          span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }
}
```

### Context Propagation qua Services

**HTTP**: `traceparent` header (W3C standard) tự động propagate

**gRPC**: metadata propagation tự động qua `@grpc/grpc-js` instrumentation

**RabbitMQ/Kafka**: inject context vào message headers

```typescript
import { context, propagation } from '@opentelemetry/api';

// Producer
async publishEvent(event: DomainEvent) {
  const headers: Record<string, string> = {};
  propagation.inject(context.active(), headers);
  
  await this.rabbitmq.publish('order.events', 'order.placed', event, { headers });
}

// Consumer
@MessagePattern('order.placed')
async handleOrderPlaced(@Payload() data: OrderPlacedEvent, @Ctx() ctx: RmqContext) {
  const headers = ctx.getMessage().properties.headers;
  const parentContext = propagation.extract(context.active(), headers);
  
  return context.with(parentContext, async () => {
    // Span này sẽ là child của producer span
    return tracer.startActiveSpan('handleOrderPlaced', async (span) => {
      // ... xử lý event
      span.end();
    });
  });
}
```

### Jaeger UI — Những gì xem được

- **Search**: theo service, operation, tag (VD: `user.id=abc-123`), thời gian, latency range
- **Trace timeline**: hiển thị tất cả spans, latency từng bước, errors (màu đỏ)
- **Service dependency graph**: service nào gọi service nào, tần suất, error rate
- **Compare traces**: so sánh 2 traces cùng operation để tìm regression

---

## 19.3: Service Discovery với Kubernetes

### WHY K8s Service Discovery

Khi scale IAM service 3 → 10 pods:
- Pods có IP ngẫu nhiên, đổi khi restart
- Client không thể hardcode IP
- Cần stable DNS name + load balancing

**K8s Service** giải quyết: tạo stable DNS `iam-service.default.svc.cluster.local`, route traffic đến healthy pods qua label selector.

### Deployment Manifest

```yaml
# infra/k8s/iam-service/deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: iam-service
  labels:
    app: iam-service
    tier: backend
spec:
  replicas: 3
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  selector:
    matchLabels:
      app: iam-service
  template:
    metadata:
      labels:
        app: iam-service
        tier: backend
      annotations:
        prometheus.io/scrape: 'true'
        prometheus.io/port: '3001'
        prometheus.io/path: '/metrics'
    spec:
      containers:
        - name: iam-service
          image: registry.example.com/flash-sale/iam-service:v1.2.0
          ports:
            - name: http
              containerPort: 3001
            - name: grpc
              containerPort: 50051
            - name: metrics
              containerPort: 9090
          env:
            - name: NODE_ENV
              value: production
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: iam-secrets
                  key: database-url
            - name: REDIS_HOST
              value: redis-service
            - name: OTEL_EXPORTER_OTLP_ENDPOINT
              value: http://otel-collector:4317
            - name: SERVICE_NAME
              value: iam-service
            - name: SERVICE_VERSION
              valueFrom:
                fieldRef:
                  fieldPath: metadata.labels['version']
          resources:
            requests:
              cpu: 200m
              memory: 256Mi
            limits:
              cpu: 500m
              memory: 512Mi
          livenessProbe:
            httpGet:
              path: /health/liveness
              port: http
            initialDelaySeconds: 30
            periodSeconds: 10
            timeoutSeconds: 3
            failureThreshold: 3
          readinessProbe:
            httpGet:
              path: /health/readiness
              port: http
            initialDelaySeconds: 5
            periodSeconds: 5
            timeoutSeconds: 3
            failureThreshold: 2
          lifecycle:
            preStop:
              exec:
                # SIGTERM không đủ — cần delay để loadbalancer xóa pod khỏi rotation
                command: ['/bin/sh', '-c', 'sleep 10']
```

### Service Manifest

```yaml
# infra/k8s/iam-service/service.yaml
apiVersion: v1
kind: Service
metadata:
  name: iam-service
  labels:
    app: iam-service
spec:
  type: ClusterIP
  selector:
    app: iam-service
  ports:
    - name: http
      port: 3001
      targetPort: http
    - name: grpc
      port: 50051
      targetPort: grpc
```

Services khác gọi IAM qua DNS:
- HTTP: `http://iam-service:3001/validate`
- gRPC: `iam-service:50051`

### Health Probes — Liveness vs Readiness

| Probe | Ý nghĩa | Hành vi khi fail |
|-------|---------|-------------------|
| **Liveness** | App còn sống? | K8s **restart pod** |
| **Readiness** | App sẵn sàng nhận traffic? | K8s **remove pod khỏi Service rotation** (không kill) |

```typescript
// Phase 13 đã có health.controller, cần tách ra:
@Controller('health')
export class HealthController {
  @Get('liveness')
  @Public()
  @HealthCheck()
  liveness() {
    // Chỉ check app có chạy — KHÔNG check dependencies
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', 400 * 1024 * 1024),
    ]);
  }

  @Get('readiness')
  @Public()
  @HealthCheck()
  readiness() {
    // Check TẤT CẢ dependencies — nếu DB down, pod chưa ready
    return this.health.check([
      () => this.prisma.pingCheck('database'),
      () => this.redis.pingCheck('redis'),
      () => this.rabbitMQ.pingCheck('rabbitmq'),
    ]);
  }
}
```

**PITFALL:** Liveness = Readiness → khi DB chậm tạm thời, K8s restart pod → outage.

---

## 19.4: HPA (Horizontal Pod Autoscaler)

### WHY

Flash sale lúc 12h trưa: 10k users đổ vào → CPU spike. Nhưng 3h sáng: chỉ vài chục users → waste resources.

**HPA** auto scale replicas theo metric (CPU/memory hoặc custom).

### Basic HPA (CPU + Memory)

```yaml
# infra/k8s/main-service/hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: main-service-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: main-service
  minReplicas: 3
  maxReplicas: 30
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: 80
  behavior:
    scaleUp:
      stabilizationWindowSeconds: 30
      policies:
        - type: Percent
          value: 100   # Double pods mỗi 30s nếu cần
          periodSeconds: 30
    scaleDown:
      stabilizationWindowSeconds: 300   # Wait 5 min trước khi scale down
      policies:
        - type: Percent
          value: 10
          periodSeconds: 60
```

### Custom Metrics HPA (Prometheus adapter)

CPU không đủ cho flash sale — khi queue depth tăng, cần scale trước khi CPU burn.

Setup `prometheus-adapter` để expose Prometheus metrics dưới dạng K8s metrics:

```yaml
# prometheus-adapter ConfigMap
rules:
  - seriesQuery: 'http_requests_per_second{kubernetes_namespace!="",kubernetes_pod_name!=""}'
    resources:
      overrides:
        kubernetes_namespace: { resource: namespace }
        kubernetes_pod_name: { resource: pod }
    name:
      matches: '^(.*)_per_second$'
      as: '${1}'
    metricsQuery: 'sum(rate(<<.Series>>{<<.LabelMatchers>>}[2m])) by (<<.GroupBy>>)'
```

HPA với custom metric:

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: flash-sale-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: main-service
  minReplicas: 5
  maxReplicas: 50
  metrics:
    - type: Pods
      pods:
        metric:
          name: http_requests
        target:
          type: AverageValue
          averageValue: '100'   # 100 req/s mỗi pod là max
    - type: Pods
      pods:
        metric:
          name: bullmq_queue_depth
        target:
          type: AverageValue
          averageValue: '50'    # Queue > 50 mỗi pod → scale up
```

### KEDA (alternative)

KEDA (Kubernetes Event-Driven Autoscaling) hỗ trợ scale theo event source: RabbitMQ queue length, Kafka lag, Redis list length...

Dùng khi cần scale workers theo queue depth.

---

## 19.5: Ingress + TLS

### Ingress Controller

Ingress = K8s-native way để expose HTTP/HTTPS traffic. Ingress Controller (Nginx Ingress / Traefik) đọc Ingress resources → cấu hình reverse proxy.

```yaml
# infra/k8s/ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: main-ingress
  annotations:
    kubernetes.io/ingress.class: nginx
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/rate-limit-rps: '50'
    nginx.ingress.kubernetes.io/proxy-body-size: '10m'
    nginx.ingress.kubernetes.io/ssl-redirect: 'true'
    nginx.ingress.kubernetes.io/force-ssl-redirect: 'true'
spec:
  tls:
    - hosts: [api.example.com]
      secretName: api-tls-cert
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: kong-proxy
                port:
                  number: 80
```

### TLS Auto với cert-manager

```yaml
# infra/k8s/cert-manager/cluster-issuer.yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: admin@example.com
    privateKeySecretRef:
      name: letsencrypt-prod
    solvers:
      - http01:
          ingress:
            class: nginx
```

cert-manager tự động:
1. Tạo Certificate CR khi thấy Ingress có annotation
2. ACME challenge qua HTTP-01 (Let's Encrypt validates domain)
3. Lưu cert vào Secret
4. Auto-renew trước khi hết hạn (60 ngày)

**PITFALL:** Khi test, dùng staging issuer (`https://acme-staging-v02.api.letsencrypt.org/directory`) — Let's Encrypt production có rate limit nghiêm ngặt (50 certs/domain/tuần).

---

## 19.6: Service Mesh (Istio) — Optional

### WHY (chỉ khi nào cần)

Service mesh = sidecar proxy (Envoy) cạnh mỗi pod, handle:
- **mTLS tự động** giữa services (zero-trust network)
- **Traffic shaping**: canary deploy, A/B testing tại network level
- **Observability**: mọi request được trace, metrics tự động
- **Fault injection**: inject delay/error để test resilience

### Trade-off

| Pros | Cons |
|------|------|
| Zero-code changes cho mTLS, tracing | Latency overhead (~1-5ms per hop) |
| Powerful traffic management | Complexity cao, cần team chuyên trách |
| Uniform observability | Memory/CPU footprint của sidecar |

**Khuyến nghị:** Chỉ dùng khi ≥ 10 services. Dưới thì đầu tư vào tooling đơn giản (OTel + Prometheus + Gateway) là đủ.

---

## File paths

```
infra/
├── kong/
│   └── kong.yml
├── nginx/
│   ├── nginx.conf
│   └── security-headers.conf
├── k8s/
│   ├── iam-service/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   └── hpa.yaml
│   ├── main-service/
│   │   ├── deployment.yaml
│   │   ├── service.yaml
│   │   └── hpa.yaml
│   ├── search-service/   (tương lai)
│   │   └── ...
│   ├── ingress.yaml
│   ├── cert-manager/
│   │   └── cluster-issuer.yaml
│   └── config/
│       ├── secrets.yaml (template, không commit)
│       └── configmaps.yaml
└── otel-collector/
    └── otel-config.yaml

backend/
└── src/
    ├── tracing.ts          — NEW (OpenTelemetry init)
    ├── main.ts             — SỬA (import './tracing' đầu tiên)
    └── health/
        └── health.controller.ts  — SỬA (tách liveness/readiness)

iam-service/
└── src/
    ├── tracing.ts          — NEW
    └── ...

docker-compose.yml          — SỬA (thêm jaeger, otel-collector, kong)
```

---

## Pitfalls

### SAI: Quên rate limit ở Gateway
```nginx
# Chỉ có proxy_pass, không có limit_req
location /api/ {
    proxy_pass http://main_backend;
}
```
→ 1 malicious client có thể DDoS cả cluster.

### ĐÚNG: Rate limit từng tầng
```nginx
limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;
location /api/ {
    limit_req zone=api burst=20 nodelay;
    proxy_pass http://main_backend;
}
```

---

### SAI: TLS terminate ở từng service
Mỗi service tự handle SSL cert, renewal → 10 services = 10 nơi quản cert.

### ĐÚNG: TLS tại Gateway/Ingress
Ingress handle cert qua cert-manager, internal traffic plain HTTP (nhanh hơn, đã trong private network).

---

### SAI: Liveness probe = Readiness probe
```yaml
livenessProbe:
  httpGet: { path: /health, port: 3001 }
readinessProbe:
  httpGet: { path: /health, port: 3001 }   # Cùng endpoint check cả DB
```
→ Khi DB chậm 30s, K8s restart pod → outage.

### ĐÚNG: Tách 2 probes
```yaml
livenessProbe:
  httpGet: { path: /health/liveness, port: 3001 }   # Chỉ check memory
readinessProbe:
  httpGet: { path: /health/readiness, port: 3001 }  # Check DB, Redis
```

---

### SAI: HPA scale dựa 1 metric duy nhất
```yaml
metrics:
  - type: Resource
    resource: { name: cpu, target: { averageUtilization: 70 } }
```
→ Flash sale spike, requests đã queue trong BullMQ nhưng CPU chưa cao → HPA không scale.

### ĐÚNG: Multi-metric HPA
Dùng CPU + custom metric (queue depth, RPS) để scale sớm.

---

### SAI: Không trace gRPC calls
App có tracing HTTP nhưng không config gRPC instrumentation → mọi call đến IAM Service bị missing span.

### ĐÚNG: Enable `@grpc/grpc-js` instrumentation
Tự động bởi `@opentelemetry/auto-instrumentations-node` nếu không disable.

---

### SAI: cert-manager dùng production issuer khi test
```yaml
cert-manager.io/cluster-issuer: letsencrypt-prod
```
→ Test domain bị Let's Encrypt rate limit (50 certs/tuần).

### ĐÚNG: Staging issuer cho test
```yaml
# ClusterIssuer riêng cho staging
spec:
  acme:
    server: https://acme-staging-v02.api.letsencrypt.org/directory
```
Switch sang prod khi confirm hoạt động.

---

## Test Scenarios

### Gateway
1. Request đến `/api/auth/login` → routed đến iam-service, JWT plugin không validate (login không cần token)
2. Request đến `/api/orders` không có JWT → 401 (Kong JWT plugin reject)
3. Request > 200/min từ 1 IP → 429 (rate limit)
4. Stop 1 pod của main-service → Kong vẫn route đến pod còn lại

### Tracing
1. Tạo order → mở Jaeger UI → thấy trace với spans: HTTP request → Prisma query → Redis → RabbitMQ publish
2. Mock DB slowdown → trace show span DB query > 1s highlighted red
3. Error trong service → span có status ERROR + exception

### K8s
1. `kubectl scale deployment main-service --replicas=10` → tạo 10 pods, Service tự động load balance
2. Kill 1 pod → readiness probe fail → Service remove khỏi rotation → traffic route đến pods healthy
3. Spike traffic → HPA scale lên theo metric

---

## Verification Checklist

- [ ] Gateway (Kong hoặc Nginx) deployed, route đúng services
- [ ] Tất cả services có rate limit tại Gateway
- [ ] TLS termination tại Gateway, internal traffic plain
- [ ] cert-manager auto-issue cert cho Ingress
- [ ] OpenTelemetry SDK loaded trong từng service
- [ ] Jaeger UI accessible, trace hiển thị end-to-end
- [ ] Context propagation hoạt động qua gRPC + RabbitMQ
- [ ] K8s Deployment + Service cho từng microservice
- [ ] Liveness/Readiness probes tách biệt
- [ ] HPA config với CPU + custom metric
- [ ] Ingress route traffic đến Gateway
- [ ] PreStop hook có delay để drain connections

---

## Interview HOT Questions

### Q1: API Gateway vs Service Mesh khác nhau thế nào?
**A:** 
- **API Gateway** (Kong, Nginx): **North-South** traffic — client → backend. Xử lý auth, rate limit, TLS termination, routing. 1 điểm vào.
- **Service Mesh** (Istio, Linkerd): **East-West** traffic — service-to-service nội bộ. Sidecar proxy (Envoy) bên cạnh mỗi pod, handle mTLS, retries, circuit breaker, tracing tự động. Không thay thế nhau — có thể dùng cả 2.

### Q2: Distributed Tracing context propagation hoạt động ra sao?
**A:** Dùng W3C Trace Context standard: 
- HTTP: header `traceparent: 00-{traceId}-{spanId}-{flags}`
- gRPC: metadata key tương tự
- Message queue: inject vào message headers
- OpenTelemetry SDK tự động extract context khi nhận request → new span là child của span trước → visualize full tree trong Jaeger.

### Q3: Kubernetes Service Discovery vs Eureka/Consul?
**A:**
- **K8s**: built-in, dùng DNS + Service resource. Pod biến động (IP đổi) nhưng Service DNS stable. Đủ cho 90% case.
- **Eureka/Consul**: external service registry, mạnh hơn nhưng cần tự quản, duplicate chức năng K8s. Dùng khi chạy mix K8s + VM hoặc cần feature advanced (health check tùy biến).

### Q4: HPA scale dựa metric nào?
**A:** 3 loại:
- **Resource metrics** (CPU, memory): từ metrics-server
- **Custom metrics** (RPS, queue depth): từ Prometheus adapter
- **External metrics** (message queue size, cloud metrics): từ KEDA hoặc external adapter

Tốt nhất combine: CPU (protect pod) + custom (scale sớm trước khi CPU burn). Dùng `behavior` để control scale up/down rate, tránh flapping.

### Q5: Ingress vs LoadBalancer vs NodePort?
**A:**
- **NodePort**: expose service qua port trên mọi node (30000-32767). Không production-ready.
- **LoadBalancer**: cloud provider cấp external LB (AWS ELB, GCP LB). 1 service = 1 LB = chi phí cao khi nhiều services.
- **Ingress**: 1 LB duy nhất, Ingress Controller (Nginx) route theo host/path. Standard cho production.

### Q6: Liveness vs Readiness probe?
**A:**
- **Liveness**: "App còn sống?" Fail → restart pod. Chỉ check app tự thân (memory, deadlock).
- **Readiness**: "App sẵn sàng nhận traffic?" Fail → remove khỏi Service rotation (không restart). Check cả dependencies (DB, Redis).

Nếu giống nhau và check DB: DB chậm tạm thời → restart hàng loạt pods → cascade failure.

### Q7: Khi nào cần Service Mesh?
**A:** Khi có ≥ 10 services và cần:
- mTLS zero-trust
- Advanced traffic management (canary, A/B testing)
- Chaos engineering (fault injection)
- Uniform observability không cần code changes

Dưới ngưỡng đó, Gateway + OpenTelemetry + Prometheus là đủ, không cần complexity của service mesh.
