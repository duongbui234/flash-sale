# Implementation Guide — Phase 1: Foundation & Infrastructure

> Phase này xây dựng toàn bộ nền tảng hạ tầng: containers, database pooling,
> clean architecture, reverse proxy. Làm sai ở đây → đau về sau.

---

## Tại sao Phase 1 quan trọng hơn bạn nghĩ?

Dev thường coi Phase 1 là "setup nhàm chán, làm nhanh cho xong". Senior dev hiểu đây là nơi quyết định:

```
PgBouncer thiếu     → Flash Sale bị "too many clients" → cascade failure
Nginx thiếu         → Node.js expose trực tiếp → slow client attack, no buffering
PM2 cluster thiếu   → 1 core chạy, 7 core idle → throughput thấp 8x
tsconfig paths thiếu → relative imports địa ngục khi refactor
Migration policy thiếu → production schema change = downtime
```

**Interviewer hay hỏi ngay ở Phase 1:**
- "App của bạn chạy mấy process?"
- "PostgreSQL connections pool như thế nào?"
- "Deploy schema migration không downtime thế nào?"
- "Tại sao cần Nginx khi NestJS đã là HTTP server?"

---

# 1.1 Docker & Container hóa

## WHY — Tại sao containerize toàn bộ infrastructure?

### Vấn đề "works on my machine"

```
Không có Docker:
  Dev A: PostgreSQL 14, Redis 6, Node 18
  Dev B: PostgreSQL 16, Redis 7, Node 20
  Production: PostgreSQL 15, Redis 6.2, Node 18

  "Bên A chạy được, bên B lỗi kết nối"
  "Production khác dev — bug không reproduce được"
  Dev mới join: mất 1 ngày cài đặt môi trường

Có Docker:
  Mọi người: docker compose up -d → cùng versions, cùng configs
  Dev mới: 5 phút có môi trường đầy đủ
  Production: cùng image với dev → no surprises
```

### Tại sao dùng Docker Compose thay vì chạy riêng lẻ?

```
Chạy riêng lẻ:
  docker run postgres...
  docker run redis...
  docker run rabbitmq...
  → Phải nhớ tất cả flags, ports, volumes, networks
  → Không tự động restart khi crash
  → Không dependency ordering

Docker Compose:
  docker compose up -d → 1 lệnh khởi động tất cả
  depends_on → PostgreSQL healthy trước khi app start
  healthcheck → biết khi nào service thực sự ready
  named volumes → data persist khi restart container
```

---

## HOW — Docker Compose đầy đủ từng bước

### Bước 1: Cấu trúc file docker-compose

```
project/
├── docker-compose.yml          ← orchestration chính
├── docker-compose.override.yml ← override cho local dev (không commit)
├── .docker/
│   ├── postgres/
│   │   └── init.sql            ← init scripts chạy lần đầu
│   ├── pgbouncer/
│   │   └── pgbouncer.ini       ← PgBouncer config
│   ├── nginx/
│   │   ├── nginx.conf          ← main config
│   │   └── conf.d/
│   │       └── default.conf    ← server blocks
│   └── logstash/
│       └── logstash.conf       ← ELK pipeline
└── .env                        ← env vars cho docker compose
```

### Bước 2: docker-compose.yml đầy đủ

