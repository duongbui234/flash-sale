# Phase 13: Error Handling & Resilience — Hướng dẫn triển khai chi tiết

> **DEP:** Stage 1 hoàn thành (Phase 0–12 — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, PgBouncer, Redis, RabbitMQ, BullMQ, PM2
> **Patterns:** Circuit Breaker, Retry with Exponential Backoff + Jitter, Graceful Shutdown, Bulkhead, Health Check (Liveness/Readiness)

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Tại sao Phase này quan trọng

Khi hệ thống flash sale chạy production với hàng nghìn concurrent users, **mọi thứ đều có thể fail**:
payment gateway timeout, shipping API trả 503, email service rate-limit, PostgreSQL lock contention,
RabbitMQ mất kết nối, deploy mới kill process cũ mất in-flight requests.

Nếu không có resilience patterns, **một external service down kéo sập toàn bộ hệ thống** (cascade failure).

| Pattern | Giải quyết vấn đề gì |
|---------|----------------------|
| Circuit Breaker | Ngắt mạch khi external service down liên tục |
| Retry + Backoff + Jitter | Tự động thử lại transient failure, tránh thundering herd |
| Graceful Shutdown | Drain connections sạch sẽ khi deploy/restart |
| PgBouncer | Connection pooling tránh exhaust PostgreSQL connections |
| Health Check | Phát hiện sớm dependency failure, phục vụ Kubernetes/PM2 |
| Bulkhead | Cô lập failure domain, 1 service chết không ảnh hưởng toàn bộ |

### Mối quan hệ với Phase khác

| Phase | Resilience áp dụng ở đâu |
|-------|--------------------------|
| Phase 8 (Payment) | Circuit breaker cho VNPay gateway, retry cho payment verification |
| Phase 9 (Notification) | Circuit breaker cho email/SMS provider, bulkhead cho notification queue |
| Phase 10 (Seller) | Health check cho Elasticsearch, graceful degradation khi search down |
| Phase 11 (Flash Sale) | PgBouncer chịu connection spike, retry cho Redis stock reservation |
| Phase 7 (Order/Outbox) | Retry cho RabbitMQ publish, graceful shutdown flush outbox |

---

## Mục lục

1. [13.1 Circuit Breaker Pattern](#131-circuit-breaker-pattern)
2. [13.2 Retry + Exponential Backoff + Jitter](#132-retry--exponential-backoff--jitter)
3. [13.3 Graceful Shutdown](#133-graceful-shutdown)
4. [13.4 PgBouncer Setup](#134-pgbouncer-setup)
5. [13.5 Health Checks — NestJS Terminus](#135-health-checks--nestjs-terminus)
6. [13.6 Bulkhead Pattern](#136-bulkhead-pattern)
7. [13.7 Tích hợp Resilience vào Existing Services](#137-tích-hợp-resilience-vào-existing-services)
8. [13.8 Testing Strategy](#138-testing-strategy)
9. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
10. [Pitfalls & Gotchas](#pitfalls--gotchas)
11. [Interview HOT Questions](#interview-hot-questions)

---

## 13.1 Circuit Breaker Pattern

### 13.1.1 Tại sao cần Circuit Breaker?

Khi VNPay down, mỗi request timeout 5 giây. Không có circuit breaker → **1000 threads block 5s** → exhaust thread pool → cascade failure toàn site. Circuit Breaker ngắt mạch nhanh:

- User 1–5 gọi VNPay → fail → ghi nhận failures
- Circuit **OPEN** → User 6–1000 nhận lỗi ngay (< 1ms, không gọi VNPay)
- Sau 30s → **HALF_OPEN** → thử 1 request → thành công → **CLOSED** (bình thường)

### 13.1.2 State Machine

```
  CLOSED (bình thường) ──failure >= threshold──→ OPEN (block hết, trả fallback)
       ▲                                            │
       │                                     sau resetTimeout (30s)
    success                                         │
       │                                            ▼
       └──────────────────────────────── HALF_OPEN (cho 1 request thử)
                                             │ failure → OPEN (thêm 30s)
```

### 13.1.3 Cài đặt

```bash
cd backend && npm install opossum && npm install -D @types/opossum
```

### 13.1.4 CircuitBreakerService

**File**: `backend/src/core/resilience/circuit-breaker.service.ts` — NEW

```ts
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as CircuitBreaker from 'opossum';

export interface BreakerOptions {
  timeout?: number;                  // Call timeout in ms (default: 5000)
  errorThresholdPercentage?: number; // % failures to trip (default: 50)
  resetTimeout?: number;             // Time before HALF_OPEN (default: 30000)
  rollingCountTimeout?: number;      // Stats window (default: 60000)
  volumeThreshold?: number;          // Min requests before tripping (default: 5)
  fallback?: (...args: any[]) => any;
}

@Injectable()
export class CircuitBreakerService implements OnModuleDestroy {
  private readonly logger = new Logger(CircuitBreakerService.name);
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(private readonly config: ConfigService) {}

  getBreaker(name: string, options?: BreakerOptions): CircuitBreaker {
    if (this.breakers.has(name)) return this.breakers.get(name)!;

    const breaker = new CircuitBreaker(
      async (fn: () => Promise<any>) => fn(),
      {
        timeout: options?.timeout ?? 5000,
        errorThresholdPercentage: options?.errorThresholdPercentage ?? 50,
        resetTimeout: options?.resetTimeout ?? 30000,
        rollingCountTimeout: options?.rollingCountTimeout ?? 60000,
        volumeThreshold: options?.volumeThreshold ?? 5,
      },
    );

    breaker.on('open', () => this.logger.warn(`Circuit [${name}] OPENED`));
    breaker.on('halfOpen', () => this.logger.log(`Circuit [${name}] HALF_OPEN`));
    breaker.on('close', () => this.logger.log(`Circuit [${name}] CLOSED`));

    if (options?.fallback) breaker.fallback(options.fallback);
    this.breakers.set(name, breaker);
    return breaker;
  }

  async fire<T>(name: string, fn: () => Promise<T>, options?: BreakerOptions): Promise<T> {
    const breaker = this.getBreaker(name, options);
    return breaker.fire(fn) as Promise<T>;
  }

  getStats(name: string): Record<string, any> | null {
    const breaker = this.breakers.get(name);
    if (!breaker) return null;
    return {
      name,
      state: breaker.opened ? 'OPEN' : breaker.halfOpen ? 'HALF_OPEN' : 'CLOSED',
      stats: breaker.stats,
    };
  }

  getAllStats(): Record<string, any>[] {
    return Array.from(this.breakers.entries()).map(([name, breaker]) => ({
      name,
      state: breaker.opened ? 'OPEN' : breaker.halfOpen ? 'HALF_OPEN' : 'CLOSED',
      stats: breaker.stats,
    }));
  }

  async onModuleDestroy() {
    for (const [name, breaker] of this.breakers) {
      breaker.shutdown();
    }
    this.breakers.clear();
  }
}
```

### 13.1.5 Áp dụng vào VNPay Provider

**File**: `backend/src/payment/providers/vnpay.provider.ts` — SỬA

```ts
async createPayment(dto: CreatePaymentDto): Promise<PaymentResult> {
  return this.cb.fire('vnpay-create-payment', async () => {
    const response = await firstValueFrom(
      this.httpService.post(this.vnpayUrl, dto, { timeout: 5000 }),
    );
    return response.data;
  }, {
    timeout: 8000,
    resetTimeout: 60000,     // Payment gateway = chờ lâu hơn trước khi retry
    volumeThreshold: 3,      // Trip sau 3 failures (payment = sensitive)
    fallback: () => {
      throw new ServiceUnavailableException(
        'Payment service temporarily unavailable. Please try again in a few minutes.',
      );
    },
  });
}
```

**Điểm quan trọng**: Fallback cho shipping trả phí ước lượng → user vẫn checkout được.
Fallback cho payment **throw exception** → không bao giờ giả vờ payment thành công.

---

## 13.2 Retry + Exponential Backoff + Jitter

### 13.2.1 Tại sao cần Jitter?

**Transient failure** (network blip, DB overload) → retry lại thành công. Nhưng retry sai cách:
- Retry ngay → DDoS chính mình
- Retry exponential backoff **không jitter** → 1000 requests retry **CÙNG LÚC** = thundering herd
- Retry exponential backoff **có jitter** → requests spread ra T=0.7s–1.3s → load phân tán

### 13.2.2 Retryable vs Non-retryable

| Retryable | Non-retryable |
|-----------|---------------|
| ETIMEDOUT, ECONNRESET | 400 Bad Request, 404 Not Found |
| 5xx Server Error, 429 Rate Limit | Validation Error |
| Prisma P2034 write conflict | Business Logic Error (out of stock) |
| Prisma P2024 pool timeout | Authentication Error |

**Retry lỗi non-retryable = lãng phí tài nguyên + delay vô ích cho user.**

### 13.2.3 RetryService

**File**: `backend/src/core/resilience/retry.service.ts` — NEW

```ts
import { Injectable, Logger } from '@nestjs/common';

export interface RetryOptions {
  maxRetries?: number;       // Default: 3
  baseDelay?: number;        // Default: 1000ms
  maxDelay?: number;         // Default: 30000ms — cap delay
  jitterFactor?: number;     // Default: 0.3 (0–1)
  isRetryable?: (error: Error) => boolean;
  onRetry?: (error: Error, attempt: number, delay: number) => void;
}

@Injectable()
export class RetryService {
  private readonly logger = new Logger(RetryService.name);

  async execute<T>(fn: () => Promise<T>, options?: RetryOptions): Promise<T> {
    const maxRetries = options?.maxRetries ?? 3;
    const baseDelay = options?.baseDelay ?? 1000;
    const maxDelay = options?.maxDelay ?? 30000;
    const jitterFactor = options?.jitterFactor ?? 0.3;
    let lastError: Error;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error as Error;
        if (options?.isRetryable && !options.isRetryable(lastError)) throw lastError;
        if (attempt === maxRetries) throw lastError;

        // delay = min(maxDelay, baseDelay * 2^attempt * (1 + random(-jitter, +jitter)))
        const exponential = baseDelay * Math.pow(2, attempt);
        const jitter = 1 + (Math.random() * 2 - 1) * jitterFactor;
        const delay = Math.min(Math.round(exponential * jitter), maxDelay);

        options?.onRetry?.(lastError, attempt + 1, delay);
        this.logger.debug(`Retry ${attempt + 1}/${maxRetries} after ${delay}ms`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastError!;
  }
}

/** Helper: retryable checker for HTTP errors */
export function isHttpRetryable(error: any): boolean {
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED'].includes(error.code)) return true;
  const status = error.response?.status ?? error.status;
  if (!status) return true;
  return status >= 500 || status === 429;
}

/** Helper: retryable checker for Prisma errors */
export function isPrismaRetryable(error: any): boolean {
  return ['P2034', 'P1017', 'P2024'].includes(error.code);
}
```

### 13.2.4 Kết hợp Circuit Breaker + Retry

**Thứ tự quan trọng**: `CircuitBreaker → Retry → Actual Call` (KHÔNG ngược lại).
CB bọc ngoài → retry fail hết = 1 failure cho CB. Ngược lại → retry gọi CB 3 lần = 3 failures → trip quá sớm.

```ts
// Correct order
async createPayment(dto: CreatePaymentDto): Promise<PaymentResult> {
  return this.circuitBreaker.fire('vnpay', () =>
    this.retryService.execute(
      () => this.vnpayProvider.createPayment(dto),
      { maxRetries: 2, baseDelay: 1000, isRetryable: isHttpRetryable },
    ),
    { timeout: 15000, resetTimeout: 60000 },
  );
}
```

---

## 13.3 Graceful Shutdown

### 13.3.1 Tại sao cần?

SIGTERM từ PM2/Kubernetes → kill ngay → mất in-flight HTTP requests, BullMQ jobs stuck ở "active",
outbox events không publish, Prisma connection leak. Cần **drain từng resource theo đúng thứ tự**.

### 13.3.2 Thứ tự Shutdown

```
1. Stop HTTP server       → Không nhận request mới
2. Wait in-flight HTTP    → Requests đang xử lý hoàn thành
3. Stop BullMQ workers    → Không nhận job mới, đợi job hiện tại
4. Flush outbox events    → Events cuối cùng được publish
5. Close RabbitMQ         → Disconnect sạch
6. Close Redis            → QUIT command
7. Close Prisma           → Drain connection pool
```

**HTTP đóng trước**: vì nếu đóng DB trước → requests đang xử lý fail khi query.
**Prisma đóng cuối**: vì BullMQ, outbox đều cần DB.

### 13.3.3 GracefulShutdownService

**File**: `backend/src/core/resilience/graceful-shutdown.service.ts` — NEW

```ts
import { Injectable, Logger, OnApplicationShutdown, Inject } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GracefulShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger(GracefulShutdownService.name);
  private isShuttingDown = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly config: ConfigService,
    @Inject('BULL_QUEUES') private readonly bullQueues: any[],
    @Inject('RABBITMQ_CONNECTION') private readonly rabbitMQ: any,
    @Inject('REDIS_CLIENT') private readonly redis: any,
    @Inject('PRISMA_SERVICE') private readonly prisma: any,
    @Inject('OUTBOX_FLUSHER') private readonly outboxFlusher: any,
  ) {}

  async onApplicationShutdown(signal?: string) {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    const timeout = this.config.get<number>('GRACEFUL_SHUTDOWN_TIMEOUT', 30000);
    this.logger.log(`Received ${signal}, starting graceful shutdown (${timeout}ms timeout)...`);

    const forceExit = setTimeout(() => {
      this.logger.error('Shutdown timed out, forcing exit');
      process.exit(1);
    }, timeout);

    try {
      // 1. Close HTTP server
      await new Promise<void>((resolve) => {
        this.adapterHost.httpAdapter.getHttpServer().close(() => resolve());
      });
      this.logger.log('[1/7] HTTP server closed');

      // 2. Brief wait for in-flight async operations
      await new Promise((r) => setTimeout(r, 2000));
      this.logger.log('[2/7] In-flight requests drained');

      // 3. Close BullMQ queues
      await Promise.allSettled(
        this.bullQueues.map(async (q) => { await q.pause(); await q.close(); }),
      );
      this.logger.log('[3/7] BullMQ queues closed');

      // 4. Flush outbox
      try { await this.outboxFlusher.flushRemaining(); } catch {}
      this.logger.log('[4/7] Outbox flushed');

      // 5–7: Close connections in order
      try { await this.rabbitMQ.close(); } catch {}
      this.logger.log('[5/7] RabbitMQ closed');
      try { await this.redis.quit(); } catch {}
      this.logger.log('[6/7] Redis closed');
      try { await this.prisma.$disconnect(); } catch {}
      this.logger.log('[7/7] Prisma disconnected');

      this.logger.log('Graceful shutdown completed');
    } finally {
      clearTimeout(forceExit);
    }
  }
}
```

### 13.3.4 Bật Shutdown Hooks

**File**: `backend/src/main.ts` — SỬA — thêm `app.enableShutdownHooks();`

Nếu không gọi → NestJS không trigger `onApplicationShutdown` khi nhận SIGTERM.

### 13.3.5 PM2 Config

**File**: `backend/ecosystem.config.js` — NEW

```js
module.exports = {
  apps: [{
    name: 'flash-sale-api',
    script: 'dist/main.js',
    instances: 'max',
    exec_mode: 'cluster',
    kill_timeout: 35000,       // > GRACEFUL_SHUTDOWN_TIMEOUT (30s) để app kịp shutdown
    listen_timeout: 10000,
    max_restarts: 10,
    min_uptime: 5000,
    max_memory_restart: '1G',
    env: { NODE_ENV: 'production', PORT: 3000 },
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
  }],
};
```

---

## 13.4 PgBouncer Setup

### 13.4.1 Vấn đề

PostgreSQL: 1 connection = 1 backend process (~10MB RAM). 8 PM2 instances × 10 Prisma connections = 80 PG connections. Flash sale spike → vượt `max_connections` (default 100).

**PgBouncer multiplexing**: 1000 client connections → 20 real PG connections. Transaction xong → connection trả pool.

### 13.4.2 Docker Compose

**File**: `docker-compose.yml` — SỬA

```yaml
  pgbouncer:
    image: edoburu/pgbouncer:1.22.0
    container_name: flash-sale-pgbouncer
    restart: unless-stopped
    ports:
      - '6432:6432'
    environment:
      DB_HOST: postgres
      DB_PORT: 5432
      DB_USER: ${POSTGRES_USER:-flashsale}
      DB_PASSWORD: ${POSTGRES_PASSWORD:-flashsale_secret}
      DB_NAME: ${POSTGRES_DB:-flashsale}
      POOL_MODE: transaction
      MAX_CLIENT_CONN: 1000
      DEFAULT_POOL_SIZE: 20
      MIN_POOL_SIZE: 5
      RESERVE_POOL_SIZE: 5
      MAX_DB_CONNECTIONS: 30
      SERVER_IDLE_TIMEOUT: 600
      QUERY_TIMEOUT: 30
      QUERY_WAIT_TIMEOUT: 120
      AUTH_TYPE: md5
      AUTH_FILE: /etc/pgbouncer/userlist.txt
      ADMIN_USERS: ${POSTGRES_USER:-flashsale}
    volumes:
      - ./docker/pgbouncer/userlist.txt:/etc/pgbouncer/userlist.txt:ro
    depends_on:
      postgres:
        condition: service_healthy
    healthcheck:
      test: ['CMD', 'pg_isready', '-h', 'localhost', '-p', '6432']
      interval: 10s
      timeout: 5s
      retries: 5
    networks:
      - flash-sale-network
```

**File**: `docker/pgbouncer/userlist.txt` — NEW

```
"flashsale" "flashsale_secret"
```

### 13.4.3 Prisma Configuration

**File**: `backend/.env.example` — SỬA

```env
DATABASE_URL_DIRECT="postgresql://flashsale:flashsale_secret@localhost:5432/flashsale?schema=public"
DATABASE_URL="postgresql://flashsale:flashsale_secret@localhost:6432/flashsale?schema=public&pgbouncer=true&connection_limit=1"
```

| Tham số | Tại sao |
|---------|---------|
| `pgbouncer=true` | Prisma tắt prepared statements (PgBouncer transaction mode không hỗ trợ) |
| `connection_limit=1` | PgBouncer quản lý pooling, Prisma không cần pool thêm |

**File**: `backend/prisma/schema.prisma` — SỬA

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")        // Runtime: qua PgBouncer (6432)
  directUrl = env("DATABASE_URL_DIRECT") // Migrations: thẳng PostgreSQL (5432)
}
```

### 13.4.4 Pool Mode so sánh

| Pool Mode | Release connection khi | Dùng khi |
|-----------|----------------------|----------|
| **session** | Client disconnect | Cần prepared statements, LISTEN/NOTIFY |
| **transaction** | Transaction commit/rollback | Web app short transactions (chọn cái này) |
| **statement** | Mỗi statement xong | Không dùng multi-statement transactions |

### 13.4.5 Monitoring

```bash
psql -h localhost -p 6432 -U flashsale pgbouncer
SHOW POOLS;    -- cl_active, sv_active, cl_waiting
SHOW STATS;    -- avg_query_time
```

Metric quan trọng: `cl_waiting > 0` = cần tăng `DEFAULT_POOL_SIZE`.

---

## 13.5 Health Checks — NestJS Terminus

### 13.5.1 Liveness vs Readiness

| | Liveness | Readiness |
|---|---|---|
| **Hỏi gì** | Process có sống không? | App sẵn sàng nhận traffic? |
| **Kiểm tra** | Memory, process | DB, Redis, RabbitMQ |
| **Khi fail** | Kubernetes RESTART pod | Kubernetes NGỪNG route traffic |

**Sai lầm chết người**: Liveness check DB → DB chậm → restart pod → pod mới cũng DB chậm → restart loop → toàn bộ pods chết.

### 13.5.2 Cài đặt

```bash
cd backend && npm install @nestjs/terminus
```

### 13.5.3 Custom Health Indicators

**File**: `backend/src/health/indicators/prisma.health.ts` — NEW

```ts
@Injectable()
export class PrismaHealthIndicator extends HealthIndicator {
  constructor(private readonly prisma: PrismaService) { super(); }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    try {
      const start = Date.now();
      await this.prisma.$queryRaw`SELECT 1`;
      return this.getStatus(key, true, { duration_ms: Date.now() - start });
    } catch (error) {
      throw new HealthCheckError(key, this.getStatus(key, false, { message: error.message }));
    }
  }
}
```

**File**: `backend/src/health/indicators/redis.health.ts` — NEW

```ts
@Injectable()
export class RedisHealthIndicator extends HealthIndicator {
  constructor(@Inject('REDIS_CLIENT') private readonly redis: any) { super(); }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    try {
      const start = Date.now();
      const pong = await this.redis.ping();
      if (pong !== 'PONG') throw new Error(`Unexpected: ${pong}`);
      return this.getStatus(key, true, { duration_ms: Date.now() - start });
    } catch (error) {
      throw new HealthCheckError(key, this.getStatus(key, false, { message: error.message }));
    }
  }
}
```

**File**: `backend/src/health/indicators/rabbitmq.health.ts` — NEW

```ts
@Injectable()
export class RabbitMQHealthIndicator extends HealthIndicator {
  constructor(@Inject('RABBITMQ_CONNECTION') private readonly connection: any) { super(); }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    try {
      const isConnected = this.connection?.connection?.serverProperties != null;
      if (!isConnected) throw new Error('RabbitMQ not connected');
      const ch = await this.connection.createChannel();
      await ch.close();
      return this.getStatus(key, true);
    } catch (error) {
      throw new HealthCheckError(key, this.getStatus(key, false, { message: error.message }));
    }
  }
}
```

**File**: `backend/src/health/indicators/elasticsearch.health.ts` — NEW

```ts
@Injectable()
export class ElasticsearchHealthIndicator extends HealthIndicator {
  constructor(@Optional() private readonly esService: ElasticsearchService) { super(); }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    if (!this.esService) return this.getStatus(key, true, { status: 'not_configured' });
    try {
      const result = await this.esService.cluster.health({});
      if (result.status === 'red') throw new Error('Cluster status RED');
      return this.getStatus(key, true, { cluster_status: result.status });
    } catch (error) {
      throw new HealthCheckError(key, this.getStatus(key, false, { message: error.message }));
    }
  }
}
```

### 13.5.4 Health Controller

**File**: `backend/src/health/health.controller.ts` — SỬA

```ts
@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly redisHealth: RedisHealthIndicator,
    private readonly rabbitHealth: RabbitMQHealthIndicator,
    private readonly esHealth: ElasticsearchHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly disk: DiskHealthIndicator,
  ) {}

  @Get()
  @Public()
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.prismaHealth.isHealthy('database'),
      () => this.redisHealth.isHealthy('redis'),
      () => this.rabbitHealth.isHealthy('rabbitmq'),
      () => this.esHealth.isHealthy('elasticsearch'),
      () => this.disk.checkStorage('disk', { path: '/', thresholdPercent: 0.9 }),
      () => this.memory.checkHeap('memory_heap', 250 * 1024 * 1024),
    ]);
  }

  /** Liveness: process alive? CHỈ check memory, KHÔNG check dependencies */
  @Get('liveness')
  @Public()
  @HealthCheck()
  liveness() {
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', 500 * 1024 * 1024),
      () => this.memory.checkRSS('memory_rss', 1024 * 1024 * 1024),
    ]);
  }

  /** Readiness: sẵn sàng nhận traffic? Kiểm tra TẤT CẢ dependencies */
  @Get('readiness')
  @Public()
  @HealthCheck()
  readiness() {
    return this.health.check([
      () => this.prismaHealth.isHealthy('database'),
      () => this.redisHealth.isHealthy('redis'),
      () => this.rabbitHealth.isHealthy('rabbitmq'),
    ]);
  }
}
```

---

## 13.6 Bulkhead Pattern

### 13.6.1 Tại sao cần?

Không có bulkhead: tất cả BullMQ jobs chạy chung pool → email service down → 20/20 workers stuck chờ email → payment, outbox, search KHÔNG được xử lý → toàn bộ background processing tê liệt.

Có bulkhead: mỗi queue riêng concurrency → email stuck chỉ ảnh hưởng notification queue.

### 13.6.2 BullMQ Queue Isolation

**File**: `backend/src/queue/queue.module.ts` — SỬA

```ts
@Module({
  imports: [
    BullModule.registerQueue({ name: 'payment', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } } }),
    BullModule.registerQueue({ name: 'outbox', defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 1000 } } }),
    BullModule.registerQueue({ name: 'search-sync', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 } } }),
    BullModule.registerQueue({ name: 'notification', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 3000 } } }),
    BullModule.registerQueue({ name: 'analytics', defaultJobOptions: { attempts: 2, backoff: { type: 'exponential', delay: 10000 } } }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
```

Worker concurrency riêng biệt:
```ts
@Processor('payment', { concurrency: 5 })      // Isolated payment workers
@Processor('notification', { concurrency: 5 })  // Isolated — email down chỉ ảnh hưởng đây
@Processor('search-sync', { concurrency: 5 })   // Isolated search sync
@Processor('analytics', { concurrency: 2 })     // Low priority
```

### 13.6.3 HTTP Request Bulkhead

**File**: `backend/src/core/resilience/http-bulkhead.service.ts` — NEW

```ts
import { Injectable } from '@nestjs/common';
import * as pLimit from 'p-limit';

@Injectable()
export class HttpBulkheadService {
  private readonly limits = new Map<string, ReturnType<typeof pLimit>>();

  async execute<T>(service: string, fn: () => Promise<T>, maxConcurrent = 10): Promise<T> {
    if (!this.limits.has(service)) this.limits.set(service, pLimit(maxConcurrent));
    return this.limits.get(service)!(fn);
  }
}

// Usage: max 10 concurrent VNPay calls, 5 shipping calls
// await this.bulkhead.execute('vnpay', () => this.vnpay.create(dto), 10);
```

---

## 13.7 Tích hợp Resilience vào Existing Services

### 13.7.1 ResilienceModule

**File**: `backend/src/core/resilience/resilience.module.ts` — NEW

```ts
@Global()
@Module({
  providers: [CircuitBreakerService, RetryService, HttpBulkheadService],
  exports: [CircuitBreakerService, RetryService, HttpBulkheadService],
})
export class ResilienceModule {}
```

### 13.7.2 Decorators (giảm boilerplate)

**File**: `backend/src/core/resilience/decorators/circuit-breaker.decorator.ts` — NEW

```ts
export function WithCircuitBreaker(name: string, options?: BreakerOptions): MethodDecorator {
  const injectCb = Inject(CircuitBreakerService);
  return (target, propertyKey, descriptor: PropertyDescriptor) => {
    injectCb(target, '__circuitBreaker');
    const original = descriptor.value;
    descriptor.value = async function (...args: any[]) {
      return (this as any).__circuitBreaker.fire(name, () => original.apply(this, args), options);
    };
    return descriptor;
  };
}
```

**File**: `backend/src/core/resilience/decorators/retry.decorator.ts` — NEW

```ts
export function WithRetry(options?: RetryOptions): MethodDecorator {
  const injectRetry = Inject(RetryService);
  return (target, propertyKey, descriptor: PropertyDescriptor) => {
    injectRetry(target, '__retryService');
    const original = descriptor.value;
    descriptor.value = async function (...args: any[]) {
      return (this as any).__retryService.execute(() => original.apply(this, args), options);
    };
    return descriptor;
  };
}
```

### 13.7.3 Chuỗi Resilience đầy đủ — EmailService

`CircuitBreaker → Bulkhead → Retry → Actual Call`

```ts
async sendOrderConfirmation(dto: OrderConfirmationDto): Promise<void> {
  await this.cb.fire('email-service', () =>
    this.bulkhead.execute('email', () =>
      this.retry.execute(
        () => this.mailer.sendMail({ to: dto.email, template: 'order-confirmation', context: dto }),
        { maxRetries: 2, baseDelay: 2000, isRetryable: isHttpRetryable },
      ),
      5, // Max 5 concurrent emails
    ),
    { timeout: 10000, resetTimeout: 60000 },
  );
}
```

---

## 13.8 Testing Strategy

### 13.8.1 Circuit Breaker Tests

**File**: `backend/src/core/resilience/__tests__/circuit-breaker.service.spec.ts` — NEW

```ts
describe('CircuitBreakerService', () => {
  let service: CircuitBreakerService;
  beforeEach(async () => { /* setup with ConfigService mock */ });
  afterEach(() => service.onModuleDestroy());

  it('should execute successfully when closed', async () => {
    expect(await service.fire('test', async () => 'ok')).toBe('ok');
  });

  it('should open after threshold failures', async () => {
    const fail = async () => { throw new Error('down'); };
    for (let i = 0; i < 5; i++) {
      try { await service.fire('test', fail, { volumeThreshold: 3 }); } catch {}
    }
    expect(service.getStats('test')?.state).toBe('OPEN');
  });

  it('should return fallback when open', async () => {
    const fail = async () => { throw new Error('down'); };
    const opts = { volumeThreshold: 1, errorThresholdPercentage: 1, fallback: () => 'fb' };
    for (let i = 0; i < 3; i++) { try { await service.fire('t', fail, opts); } catch {} }
    expect(await service.fire('t', fail, opts)).toBe('fb');
  });
});
```

### 13.8.2 Retry Tests

**File**: `backend/src/core/resilience/__tests__/retry.service.spec.ts` — NEW

```ts
describe('RetryService', () => {
  const service = new RetryService();

  it('should succeed on first try', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    expect(await service.execute(fn)).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should retry and succeed', async () => {
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValue('ok');
    expect(await service.execute(fn, { maxRetries: 2, baseDelay: 10 })).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('should throw after retries exhausted', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('persistent'));
    await expect(service.execute(fn, { maxRetries: 2, baseDelay: 10 }))
      .rejects.toThrow('persistent');
    expect(fn).toHaveBeenCalledTimes(3); // 1 + 2 retries
  });

  it('should not retry non-retryable errors', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('validation'));
    await expect(service.execute(fn, { isRetryable: () => false }))
      .rejects.toThrow('validation');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
```

### 13.8.3 Health Check E2E Test

**File**: `backend/src/health/__tests__/health.controller.spec.ts` — NEW

```ts
describe('HealthController (e2e)', () => {
  it('GET /health → 200 khi tất cả healthy', () =>
    request(app.getHttpServer()).get('/health').expect(200)
      .expect((res) => expect(res.body.status).toBe('ok')));

  it('GET /health/liveness → 200 khi process alive', () =>
    request(app.getHttpServer()).get('/health/liveness').expect(200));

  it('GET /health/readiness → 200 khi dependencies healthy', () =>
    request(app.getHttpServer()).get('/health/readiness').expect(200));
});
```

---

## Danh sách file & Thứ tự triển khai

### File mới

| # | File | Mô tả |
|---|------|--------|
| 1 | `backend/src/core/resilience/circuit-breaker.service.ts` | Circuit breaker tập trung |
| 2 | `backend/src/core/resilience/retry.service.ts` | Retry + backoff + jitter |
| 3 | `backend/src/core/resilience/http-bulkhead.service.ts` | Concurrency limiter |
| 4 | `backend/src/core/resilience/graceful-shutdown.service.ts` | Shutdown đúng thứ tự |
| 5 | `backend/src/core/resilience/resilience.module.ts` | Global module |
| 6 | `backend/src/core/resilience/decorators/circuit-breaker.decorator.ts` | Decorator |
| 7 | `backend/src/core/resilience/decorators/retry.decorator.ts` | Decorator |
| 8 | `backend/src/health/indicators/prisma.health.ts` | DB health |
| 9 | `backend/src/health/indicators/redis.health.ts` | Redis health |
| 10 | `backend/src/health/indicators/rabbitmq.health.ts` | RabbitMQ health |
| 11 | `backend/src/health/indicators/elasticsearch.health.ts` | ES health |
| 12 | `backend/ecosystem.config.js` | PM2 config |
| 13 | `docker/pgbouncer/userlist.txt` | PgBouncer auth |

### File sửa

| # | File | Thay đổi |
|---|------|----------|
| 1 | `docker-compose.yml` | Thêm pgbouncer service |
| 2 | `backend/.env.example` | DATABASE_URL qua pgbouncer |
| 3 | `backend/prisma/schema.prisma` | Thêm directUrl |
| 4 | `backend/src/main.ts` | enableShutdownHooks() |
| 5 | `backend/src/health/health.controller.ts` | Liveness/readiness endpoints |
| 6 | `backend/src/health/health.module.ts` | TerminusModule + indicators |
| 7 | `backend/src/queue/queue.module.ts` | Tách queues bulkhead |
| 8 | `backend/src/payment/providers/vnpay.provider.ts` | Circuit breaker |
| 9 | `backend/src/outbox/outbox-publisher.service.ts` | Retry + CB |
| 10 | `backend/src/app.module.ts` | Import ResilienceModule |
| 11 | `backend/package.json` | opossum, p-limit, @nestjs/terminus |

### Thứ tự

```
Bước 1: Core → circuit-breaker, retry, bulkhead, resilience.module + unit tests
Bước 2: Graceful shutdown → service + main.ts + ecosystem.config.js
Bước 3: PgBouncer → docker-compose + userlist + env + schema.prisma
Bước 4: Health checks → terminus + 4 indicators + controller
Bước 5: Tích hợp → VNPay, outbox, email, BullMQ queues
Bước 6: Decorators → @WithCircuitBreaker, @WithRetry (optional)
```

---

## Pitfalls & Gotchas

### 1. Circuit Breaker đếm cả 4xx

```
SAI:  Mọi lỗi đều đếm failure → trip vì validation error (400)
ĐÚNG: Dùng errorFilter loại trừ 4xx — đó là client error, không phải service down
```

### 2. Retry operation không idempotent

```
SAI:  Retry createPayment() khi chưa biết payment đã tạo → charge 2 lần!
ĐÚNG: Payment API phải idempotent (idempotency key)
```

### 3. PgBouncer transaction mode + Prepared Statements

```
SAI:  DATABASE_URL không có ?pgbouncer=true → Prisma dùng prepared statements → FAIL
ĐÚNG: ?pgbouncer=true&connection_limit=1
```

### 4. Graceful Shutdown sai thứ tự

```
SAI:  Đóng Prisma trước BullMQ → workers query DB fail → jobs stuck
ĐÚNG: HTTP → BullMQ → Outbox → RabbitMQ → Redis → Prisma
```

### 5. Liveness check external dependencies

```
SAI:  /liveness kiểm tra DB → DB chậm → restart pod → restart loop → downtime
ĐÚNG: /liveness chỉ check memory. /readiness check DB/Redis
```

### 6. Migration qua PgBouncer

```
SAI:  prisma migrate deploy qua PgBouncer → advisory locks fail
ĐÚNG: schema.prisma có directUrl → migrations thẳng PostgreSQL (5432)
```

### 7. CB + Retry sai thứ tự

```
SAI:  Retry → CB → Call (retry gọi CB 3 lần = 3 failures → trip quá sớm)
ĐÚNG: CB → Retry → Call (CB nhận 1 failure nếu tất cả retries fail)
```

### 8. BullMQ không limit concurrency

```
SAI:  Tất cả processors default concurrency → 1 slow job chiếm hết workers
ĐÚNG: Mỗi @Processor có concurrency riêng (bulkhead)
```

---

## Interview HOT Questions

### Q1: Circuit breaker khác gì retry? Khi nào dùng?

| | Circuit Breaker | Retry |
|---|---|---|
| Mục đích | Bảo vệ khỏi cascade failure | Khắc phục transient failure |
| Hành vi | Ngừng gọi (fail fast) | Gọi lại nhiều lần |
| Bảo vệ ai | Caller + downstream | Caller |

**Thực tế dùng cả hai**: CB bọc ngoài Retry. Retry xử lý lỗi nhất thời. Nếu retry fail liên tục → CB ngắt mạch.

### Q2: Graceful shutdown order quan trọng vì sao?

Nguyên tắc: **đóng entry points trước, infrastructure cuối**.
- Đóng Prisma trước HTTP → requests đang xử lý crash khi query DB
- Đóng RabbitMQ trước outbox flush → events cuối cùng mất → eventually consistent bị thiếu

### Q3: PgBouncer pool_mode khác nhau?

- **Session**: 1 client = 1 PG conn suốt session. Hỗ trợ tất cả. Không multiplex.
- **Transaction**: Conn trả pool sau commit. Multiplex tốt. Không hỗ trợ prepared stmt.
- **Statement**: Conn trả pool sau mỗi statement. Không hỗ trợ multi-statement transactions.

Chọn **transaction** vì flash sale cần multiplex cao + Prisma wrap queries trong transactions.

### Q4: Jitter quan trọng thế nào?

Không jitter: 1000 requests retry tại T=1s đồng loạt → service vừa hồi phục bị đánh sập → vòng lặp chết.
Có jitter: requests spread T=0.7s–1.3s → load phân tán → service hồi phục dần.

### Q5: Liveness vs Readiness sai lầm phổ biến?

Liveness check DB → DB chậm → restart pod → pod mới cũng DB chậm → restart loop → toàn bộ pods chết.
Đúng: Liveness chỉ check memory. Readiness check dependencies. DB chậm → readiness fail → ngừng route → DB hồi → traffic trở lại. Pod KHÔNG bị restart.

### Q6: Bulkhead áp dụng ở đâu?

3 tầng: (1) Worker pool — mỗi BullMQ queue riêng concurrency. (2) Connection pool — mỗi external service riêng limit (p-limit). (3) Process — tách critical services thành processes riêng.

### Q7: Circuit open → user experience?

- Payment open → thông báo "bảo trì, thử lại sau". KHÔNG giả vờ thành công.
- Shipping open → phí ship mặc định. User vẫn checkout.
- Email open → queue lại, gửi sau. User không biết.
- Search open → fallback PostgreSQL full-text (chậm hơn nhưng hoạt động).

**Nguyên tắc**: Critical path → thông báo rõ. Non-critical → degradation im lặng.