```yaml
# docker-compose.yml

version: '3.9'

# ─── Networks ─────────────────────────────────────────────────────────────────
networks:
  backend:
    driver: bridge
    # Internal network — containers giao tiếp với nhau qua service name
    # Ví dụ: app kết nối postgres bằng hostname "postgres", không phải localhost

# ─── Volumes ──────────────────────────────────────────────────────────────────
volumes:
  postgres_data:    # Data persist khi restart container
  redis_data:
  rabbitmq_data:
  minio_data:
  elasticsearch_data:

# ─── Services ─────────────────────────────────────────────────────────────────
services:

  # ── PostgreSQL ──────────────────────────────────────────────────────────────
  postgres:
    image: postgres:16-alpine
    container_name: flashsale_postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-flashsale}
      POSTGRES_USER: ${POSTGRES_USER:-app_user}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      # Tăng max_connections vì PgBouncer cần nhiều server connections hơn mặc định
      POSTGRES_MAX_CONNECTIONS: 100
      # Tối ưu memory cho dev
      POSTGRES_SHARED_BUFFERS: 256MB
    ports:
      - "5432:5432"   # Expose ra ngoài để dùng TablePlus/DBeaver khi dev
    volumes:
      - postgres_data:/var/lib/postgresql/data
      - ./.docker/postgres/init.sql:/docker-entrypoint-initdb.d/init.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-app_user} -d ${POSTGRES_DB:-flashsale}"]
      interval: 5s
      timeout: 5s
      retries: 10
      start_period: 10s
    networks:
      - backend

  # ── PgBouncer ───────────────────────────────────────────────────────────────
  pgbouncer:
    image: bitnami/pgbouncer:latest
    container_name: flashsale_pgbouncer
    restart: unless-stopped
    environment:
      POSTGRESQL_HOST: postgres         # Service name trong Docker network
      POSTGRESQL_PORT: 5432
      POSTGRESQL_DATABASE: ${POSTGRES_DB:-flashsale}
      POSTGRESQL_USERNAME: ${POSTGRES_USER:-app_user}
      POSTGRESQL_PASSWORD: ${POSTGRES_PASSWORD}
      # Transaction mode: connection pool per transaction, không per session
      PGBOUNCER_POOL_MODE: transaction
      PGBOUNCER_MAX_CLIENT_CONN: 1000   # App clients tối đa
      PGBOUNCER_DEFAULT_POOL_SIZE: 20   # DB connections thực sự
      PGBOUNCER_MIN_POOL_SIZE: 5        # Giữ ít nhất 5 connections warm
      PGBOUNCER_RESERVE_POOL_SIZE: 5    # Emergency reserve
      PGBOUNCER_RESERVE_POOL_TIMEOUT: 3
      PGBOUNCER_SERVER_IDLE_TIMEOUT: 600
      PGBOUNCER_CLIENT_IDLE_TIMEOUT: 0
      # Stats — để monitor pool usage
      PGBOUNCER_STATS_USERS: ${POSTGRES_USER:-app_user}
    ports:
      - "5433:5432"   # App kết nối port 5433, không phải 5432!
    depends_on:
      postgres:
        condition: service_healthy  # Chờ PostgreSQL healthy
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h localhost -p 5432 -U ${POSTGRES_USER:-app_user}"]
      interval: 5s
      timeout: 5s
      retries: 5
    networks:
      - backend

  # ── Redis ───────────────────────────────────────────────────────────────────
  redis:
    image: redis:7-alpine
    container_name: flashsale_redis
    restart: unless-stopped
    command: >
      redis-server
      --requirepass ${REDIS_PASSWORD:-}
      --maxmemory 512mb
      --maxmemory-policy allkeys-lru
      --appendonly yes
      --appendfsync everysec
    # maxmemory-policy allkeys-lru:
    #   Khi đầy memory → tự xóa key ít dùng nhất
    #   Phù hợp cho cache use case
    # appendonly + appendfsync everysec:
    #   Persistence: sync to disk mỗi giây
    #   Mất tối đa 1 giây data nếu crash
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "--no-auth-warning",
             "-a", "${REDIS_PASSWORD:-}", "ping"]
      interval: 5s
      timeout: 3s
      retries: 5
    networks:
      - backend

  # ── RabbitMQ ────────────────────────────────────────────────────────────────
  rabbitmq:
    image: rabbitmq:3-management-alpine
    container_name: flashsale_rabbitmq
    restart: unless-stopped
    environment:
      RABBITMQ_DEFAULT_USER: ${RABBITMQ_USER:-admin}
      RABBITMQ_DEFAULT_PASS: ${RABBITMQ_PASSWORD}
      RABBITMQ_DEFAULT_VHOST: /
      # Tăng memory threshold trước khi flow control bắt đầu
      RABBITMQ_VM_MEMORY_HIGH_WATERMARK: 0.6
    ports:
      - "5672:5672"   # AMQP protocol
      - "15672:15672" # Management UI → http://localhost:15672
    volumes:
      - rabbitmq_data:/var/lib/rabbitmq
    healthcheck:
      test: ["CMD", "rabbitmq-diagnostics", "check_port_connectivity"]
      interval: 10s
      timeout: 10s
      retries: 10
      start_period: 30s  # RabbitMQ khởi động chậm
    networks:
      - backend

  # ── MinIO ───────────────────────────────────────────────────────────────────
  minio:
    image: minio/minio:latest
    container_name: flashsale_minio
    restart: unless-stopped
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: ${MINIO_ACCESS_KEY:-minioadmin}
      MINIO_ROOT_PASSWORD: ${MINIO_SECRET_KEY:-minioadmin123}
    ports:
      - "9000:9000"   # API
      - "9001:9001"   # Console UI → http://localhost:9001
    volumes:
      - minio_data:/data
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:9000/minio/health/live"]
      interval: 10s
      timeout: 5s
      retries: 5
    networks:
      - backend

  # ── Elasticsearch ───────────────────────────────────────────────────────────
  elasticsearch:
    image: elasticsearch:8.12.0
    container_name: flashsale_elasticsearch
    restart: unless-stopped
    environment:
      - discovery.type=single-node
      - xpack.security.enabled=false    # Tắt security cho dev
      - ES_JAVA_OPTS=-Xms512m -Xmx512m  # Giới hạn RAM cho dev
      - cluster.name=flashsale-cluster
      - bootstrap.memory_lock=true
    ulimits:
      memlock:
        soft: -1
        hard: -1
    ports:
      - "9200:9200"
    volumes:
      - elasticsearch_data:/usr/share/elasticsearch/data
    healthcheck:
      test: ["CMD-SHELL",
             "curl -f http://localhost:9200/_cluster/health || exit 1"]
      interval: 15s
      timeout: 10s
      retries: 10
      start_period: 60s   # ES khởi động rất chậm
    networks:
      - backend

  # ── Kibana ──────────────────────────────────────────────────────────────────
  kibana:
    image: kibana:8.12.0
    container_name: flashsale_kibana
    restart: unless-stopped
    environment:
      ELASTICSEARCH_HOSTS: '["http://elasticsearch:9200"]'
    ports:
      - "5601:5601"   # UI → http://localhost:5601
    depends_on:
      elasticsearch:
        condition: service_healthy
    networks:
      - backend

  # ── Logstash ────────────────────────────────────────────────────────────────
  logstash:
    image: logstash:8.12.0
    container_name: flashsale_logstash
    restart: unless-stopped
    volumes:
      - ./.docker/logstash/logstash.conf:/usr/share/logstash/pipeline/logstash.conf:ro
    ports:
      - "5044:5044"   # Beats input
      - "5000:5000"   # TCP input (từ Winston)
    environment:
      LS_JAVA_OPTS: -Xmx256m -Xms256m
    depends_on:
      elasticsearch:
        condition: service_healthy
    networks:
      - backend

  # ── Prometheus ──────────────────────────────────────────────────────────────
  prometheus:
    image: prom/prometheus:latest
    container_name: flashsale_prometheus
    restart: unless-stopped
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.path=/prometheus'
      - '--storage.tsdb.retention.time=15d'
    volumes:
      - ./.docker/prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro
    ports:
      - "9090:9090"
    networks:
      - backend

  # ── Grafana ─────────────────────────────────────────────────────────────────
  grafana:
    image: grafana/grafana:latest
    container_name: flashsale_grafana
    restart: unless-stopped
    environment:
      GF_SECURITY_ADMIN_PASSWORD: ${GRAFANA_PASSWORD:-admin}
      GF_USERS_ALLOW_SIGN_UP: 'false'
    volumes:
      - ./.docker/grafana/provisioning:/etc/grafana/provisioning:ro
    ports:
      - "3001:3000"   # UI → http://localhost:3001 (tránh conflict với Next.js 3000)
    depends_on:
      - prometheus
    networks:
      - backend

  # ── Nginx ───────────────────────────────────────────────────────────────────
  nginx:
    image: nginx:alpine
    container_name: flashsale_nginx
    restart: unless-stopped
    volumes:
      - ./.docker/nginx/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./.docker/nginx/conf.d:/etc/nginx/conf.d:ro
    ports:
      - "80:80"
    depends_on:
      - pgbouncer   # Đảm bảo thứ tự start
    networks:
      - backend
```

### Bước 3: init.sql — PostgreSQL initialization

```sql
-- .docker/postgres/init.sql
-- Chạy một lần duy nhất khi khởi tạo PostgreSQL container

-- Tạo extension cần thiết
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";  -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pg_trgm";    -- trigram search (LIKE với index)
CREATE EXTENSION IF NOT EXISTS "btree_gin";  -- GIN index cho scalars

-- Tạo read-only user cho reporting (không phải app_user)
CREATE USER reporting_user WITH PASSWORD 'reporting_password';
GRANT CONNECT ON DATABASE flashsale TO reporting_user;
GRANT USAGE ON SCHEMA public TO reporting_user;
-- Sẽ grant SELECT specific tables sau khi Prisma migrate
```

### Bước 4: Verify tất cả services healthy

```bash
# Sau khi docker compose up -d:
docker compose ps

# Expected output:
# NAME                     STATUS          PORTS
# flashsale_postgres       Up (healthy)    0.0.0.0:5432->5432/tcp
# flashsale_pgbouncer      Up (healthy)    0.0.0.0:5433->5432/tcp
# flashsale_redis          Up (healthy)    0.0.0.0:6379->6379/tcp
# flashsale_rabbitmq       Up (healthy)    0.0.0.0:5672->5672/tcp
# flashsale_minio          Up (healthy)    0.0.0.0:9000-9001->9000-9001/tcp
# flashsale_elasticsearch  Up (healthy)    0.0.0.0:9200->9200/tcp
# flashsale_kibana         Up              0.0.0.0:5601->5601/tcp
# flashsale_logstash       Up              0.0.0.0:5000,5044->5000,5044/tcp
# flashsale_prometheus     Up              0.0.0.0:9090->9090/tcp
# flashsale_grafana        Up              0.0.0.0:3001->3000/tcp
# flashsale_nginx          Up              0.0.0.0:80->80/tcp

# Nếu có container "Up" nhưng không "(healthy)" → xem logs:
docker compose logs pgbouncer --tail=50
docker compose logs elasticsearch --tail=50
```

---

## ⚠️ PITFALLS — Docker Compose

```yaml
# ❌ PITFALL 1: depends_on mà không có condition
depends_on:
  - postgres
# → App start trước khi PostgreSQL ready → connection refused
# PostgreSQL container "Up" ≠ PostgreSQL server sẵn sàng nhận connections

# ✅ CORRECT: dùng condition: service_healthy
depends_on:
  postgres:
    condition: service_healthy

# ❌ PITFALL 2: Dùng latest tag cho critical services
image: postgres:latest
# → Version thay đổi mỗi lần pull → có thể breaking changes

# ✅ CORRECT: Pin major.minor version
image: postgres:16-alpine

# ❌ PITFALL 3: Không có healthcheck → depends_on condition không hoạt động
postgres:
  image: postgres:16-alpine
  # Không có healthcheck → service_healthy không bao giờ true

# ❌ PITFALL 4: Volume mount file không tồn tại
volumes:
  - ./.docker/pgbouncer/pgbouncer.ini:/etc/pgbouncer/pgbouncer.ini:ro
# Nếu file không tồn tại → Docker tạo directory → container crash

# ❌ PITFALL 5: Expose tất cả ports ra ngoài (security risk)
postgres:
  ports:
    - "5432:5432"  # Production: KHÔNG expose DB ra ngoài!
# ✅ Production: Chỉ expose Nginx (80/443), không expose DB/Redis/MQ
# Dev: OK expose để dùng GUI tools
```

---

# 1.2 Backend NestJS — Clean Architecture

## WHY — Tại sao Clean Architecture không phải là over-engineering?

### Vấn đề khi không có layered architecture

```typescript
// ❌ Anti-pattern: "Fat Controller" — tất cả trong controller
@Controller('products')
export class ProductController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  async createProduct(@Body() dto: CreateProductDto) {
    // Business logic trong controller
    if (dto.price < 0) throw new BadRequestException('Invalid price');

    // DB access trực tiếp trong controller
    const shop = await this.prisma.shop.findFirst({
      where: { ownerId: dto.userId }
    });
    if (!shop) throw new ForbiddenException('No shop found');

    const product = await this.prisma.product.create({
      data: { ...dto, shopId: shop.id }
    });

    // Side effects trong controller
    await this.prisma.auditLog.create({ ... });
    // Không test được mà không có DB
    // Không thể swap DB mà không sửa controller
    // Duplicate logic nếu có gRPC endpoint
    return product;
  }
}
```

**Với Clean Architecture:**
```
HTTP Request
  → Controller    (validate input, gọi service, format response — KHÔNG có business logic)
    → Service     (business rules, orchestration — KHÔNG import Prisma trực tiếp)
      → Repository (data access — KHÔNG có business logic)
        → Database

Benefit:
  Test Service: mock Repository → không cần DB
  Thêm gRPC: tạo gRPC Controller mới dùng cùng Service
  Swap DB: chỉ sửa Repository
  Reuse logic: nhiều controllers gọi cùng Service
```

---

## HOW — Setup NestJS từng bước

### Bước 1: Folder structure đầy đủ

```
backend/src/
│
├── common/                          # Shared infrastructure — KHÔNG business logic
│   ├── context/
│   │   └── request-context.ts       # AsyncLocalStorage (Phase 0)
│   ├── decorators/
│   │   ├── audit.decorator.ts
│   │   ├── permissions.decorator.ts
│   │   ├── check-ownership.decorator.ts
│   │   └── public.decorator.ts      # @Public() — skip auth
│   ├── filters/
│   │   ├── http-exception.filter.ts
│   │   └── all-exceptions.filter.ts
│   ├── guards/
│   │   ├── jwt-auth.guard.ts
│   │   ├── permissions.guard.ts
│   │   ├── ownership.guard.ts
│   │   └── rate-limit.guard.ts
│   ├── interceptors/
│   │   ├── logging.interceptor.ts
│   │   ├── transform.interceptor.ts
│   │   └── sanitize-log.interceptor.ts
│   ├── middleware/
│   │   └── correlation-id.middleware.ts
│   ├── pipes/
│   │   ├── validation.pipe.ts
│   │   └── money-transform.pipe.ts
│   ├── dto/
│   │   ├── response.dto.ts          # ResponseDto<T>
│   │   └── pagination.dto.ts        # CursorPaginationDto
│   └── value-objects/
│       ├── money.ts
│       └── currency-code.enum.ts
│
├── config/
│   ├── app.config.ts                # AppConfig interface + factory
│   └── env.validation.ts            # Joi schema
│
├── modules/                         # Feature modules
│   ├── audit/
│   │   ├── audit.service.ts
│   │   └── audit.module.ts
│   ├── prisma/
│   │   ├── prisma.service.ts
│   │   └── prisma.module.ts
│   ├── redis/
│   │   ├── redis.service.ts
│   │   └── redis.module.ts
│   ├── auth/
│   │   ├── controllers/
│   │   │   └── auth.controller.ts
│   │   ├── services/
│   │   │   └── auth.service.ts
│   │   ├── dto/
│   │   │   ├── login.dto.ts
│   │   │   └── register.dto.ts
│   │   └── auth.module.ts
│   ├── product/
│   │   ├── controllers/
│   │   │   └── product.controller.ts
│   │   ├── services/
│   │   │   ├── product-read.service.ts   # CQRS: read side
│   │   │   └── product-write.service.ts  # CQRS: write side
│   │   ├── repositories/
│   │   │   └── product.repository.ts
│   │   ├── dto/
│   │   │   ├── create-product.dto.ts
│   │   │   └── update-product.dto.ts
│   │   └── product.module.ts
│   └── ... (order, flash-sale, upload, search...)
│
└── main.ts
```

### Bước 2: tsconfig.json với path aliases

```json
// backend/tsconfig.json
{
  "compilerOptions": {
    "module": "commonjs",
    "declaration": true,
    "removeComments": true,
    "emitDecoratorMetadata": true,
    "experimentalDecorators": true,
    "allowSyntheticDefaultImports": true,
    "target": "ES2021",
    "sourceMap": true,
    "outDir": "./dist",
    "baseUrl": "./",

    // ─── Strict mode ─────────────────────────────────────────────────────────
    "strict": true,
    "strictNullChecks": true,
    "noImplicitAny": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedIndexedAccess": true,   // array[i] → T | undefined
    "exactOptionalPropertyTypes": true,  // optional ≠ undefined explicitly

    // ─── Path aliases ─────────────────────────────────────────────────────────
    // Thay vì: import { X } from '../../../common/decorators/audit.decorator'
    // Dùng:    import { X } from '@common/decorators/audit.decorator'
    "paths": {
      "@common/*": ["src/common/*"],
      "@modules/*": ["src/modules/*"],
      "@config/*": ["src/config/*"]
    }
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "test"]
}
```

**Cài thêm module-alias để path alias hoạt động lúc runtime:**
```bash
npm install module-alias
npm install --save-dev @types/module-alias
```

```typescript
// src/main.ts — PHẢI add trước tất cả imports
import 'module-alias/register';
// Sau đó mới import các thứ khác
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
```

```json
// backend/package.json — thêm _moduleAliases
{
  "_moduleAliases": {
    "@common": "dist/common",
    "@modules": "dist/modules",
    "@config": "dist/config"
  }
}
```

### Bước 3: PrismaService với connection handling

```typescript
// src/modules/prisma/prisma.service.ts

import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '@config/app.config';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    super({
      datasources: {
        db: { url: config.get('database.url', { infer: true }) },
      },
      log: [
        // Log slow queries trong development
        { level: 'query', emit: 'event' },
        { level: 'warn', emit: 'stdout' },
        { level: 'error', emit: 'stdout' },
      ],
    });

    // Log slow queries (> 1000ms) trong development
    if (config.get('isDev', { infer: true })) {
      this.$on('query' as never, (e: { duration: number; query: string }) => {
        if (e.duration > 1000) {
          this.logger.warn(`Slow query (${e.duration}ms): ${e.query.slice(0, 200)}`);
        }
      });
    }
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Prisma connected to database');
  }

  async onModuleDestroy(): Promise<void> {
    // Graceful shutdown: đợi queries hiện tại xong
    await this.$disconnect();
    this.logger.log('Prisma disconnected');
  }

  /**
   * Helper: Xóa tất cả data (dùng cho test)
   * KHÔNG dùng trong production code
   */
  async cleanDatabase(): Promise<void> {
    if (this.config.get('nodeEnv', { infer: true }) === 'production') {
      throw new Error('cleanDatabase cannot be called in production!');
    }
    // Xóa theo thứ tự để tránh FK violations
    const tableNames = [
      'order_items', 'orders', 'cart_items', 'carts',
      'inventories', 'product_skus', 'attribute_values',
      'product_attributes', 'products', 'shops', 'users',
    ];
    for (const table of tableNames) {
      await this.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE`);
    }
  }
}
```

### Bước 4: RedisService

```typescript
// src/modules/redis/redis.service.ts

import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '@config/app.config';
import Redis, { ChainableCommander } from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis;

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  onModuleInit(): void {
    const redisConfig = this.config.get('redis', { infer: true });

    this.client = new Redis({
      host: redisConfig.host,
      port: redisConfig.port,
      password: redisConfig.password || undefined,
      db: redisConfig.db,
      // Retry strategy: exponential backoff
      retryStrategy: (times) => {
        if (times > 10) return null; // Stop retrying sau 10 lần
        return Math.min(times * 200, 3000); // 200ms, 400ms, ..., 3000ms
      },
      // Không fail khi Redis down — fallback gracefully
      lazyConnect: false,
      enableReadyCheck: true,
      maxRetriesPerRequest: 3,
      connectTimeout: 3000,
      commandTimeout: 3000,
    });

    this.client.on('connect', () => this.logger.log('Redis connected'));
    this.client.on('error', (err) =>
      this.logger.error('Redis error', err.message)
    );
    this.client.on('reconnecting', () =>
      this.logger.warn('Redis reconnecting...')
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
    this.logger.log('Redis disconnected');
  }

  // ─── Typed get/set ────────────────────────────────────────────────────────

  async get<T>(key: string): Promise<T | null> {
    const value = await this.client.get(key);
    if (!value) return null;
    try {
      return JSON.parse(value) as T;
    } catch {
      return value as unknown as T;
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.client.set(key, JSON.stringify(value));
  }

  async setex(key: string, ttlSeconds: number, value: unknown): Promise<void> {
    await this.client.setex(key, ttlSeconds, JSON.stringify(value));
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.client.del(...keys);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.client.exists(key)) === 1;
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    await this.client.expire(key, ttlSeconds);
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  async incr(key: string): Promise<number> {
    return this.client.incr(key);
  }

  async incrby(key: string, increment: number): Promise<number> {
    return this.client.incrby(key, increment);
  }

  async decrby(key: string, decrement: number): Promise<number> {
    return this.client.decrby(key, decrement);
  }

  // ─── Pipeline (batch commands — 1 round-trip) ────────────────────────────

  pipeline(): ChainableCommander {
    return this.client.pipeline();
  }

  // ─── Lua scripts ──────────────────────────────────────────────────────────

  async eval(
    script: string,
    numkeys: number,
    ...args: string[]
  ): Promise<unknown> {
    return this.client.eval(script, numkeys, ...args);
  }

  // ─── Expose raw client cho advanced usage ────────────────────────────────

  getClient(): Redis {
    return this.client;
  }
}
```

### Bước 5: main.ts — bootstrap đầy đủ

```typescript
// src/main.ts

import 'module-alias/register'; // PHẢI là dòng đầu tiên!
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AppConfig } from '@config/app.config';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import { TransformInterceptor } from '@common/interceptors/transform.interceptor';
import { LoggingInterceptor } from '@common/interceptors/logging.interceptor';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    // Tắt NestJS default logger, sẽ dùng Winston sau
    logger: ['error', 'warn', 'log'],
    bufferLogs: true,
  });

  const config = app.get(ConfigService<AppConfig, true>);
  const isDev = config.get('isDev', { infer: true });

  // ─── Security ──────────────────────────────────────────────────────────────
  app.use(helmet({
    contentSecurityPolicy: isDev ? false : undefined, // Tắt CSP khi dev (dễ debug)
  }));

  app.enableCors({
    origin: isDev
      ? true // Allow all origins khi dev
      : ['https://yourdomain.com'], // Whitelist khi production
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Correlation-ID',
      'Idempotency-Key',
      'X-CSRF-Token',
    ],
    exposedHeaders: ['X-Correlation-ID', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
  });

  // ─── Global prefix & versioning ───────────────────────────────────────────
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  // Endpoints: /api/v1/products, /api/v1/orders, ...

  // ─── Global pipes ─────────────────────────────────────────────────────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,          // Strip unknown properties
      forbidNonWhitelisted: true, // Throw nếu có unknown property
      transform: true,          // Auto-transform types (string → number)
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // ─── Global filters & interceptors ────────────────────────────────────────
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(
    new LoggingInterceptor(),
    new TransformInterceptor(),
  );

  // ─── Swagger ──────────────────────────────────────────────────────────────
  if (isDev) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Flash Sale E-Commerce API')
      .setDescription('Enterprise-grade e-commerce platform API documentation')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'JWT',
      )
      .addApiKey(
        { type: 'apiKey', name: 'Idempotency-Key', in: 'header' },
        'IdempotencyKey',
      )
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true, // Giữ token khi reload Swagger UI
      },
    });
  }

  // ─── Graceful shutdown ────────────────────────────────────────────────────
  app.enableShutdownHooks(); // Trigger OnModuleDestroy khi SIGTERM

  // ─── Start ────────────────────────────────────────────────────────────────
  const port = config.get('port', { infer: true });
  await app.listen(port);
  console.log(`🚀 Application running on: http://localhost:${port}/api/v1`);
  console.log(`📚 Swagger docs: http://localhost:${port}/api/docs`);
}

bootstrap().catch((err) => {
  console.error('Failed to start application:', err);
  process.exit(1);
});
```

---

## ⚠️ PITFALLS — NestJS Setup

```typescript
// ❌ PITFALL 1: Thiếu 'module-alias/register' ở đầu main.ts
import { NestFactory } from '@nestjs/core'; // Sai vì import trước register
import 'module-alias/register';
// → Path aliases không hoạt động lúc runtime (chỉ compile time)

// ✅ CORRECT:
import 'module-alias/register'; // PHẢI là dòng đầu tiên

// ❌ PITFALL 2: transform: false trong ValidationPipe
new ValidationPipe({ transform: false })
// → @Param('id') id: string → id vẫn là string
// → @Query('page') page: number → page vẫn là string "1"
// Cần transform: true để auto-convert types

// ❌ PITFALL 3: whitelist: false → mass assignment vulnerability
new ValidationPipe({ whitelist: false })
// → User gửi { role: "ADMIN" } trong body
// → Prisma create user với role ADMIN!
// ✅ whitelist: true + forbidNonWhitelisted: true

// ❌ PITFALL 4: PrismaService không implement OnModuleDestroy
// → Khi PM2 reload, connections không đóng sạch
// → PostgreSQL thấy connections đột ngột đứt → hiện tượng lạ

// ❌ PITFALL 5: RedisService không có retryStrategy
new Redis({ host, port })
// → Redis tạm down → app crash ngay lập tức
// ✅ retryStrategy với exponential backoff + max retries
```

---

# 1.3 ORM & Database — Prisma

## WHY — Tại sao Multi-file Schema?

```
Single file prisma/schema.prisma với 20 models:
  → File 500+ dòng → khó navigate
  → Git conflicts khi nhiều dev sửa cùng lúc
  → Không thấy rõ bounded context

Multi-file (Prisma 5.15+):
  prisma/models/user.prisma
  prisma/models/product.prisma
  prisma/models/order.prisma
  → Mỗi domain tách riêng
  → Git conflicts ít hơn
  → Dễ copy model sang khi tách microservice
```

## WHY — Tại sao relationMode="prisma" thay vì Foreign Keys?

```
FK cứng trong DB:
  Product.shopId → FK → Shop.id
  → PostgreSQL enforce FK integrity
  → Tách Product service sang microservice:
     Product DB và Shop DB riêng nhau
     → FK cross-database không được
     → Phải DROP FK → breaking change

relationMode="prisma":
  FK chỉ tồn tại trong Prisma schema (application level)
  DB không có FK constraint
  → Tách microservice: chỉ cần move schema, không cần ALTER TABLE
  → Trade-off: không có DB-level referential integrity
              → Phải enforce ở application layer (service/repository)
```

---

## HOW — Prisma Setup từng bước

### Bước 1: prisma/schema.prisma (base config)

```prisma
// prisma/schema.prisma

generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["prismaSchemaFolder"] // Enable multi-file schema
}

datasource db {
  provider     = "postgresql"
  url          = env("DATABASE_URL")
  relationMode = "prisma" // Không dùng FK cứng → dễ tách microservice
}
```

### Bước 2: prisma/models/user.prisma

```prisma
// prisma/models/user.prisma

enum Role {
  USER
  SELLER
  ADMIN
}

model User {
  id           String    @id @default(uuid())
  email        String    @unique
  phone        String?   @unique
  fullName     String    @map("full_name")
  passwordHash String    @map("password_hash")
  role         Role      @default(USER)
  avatarUrl    String?   @map("avatar_url")
  bannedAt     DateTime? @map("banned_at")
  banReason    String?   @map("ban_reason")
  deletedAt    DateTime? @map("deleted_at") // Soft delete

  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  // Relations (không có FK — relationMode=prisma)
  shop   Shop?
  orders Order[]
  cart   Cart?

  @@index([email])
  @@index([deletedAt]) // Partial index cho active users
  @@map("users")
}
```

### Bước 3: prisma/models/audit.prisma (từ Phase 0)

```prisma
// prisma/models/audit.prisma

model AuditLog {
  id            String   @id @default(uuid())
  userId        String?  @map("user_id")
  userRole      String?  @map("user_role")
  action        String
  entityType    String   @map("entity_type")
  entityId      String   @map("entity_id")
  oldValue      Json?    @map("old_value")
  newValue      Json?    @map("new_value")
  ipAddress     String?  @map("ip_address")
  userAgent     String?  @map("user_agent")
  correlationId String?  @map("correlation_id")
  metadata      Json?
  createdAt     DateTime @default(now()) @map("created_at")

  @@index([entityType, entityId])
  @@index([userId, createdAt])
  @@index([action, createdAt])
  @@index([correlationId])
  @@map("audit_logs")
}
```

### Bước 4: Migration workflow chuẩn

```bash
# Tạo migration mới (tên theo convention: verb_noun)
npx prisma migrate dev --name add_audit_log

# Kiểm tra migration file trước khi apply
cat prisma/migrations/TIMESTAMP_add_audit_log/migration.sql

# Apply migrations (CI/CD)
npx prisma migrate deploy

# Reset hoàn toàn (chỉ dev!)
npx prisma migrate reset

# Xem trạng thái migrations
npx prisma migrate status
```

### Bước 5: Expand-Contract — practice thực tế

**Scenario:** Rename `productSku.price` → `productSku.priceInCents` (áp dụng Money policy)

```bash
# STEP 1: EXPAND — Thêm column mới
# Tạo migration: add_price_in_cents
```

```prisma
// Trong product.prisma — thêm column mới, GIỮ column cũ
model ProductSku {
  // ...
  price        Float?   // GIỮ column cũ (nullable để không breaking)
  priceInCents Decimal? @map("price_in_cents") @db.Decimal(19, 4) // Thêm mới
}
```

```sql
-- migration.sql (tự generated bởi Prisma)
ALTER TABLE "product_skus" ADD COLUMN "price_in_cents" DECIMAL(19,4);
```

```typescript
// Code: ghi cả 2 columns
await prisma.productSku.update({
  data: {
    price: dto.price,              // Cũ
    priceInCents: dto.price,       // Mới
  }
});
```

```bash
# STEP 2: BACKFILL — chạy script điền data
npx ts-node scripts/backfill-price-in-cents.ts
```

```typescript
// scripts/backfill-price-in-cents.ts
const skus = await prisma.productSku.findMany({
  where: { priceInCents: null },
  select: { id: true, price: true },
  take: 1000,
});
// Batch update...
```

```bash
# STEP 3: SWITCH — chỉ đọc column mới, thêm NOT NULL
```

```sql
-- migration.sql
ALTER TABLE "product_skus" ALTER COLUMN "price_in_cents" SET NOT NULL;
```

```bash
# STEP 4: CONTRACT — sau 1 tuần verify, xóa column cũ
# Tạo migration: remove_old_price_column
```

```sql
ALTER TABLE "product_skus" DROP COLUMN "price";
```

---

## ⚠️ PITFALLS — Prisma

```typescript
// ❌ PITFALL 1: Quên ?pgbouncer=true trong DATABASE_URL
DATABASE_URL=postgresql://user:pass@localhost:5433/db
// → PgBouncer transaction mode + Prisma prepared statements = conflict
// → Lỗi: "prepared statement 's0' already exists"

// ✅ CORRECT:
DATABASE_URL=postgresql://user:pass@localhost:5433/db?pgbouncer=true
// pgbouncer=true → Prisma tắt prepared statements

// ❌ PITFALL 2: await prisma.X.findFirst() mà không check null
const user = await prisma.user.findFirst({ where: { email } });
user.id; // Lỗi runtime nếu user = null!

// ✅ CORRECT:
const user = await prisma.user.findFirst({ where: { email } });
if (!user) throw new NotFoundException('User not found');
user.id; // TypeScript biết user không phải null

// ✅ HOẶC dùng findUniqueOrThrow (throw nếu không tìm thấy):
const user = await prisma.user.findUniqueOrThrow({ where: { id } });

// ❌ PITFALL 3: SELECT * (không chỉ định select)
const users = await prisma.user.findMany();
// → Lấy cả passwordHash về → risk expose trong response
// → Tốn bandwidth với large records

// ✅ CORRECT: Chỉ select fields cần thiết
const users = await prisma.user.findMany({
  select: { id: true, email: true, fullName: true, role: true },
  // passwordHash KHÔNG có trong select → không bao giờ returned
});

// ❌ PITFALL 4: N+1 query trong loop
const orders = await prisma.order.findMany();
for (const order of orders) {
  const items = await prisma.orderItem.findMany({ // N queries!
    where: { orderId: order.id }
  });
}

// ✅ CORRECT: Include trong 1 query
const orders = await prisma.order.findMany({
  include: { items: true } // 1 query với JOIN
});
```

---

# 1.4 Reverse Proxy — Nginx

## WHY — Tại sao cần Nginx khi NestJS đã là HTTP server?

### 4 lý do không thể thiếu Nginx

**1. Slow client attack:**
```
Attacker gửi HTTP request cực kỳ chậm (1 byte/giây)
→ NestJS thread bị giữ trong suốt thời gian nhận request
→ 1000 attackers = 1000 threads blocked = app tê liệt

Nginx buffering:
→ Nginx nhận toàn bộ request trước
→ Chỉ forward xuống NestJS khi đã nhận đủ
→ NestJS không bao giờ thấy slow client
```

**2. Static file serving:**
```
NestJS serve static file:
→ File đọc vào Node.js memory → stream ra network → slow

Nginx sendfile:
→ Kernel copy trực tiếp từ disk → network (zero-copy)
→ 10x faster, không tốn CPU của Node.js
```

**3. Load balancing:**
```
PM2 cluster 4 instances: port 3000, 3001, 3002, 3003
Nginx: nhận port 80 → round-robin distribute → 4 instances
→ Tự động failover nếu 1 instance crash
```

**4. SSL termination:**
```
HTTPS encrypt/decrypt tốn CPU
→ Nginx xử lý SSL/TLS
→ NestJS chỉ nhận HTTP (trong internal network)
→ NestJS không cần biết về SSL
```

---

## HOW — Nginx config từng bước

### Bước 1: nginx.conf (main config)

```nginx
# .docker/nginx/nginx.conf

# Chạy worker processes = số CPU cores
worker_processes auto;

events {
  # Connections per worker
  worker_connections 1024;
  use epoll;           # Linux event model — hiệu quả nhất
  multi_accept on;     # Accept nhiều connections cùng lúc
}

http {
  include       /etc/nginx/mime.types;
  default_type  application/octet-stream;

  # ─── Performance ──────────────────────────────────────────────────────────
  sendfile on;           # Zero-copy file transfer
  tcp_nopush on;         # Batch TCP packets
  tcp_nodelay on;        # Low latency cho small packets
  keepalive_timeout 65;  # Keep connections alive

  # ─── Gzip ─────────────────────────────────────────────────────────────────
  gzip on;
  gzip_vary on;
  gzip_min_length 1024;  # Không compress files nhỏ hơn 1KB
  gzip_types text/plain text/css application/json
             application/javascript text/xml application/xml;

  # ─── Security headers (áp dụng cho tất cả responses) ─────────────────────
  add_header X-Frame-Options "DENY" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;
  add_header X-XSS-Protection "1; mode=block" always;

  # ─── Rate limiting zones ──────────────────────────────────────────────────
  # 10MB zone → lưu được ~160k IP addresses
  limit_req_zone $binary_remote_addr zone=api_general:10m rate=100r/m;
  limit_req_zone $binary_remote_addr zone=api_auth:10m    rate=10r/m;
  limit_req_zone $binary_remote_addr zone=api_upload:10m  rate=20r/h;

  # ─── Upstream servers (NestJS instances) ──────────────────────────────────
  upstream nestjs_backend {
    # Round-robin load balancing qua PM2 instances
    server app:3000;
    # Thêm nếu scale: server app:3001; server app:3002;

    keepalive 32;  # Giữ 32 connections warm tới backend
  }

  upstream nextjs_frontend {
    server frontend:3000;
    keepalive 16;
  }

  # Load server block configs
  include /etc/nginx/conf.d/*.conf;
}
```

### Bước 2: conf.d/default.conf (server blocks)

```nginx
# .docker/nginx/conf.d/default.conf

server {
  listen 80;
  server_name localhost;

  # ─── Client settings ──────────────────────────────────────────────────────
  client_max_body_size 50M;      # Max upload size
  client_body_timeout 30s;       # Timeout nhận request body
  client_header_timeout 10s;     # Timeout nhận headers

  # ─── Proxy settings chung ─────────────────────────────────────────────────
  proxy_http_version 1.1;
  proxy_set_header Connection "";          # Enable keepalive tới backend
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_connect_timeout 5s;
  proxy_send_timeout 30s;
  proxy_read_timeout 30s;

  # ─── API Routes → NestJS ──────────────────────────────────────────────────
  location /api/ {
    # Rate limiting — backup nếu app-level guard fail
    limit_req zone=api_general burst=20 nodelay;
    limit_req_status 429;

    proxy_pass http://nestjs_backend;

    # WebSocket support (cho Socket.IO)
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }

  # Stricter limit cho auth endpoints
  location /api/v1/auth/ {
    limit_req zone=api_auth burst=5 nodelay;
    limit_req_status 429;
    proxy_pass http://nestjs_backend;
  }

  # Upload endpoints — giới hạn riêng
  location /api/v1/upload/ {
    limit_req zone=api_upload burst=5 nodelay;
    limit_req_status 429;
    client_max_body_size 50M;
    proxy_pass http://nestjs_backend;
  }

  # ─── MinIO (Object Storage) ───────────────────────────────────────────────
  location /storage/ {
    proxy_pass http://minio:9000/;
    proxy_set_header Host $host;

    # Cache static assets từ MinIO
    proxy_cache_valid 200 1d;
    add_header Cache-Control "public, max-age=86400";
  }

  # ─── Frontend → Next.js ───────────────────────────────────────────────────
  location / {
    proxy_pass http://nextjs_frontend;

    # Next.js HMR (Hot Module Replacement) — chỉ cần khi dev
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }

  # ─── Health check endpoint ────────────────────────────────────────────────
  location /nginx-health {
    access_log off;
    return 200 "healthy\n";
    add_header Content-Type text/plain;
  }
}
```

---

# 1.5 Process Manager — PM2

## WHY — Tại sao cần PM2?

```
Node.js default: 1 process, 1 thread
Server có 8 cores → 7 cores idle → throughput thấp 8x

PM2 Cluster Mode:
  Spawn 8 processes (1 per core)
  OS load balances connections
  → 8x throughput
  → Nếu 1 process crash → 7 còn lại vẫn serve

Zero-downtime reload:
  pm2 reload app → reload từng process một
  → Không drop 1 request nào trong quá trình deploy
```

---

## HOW — PM2 config

### ecosystem.config.js

```javascript
// ecosystem.config.js

module.exports = {
  apps: [
    {
      name: 'flashsale-api',
      script: 'dist/main.js',
      instances: 'max',     // 1 process per CPU core
      exec_mode: 'cluster', // Cluster mode để share port 3000

      // ─── Environment ────────────────────────────────────────────────
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      env_development: {
        NODE_ENV: 'development',
        PORT: 3000,
      },

      // ─── Restart policy ─────────────────────────────────────────────
      max_memory_restart: '500M',  // Restart nếu memory > 500MB (memory leak)
      min_uptime: '5s',            // Phải chạy ít nhất 5s mới coi là stable
      max_restarts: 10,            // Max 10 restarts trước khi dừng
      restart_delay: 1000,         // Chờ 1s trước khi restart

      // ─── Graceful shutdown ──────────────────────────────────────────
      // PM2 gửi SIGINT → NestJS enableShutdownHooks() bắt → drain → exit
      kill_timeout: 10000,         // Force kill sau 10s nếu chưa exit

      // ─── Logging ────────────────────────────────────────────────────
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: 'logs/error.log',
      out_file: 'logs/out.log',
      merge_logs: true,    // Gộp logs từ tất cả instances vào 1 file

      // ─── Watch (chỉ dùng khi dev) ───────────────────────────────────
      watch: false, // Production: false
      // watch: ['dist'], // Dev: watch dist folder
    },
  ],
};
```

**Scripts trong package.json:**
```json
{
  "scripts": {
    "build": "nest build",
    "start:pm2": "pm2 start ecosystem.config.js --env production",
    "stop:pm2": "pm2 stop flashsale-api",
    "reload:pm2": "pm2 reload flashsale-api",   // Zero-downtime
    "logs:pm2": "pm2 logs flashsale-api",
    "status:pm2": "pm2 status"
  }
}
```

---

## ⚠️ PITFALLS — Nginx + PM2

```nginx
# ❌ PITFALL 1: Không có limit_req_zone → Nginx rate limit không hoạt động
location /api/ {
  limit_req zone=api_general burst=20; # Zone chưa được define ở http block
  proxy_pass http://nestjs_backend;
}
# Phải define limit_req_zone ở http block TRƯỚC

# ❌ PITFALL 2: Không set proxy_http_version 1.1 → keepalive không hoạt động
# HTTP/1.0 đóng connection sau mỗi request → overhead lớn
# ✅ proxy_http_version 1.1 + Connection "" → reuse connections

# ❌ PITFALL 3: Không có WebSocket upgrade cho /api/
# Socket.IO connect sẽ fail
# ✅ Thêm:
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
```

```javascript
// ❌ PITFALL PM2: exec_mode: 'fork' thay vì 'cluster'
// Fork mode: mỗi instance chạy port riêng → cần load balancer riêng
// Cluster mode: tất cả share port 3000 → OS tự load balance

// ❌ PITFALL PM2: instances: 2 (hard-code)
// Production server 16 cores → chỉ dùng 2 → lãng phí
// ✅ instances: 'max' → tự detect số cores
```

---

# ✅ Tiêu chí hoàn thành Phase 1 — Demo được

```bash
# Docker:
docker compose ps
# → Tất cả containers "Up (healthy)"

# PgBouncer:
psql "postgresql://app_user:password@localhost:5433/flashsale" -c "SELECT 1"
# → Kết nối thành công qua PgBouncer

# Path alias:
# Import @common/... trong code → compile và run thành công

# Prisma:
npx prisma migrate status
# → All migrations applied
npx prisma db seed
# → Seed thành công, không có error

# NestJS:
curl http://localhost:3000/api/v1/health
# → { "status": "ok" }

# Nginx:
curl http://localhost/api/v1/health
# → { "status": "ok" } (qua Nginx port 80)
curl -I http://localhost/api/v1/health | grep X-Frame-Options
# → X-Frame-Options: DENY

# PM2:
pm2 status
# → flashsale-api online, N instances (N = số cores)
pm2 reload flashsale-api
# → Reload xong, không có request bị drop

# Rate limiting:
for i in {1..15}; do curl -s -o /dev/null -w "%{http_code}\n" \
  http://localhost/api/v1/auth/login; done
# → Sau 10 requests: 429 Too Many Requests

# Migration policy:
ls docs/migration-strategy.md
# → File tồn tại, có Expand-Contract documented
```

---

# ❓ Câu hỏi phỏng vấn Phase 1

**🔥 "Tại sao cần PgBouncer? Prisma tự có connection pool rồi không?"**
> Prisma pool ở application level — mỗi PM2 instance có pool riêng, không share. 4 instances × 5 connections = 20, nhưng dưới Flash Sale load khi queries chậm hơn (N+1, lock contention), mỗi instance cần nhiều connections hơn → tổng vượt max_connections của PostgreSQL (thường 100-200) → "too many clients" → cascade failure. PgBouncer ở infra level: 1000 app clients → pool 20 DB connections cố định. Transaction mode: connection chỉ bị giữ trong duration 1 transaction → hiệu quả hơn application-level pooling nhiều.

**🔥 "Deploy database migration không downtime thế nào?"**
> Expand-Contract pattern: không bao giờ DROP hoặc RENAME column ngay. Bước 1 — Expand: thêm column mới nullable, deploy code ghi cả 2 columns. Bước 2 — Backfill: script điền data vào column mới, có thể chạy nền. Bước 3 — Switch: deploy code chỉ đọc column mới, thêm NOT NULL constraint. Bước 4 — Contract: sau 1 tuần verify, drop column cũ. Tất cả các bước đều backward compatible — không có downtime.

**"Tại sao cần Nginx khi NestJS đã là HTTP server?"**
> 4 lý do: (1) Slow client attack — Nginx buffer toàn bộ request trước khi forward, NestJS không bị block; (2) Static file serving với zero-copy sendfile; (3) Load balancing giữa PM2 instances với automatic failover; (4) SSL termination — Nginx xử lý HTTPS, NestJS chỉ cần HTTP nội bộ. Ngoài ra: rate limiting ở infra level, security headers tập trung.

**"PM2 Cluster mode hoạt động thế nào? Tại sao tốt hơn fork mode?"**
> Cluster mode: PM2 dùng Node.js cluster module, spawn N child processes, tất cả share cùng TCP port (OS kernel round-robin distribute connections). Fork mode: mỗi process port riêng, cần external load balancer. Cluster tốt hơn: zero-config load balancing, transparent failover, dùng đủ tất cả CPU cores với 1 entry point.

**"CREATE INDEX CONCURRENTLY là gì? Khi nào cần?"**
> Normal CREATE INDEX lock toàn table trong lúc build — production downtime từ vài giây đến hàng phút với large table. CONCURRENTLY build index mà không lock — queries vẫn chạy bình thường. Trade-off: chậm hơn 2-3x, không thể dùng trong transaction. Luôn dùng CONCURRENTLY cho production tables đang có traffic.
