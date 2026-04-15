# Phase 18: Extract IAM Service — Strangler Fig Microservice Extraction

> **DEP:** Stage 2 hoàn thành (Phase 13–17: Observability, Security Hardening, Testing — tất cả DONE, tất cả tests pass)
> **Stage:** 3 — Microservices Evolution
> **Stack:** NestJS, Prisma, gRPC (protobuf), Kafka, Docker, Kubernetes, Pact (Contract Testing)
> **Patterns:** Strangler Fig, API Gateway, Asymmetric JWT (RS256), Consumer-Driven Contracts, Event-Driven Architecture
> **ADR:** #18 — Strangler Fig pattern cho gradual extraction, IAM là service đầu tiên được tách

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [18.1 Tại sao tách IAM trước?](#181-tại-sao-tách-iam-trước)
2. [18.2 Strangler Fig Pattern — Chi tiết triển khai](#182-strangler-fig-pattern--chi-tiết-triển-khai)
3. [18.3 Service Setup — Project mới cho IAM](#183-service-setup--project-mới-cho-iam)
4. [18.4 JWT RS256 — Asymmetric Signing](#184-jwt-rs256--asymmetric-signing)
5. [18.5 gRPC Interface — Giao tiếp giữa các service](#185-grpc-interface--giao-tiếp-giữa-các-service)
6. [18.6 Event Communication — Kafka](#186-event-communication--kafka)
7. [18.7 Database Migration — Schema → Separate DB](#187-database-migration--schema--separate-db)
8. [18.8 Cross-service Concerns](#188-cross-service-concerns)
9. [18.9 Contract Testing — Pact](#189-contract-testing--pact)
10. [18.10 Deployment & Infrastructure](#1810-deployment--infrastructure)
11. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
12. [Pitfalls & Gotchas](#pitfalls--gotchas)
13. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

### Tại sao bây giờ mới tách microservices?

Toàn bộ Stage 1 (Phase 0–12) và Stage 2 (Phase 13–17) đã xây dựng một **monolith hoàn chỉnh** với:

| Đã có | Ý nghĩa cho microservices |
|---|---|
| PostgreSQL schemas riêng (iam, catalog, trading, marketing, platform) | Bounded contexts đã rõ ràng → biết rõ đâu cắt |
| Structured logging + ELK (Phase 15) | Distributed logging sẵn sàng |
| Prometheus + Grafana (Phase 15) | Metrics per-service có nền tảng |
| Load test 10k CCU pass (Phase 17) | Baseline performance trước khi tách |
| Contract testing setup (Phase 17) | Pact infrastructure sẵn sàng |
| Security hardening (Phase 16) | JWT, CSRF, input sanitization sẵn sàng |

### Monolith vs Microservices — Khi nào tách?

**SAI:** Tách microservices ngay từ đầu (Microservice Premature).

Martin Fowler gọi đây là **"Monolith First"** strategy: xây monolith tốt trước, TÌM boundary rõ ràng, RỒI MỚI tách. Lý do:

1. **Bounded context chưa rõ ở đầu project** — sau 6-12 tháng dev mới thấy đâu là domain boundary thật
2. **Operational overhead khổng lồ** — mỗi service = riêng deployment, monitoring, logging, networking
3. **Distributed system complexity** — network failure, data consistency, distributed transactions
4. **Staffing** — microservices cần team lớn hơn (mỗi team sở hữu 1-2 services)

**ĐÚNG:** Tách khi monolith **đã chứng minh** business logic đúng, bounded contexts rõ, và cần scale independently.

### Bản đồ services dự kiến (Stage 3 roadmap)

```
┌──────────────────────────────────────────────────────────┐
│                    API Gateway (Nginx/Kong)               │
└──────────┬──────────┬──────────┬──────────┬──────────────┘
           │          │          │          │
    ┌──────▼──────┐  ┌▼────────┐┌▼────────┐┌▼───────────┐
    │ IAM Service │  │ Catalog ││ Trading ││ Marketing  │
    │ (Phase 18)  │  │ Service ││ Service ││ Service    │
    │ ★ FIRST ★   │  │ (19)    ││ (20)    ││ (21)       │
    └──────┬──────┘  └─────────┘└─────────┘└────────────┘
           │
    ┌──────▼──────┐
    │  iam_db     │    Mỗi service có DB riêng
    └─────────────┘    (Database per Service pattern)
```

---

## 18.1: Tại sao tách IAM trước?

### Phân tích coupling giữa các bounded contexts

Hệ thống Flash Sale hiện tại có 5 bounded contexts (5 PostgreSQL schemas):

| Bounded Context | Schema | Models chính | Depends on |
|---|---|---|---|
| **IAM** | `iam` | User, Permission, RolePermission, Session | Không phụ thuộc ai |
| Catalog | `catalog` | Product, SKU, Category, Shop | IAM (shop.ownerId → users.id) |
| Trading | `trading` | Order, OrderItem, Cart, Payment | IAM (order.userId), Catalog (order items) |
| Marketing | `marketing` | Discount, Coupon, FlashSale | IAM (created_by), Catalog (product discounts) |
| Platform | `platform` | AuditLog, File, Notification | IAM (audit.userId, file.userId) |

**Nhận xét quan trọng:** IAM là context **DUY NHẤT** không phụ thuộc vào context nào khác. Tất cả contexts khác đều phụ thuộc vào IAM (thông qua userId, ownerId).

### 5 lý do tách IAM trước

#### 1. Lowest Afferent Coupling (Ca = 0)

```
IAM → KHÔNG phụ thuộc context nào
Catalog → phụ thuộc IAM (Ca = 1)
Trading → phụ thuộc IAM + Catalog (Ca = 2)
Marketing → phụ thuộc IAM + Catalog (Ca = 2)
Platform → phụ thuộc IAM (Ca = 1)
```

IAM có afferent coupling = 0, nghĩa là khi tách IAM, **không cần thay đổi IAM code** — chỉ cần các service khác chuyển từ direct DB query sang gRPC call.

#### 2. Clearest Boundary — Không có business logic mixing

IAM chỉ lo: xác thực (authentication), phân quyền (authorization), quản lý users, quản lý sessions. Không có logic giá cả, tồn kho, đơn hàng — toàn là concerns thuần bảo mật.

So sánh với Trading: Trading service cần gọi Catalog (kiểm tra sản phẩm), Marketing (áp mã giảm giá), IAM (validate user), Platform (ghi audit) — phức tạp hơn NHIỀU khi tách.

#### 3. High Security Value of Isolation

Khi IAM chạy riêng:
- **Attack surface nhỏ hơn** — chỉ expose auth endpoints, không có product/order endpoints
- **Network policy riêng** — chỉ allow gRPC từ internal services, HTTP từ API gateway
- **Compliance dễ hơn** — audit log cho IAM service riêng, GDPR data processing agreement riêng
- **Patching nhanh hơn** — update security dependency mà không cần deploy toàn bộ monolith

#### 4. Independent Scaling

IAM service có traffic pattern khác biệt:
- **Login/Register spikes** vào giờ cao điểm (sáng 8-9h, tối 20-22h)
- **Token validation** gọi liên tục nhưng CPU rất thấp (chỉ verify JWT signature)
- **Không cần scale cùng Trading** trong flash sale (1 triệu request/giây cho đặt hàng ≠ 1000 request/giây cho login)

#### 5. Strangler Fig Proof of Concept

Nếu tách IAM thành công:
- Team có kinh nghiệm với gRPC, Kafka, contract testing
- Pipeline CI/CD cho multi-service đã setup
- Monitoring distributed system đã hoạt động
- **Confidence để tách Catalog, Trading, Marketing** ở Phase 19-21

### Rủi ro khi tách IAM

| Rủi ro | Mitigation |
|---|---|
| Latency tăng (gRPC call thay vì direct function call) | Cache token validation result 60s |
| Single point of failure — IAM down = toàn hệ thống down | IAM replicas ≥ 3, circuit breaker |
| Data consistency — user bị ban nhưng cache chưa invalidate | Event-driven cache invalidation + TTL ngắn |
| Development overhead — 2 repos, 2 deployments | Monorepo hoặc shared CI pipeline |
| Debugging phức tạp hơn — request đi qua 2 services | Distributed tracing (OpenTelemetry) |

---

## 18.2: Strangler Fig Pattern — Chi tiết triển khai

### Strangler Fig là gì?

**Strangler Fig** (Martin Fowler, 2004) là pattern migrate từ monolith sang microservices **DẦN DẦN**, không phải big-bang rewrite.

Tên gọi lấy cảm hứng từ cây Strangler Fig trong tự nhiên: cây ký sinh bao quanh cây chủ, dần dần thay thế hoàn toàn.

```
Phase 1: Monolith xử lý 100% traffic
┌────────────────────────────────────┐
│           MONOLITH                 │
│  Auth + Catalog + Trading + ...    │
└────────────────────────────────────┘

Phase 2: Route /api/auth/* → IAM Service, còn lại vẫn monolith
┌───────────────┐    ┌──────────────────────────┐
│  IAM Service  │◄───┤ API Gateway (route split) │
└───────────────┘    └───────────┬──────────────┘
                                 │ /api/products/*, /api/orders/*
                     ┌───────────▼──────────────┐
                     │   MONOLITH (còn lại)      │
                     └───────────────────────────┘

Phase 3: Dần tách thêm Catalog, Trading...
┌───────────────┐ ┌──────────────┐
│  IAM Service  │ │ Catalog Svc  │
└───────────────┘ └──────────────┘
        ▲                ▲
        └────────┬───────┘
┌────────────────▼───────────────────┐
│        API Gateway                  │
└────────────────┬───────────────────┘
                 │ /api/orders/*
┌────────────────▼───────────────────┐
│    MONOLITH (chỉ còn Trading)      │
└────────────────────────────────────┘

Phase 4: Monolith hoàn toàn biến mất
┌─────────┐ ┌──────────┐ ┌──────────┐ ┌───────────┐
│  IAM    │ │ Catalog  │ │ Trading  │ │ Marketing │
└─────────┘ └──────────┘ └──────────┘ └───────────┘
```

### Ưu điểm so với Big-Bang Rewrite

| Big-Bang Rewrite | Strangler Fig |
|---|---|
| Viết lại toàn bộ → 6-12 tháng, rủi ro cực cao | Tách từng phần → mỗi phần 2-4 tuần, rủi ro thấp |
| Phải maintain 2 hệ thống song song dài hạn | Chỉ maintain overlap ngắn hạn per service |
| Nếu fail → lãng phí hoàn toàn | Nếu 1 service fail → rollback chỉ service đó |
| Team phải hiểu toàn bộ monolith | Team chỉ cần hiểu bounded context đang tách |

### Chi tiết triển khai Strangler Fig cho IAM

#### Step 1: Feature Toggle cho route splitting

```typescript
// File: api-gateway/nginx/conf.d/default.conf
// Sử dụng Nginx làm API Gateway đầu tiên (đơn giản, không cần Kong/Istio ngay)

upstream monolith {
    server monolith:3000;
}

upstream iam_service {
    server iam-service:3001;
}

# Feature flag: set to 1 to route auth traffic to IAM service
map $uri $iam_enabled {
    default 0;
    # Khi deploy IAM service xong, đổi thành 1
    "~^/api/auth"   1;
    "~^/api/users"  1;
}

server {
    listen 80;

    # Auth routes — conditional routing
    location /api/auth/ {
        # If IAM service enabled, route there
        if ($iam_enabled = 1) {
            proxy_pass http://iam_service;
        }
        # Otherwise, fallback to monolith
        proxy_pass http://monolith;
    }

    # User management routes
    location /api/users/ {
        if ($iam_enabled = 1) {
            proxy_pass http://iam_service;
        }
        proxy_pass http://monolith;
    }

    # Everything else → monolith
    location / {
        proxy_pass http://monolith;
    }
}
```

**Lưu ý:** Trong production thực tế, nên dùng **Kong** hoặc **Istio** thay vì Nginx if/else — nhưng ban đầu Nginx đủ dùng và team đã quen thuộc.

#### Step 2: Shadow Traffic (Canary)

Trước khi route 100% traffic sang IAM service, chạy **shadow mode**: gửi request đến CẢ HAI service, nhưng chỉ trả response từ monolith. So sánh response để phát hiện khác biệt.

```typescript
// File: api-gateway/src/middleware/shadow-traffic.middleware.ts

import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';

@Injectable()
export class ShadowTrafficMiddleware implements NestMiddleware {
  private readonly logger = new Logger('ShadowTraffic');

  constructor(private readonly httpService: HttpService) {}

  async use(req: Request, res: Response, next: NextFunction) {
    // Always forward to monolith (primary)
    next();

    // Fire-and-forget to IAM service (shadow)
    // Do NOT await — don't slow down the primary response
    this.httpService
      .request({
        method: req.method,
        url: `http://iam-service:3001${req.originalUrl}`,
        headers: { ...req.headers, 'x-shadow-request': 'true' },
        data: req.body,
        timeout: 5000,
      })
      .toPromise()
      .then((shadowRes) => {
        // Compare response status and body shape
        if (shadowRes.status !== res.statusCode) {
          this.logger.warn(
            `Shadow mismatch: monolith=${res.statusCode}, iam=${shadowRes.status}, path=${req.originalUrl}`,
          );
        }
      })
      .catch((err) => {
        this.logger.error(`Shadow request failed: ${err.message}`);
      });
  }
}
```

#### Step 3: Gradual Traffic Shifting

```
Ngày 1-3:   Shadow mode (0% real traffic, 100% shadow)
Ngày 4-5:   Canary 5% traffic → IAM service
Ngày 6-7:   Canary 25% traffic
Ngày 8-10:  Canary 50% traffic
Ngày 11-12: Canary 90% traffic
Ngày 13:    100% traffic → IAM service
Ngày 14:    Remove monolith auth code (hoặc giữ làm fallback 1 tuần nữa)
```

Monitoring trong mỗi giai đoạn:
- Error rate phải ≤ monolith error rate + 0.1%
- P95 latency phải ≤ monolith P95 + 50ms
- Nếu vượt ngưỡng → tự động rollback về monolith (circuit breaker)

---

## 18.3: Service Setup — Project mới cho IAM

### Cấu trúc thư mục

Có 2 lựa chọn: **monorepo** hoặc **polyrepo**.

| | Monorepo | Polyrepo |
|---|---|---|
| Ưu điểm | Shared code dễ, CI/CD đơn giản hơn, atomic changes | Isolation hoàn toàn, independent deployment |
| Nhược điểm | CI build chậm khi repo lớn, coupling ngầm qua shared code | Phải publish shared packages, version management |
| Phù hợp khi | Team nhỏ (<10 devs), 2-5 services | Team lớn (>20 devs), >10 services |

**Quyết định:** Dùng **monorepo** với Turborepo/Nx vì team nhỏ và chỉ có 2-5 services ban đầu.

```
flash-sale/                           ← monorepo root
├── packages/
│   ├── shared-types/                 ← TypeScript types dùng chung
│   │   ├── src/
│   │   │   ├── events/               ← Event schemas (Kafka)
│   │   │   │   ├── iam.events.ts
│   │   │   │   ├── order.events.ts
│   │   │   │   └── index.ts
│   │   │   ├── grpc/                 ← gRPC generated types
│   │   │   │   ├── iam.ts
│   │   │   │   └── index.ts
│   │   │   ├── constants/            ← Shared constants
│   │   │   │   ├── roles.ts
│   │   │   │   └── status-codes.ts
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── shared-middleware/            ← Reusable NestJS middleware
│       ├── src/
│       │   ├── audit/                ← AuditService (fire-and-forget)
│       │   ├── logging/              ← Structured logging interceptor
│       │   ├── health/               ← Health check module
│       │   └── index.ts
│       ├── package.json
│       └── tsconfig.json
│
├── services/
│   ├── iam-service/                  ← ★ NEW — IAM microservice
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── auth/             ← Login, Register, Refresh, Logout
│   │   │   │   │   ├── auth.controller.ts
│   │   │   │   │   ├── auth.service.ts
│   │   │   │   │   ├── auth.module.ts
│   │   │   │   │   ├── dto/
│   │   │   │   │   │   ├── login.dto.ts
│   │   │   │   │   │   ├── register.dto.ts
│   │   │   │   │   │   └── refresh-token.dto.ts
│   │   │   │   │   └── strategies/
│   │   │   │   │       └── local.strategy.ts
│   │   │   │   │
│   │   │   │   ├── users/            ← CRUD users
│   │   │   │   │   ├── users.controller.ts
│   │   │   │   │   ├── users.service.ts
│   │   │   │   │   ├── users.repository.ts
│   │   │   │   │   ├── users.module.ts
│   │   │   │   │   └── dto/
│   │   │   │   │       ├── create-user.dto.ts
│   │   │   │   │       └── update-user.dto.ts
│   │   │   │   │
│   │   │   │   ├── permissions/      ← RBAC management
│   │   │   │   │   ├── permissions.controller.ts
│   │   │   │   │   ├── permissions.service.ts
│   │   │   │   │   ├── permissions.repository.ts
│   │   │   │   │   └── permissions.module.ts
│   │   │   │   │
│   │   │   │   └── sessions/         ← Session management
│   │   │   │       ├── sessions.service.ts
│   │   │   │       ├── sessions.repository.ts
│   │   │   │       └── sessions.module.ts
│   │   │   │
│   │   │   ├── grpc/                 ← gRPC controllers (internal API)
│   │   │   │   ├── iam-grpc.controller.ts
│   │   │   │   └── iam-grpc.module.ts
│   │   │   │
│   │   │   ├── jwt/                  ← RS256 signing & JWKS
│   │   │   │   ├── jwt.service.ts
│   │   │   │   ├── jwt.module.ts
│   │   │   │   └── jwks.controller.ts
│   │   │   │
│   │   │   ├── kafka/                ← Kafka producer (events)
│   │   │   │   ├── kafka-producer.service.ts
│   │   │   │   └── kafka.module.ts
│   │   │   │
│   │   │   ├── config/               ← Configuration
│   │   │   │   ├── app.config.ts
│   │   │   │   ├── database.config.ts
│   │   │   │   ├── grpc.config.ts
│   │   │   │   └── kafka.config.ts
│   │   │   │
│   │   │   ├── main.ts               ← Bootstrap HTTP + gRPC + Kafka
│   │   │   └── app.module.ts
│   │   │
│   │   ├── proto/
│   │   │   └── iam.proto             ← Protobuf definitions
│   │   │
│   │   ├── prisma/
│   │   │   ├── schema.prisma         ← Only IAM tables
│   │   │   └── migrations/
│   │   │
│   │   ├── keys/                     ← RS256 keys (gitignored!)
│   │   │   ├── private.pem
│   │   │   └── public.pem
│   │   │
│   │   ├── test/
│   │   │   ├── unit/
│   │   │   ├── integration/
│   │   │   └── pact/                 ← Provider verification tests
│   │   │
│   │   ├── Dockerfile
│   │   ├── docker-compose.yml
│   │   ├── .env.example
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── nest-cli.json
│   │
│   └── main-service/                 ← Monolith (renamed from backend/)
│       ├── src/
│       │   ├── clients/              ← ★ NEW — gRPC clients
│       │   │   ├── iam.client.ts
│       │   │   └── iam-client.module.ts
│       │   │
│       │   ├── guards/               ← ★ MODIFIED — Use public key verify
│       │   │   └── jwt-auth.guard.ts
│       │   │
│       │   └── ... (existing modules)
│       │
│       ├── test/
│       │   └── pact/                 ← Consumer contract tests
│       │       └── iam-consumer.pact.spec.ts
│       │
│       └── ...
│
├── docker-compose.yml                ← Root compose (all services)
├── turbo.json                        ← Turborepo config
├── package.json                      ← Root package.json
└── .gitignore
```

### Khởi tạo IAM Service

#### package.json cho iam-service

```json
{
  "name": "@flash-sale/iam-service",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "build": "nest build",
    "start": "nest start",
    "start:dev": "nest start --watch",
    "start:prod": "node dist/main",
    "lint": "eslint \"{src,test}/**/*.ts\"",
    "test": "jest",
    "test:integration": "jest --config jest.integration.config.ts",
    "test:pact": "jest --config jest.pact.config.ts",
    "prisma:generate": "prisma generate",
    "prisma:migrate": "prisma migrate dev",
    "proto:generate": "protoc --ts_out=./src/generated --proto_path=./proto ./proto/iam.proto"
  },
  "dependencies": {
    "@nestjs/common": "^10.0.0",
    "@nestjs/core": "^10.0.0",
    "@nestjs/microservices": "^10.0.0",
    "@nestjs/config": "^3.0.0",
    "@nestjs/platform-express": "^10.0.0",
    "@grpc/grpc-js": "^1.9.0",
    "@grpc/proto-loader": "^0.7.0",
    "kafkajs": "^2.2.4",
    "@prisma/client": "^5.0.0",
    "jsonwebtoken": "^9.0.0",
    "bcrypt": "^5.1.0",
    "class-validator": "^0.14.0",
    "class-transformer": "^0.5.1",
    "node-forge": "^1.3.1",
    "uuid": "^9.0.0"
  },
  "devDependencies": {
    "@nestjs/cli": "^10.0.0",
    "@nestjs/testing": "^10.0.0",
    "@pact-foundation/pact": "^12.0.0",
    "prisma": "^5.0.0",
    "jest": "^29.0.0",
    "ts-jest": "^29.0.0",
    "typescript": "^5.0.0"
  }
}
```

#### Prisma Schema cho IAM Service

**File:** `services/iam-service/prisma/schema.prisma`

Chỉ chứa models liên quan đến IAM — copy từ monolith và loại bỏ mọi relation đến models thuộc context khác.

```prisma
generator client {
  provider     = "prisma-client"
  output       = "../src/generated/prisma"
  moduleFormat = "cjs"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
  schemas  = ["iam"]
}

enum Role {
  ADMIN
  SELLER
  USER

  @@schema("iam")
}

model User {
  id        String   @id @default(uuid())
  email     String   @unique
  password  String
  name      String?
  phone     String?
  avatar    String?
  role      Role     @default(USER)
  status    Int      @default(1) // 1: active, 0: inactive, -1: banned
  deleted   Int      @default(0) // 0: not deleted, 1: soft-deleted
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  sessions       Session[]
  rolePermissions UserRolePermission[]

  @@map("users")
  @@schema("iam")
}

model Permission {
  id          String           @id @default(uuid())
  key         String           @unique // 'product:create', 'order:read'
  description String?
  createdAt   DateTime         @default(now()) @map("created_at")

  rolePermissions RolePermission[]

  @@map("permissions")
  @@schema("iam")
}

model RolePermission {
  id           String     @id @default(uuid())
  role         Role
  permissionId String     @map("permission_id")
  createdAt    DateTime   @default(now()) @map("created_at")

  permission   Permission @relation(fields: [permissionId], references: [id], onDelete: Cascade)

  @@unique([role, permissionId])
  @@index([permissionId])
  @@map("role_permissions")
  @@schema("iam")
}

model Session {
  id           String   @id @default(uuid())
  userId       String   @map("user_id")
  refreshToken String   @unique @map("refresh_token")
  userAgent    String?  @map("user_agent")
  ipAddress    String?  @map("ip_address")
  expiresAt    DateTime @map("expires_at")
  createdAt    DateTime @default(now()) @map("created_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([expiresAt])
  @@map("sessions")
  @@schema("iam")
}
```

**Lưu ý quan trọng:** Model `UserRolePermission` trong schema trên là placeholder — nếu monolith hiện tại KHÔNG có bảng này, bỏ qua. Mục đích là minh hoạ rằng IAM schema chỉ chứa user/permission/session data.

#### Bootstrap — main.ts

**File:** `services/iam-service/src/main.ts`

IAM service phải listen trên **3 kênh** đồng thời:

1. **HTTP** (port 3001) — cho API Gateway route traffic từ browser/mobile
2. **gRPC** (port 50051) — cho internal service-to-service communication
3. **Kafka consumer** — nhận commands/events từ services khác (nếu cần)

```typescript
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { ValidationPipe, Logger } from '@nestjs/common';
import { join } from 'path';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('IAMService');

  // 1. Create HTTP application
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.setGlobalPrefix('api');

  // 2. Connect gRPC microservice
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.GRPC,
    options: {
      package: 'iam',
      protoPath: join(__dirname, '../proto/iam.proto'),
      url: '0.0.0.0:50051',
      maxReceiveMessageLength: 10 * 1024 * 1024, // 10MB
      maxSendMessageLength: 10 * 1024 * 1024,
    },
  });

  // 3. Connect Kafka microservice
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      client: {
        clientId: 'iam-service',
        brokers: [process.env.KAFKA_BROKER || 'kafka:9092'],
      },
      consumer: {
        groupId: 'iam-consumer-group',
      },
    },
  });

  // Start all transports
  await app.startAllMicroservices();
  await app.listen(process.env.HTTP_PORT || 3001);

  logger.log(`IAM Service HTTP listening on port ${process.env.HTTP_PORT || 3001}`);
  logger.log(`IAM Service gRPC listening on port 50051`);
  logger.log(`IAM Service Kafka consumer connected`);
}

bootstrap();
```

#### AppModule

**File:** `services/iam-service/src/app.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { IamGrpcModule } from './grpc/iam-grpc.module';
import { JwtModule } from './jwt/jwt.module';
import { KafkaModule } from './kafka/kafka.module';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    PrismaModule,
    JwtModule,
    KafkaModule,
    AuthModule,
    UsersModule,
    PermissionsModule,
    SessionsModule,
    IamGrpcModule,
    HealthModule,
  ],
})
export class AppModule {}
```

---

## 18.4: JWT RS256 — Asymmetric Signing

### Tại sao chuyển từ HS256 sang RS256?

Phase 2 (Auth) đã triển khai JWT với **HS256** (HMAC-SHA256). Đây là thuật toán **symmetric** — dùng **cùng một secret** để cả sign và verify.

| | HS256 (Symmetric) | RS256 (Asymmetric) |
|---|---|---|
| **Keys** | 1 shared secret | Private key (sign) + Public key (verify) |
| **Monolith** | OK — chỉ 1 service biết secret | Overkill |
| **Microservices** | NGUY HIỂM — mọi service cần secret → 1 service bị hack = toàn bộ bị compromised | AN TOÀN — service khác chỉ cần public key, không thể forge token |
| **Key distribution** | Secret phải share qua env var → nhiều nơi lưu | Public key có thể distribute tự do, publish qua JWKS endpoint |
| **Performance** | Nhanh hơn ~10x | Chậm hơn cho sign, nhưng verify nhanh gần bằng |
| **Rotation** | Phải đổi secret ở TẤT CẢ services cùng lúc | Thêm public key mới, các service tự fetch từ JWKS |

**Kết luận:** HS256 phù hợp monolith. RS256 là **BẮT BUỘC** khi tách microservices vì principle of least privilege — service không cần sign token thì không nên có khả năng sign token.

### Generate RS256 Key Pair

```bash
# Tạo thư mục keys (gitignored!)
mkdir -p services/iam-service/keys

# Generate private key (2048 bits — đủ mạnh, không quá chậm)
openssl genrsa -out services/iam-service/keys/private.pem 2048

# Extract public key từ private key
openssl rsa -in services/iam-service/keys/private.pem -pubout \
  -out services/iam-service/keys/public.pem

# Verify key pair
openssl rsa -in services/iam-service/keys/private.pem -check
# RSA key ok
```

**QUAN TRỌNG:** Thêm vào `.gitignore`:
```gitignore
# RS256 keys — NEVER commit private key
services/iam-service/keys/private.pem
# Public key CÓ THỂ commit (nó công khai), nhưng tốt hơn dùng JWKS endpoint
services/iam-service/keys/*.pem
```

Trong production, private key lưu trong **AWS Secrets Manager**, **HashiCorp Vault**, hoặc **Kubernetes Secret** — KHÔNG BAO GIỜ lưu trong file trên server.

### JwtService — IAM Service (Signing)

**File:** `services/iam-service/src/jwt/jwt.service.ts`

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

export interface JwtPayload {
  sub: string;       // userId
  email: string;
  role: string;
  permissions: string[];
  iat?: number;
  exp?: number;
  iss?: string;
  kid?: string;      // Key ID for rotation
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;  // seconds
}

@Injectable()
export class JwtSigningService implements OnModuleInit {
  private readonly logger = new Logger(JwtSigningService.name);
  private privateKey: Buffer;
  private publicKey: Buffer;
  private currentKid: string;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    const privateKeyPath = this.configService.get<string>(
      'JWT_PRIVATE_KEY_PATH',
      path.join(process.cwd(), 'keys/private.pem'),
    );
    const publicKeyPath = this.configService.get<string>(
      'JWT_PUBLIC_KEY_PATH',
      path.join(process.cwd(), 'keys/public.pem'),
    );

    this.privateKey = fs.readFileSync(privateKeyPath);
    this.publicKey = fs.readFileSync(publicKeyPath);

    // Generate key ID from public key fingerprint
    this.currentKid = this.generateKid(this.publicKey);

    this.logger.log(`JWT keys loaded. Current kid: ${this.currentKid}`);
  }

  /**
   * Sign access token with RS256. Only IAM service calls this.
   */
  signAccessToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'iss' | 'kid'>): string {
    return jwt.sign(payload, this.privateKey, {
      algorithm: 'RS256',
      expiresIn: this.configService.get<string>('JWT_ACCESS_EXPIRES', '15m'),
      issuer: 'iam-service',
      keyid: this.currentKid,
    });
  }

  /**
   * Sign refresh token — longer lived, stored in sessions table.
   */
  signRefreshToken(userId: string): string {
    return jwt.sign(
      { sub: userId, type: 'refresh' },
      this.privateKey,
      {
        algorithm: 'RS256',
        expiresIn: this.configService.get<string>('JWT_REFRESH_EXPIRES', '7d'),
        issuer: 'iam-service',
        keyid: this.currentKid,
      },
    );
  }

  /**
   * Verify token — used internally by IAM service for gRPC ValidateToken.
   */
  verifyToken(token: string): JwtPayload {
    return jwt.verify(token, this.publicKey, {
      algorithms: ['RS256'],
      issuer: 'iam-service',
    }) as JwtPayload;
  }

  /**
   * Create access + refresh token pair.
   */
  createTokenPair(payload: Omit<JwtPayload, 'iat' | 'exp' | 'iss' | 'kid'>): TokenPair {
    const accessToken = this.signAccessToken(payload);
    const refreshToken = this.signRefreshToken(payload.sub);
    const expiresIn = this.parseExpiry(
      this.configService.get<string>('JWT_ACCESS_EXPIRES', '15m'),
    );

    return { accessToken, refreshToken, expiresIn };
  }

  /**
   * Get public key for JWKS endpoint.
   */
  getPublicKeyPem(): string {
    return this.publicKey.toString('utf-8');
  }

  /**
   * Get current key ID.
   */
  getCurrentKid(): string {
    return this.currentKid;
  }

  /**
   * Generate key ID from public key SHA-256 fingerprint.
   */
  private generateKid(publicKey: Buffer): string {
    return crypto
      .createHash('sha256')
      .update(publicKey)
      .digest('hex')
      .substring(0, 16);
  }

  /**
   * Parse expiry string (e.g., '15m', '7d') to seconds.
   */
  private parseExpiry(expiry: string): number {
    const match = expiry.match(/^(\d+)([smhd])$/);
    if (!match) return 900; // default 15 minutes

    const value = parseInt(match[1], 10);
    const unit = match[2];

    switch (unit) {
      case 's': return value;
      case 'm': return value * 60;
      case 'h': return value * 3600;
      case 'd': return value * 86400;
      default: return 900;
    }
  }
}
```

### JWKS Endpoint — Key Distribution

**File:** `services/iam-service/src/jwt/jwks.controller.ts`

JWKS (JSON Web Key Set) là chuẩn RFC 7517 để publish public keys. Mọi service muốn verify JWT chỉ cần fetch endpoint này.

```typescript
import { Controller, Get } from '@nestjs/common';
import { JwtSigningService } from './jwt.service';
import * as crypto from 'crypto';

interface JwksResponse {
  keys: JsonWebKey[];
}

interface JsonWebKey {
  kty: string;   // Key Type — "RSA"
  use: string;   // Usage — "sig" (signing)
  kid: string;   // Key ID
  alg: string;   // Algorithm — "RS256"
  n: string;     // RSA modulus (Base64url)
  e: string;     // RSA exponent (Base64url)
}

@Controller('.well-known')
export class JwksController {
  constructor(private readonly jwtService: JwtSigningService) {}

  /**
   * GET /iam/.well-known/jwks.json
   * Returns public keys in JWKS format.
   * Any service can fetch this to verify JWT tokens.
   * Cache-Control: public key changes rarely, cache aggressively.
   */
  @Get('jwks.json')
  getJwks(): JwksResponse {
    const publicKeyPem = this.jwtService.getPublicKeyPem();
    const publicKeyObj = crypto.createPublicKey(publicKeyPem);
    const jwk = publicKeyObj.export({ format: 'jwk' });

    return {
      keys: [
        {
          kty: 'RSA',
          use: 'sig',
          kid: this.jwtService.getCurrentKid(),
          alg: 'RS256',
          n: jwk.n as string,
          e: jwk.e as string,
        },
      ],
    };
  }
}
```

### Key Rotation Strategy

Key rotation là quy trình thay đổi key pair định kỳ (mỗi 90 ngày) hoặc khi có sự cố bảo mật.

**Quy trình rotation:**

```
Ngày 0 (hiện tại):
  - Key A (kid=abc123) → đang sign + verify
  - JWKS trả về: [Key A]

Ngày 90 (rotation):
  - Generate Key B (kid=def456)
  - Key B → dùng để sign tokens MỚI
  - Key A → vẫn dùng để verify tokens CŨ (chưa hết hạn)
  - JWKS trả về: [Key B, Key A]    ← CẢ HAI keys

Ngày 90 + 15m (sau khi tất cả access tokens cũ hết hạn):
  - Key A → loại bỏ khỏi JWKS
  - JWKS trả về: [Key B]
```

**Tại sao cần giữ cả 2 keys trong overlap period?**

Access token có TTL 15 phút. Nếu xoá Key A ngay lập tức, tất cả users đang giữ token signed bằng Key A sẽ bị logout đồng loạt → UX rất tệ.

```typescript
// File: services/iam-service/src/jwt/key-rotation.service.ts

import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as crypto from 'crypto';
import * as fs from 'fs';

interface KeyEntry {
  kid: string;
  privateKey: Buffer;
  publicKey: Buffer;
  createdAt: Date;
  isActive: boolean; // true = used for signing new tokens
}

@Injectable()
export class KeyRotationService {
  private readonly logger = new Logger(KeyRotationService.name);
  private keys: KeyEntry[] = [];

  /**
   * Load all keys from storage on startup.
   * In production, fetch from Vault/Secrets Manager.
   */
  async loadKeys(): Promise<void> {
    // Load current active key
    // In production: await vault.readSecret('iam/jwt-keys')
    this.logger.log(`Loaded ${this.keys.length} keys`);
  }

  /**
   * Rotate keys: generate new key pair, mark old as inactive.
   * Run manually or via cron every 90 days.
   */
  async rotateKeys(): Promise<void> {
    // 1. Generate new key pair
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const newKid = crypto
      .createHash('sha256')
      .update(publicKey)
      .digest('hex')
      .substring(0, 16);

    // 2. Mark old key as inactive (but keep for verification)
    for (const key of this.keys) {
      key.isActive = false;
    }

    // 3. Add new key as active
    this.keys.push({
      kid: newKid,
      privateKey: Buffer.from(privateKey),
      publicKey: Buffer.from(publicKey),
      createdAt: new Date(),
      isActive: true,
    });

    // 4. Remove keys older than 1 day (all old tokens expired)
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    this.keys = this.keys.filter(
      (k) => k.isActive || k.createdAt > oneDayAgo,
    );

    this.logger.log(`Key rotated. New kid: ${newKid}. Total keys: ${this.keys.length}`);

    // 5. Store new key in Vault/Secrets Manager
    // await vault.writeSecret('iam/jwt-keys', this.keys);
  }

  /**
   * Get active key for signing.
   */
  getSigningKey(): KeyEntry {
    const active = this.keys.find((k) => k.isActive);
    if (!active) throw new Error('No active signing key');
    return active;
  }

  /**
   * Get all public keys for JWKS endpoint.
   */
  getAllPublicKeys(): Array<{ kid: string; publicKey: Buffer }> {
    return this.keys.map((k) => ({
      kid: k.kid,
      publicKey: k.publicKey,
    }));
  }
}
```

### JwtAuthGuard — Main Service (Verification only)

**File:** `services/main-service/src/guards/jwt-auth.guard.ts`

Main service CHỈ verify JWT — KHÔNG sign. Chỉ cần public key.

```typescript
import { Injectable, CanActivate, ExecutionContext, UnauthorizedException, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import * as jwt from 'jsonwebtoken';
import { firstValueFrom } from 'rxjs';

interface CachedJwks {
  keys: Array<{ kid: string; publicKeyPem: string }>;
  fetchedAt: number;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);
  private jwksCache: CachedJwks | null = null;
  private readonly JWKS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  private readonly JWKS_URL: string;

  constructor(private readonly httpService: HttpService) {
    this.JWKS_URL = process.env.IAM_JWKS_URL || 'http://iam-service:3001/iam/.well-known/jwks.json';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header');
    }

    const token = authHeader.split(' ')[1];

    try {
      // 1. Decode header to get kid (key ID)
      const decoded = jwt.decode(token, { complete: true });
      if (!decoded || !decoded.header.kid) {
        throw new UnauthorizedException('Token missing key ID');
      }

      // 2. Fetch public key from JWKS endpoint (cached)
      const publicKey = await this.getPublicKey(decoded.header.kid);
      if (!publicKey) {
        // Key not found — might be rotated. Force refresh JWKS cache.
        this.jwksCache = null;
        const retryKey = await this.getPublicKey(decoded.header.kid);
        if (!retryKey) {
          throw new UnauthorizedException('Unknown signing key');
        }
      }

      // 3. Verify token with public key
      const payload = jwt.verify(token, publicKey, {
        algorithms: ['RS256'],
        issuer: 'iam-service',
      });

      // 4. Attach user info to request
      request.user = payload;
      return true;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new UnauthorizedException('Token expired');
      }
      if (error instanceof jwt.JsonWebTokenError) {
        throw new UnauthorizedException('Invalid token');
      }
      throw error;
    }
  }

  /**
   * Fetch public key from JWKS endpoint with caching.
   */
  private async getPublicKey(kid: string): Promise<string | null> {
    // Check cache
    if (this.jwksCache && Date.now() - this.jwksCache.fetchedAt < this.JWKS_CACHE_TTL) {
      const key = this.jwksCache.keys.find((k) => k.kid === kid);
      return key?.publicKeyPem || null;
    }

    // Fetch from IAM service
    try {
      const response = await firstValueFrom(
        this.httpService.get(this.JWKS_URL, { timeout: 3000 }),
      );

      const jwks = response.data;
      this.jwksCache = {
        keys: jwks.keys.map((k: any) => ({
          kid: k.kid,
          publicKeyPem: this.jwkToPem(k),
        })),
        fetchedAt: Date.now(),
      };

      const key = this.jwksCache.keys.find((k) => k.kid === kid);
      return key?.publicKeyPem || null;
    } catch (error) {
      this.logger.error(`Failed to fetch JWKS: ${error.message}`);
      // If cache exists but stale, use it as fallback
      if (this.jwksCache) {
        this.logger.warn('Using stale JWKS cache as fallback');
        const key = this.jwksCache.keys.find((k) => k.kid === kid);
        return key?.publicKeyPem || null;
      }
      throw new UnauthorizedException('Cannot verify token — JWKS unavailable');
    }
  }

  /**
   * Convert JWK (JSON Web Key) to PEM format.
   */
  private jwkToPem(jwk: any): string {
    const keyObject = require('crypto').createPublicKey({ key: jwk, format: 'jwk' });
    return keyObject.export({ type: 'spki', format: 'pem' }).toString();
  }
}
```

---

## 18.5: gRPC Interface — Giao tiếp giữa các service

### Tại sao gRPC thay vì REST cho internal communication?

| Tiêu chí | REST (HTTP/JSON) | gRPC (HTTP/2 + Protobuf) |
|---|---|---|
| **Serialization** | JSON (text) — ~4x lớn hơn | Protobuf (binary) — compact |
| **Performance** | Parse JSON chậm | Protobuf decode nhanh ~10x |
| **Type safety** | Không có (trừ khi dùng OpenAPI codegen) | Code generated từ `.proto` — type-safe compile time |
| **Streaming** | Không hỗ trợ native | Hỗ trợ 4 loại: unary, server stream, client stream, bidirectional |
| **Connection** | HTTP/1.1 — mở/đóng connection mỗi request | HTTP/2 — multiplexed, persistent connection |
| **Browser support** | Native | Cần gRPC-Web proxy |
| **Debugging** | Dễ (curl, Postman) | Khó hơn (cần grpcurl, BloomRPC) |

**Kết luận:**
- **External API** (browser → server): dùng REST — browser không hỗ trợ gRPC native
- **Internal API** (service ↔ service): dùng gRPC — performance, type safety, streaming

### Protobuf Definition

**File:** `services/iam-service/proto/iam.proto`

```proto
syntax = "proto3";

package iam;

// Service definition — all RPCs that IAM service exposes to other services
service IamService {
  // Validate a JWT token and return user info + permissions
  rpc ValidateToken(ValidateTokenRequest) returns (ValidateTokenResponse);

  // Check if a user has a specific permission
  rpc CheckPermission(CheckPermissionRequest) returns (CheckPermissionResponse);

  // Check if a user owns a specific resource (IDOR prevention)
  rpc CheckOwnership(CheckOwnershipRequest) returns (CheckOwnershipResponse);

  // Get a single user by ID
  rpc GetUser(GetUserRequest) returns (UserResponse);

  // Batch get users by IDs (for denormalized display: order → user name)
  rpc GetUsersByIds(GetUsersByIdsRequest) returns (GetUsersResponse);

  // Get user's full permission set
  rpc GetUserPermissions(GetUserPermissionsRequest) returns (GetUserPermissionsResponse);

  // Ban/unban a user (admin action via internal call)
  rpc UpdateUserStatus(UpdateUserStatusRequest) returns (UpdateUserStatusResponse);
}

// ==================== Request Messages ====================

message ValidateTokenRequest {
  string token = 1;
}

message CheckPermissionRequest {
  string user_id = 1;
  string permission_key = 2;  // e.g., "product:create"
}

message CheckOwnershipRequest {
  string user_id = 1;
  string resource_type = 2;   // e.g., "shop", "product"
  string resource_id = 3;
}

message GetUserRequest {
  string user_id = 1;
}

message GetUsersByIdsRequest {
  repeated string user_ids = 1;
}

message GetUserPermissionsRequest {
  string user_id = 1;
}

message UpdateUserStatusRequest {
  string user_id = 1;
  int32 status = 2;           // 1: active, 0: inactive, -1: banned
  string reason = 3;
  string admin_id = 4;        // Who initiated the action
}

// ==================== Response Messages ====================

message ValidateTokenResponse {
  bool valid = 1;
  string user_id = 2;
  string email = 3;
  string role = 4;
  repeated string permissions = 5;
  string error_message = 6;   // Only set if valid = false
}

message CheckPermissionResponse {
  bool allowed = 1;
}

message CheckOwnershipResponse {
  bool is_owner = 1;
}

message UserResponse {
  string id = 1;
  string email = 2;
  string name = 3;
  string role = 4;
  int32 status = 5;
  string avatar = 6;
  string created_at = 7;      // ISO 8601 string
}

message GetUsersResponse {
  repeated UserResponse users = 1;
}

message GetUserPermissionsResponse {
  string user_id = 1;
  string role = 2;
  repeated string permissions = 3;
}

message UpdateUserStatusResponse {
  bool success = 1;
  string message = 2;
}
```

### gRPC Server — IAM Service

**File:** `services/iam-service/src/grpc/iam-grpc.controller.ts`

```typescript
import { Controller, Logger } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { JwtSigningService } from '../jwt/jwt.service';
import { UsersService } from '../modules/users/users.service';
import { PermissionsService } from '../modules/permissions/permissions.service';

// Import types from proto-generated code
interface ValidateTokenRequest { token: string }
interface ValidateTokenResponse {
  valid: boolean;
  userId: string;
  email: string;
  role: string;
  permissions: string[];
  errorMessage: string;
}

interface CheckPermissionRequest { userId: string; permissionKey: string }
interface CheckPermissionResponse { allowed: boolean }

interface CheckOwnershipRequest { userId: string; resourceType: string; resourceId: string }
interface CheckOwnershipResponse { isOwner: boolean }

interface GetUserRequest { userId: string }
interface GetUsersByIdsRequest { userIds: string[] }

@Controller()
export class IamGrpcController {
  private readonly logger = new Logger(IamGrpcController.name);

  constructor(
    private readonly jwtService: JwtSigningService,
    private readonly usersService: UsersService,
    private readonly permissionsService: PermissionsService,
  ) {}

  /**
   * Validate JWT token. Called by every other service on every authenticated request.
   * Performance-critical — keep this FAST.
   */
  @GrpcMethod('IamService', 'ValidateToken')
  async validateToken(data: ValidateTokenRequest): Promise<ValidateTokenResponse> {
    try {
      const payload = this.jwtService.verifyToken(data.token);

      // Check if user is still active (not banned/deleted since token was issued)
      const user = await this.usersService.findById(payload.sub);
      if (!user || user.status !== 1 || user.deleted !== 0) {
        return {
          valid: false,
          userId: '',
          email: '',
          role: '',
          permissions: [],
          errorMessage: 'User is inactive or deleted',
        };
      }

      return {
        valid: true,
        userId: payload.sub,
        email: payload.email,
        role: payload.role,
        permissions: payload.permissions || [],
        errorMessage: '',
      };
    } catch (error) {
      return {
        valid: false,
        userId: '',
        email: '',
        role: '',
        permissions: [],
        errorMessage: error.message,
      };
    }
  }

  /**
   * Check if user has a specific permission.
   * Used by other services for fine-grained authorization.
   */
  @GrpcMethod('IamService', 'CheckPermission')
  async checkPermission(data: CheckPermissionRequest): Promise<CheckPermissionResponse> {
    const hasPermission = await this.permissionsService.userHasPermission(
      data.userId,
      data.permissionKey,
    );
    return { allowed: hasPermission };
  }

  /**
   * Check resource ownership. IAM knows user-shop-product ownership chain.
   */
  @GrpcMethod('IamService', 'CheckOwnership')
  async checkOwnership(data: CheckOwnershipRequest): Promise<CheckOwnershipResponse> {
    // IAM only knows about users. For shop/product ownership,
    // this RPC delegates to the appropriate service or checks IAM-owned data.
    // In practice, only "user" ownership is checked here.
    // Shop/product ownership is checked by Catalog service.
    if (data.resourceType === 'user') {
      return { isOwner: data.userId === data.resourceId };
    }

    this.logger.warn(
      `CheckOwnership called for unknown resourceType: ${data.resourceType}`,
    );
    return { isOwner: false };
  }

  /**
   * Get a single user by ID. Used for displaying user info in other services.
   */
  @GrpcMethod('IamService', 'GetUser')
  async getUser(data: GetUserRequest) {
    const user = await this.usersService.findById(data.userId);
    if (!user) {
      // gRPC convention: throw RpcException for not found
      const { RpcException } = require('@nestjs/microservices');
      const { status } = require('@grpc/grpc-js');
      throw new RpcException({
        code: status.NOT_FOUND,
        message: `User ${data.userId} not found`,
      });
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name || '',
      role: user.role,
      status: user.status,
      avatar: user.avatar || '',
      createdAt: user.createdAt.toISOString(),
    };
  }

  /**
   * Batch get users — critical for performance.
   * Instead of N individual GetUser calls, 1 batch call.
   * Used by Trading service to display order → user name.
   */
  @GrpcMethod('IamService', 'GetUsersByIds')
  async getUsersByIds(data: GetUsersByIdsRequest) {
    // Limit batch size to prevent abuse
    const MAX_BATCH_SIZE = 100;
    const userIds = data.userIds.slice(0, MAX_BATCH_SIZE);

    const users = await this.usersService.findByIds(userIds);
    return {
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name || '',
        role: u.role,
        status: u.status,
        avatar: u.avatar || '',
        createdAt: u.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Get full permission set for a user (role-based).
   */
  @GrpcMethod('IamService', 'GetUserPermissions')
  async getUserPermissions(data: { userId: string }) {
    const user = await this.usersService.findById(data.userId);
    if (!user) {
      return { userId: data.userId, role: '', permissions: [] };
    }

    const permissions = await this.permissionsService.getPermissionsByRole(user.role);
    return {
      userId: user.id,
      role: user.role,
      permissions: permissions.map((p) => p.key),
    };
  }
}
```

### gRPC Client — Main Service

**File:** `services/main-service/src/clients/iam.client.ts`

```typescript
import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { Inject } from '@nestjs/common';
import { firstValueFrom, Observable, timeout, retry, catchError } from 'rxjs';

// gRPC service interface (matches proto definition)
interface IamServiceGrpc {
  validateToken(data: { token: string }): Observable<ValidateTokenResponse>;
  checkPermission(data: { userId: string; permissionKey: string }): Observable<{ allowed: boolean }>;
  getUser(data: { userId: string }): Observable<UserResponse>;
  getUsersByIds(data: { userIds: string[] }): Observable<{ users: UserResponse[] }>;
  getUserPermissions(data: { userId: string }): Observable<UserPermissionsResponse>;
}

interface ValidateTokenResponse {
  valid: boolean;
  userId: string;
  email: string;
  role: string;
  permissions: string[];
  errorMessage: string;
}

interface UserResponse {
  id: string;
  email: string;
  name: string;
  role: string;
  status: number;
  avatar: string;
  createdAt: string;
}

interface UserPermissionsResponse {
  userId: string;
  role: string;
  permissions: string[];
}

@Injectable()
export class IamClient implements OnModuleInit {
  private readonly logger = new Logger(IamClient.name);
  private iamService: IamServiceGrpc;

  // In-memory cache for token validation (reduces gRPC calls)
  private tokenCache = new Map<string, { result: ValidateTokenResponse; expiresAt: number }>();
  private readonly TOKEN_CACHE_TTL = 60_000; // 1 minute

  // In-memory cache for user data
  private userCache = new Map<string, { user: UserResponse; expiresAt: number }>();
  private readonly USER_CACHE_TTL = 5 * 60_000; // 5 minutes

  constructor(@Inject('IAM_PACKAGE') private readonly client: ClientGrpc) {}

  onModuleInit() {
    this.iamService = this.client.getService<IamServiceGrpc>('IamService');
    this.logger.log('IAM gRPC client initialized');
  }

  /**
   * Validate token with caching.
   * Cache key = token hash (don't store full token in memory).
   */
  async validateToken(token: string): Promise<ValidateTokenResponse> {
    const cacheKey = this.hashToken(token);
    const cached = this.tokenCache.get(cacheKey);

    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const result = await firstValueFrom(
      this.iamService.validateToken({ token }).pipe(
        timeout(3000), // 3 second timeout
        retry({ count: 2, delay: 500 }), // Retry 2 times with 500ms delay
        catchError((err) => {
          this.logger.error(`ValidateToken gRPC failed: ${err.message}`);
          throw err;
        }),
      ),
    );

    // Cache successful validations
    if (result.valid) {
      this.tokenCache.set(cacheKey, {
        result,
        expiresAt: Date.now() + this.TOKEN_CACHE_TTL,
      });
    }

    return result;
  }

  /**
   * Get user by ID with caching.
   */
  async getUser(userId: string): Promise<UserResponse> {
    const cached = this.userCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.user;
    }

    const user = await firstValueFrom(
      this.iamService.getUser({ userId }).pipe(
        timeout(3000),
        retry({ count: 2, delay: 500 }),
      ),
    );

    this.userCache.set(userId, {
      user,
      expiresAt: Date.now() + this.USER_CACHE_TTL,
    });

    return user;
  }

  /**
   * Batch get users — used for order lists, admin panels, etc.
   */
  async getUsersByIds(userIds: string[]): Promise<UserResponse[]> {
    // Check cache first, only fetch missing
    const cached: UserResponse[] = [];
    const missingIds: string[] = [];

    for (const id of userIds) {
      const entry = this.userCache.get(id);
      if (entry && entry.expiresAt > Date.now()) {
        cached.push(entry.user);
      } else {
        missingIds.push(id);
      }
    }

    if (missingIds.length === 0) {
      return cached;
    }

    // Fetch missing from IAM service
    const response = await firstValueFrom(
      this.iamService.getUsersByIds({ userIds: missingIds }).pipe(
        timeout(5000), // Longer timeout for batch
        retry({ count: 1, delay: 1000 }),
      ),
    );

    // Update cache
    for (const user of response.users) {
      this.userCache.set(user.id, {
        user,
        expiresAt: Date.now() + this.USER_CACHE_TTL,
      });
    }

    return [...cached, ...response.users];
  }

  /**
   * Check permission — usually cached in JWT payload, but for real-time checks.
   */
  async checkPermission(userId: string, permissionKey: string): Promise<boolean> {
    const response = await firstValueFrom(
      this.iamService.checkPermission({ userId, permissionKey }).pipe(
        timeout(2000),
        retry({ count: 2, delay: 300 }),
      ),
    );
    return response.allowed;
  }

  /**
   * Invalidate cached user data — called when receiving iam.user.updated event.
   */
  invalidateUserCache(userId: string): void {
    this.userCache.delete(userId);
  }

  /**
   * Invalidate all token caches — called during key rotation or security incident.
   */
  invalidateAllTokenCaches(): void {
    this.tokenCache.clear();
    this.logger.warn('All token caches invalidated');
  }

  /**
   * Hash token for cache key — don't store raw tokens in memory.
   */
  private hashToken(token: string): string {
    const crypto = require('crypto');
    return crypto.createHash('sha256').update(token).digest('hex').substring(0, 32);
  }
}
```

**File:** `services/main-service/src/clients/iam-client.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { join } from 'path';
import { IamClient } from './iam.client';

@Module({
  imports: [
    ClientsModule.register([
      {
        name: 'IAM_PACKAGE',
        transport: Transport.GRPC,
        options: {
          package: 'iam',
          protoPath: join(__dirname, '../../proto/iam.proto'),
          url: process.env.IAM_GRPC_URL || 'iam-service:50051',
          channelOptions: {
            'grpc.max_receive_message_length': 10 * 1024 * 1024,
            'grpc.keepalive_time_ms': 10000,
            'grpc.keepalive_timeout_ms': 5000,
            'grpc.keepalive_permit_without_calls': 1,
          },
        },
      },
    ]),
  ],
  providers: [IamClient],
  exports: [IamClient],
})
export class IamClientModule {}
```

### gRPC Error Handling & Deadline

Trong distributed system, PHẢI có timeout (deadline) cho mọi gRPC call. Nếu không, một service chậm sẽ block cascade khắp hệ thống.

```typescript
// File: services/main-service/src/interceptors/grpc-deadline.interceptor.ts

import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable, throwError, TimeoutError } from 'rxjs';
import { timeout, catchError } from 'rxjs/operators';

@Injectable()
export class GrpcDeadlineInterceptor implements NestInterceptor {
  private readonly logger = new Logger(GrpcDeadlineInterceptor.name);
  private readonly DEFAULT_TIMEOUT = 5000; // 5 seconds

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      timeout(this.DEFAULT_TIMEOUT),
      catchError((err) => {
        if (err instanceof TimeoutError) {
          this.logger.error(
            `gRPC call timed out after ${this.DEFAULT_TIMEOUT}ms: ${context.getClass().name}.${context.getHandler().name}`,
          );
          return throwError(() => new Error('Service unavailable — timeout'));
        }
        return throwError(() => err);
      }),
    );
  }
}
```

### Circuit Breaker cho gRPC

Khi IAM service down, không nên tiếp tục gửi gRPC request → chỉ làm tình hình tệ hơn. Circuit breaker sẽ "ngắt mạch" tạm thời.

```typescript
// File: services/main-service/src/clients/circuit-breaker.ts

import { Logger } from '@nestjs/common';

enum CircuitState {
  CLOSED = 'CLOSED',     // Normal — requests flow through
  OPEN = 'OPEN',         // Tripped — requests rejected immediately
  HALF_OPEN = 'HALF_OPEN', // Testing — allow 1 request to check if service recovered
}

export class CircuitBreaker {
  private readonly logger = new Logger(CircuitBreaker.name);
  private state: CircuitState = CircuitState.CLOSED;
  private failureCount = 0;
  private lastFailureTime = 0;
  private successCount = 0;

  constructor(
    private readonly serviceName: string,
    private readonly failureThreshold: number = 5,     // Open after 5 failures
    private readonly resetTimeout: number = 30_000,    // Try again after 30s
    private readonly halfOpenMaxAttempts: number = 3,   // Need 3 successes to close
  ) {}

  /**
   * Check if request should be allowed.
   */
  canRequest(): boolean {
    switch (this.state) {
      case CircuitState.CLOSED:
        return true;

      case CircuitState.OPEN:
        // Check if enough time has passed to try again
        if (Date.now() - this.lastFailureTime >= this.resetTimeout) {
          this.state = CircuitState.HALF_OPEN;
          this.successCount = 0;
          this.logger.warn(`${this.serviceName} circuit breaker → HALF_OPEN`);
          return true;
        }
        return false;

      case CircuitState.HALF_OPEN:
        return true;
    }
  }

  /**
   * Record a successful request.
   */
  onSuccess(): void {
    if (this.state === CircuitState.HALF_OPEN) {
      this.successCount++;
      if (this.successCount >= this.halfOpenMaxAttempts) {
        this.state = CircuitState.CLOSED;
        this.failureCount = 0;
        this.logger.log(`${this.serviceName} circuit breaker → CLOSED (recovered)`);
      }
    } else {
      this.failureCount = 0;
    }
  }

  /**
   * Record a failed request.
   */
  onFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.state === CircuitState.HALF_OPEN) {
      this.state = CircuitState.OPEN;
      this.logger.error(`${this.serviceName} circuit breaker → OPEN (still failing)`);
    } else if (this.failureCount >= this.failureThreshold) {
      this.state = CircuitState.OPEN;
      this.logger.error(
        `${this.serviceName} circuit breaker → OPEN (${this.failureCount} failures)`,
      );
    }
  }

  /**
   * Get current state for health check endpoints.
   */
  getState(): CircuitState {
    return this.state;
  }
}
```

---

## 18.6: Event Communication — Kafka

### Tại sao chuyển từ RabbitMQ sang Kafka?

Monolith hiện tại dùng event emitter nội bộ (NestJS EventEmitter) hoặc BullMQ cho job queue. Khi tách microservices, cần một **message broker** thật sự.

| Tiêu chí | RabbitMQ | Kafka |
|---|---|---|
| **Message model** | Queue — message consumed once rồi xoá | Log — message lưu lại, nhiều consumer đọc |
| **Replay** | Không thể (đã xoá) | Có thể replay từ bất kỳ offset nào |
| **Ordering** | Không đảm bảo (trừ khi 1 consumer) | Đảm bảo trong partition |
| **Throughput** | ~10K msg/s | ~1M msg/s |
| **Consumer groups** | Round-robin giữa consumers | Partition-based assignment |
| **Use case tốt nhất** | Task queue, RPC | Event streaming, event sourcing, analytics |
| **Complexity** | Đơn giản hơn | Phức tạp hơn (ZooKeeper/KRaft, partitions, replication) |

**Quyết định:** Dùng **Kafka** vì:
1. **Event replay** — khi thêm service mới, có thể replay tất cả events để build state
2. **Multiple consumers** — 1 event `iam.user.registered` → consumed bởi Email service, Analytics service, Marketing service
3. **Ordering guarantee** — events cùng userId luôn xử lý theo thứ tự (partition by userId)
4. **Future-proof** — event sourcing, CQRS ở scale lớn cần Kafka

### Docker Compose cho Kafka

**File:** `docker-compose.yml` (root)

```yaml
services:
  # ... existing services (postgres, redis, etc.)

  zookeeper:
    image: confluentinc/cp-zookeeper:7.5.0
    environment:
      ZOOKEEPER_CLIENT_PORT: 2181
      ZOOKEEPER_TICK_TIME: 2000
    ports:
      - "2181:2181"
    volumes:
      - zookeeper-data:/var/lib/zookeeper/data

  kafka:
    image: confluentinc/cp-kafka:7.5.0
    depends_on:
      - zookeeper
    ports:
      - "9092:9092"
      - "29092:29092"
    environment:
      KAFKA_BROKER_ID: 1
      KAFKA_ZOOKEEPER_CONNECT: zookeeper:2181
      KAFKA_ADVERTISED_LISTENERS: PLAINTEXT://kafka:9092,HOST://localhost:29092
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: PLAINTEXT:PLAINTEXT,HOST:PLAINTEXT
      KAFKA_INTER_BROKER_LISTENER_NAME: PLAINTEXT
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: "false" # Explicitly create topics
      KAFKA_LOG_RETENTION_HOURS: 168 # 7 days retention
      KAFKA_LOG_SEGMENT_BYTES: 1073741824 # 1GB segments
    volumes:
      - kafka-data:/var/lib/kafka/data

  kafka-ui:
    image: provectuslabs/kafka-ui:latest
    depends_on:
      - kafka
    ports:
      - "8080:8080"
    environment:
      KAFKA_CLUSTERS_0_NAME: flash-sale
      KAFKA_CLUSTERS_0_BOOTSTRAPSERVERS: kafka:9092

  # Topic initialization
  kafka-init:
    image: confluentinc/cp-kafka:7.5.0
    depends_on:
      - kafka
    entrypoint: /bin/sh -c
    command: |
      "
      echo 'Waiting for Kafka...' &&
      cub kafka-ready -b kafka:9092 1 30 &&
      echo 'Creating topics...' &&

      kafka-topics --create --if-not-exists --bootstrap-server kafka:9092 \
        --topic iam-events --partitions 6 --replication-factor 1 \
        --config retention.ms=604800000 &&

      kafka-topics --create --if-not-exists --bootstrap-server kafka:9092 \
        --topic order-events --partitions 12 --replication-factor 1 \
        --config retention.ms=604800000 &&

      kafka-topics --create --if-not-exists --bootstrap-server kafka:9092 \
        --topic payment-events --partitions 6 --replication-factor 1 \
        --config retention.ms=604800000 &&

      kafka-topics --create --if-not-exists --bootstrap-server kafka:9092 \
        --topic notification-events --partitions 3 --replication-factor 1 \
        --config retention.ms=86400000 &&

      echo 'Topics created successfully'
      "

volumes:
  zookeeper-data:
  kafka-data:
```

**Giải thích partition strategy:**
- `iam-events`: 6 partitions — traffic thấp, key = userId
- `order-events`: 12 partitions — traffic cao nhất trong flash sale, key = orderId
- `payment-events`: 6 partitions — traffic trung bình, key = paymentId
- `notification-events`: 3 partitions — fire-and-forget, ordering ít quan trọng

### Kafka Producer — IAM Service

**File:** `services/iam-service/src/kafka/kafka-producer.service.ts`

```typescript
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Kafka, Producer, Partitioners } from 'kafkajs';

export interface IamEvent {
  eventType: string;
  payload: Record<string, any>;
  metadata: {
    eventId: string;     // Unique event ID for idempotency
    timestamp: string;   // ISO 8601
    source: string;      // 'iam-service'
    correlationId?: string;
  };
}

@Injectable()
export class KafkaProducerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaProducerService.name);
  private producer: Producer;

  private readonly kafka = new Kafka({
    clientId: 'iam-service-producer',
    brokers: [process.env.KAFKA_BROKER || 'kafka:9092'],
    retry: {
      initialRetryTime: 100,
      retries: 5,
    },
  });

  async onModuleInit() {
    this.producer = this.kafka.producer({
      createPartitioner: Partitioners.DefaultPartitioner,
      idempotent: true, // Exactly-once semantics for producer
    });
    await this.producer.connect();
    this.logger.log('Kafka producer connected');
  }

  async onModuleDestroy() {
    await this.producer.disconnect();
    this.logger.log('Kafka producer disconnected');
  }

  /**
   * Publish IAM event to Kafka.
   * Key = userId → all events for same user go to same partition → ordering guarantee.
   */
  async publishEvent(event: IamEvent, partitionKey: string): Promise<void> {
    try {
      await this.producer.send({
        topic: 'iam-events',
        messages: [
          {
            key: partitionKey,
            value: JSON.stringify(event),
            headers: {
              eventType: event.eventType,
              source: event.metadata.source,
              correlationId: event.metadata.correlationId || '',
            },
          },
        ],
      });

      this.logger.debug(
        `Published ${event.eventType} for key=${partitionKey}, eventId=${event.metadata.eventId}`,
      );
    } catch (error) {
      this.logger.error(`Failed to publish event: ${error.message}`, error.stack);
      // Don't throw — event publishing should not block the main flow
      // Instead, log to dead-letter queue or retry later
    }
  }

  /**
   * Publish user.registered event.
   */
  async publishUserRegistered(userId: string, email: string): Promise<void> {
    await this.publishEvent(
      {
        eventType: 'iam.user.registered',
        payload: { userId, email, registeredAt: new Date().toISOString() },
        metadata: {
          eventId: require('crypto').randomUUID(),
          timestamp: new Date().toISOString(),
          source: 'iam-service',
        },
      },
      userId,
    );
  }

  /**
   * Publish user.banned event.
   */
  async publishUserBanned(userId: string, reason: string, bannedBy: string): Promise<void> {
    await this.publishEvent(
      {
        eventType: 'iam.user.banned',
        payload: { userId, reason, bannedBy, bannedAt: new Date().toISOString() },
        metadata: {
          eventId: require('crypto').randomUUID(),
          timestamp: new Date().toISOString(),
          source: 'iam-service',
        },
      },
      userId,
    );
  }

  /**
   * Publish role.changed event.
   */
  async publishRoleChanged(
    userId: string,
    oldRole: string,
    newRole: string,
    changedBy: string,
  ): Promise<void> {
    await this.publishEvent(
      {
        eventType: 'iam.role.changed',
        payload: { userId, oldRole, newRole, changedBy, changedAt: new Date().toISOString() },
        metadata: {
          eventId: require('crypto').randomUUID(),
          timestamp: new Date().toISOString(),
          source: 'iam-service',
        },
      },
      userId,
    );
  }

  /**
   * Publish seller.approved event.
   * Consumed by Catalog service to initialize shop.
   */
  async publishSellerApproved(userId: string, shopId: string): Promise<void> {
    await this.publishEvent(
      {
        eventType: 'iam.seller.approved',
        payload: { userId, shopId, approvedAt: new Date().toISOString() },
        metadata: {
          eventId: require('crypto').randomUUID(),
          timestamp: new Date().toISOString(),
          source: 'iam-service',
        },
      },
      userId,
    );
  }

  /**
   * Publish user.updated event (name, avatar, etc.).
   * Consumed by other services to invalidate user cache.
   */
  async publishUserUpdated(userId: string, updatedFields: string[]): Promise<void> {
    await this.publishEvent(
      {
        eventType: 'iam.user.updated',
        payload: { userId, updatedFields, updatedAt: new Date().toISOString() },
        metadata: {
          eventId: require('crypto').randomUUID(),
          timestamp: new Date().toISOString(),
          source: 'iam-service',
        },
      },
      userId,
    );
  }
}
```

### Kafka Consumer — Main Service

**File:** `services/main-service/src/kafka/iam-events.consumer.ts`

```typescript
import { Controller, Logger } from '@nestjs/common';
import { MessagePattern, Payload, Ctx, KafkaContext } from '@nestjs/microservices';
import { IamClient } from '../clients/iam.client';

interface IamEvent {
  eventType: string;
  payload: Record<string, any>;
  metadata: { eventId: string; timestamp: string; source: string };
}

@Controller()
export class IamEventsConsumer {
  private readonly logger = new Logger(IamEventsConsumer.name);

  // Track processed eventIds for idempotency
  private processedEvents = new Set<string>();

  constructor(private readonly iamClient: IamClient) {}

  @MessagePattern('iam-events')
  async handleIamEvent(@Payload() event: IamEvent, @Ctx() context: KafkaContext) {
    const { eventType, payload, metadata } = event;

    // Idempotency check — skip if already processed
    if (this.processedEvents.has(metadata.eventId)) {
      this.logger.debug(`Skipping duplicate event: ${metadata.eventId}`);
      return;
    }

    try {
      switch (eventType) {
        case 'iam.user.registered':
          await this.handleUserRegistered(payload);
          break;

        case 'iam.user.banned':
          await this.handleUserBanned(payload);
          break;

        case 'iam.role.changed':
          await this.handleRoleChanged(payload);
          break;

        case 'iam.seller.approved':
          await this.handleSellerApproved(payload);
          break;

        case 'iam.user.updated':
          await this.handleUserUpdated(payload);
          break;

        default:
          this.logger.warn(`Unknown IAM event type: ${eventType}`);
      }

      // Mark as processed
      this.processedEvents.add(metadata.eventId);

      // Cleanup old event IDs (keep last 10000)
      if (this.processedEvents.size > 10000) {
        const entries = Array.from(this.processedEvents);
        this.processedEvents = new Set(entries.slice(-5000));
      }
    } catch (error) {
      this.logger.error(
        `Failed to process event ${eventType}: ${error.message}`,
        error.stack,
      );
      // In production: send to dead-letter queue for manual retry
    }
  }

  /**
   * New user registered — send welcome email, initialize analytics profile.
   */
  private async handleUserRegistered(payload: { userId: string; email: string }) {
    this.logger.log(`New user registered: ${payload.userId}`);
    // TODO: Send welcome email via Notification service
    // TODO: Initialize analytics profile
  }

  /**
   * User banned — cancel pending orders, disable shop if seller.
   */
  private async handleUserBanned(payload: {
    userId: string;
    reason: string;
    bannedBy: string;
  }) {
    this.logger.warn(`User banned: ${payload.userId}, reason: ${payload.reason}`);
    // TODO: Cancel all pending orders for this user
    // TODO: If seller, disable their shop
    // TODO: Revoke active sessions (IAM handles this internally)
  }

  /**
   * Role changed — e.g., USER → SELLER after application approval.
   */
  private async handleRoleChanged(payload: {
    userId: string;
    oldRole: string;
    newRole: string;
  }) {
    this.logger.log(
      `Role changed for ${payload.userId}: ${payload.oldRole} → ${payload.newRole}`,
    );
    // Invalidate permission caches
    this.iamClient.invalidateUserCache(payload.userId);
  }

  /**
   * Seller approved — initialize shop in Catalog service.
   */
  private async handleSellerApproved(payload: {
    userId: string;
    shopId: string;
  }) {
    this.logger.log(`Seller approved: user=${payload.userId}, shop=${payload.shopId}`);
    // TODO: Delegate to ShopService.initializeShop()
    // In Catalog service context, this creates the shop record
  }

  /**
   * User updated (name, avatar, etc.) — invalidate caches.
   */
  private async handleUserUpdated(payload: {
    userId: string;
    updatedFields: string[];
  }) {
    this.logger.debug(`User updated: ${payload.userId}, fields: ${payload.updatedFields.join(', ')}`);
    this.iamClient.invalidateUserCache(payload.userId);
  }
}
```

### Event Schema Registry — Shared Types

**File:** `packages/shared-types/src/events/iam.events.ts`

Tại sao cần shared event types? Vì **producer và consumer phải đồng ý về event schema**. Nếu IAM service thay đổi event format mà không thông báo, consumer sẽ bị vỡ.

```typescript
/**
 * IAM Domain Events — shared between IAM service (producer) and other services (consumers).
 * IMPORTANT: Changing these types is a BREAKING CHANGE.
 * Follow semantic versioning: add fields (backward compatible), never remove.
 */

// Base event structure — all events follow this shape
export interface BaseEvent<T extends string, P> {
  eventType: T;
  payload: P;
  metadata: EventMetadata;
}

export interface EventMetadata {
  eventId: string;         // UUID — unique per event, for idempotency
  timestamp: string;       // ISO 8601
  source: string;          // Service name that produced the event
  correlationId?: string;  // For distributed tracing
  version: number;         // Schema version — increment on breaking changes
}

// ==================== IAM Events ====================

export type UserRegisteredEvent = BaseEvent<
  'iam.user.registered',
  {
    userId: string;
    email: string;
    registeredAt: string;
  }
>;

export type UserBannedEvent = BaseEvent<
  'iam.user.banned',
  {
    userId: string;
    reason: string;
    bannedBy: string;
    bannedAt: string;
  }
>;

export type RoleChangedEvent = BaseEvent<
  'iam.role.changed',
  {
    userId: string;
    oldRole: string;
    newRole: string;
    changedBy: string;
    changedAt: string;
  }
>;

export type SellerApprovedEvent = BaseEvent<
  'iam.seller.approved',
  {
    userId: string;
    shopId: string;
    approvedAt: string;
  }
>;

export type UserUpdatedEvent = BaseEvent<
  'iam.user.updated',
  {
    userId: string;
    updatedFields: string[];
    updatedAt: string;
  }
>;

// Union type for all IAM events
export type IamEvent =
  | UserRegisteredEvent
  | UserBannedEvent
  | RoleChangedEvent
  | SellerApprovedEvent
  | UserUpdatedEvent;
```

---

## 18.7: Database Migration — Schema → Separate DB

### Tổng quan 4 giai đoạn

Database migration là phần **NGUY HIỂM NHẤT** của việc tách microservice. Một sai lầm có thể gây mất dữ liệu. Phải thực hiện từng giai đoạn, mỗi giai đoạn có rollback plan.

```
┌──────────────────────────────────────────────────────────┐
│ Phase A: Schema Isolation (đã xong từ Phase 1.4)         │
│ Monolith DB: [iam schema] [catalog schema] [trading ...]│
│ Tất cả trong 1 PostgreSQL instance                       │
│ CÓ THỂ JOIN cross-schema                                 │
└──────────────────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│ Phase B: Logical Separation                              │
│ IAM Service  → Prisma client: chỉ iam schema             │
│ Main Service → Prisma client: catalog + trading + ...    │
│ Vẫn cùng 1 PostgreSQL instance                           │
│ KHÔNG JOIN cross-schema (enforce bằng code review)       │
└──────────────────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│ Phase C: Physical Separation                             │
│ iam_db (PostgreSQL instance riêng) ← IAM Service         │
│ main_db (PostgreSQL instance gốc)  ← Main Service        │
│ KHÔNG THỂ JOIN cross-DB (impossible)                     │
│ Dùng gRPC cho user data lookups                          │
└──────────────────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│ Phase D: Cleanup                                         │
│ Drop iam schema từ main_db                               │
│ Xoá cross-schema FK constraints                          │
│ Main Service code không còn reference iam tables          │
└──────────────────────────────────────────────────────────┘
```

### Phase A — Schema Isolation (đã hoàn thành Phase 1.4)

Phase 1.4 đã tổ chức PostgreSQL schemas:

```sql
-- IAM schema
CREATE SCHEMA IF NOT EXISTS iam;
-- Tables: iam.users, iam.permissions, iam.role_permissions, iam.sessions

-- Catalog schema
CREATE SCHEMA IF NOT EXISTS catalog;
-- Tables: catalog.products, catalog.skus, catalog.categories, catalog.shops

-- Trading schema
CREATE SCHEMA IF NOT EXISTS trading;
-- Tables: trading.orders, trading.order_items, trading.carts, trading.payments

-- Marketing schema
CREATE SCHEMA IF NOT EXISTS marketing;
-- Tables: marketing.discounts, marketing.coupons, marketing.flash_sales

-- Platform schema
CREATE SCHEMA IF NOT EXISTS platform;
-- Tables: platform.audit_logs, platform.files, platform.notifications
```

**Trạng thái:** Tất cả bảng đã nằm trong schema tương ứng. Các cross-schema FK constraint vẫn còn (ví dụ: `trading.orders.user_id → iam.users.id`).

### Phase B — Logical Separation

**Mục tiêu:** IAM Service chỉ truy cập `iam` schema, Main Service không truy cập `iam` schema. Nhưng vẫn dùng chung 1 PostgreSQL instance.

**Bước 1: Tạo PostgreSQL users riêng**

```sql
-- Tạo user cho IAM Service — CHỈ có quyền trên iam schema
CREATE USER iam_service_user WITH PASSWORD 'iam_secure_password';
GRANT USAGE ON SCHEMA iam TO iam_service_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA iam TO iam_service_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA iam TO iam_service_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA iam
  GRANT ALL PRIVILEGES ON TABLES TO iam_service_user;

-- Explicitly REVOKE quyền trên các schema khác
REVOKE ALL ON SCHEMA catalog FROM iam_service_user;
REVOKE ALL ON SCHEMA trading FROM iam_service_user;
REVOKE ALL ON SCHEMA marketing FROM iam_service_user;
REVOKE ALL ON SCHEMA platform FROM iam_service_user;

-- Tạo user cho Main Service — có quyền trên mọi schema NGOẠI TRỪ write vào iam
CREATE USER main_service_user WITH PASSWORD 'main_secure_password';
GRANT USAGE ON SCHEMA catalog TO main_service_user;
GRANT USAGE ON SCHEMA trading TO main_service_user;
GRANT USAGE ON SCHEMA marketing TO main_service_user;
GRANT USAGE ON SCHEMA platform TO main_service_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA catalog TO main_service_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA trading TO main_service_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA marketing TO main_service_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA platform TO main_service_user;

-- Main service CHỈ ĐƯỢC ĐỌC iam schema (tạm thời, cho đến Phase C)
GRANT USAGE ON SCHEMA iam TO main_service_user;
GRANT SELECT ON ALL TABLES IN SCHEMA iam TO main_service_user;
```

**Bước 2: Cập nhật connection strings**

```bash
# IAM Service .env
DATABASE_URL="postgresql://iam_service_user:iam_secure_password@postgres:5432/flash_sale?schema=iam"

# Main Service .env
DATABASE_URL="postgresql://main_service_user:main_secure_password@postgres:5432/flash_sale"
```

**Bước 3: Kiểm tra không còn cross-schema write**

Chạy query để tìm tất cả queries từ main service đang write vào iam schema:

```sql
-- Enable query logging tạm thời
ALTER SYSTEM SET log_statement = 'mod'; -- Log INSERT/UPDATE/DELETE
SELECT pg_reload_conf();

-- Chạy main service test suite, rồi kiểm tra log:
-- grep "iam\." /var/log/postgresql/postgresql.log | grep -E "INSERT|UPDATE|DELETE"
-- Nếu có kết quả → code cần refactor
```

### Phase C — Physical Separation

**Đây là bước quan trọng nhất** — sau bước này, KHÔNG THỂ rollback dễ dàng.

**Bước 1: Tạo PostgreSQL instance mới**

```yaml
# docker-compose.yml
services:
  # Database cho IAM Service
  iam-postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: iam_db
      POSTGRES_USER: iam_admin
      POSTGRES_PASSWORD: ${IAM_DB_PASSWORD}
    ports:
      - "5433:5432" # Different port to avoid conflict
    volumes:
      - iam-postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U iam_admin -d iam_db"]
      interval: 10s
      timeout: 5s
      retries: 5

  # Existing database for Main Service
  main-postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: flash_sale
      POSTGRES_USER: admin
      POSTGRES_PASSWORD: ${MAIN_DB_PASSWORD}
    ports:
      - "5432:5432"
    volumes:
      - main-postgres-data:/var/lib/postgresql/data

volumes:
  iam-postgres-data:
  main-postgres-data:
```

**Bước 2: Migrate dữ liệu**

```bash
#!/bin/bash
# File: scripts/migrate-iam-db.sh
# Migrate IAM data from monolith DB to separate IAM DB

set -euo pipefail

MONOLITH_DB="postgresql://admin:password@localhost:5432/flash_sale"
IAM_DB="postgresql://iam_admin:password@localhost:5433/iam_db"

echo "Step 1: Dump IAM schema from monolith..."
pg_dump "$MONOLITH_DB" \
  --schema=iam \
  --no-owner \
  --no-privileges \
  --clean \
  --if-exists \
  > /tmp/iam_dump.sql

echo "Step 2: Restore to IAM DB..."
psql "$IAM_DB" < /tmp/iam_dump.sql

echo "Step 3: Verify row counts..."
MONOLITH_USERS=$(psql "$MONOLITH_DB" -t -c "SELECT COUNT(*) FROM iam.users;")
IAM_USERS=$(psql "$IAM_DB" -t -c "SELECT COUNT(*) FROM iam.users;")

if [ "$MONOLITH_USERS" != "$IAM_USERS" ]; then
  echo "ERROR: Row count mismatch! Monolith=$MONOLITH_USERS, IAM=$IAM_USERS"
  exit 1
fi

echo "Step 4: Verify data integrity..."
# Compare checksums of critical columns
MONOLITH_HASH=$(psql "$MONOLITH_DB" -t -c "
  SELECT md5(string_agg(id || email || role::text, '' ORDER BY id))
  FROM iam.users;
")
IAM_HASH=$(psql "$IAM_DB" -t -c "
  SELECT md5(string_agg(id || email || role::text, '' ORDER BY id))
  FROM iam.users;
")

if [ "$MONOLITH_HASH" != "$IAM_HASH" ]; then
  echo "ERROR: Data hash mismatch!"
  exit 1
fi

echo "Migration successful! Rows: $IAM_USERS users"
echo "IMPORTANT: Do NOT drop iam schema from monolith yet — keep as fallback for 1 week"
```

**Bước 3: Double-write period (1 tuần)**

Trong 1 tuần sau migration, IAM service write vào CẢ HAI databases để đảm bảo an toàn:

```typescript
// Temporary dual-write service — remove after 1 week
@Injectable()
export class DualWriteUsersRepository {
  constructor(
    private readonly iamPrisma: PrismaClient,    // New IAM DB
    private readonly legacyPrisma: PrismaClient,  // Old monolith DB
  ) {}

  async createUser(data: CreateUserDto) {
    // Write to new DB (primary)
    const user = await this.iamPrisma.user.create({ data });

    // Write to old DB (secondary — fire-and-forget)
    this.legacyPrisma.user.create({ data })
      .catch((err) => {
        // Log but don't fail — old DB is just a safety net
        this.logger.warn(`Legacy write failed: ${err.message}`);
      });

    return user;
  }
}
```

**Bước 4: Chuyển hoàn toàn sang IAM DB mới**

Sau 1 tuần không có incident:
1. Stop dual-write
2. Chuyển IAM Service connection string sang `iam_db` only
3. Kiểm tra Main Service không còn query iam schema
4. CHƯA DROP iam schema từ monolith — giữ thêm 1 tuần nữa làm backup

### Phase D — Cleanup

**Chỉ thực hiện SAU KHI Phase C chạy ổn định ≥ 2 tuần.**

```sql
-- Bước 1: Drop cross-schema FK constraints
-- Tìm tất cả FK constraints reference iam schema
SELECT
  tc.table_schema,
  tc.table_name,
  tc.constraint_name,
  ccu.table_schema AS foreign_table_schema
FROM information_schema.table_constraints tc
JOIN information_schema.constraint_column_usage ccu
  ON tc.constraint_name = ccu.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND ccu.table_schema = 'iam';

-- Drop each FK constraint found
-- ALTER TABLE trading.orders DROP CONSTRAINT IF EXISTS fk_orders_user_id;
-- ALTER TABLE catalog.shops DROP CONSTRAINT IF EXISTS fk_shops_owner_id;
-- ... etc

-- Bước 2: Drop iam schema from monolith DB
-- DANGER: Irreversible! Make sure backup exists.
DROP SCHEMA IF EXISTS iam CASCADE;

-- Bước 3: Remove iam_service_user grants on other schemas
DROP USER IF EXISTS iam_service_user;
```

**Lưu ý rất quan trọng:** Sau Phase D, `trading.orders.user_id` không còn FK constraint đến `iam.users.id`. Đây là trade-off chấp nhận được trong microservices — **eventual consistency** thay thế **referential integrity**.

---

## 18.8: Cross-service Concerns

### Vấn đề 1: Không còn JOIN được

**Trước (monolith):**
```sql
-- Lấy orders kèm thông tin user — 1 query
SELECT o.*, u.name as user_name, u.email
FROM trading.orders o
JOIN iam.users u ON o.user_id = u.id
WHERE o.shop_id = 'shop-123';
```

**Sau (microservices) — SAI:**
```sql
-- IMPOSSIBLE — 2 databases khác nhau, không thể JOIN
SELECT o.*, u.name FROM main_db.trading.orders o
JOIN iam_db.iam.users u ON o.user_id = u.id;
-- ERROR: cross-database reference not supported
```

**Sau (microservices) — ĐÚNG:**

```typescript
// File: services/main-service/src/modules/orders/orders.service.ts

@Injectable()
class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly iamClient: IamClient, // gRPC client
  ) {}

  async getOrdersForShop(shopId: string): Promise<OrderWithUserInfo[]> {
    // Step 1: Query orders from local DB
    const orders = await this.prisma.order.findMany({
      where: { shopId },
      include: { items: true },
    });

    if (orders.length === 0) return [];

    // Step 2: Batch fetch user info via gRPC (NOT N+1 individual calls!)
    const userIds = [...new Set(orders.map((o) => o.userId))];
    const users = await this.iamClient.getUsersByIds(userIds);

    // Step 3: Merge in application code
    const userMap = new Map(users.map((u) => [u.id, u]));
    return orders.map((order) => ({
      ...order,
      user: userMap.get(order.userId) || { name: 'Unknown', email: '' },
    }));
  }
}
```

**Tại sao batch fetch thay vì N+1?**

| Pattern | 10 orders | 100 orders | 1000 orders |
|---|---|---|---|
| N+1 (gọi GetUser cho mỗi order) | 10 gRPC calls | 100 gRPC calls | 1000 gRPC calls |
| Batch (gọi GetUsersByIds 1 lần) | 1 gRPC call | 1 gRPC call | 1 gRPC call |

Batch fetch giảm network overhead **10-1000x**. Đây là pattern BẮT BUỘC trong microservices.

### Vấn đề 2: User Data Caching

Main service cần user info (tên, avatar) để hiển thị trên UI. Không thể gọi gRPC cho MỌI request — quá chậm.

**Chiến lược caching 2 tầng:**

```
Tầng 1: In-memory cache (IamClient, TTL 5 phút)
  ↓ miss
Tầng 2: Redis cache (TTL 15 phút)
  ↓ miss
Tầng 3: gRPC call to IAM service
```

```typescript
// File: services/main-service/src/clients/iam-cache.service.ts

import { Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { IamClient } from './iam.client';

interface CachedUserInfo {
  id: string;
  name: string;
  email: string;
  avatar: string;
  role: string;
}

@Injectable()
export class IamCacheService {
  private readonly logger = new Logger(IamCacheService.name);
  private readonly REDIS_PREFIX = 'iam:user:';
  private readonly REDIS_TTL = 900; // 15 minutes

  constructor(
    private readonly redis: Redis,
    private readonly iamClient: IamClient,
  ) {}

  /**
   * Get user info with multi-level caching.
   */
  async getUserInfo(userId: string): Promise<CachedUserInfo | null> {
    // Level 1: In-memory cache (inside IamClient)
    // Already handled by IamClient.getUser()

    // Level 2: Redis cache
    const redisKey = `${this.REDIS_PREFIX}${userId}`;
    const cached = await this.redis.get(redisKey);
    if (cached) {
      return JSON.parse(cached);
    }

    // Level 3: gRPC call
    try {
      const user = await this.iamClient.getUser(userId);
      const userInfo: CachedUserInfo = {
        id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        role: user.role,
      };

      // Store in Redis
      await this.redis.setex(redisKey, this.REDIS_TTL, JSON.stringify(userInfo));

      return userInfo;
    } catch (error) {
      this.logger.error(`Failed to get user ${userId}: ${error.message}`);
      return null;
    }
  }

  /**
   * Invalidate user cache — called when receiving iam.user.updated event.
   */
  async invalidateUser(userId: string): Promise<void> {
    const redisKey = `${this.REDIS_PREFIX}${userId}`;
    await this.redis.del(redisKey);
    this.iamClient.invalidateUserCache(userId);
    this.logger.debug(`Cache invalidated for user ${userId}`);
  }

  /**
   * Batch get users with cache.
   */
  async getUserInfoBatch(userIds: string[]): Promise<Map<string, CachedUserInfo>> {
    const result = new Map<string, CachedUserInfo>();
    const missingIds: string[] = [];

    // Check Redis cache for all IDs
    const pipeline = this.redis.pipeline();
    for (const id of userIds) {
      pipeline.get(`${this.REDIS_PREFIX}${id}`);
    }
    const redisResults = await pipeline.exec();

    for (let i = 0; i < userIds.length; i++) {
      const [err, data] = redisResults![i];
      if (!err && data) {
        result.set(userIds[i], JSON.parse(data as string));
      } else {
        missingIds.push(userIds[i]);
      }
    }

    // Fetch missing from IAM service
    if (missingIds.length > 0) {
      const users = await this.iamClient.getUsersByIds(missingIds);
      const cachePipeline = this.redis.pipeline();

      for (const user of users) {
        const userInfo: CachedUserInfo = {
          id: user.id,
          name: user.name,
          email: user.email,
          avatar: user.avatar,
          role: user.role,
        };
        result.set(user.id, userInfo);
        cachePipeline.setex(
          `${this.REDIS_PREFIX}${user.id}`,
          this.REDIS_TTL,
          JSON.stringify(userInfo),
        );
      }

      await cachePipeline.exec();
    }

    return result;
  }
}
```

### Vấn đề 3: Foreign Key không còn

Khi `trading.orders.user_id` không còn FK constraint đến `iam.users.id`:

**Rủi ro:** User bị xoá trong IAM DB nhưng orders vẫn tồn tại trong Trading DB → orphan records.

**Giải pháp: Event-driven eventual consistency**

```
IAM Service: DELETE user (soft-delete) → Publish iam.user.deleted event
                                                    │
                                                    ▼
Main Service: Consume event → Soft-delete related records
  - Cancel pending orders
  - Deactivate shop (nếu seller)
  - Anonymize user references (GDPR)
```

```typescript
// File: services/main-service/src/kafka/iam-events.consumer.ts (thêm handler)

/**
 * User deleted — handle orphan references.
 * IMPORTANT: This is EVENTUAL CONSISTENCY — there's a window where
 * orders still reference a deleted user. This is acceptable because:
 * 1. We soft-delete, not hard-delete
 * 2. Displaying "Deleted User" is acceptable UX
 * 3. Financial records (orders) must be retained regardless
 */
private async handleUserDeleted(payload: { userId: string; deletedAt: string }) {
  const { userId } = payload;

  // 1. Cancel pending orders (PENDING/CONFIRMED only, not SHIPPED/DELIVERED)
  await this.prisma.order.updateMany({
    where: {
      userId,
      status: { in: ['PENDING', 'CONFIRMED'] },
    },
    data: {
      status: 'CANCELLED',
      cancelReason: 'User account deleted',
    },
  });

  // 2. Deactivate shop if user was a seller
  await this.prisma.shop.updateMany({
    where: { ownerId: userId },
    data: { status: 0 }, // Inactive
  });

  // 3. DO NOT delete order history — financial records must be retained
  // Instead, display "Deleted User" in UI when userId lookup returns null

  this.logger.warn(`Handled user deletion cascade for userId=${userId}`);
}
```

### Vấn đề 4: Distributed Transaction

Ví dụ: Seller application approval → phải vừa nâng role USER → SELLER (IAM) vừa tạo Shop (Catalog).

**Trước (monolith):** Dùng database transaction — atomic.

```typescript
// Monolith — atomic transaction
await prisma.$transaction([
  prisma.user.update({ where: { id: userId }, data: { role: 'SELLER' } }),
  prisma.shop.create({ data: { ownerId: userId, name: shopName } }),
]);
```

**Sau (microservices):** Không thể dùng database transaction xuyên 2 services.

**Giải pháp: Saga Pattern (Choreography)**

```
1. IAM Service: Update role USER → SELLER
      ↓ (thành công)
2. IAM Service: Publish event iam.seller.approved { userId, shopId }
      ↓ (Kafka)
3. Catalog Service: Consume event → Create Shop
      ↓ (thành công)
4. Done!

   Nếu step 3 thất bại:
      ↓
5. Catalog Service: Publish event catalog.shop.creation_failed { userId }
      ↓ (Kafka)
6. IAM Service: Consume event → Rollback role SELLER → USER
      ↓
7. Compensating transaction hoàn thành
```

```typescript
// File: services/main-service/src/kafka/iam-events.consumer.ts

private async handleSellerApproved(payload: { userId: string; shopId: string }) {
  try {
    // Create shop in Catalog DB
    await this.shopService.createShop({
      id: payload.shopId,
      ownerId: payload.userId,
      name: 'New Shop', // Default name, seller updates later
      status: 1, // Active
    });

    this.logger.log(`Shop created for seller ${payload.userId}`);
  } catch (error) {
    // Shop creation failed — publish compensation event
    this.logger.error(`Shop creation failed: ${error.message}`);
    await this.kafkaProducer.publish('catalog-events', {
      eventType: 'catalog.shop.creation_failed',
      payload: {
        userId: payload.userId,
        shopId: payload.shopId,
        reason: error.message,
      },
      metadata: {
        eventId: require('crypto').randomUUID(),
        timestamp: new Date().toISOString(),
        source: 'main-service',
        version: 1,
      },
    });
  }
}
```

---

## 18.9: Contract Testing — Pact

### Tại sao cần Contract Testing?

Trong monolith, nếu function signature thay đổi → TypeScript compiler báo lỗi ngay. Trong microservices, nếu gRPC response thay đổi → **KHÔNG AI biết cho đến khi runtime error**.

Ví dụ thực tế:
1. IAM dev đổi `ValidateTokenResponse.userId` → `ValidateTokenResponse.user_id` (snake_case)
2. IAM tests pass (chỉ test IAM logic nội bộ)
3. Deploy IAM service
4. Main service gọi `response.userId` → `undefined` → **production bug**

**Contract testing** giải quyết chính xác vấn đề này: consumer ĐỊNH NGHĨA kỳ vọng, provider VERIFY rằng vẫn đáp ứng.

### Pact Workflow

```
┌───────────────────┐                    ┌───────────────────┐
│   Main Service    │                    │   IAM Service     │
│   (Consumer)      │                    │   (Provider)      │
└─────────┬─────────┘                    └─────────┬─────────┘
          │                                        │
          │ 1. Write consumer test                 │
          │    "I expect ValidateToken              │
          │     to return { valid, userId }"        │
          │                                        │
          │ 2. Pact generates contract             │
          │    (JSON file)                         │
          │                                        │
          │ 3. Upload to Pact Broker               │
          │──────────────────────────────────────►  │
          │                                        │
          │                    4. IAM CI fetches    │
          │                       contract         │
          │                    5. Verify: can IAM   │
          │                       satisfy contract?│
          │                                        │
          │                    6a. YES → deploy OK  │
          │                    6b. NO → CI FAIL ❌  │
          │                                        │
```

### Consumer Contract Test (Main Service)

**File:** `services/main-service/test/pact/iam-consumer.pact.spec.ts`

```typescript
import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import { resolve } from 'path';

const { like, eachLike, uuid, boolean, string } = MatchersV3;

const provider = new PactV3({
  consumer: 'main-service',
  provider: 'iam-service',
  dir: resolve(__dirname, '../pacts'), // Output directory for contract files
});

describe('IAM Service Contract — Consumer Side', () => {
  describe('ValidateToken', () => {
    it('returns user info for a valid token', async () => {
      // Define expected interaction
      provider
        .given('a valid user with ID abc-123 exists')
        .uponReceiving('a request to validate a valid token')
        .withRequest({
          method: 'POST',
          path: '/grpc/iam.IamService/ValidateToken',
          headers: { 'Content-Type': 'application/json' },
          body: { token: like('eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...') },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            valid: boolean(true),
            userId: uuid('abc-123-def-456'),
            email: string('user@example.com'),
            role: string('USER'),
            permissions: eachLike('product:read'),
            errorMessage: string(''),
          },
        });

      await provider.executeTest(async (mockServer) => {
        // Create HTTP client pointing to mock server
        const response = await fetch(
          `${mockServer.url}/grpc/iam.IamService/ValidateToken`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: 'test-token' }),
          },
        );

        const result = await response.json();

        // These assertions define what Main Service NEEDS from IAM
        expect(result.valid).toBe(true);
        expect(result.userId).toBeDefined();
        expect(result.role).toBeDefined();
        expect(result.permissions).toBeInstanceOf(Array);
      });
    });

    it('returns invalid for an expired token', async () => {
      provider
        .given('no valid session exists')
        .uponReceiving('a request to validate an expired token')
        .withRequest({
          method: 'POST',
          path: '/grpc/iam.IamService/ValidateToken',
          headers: { 'Content-Type': 'application/json' },
          body: { token: like('expired-token-string') },
        })
        .willRespondWith({
          status: 200,
          body: {
            valid: boolean(false),
            userId: string(''),
            email: string(''),
            role: string(''),
            permissions: [],
            errorMessage: string('Token expired'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const response = await fetch(
          `${mockServer.url}/grpc/iam.IamService/ValidateToken`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: 'expired-token' }),
          },
        );

        const result = await response.json();
        expect(result.valid).toBe(false);
        expect(result.errorMessage).toBeTruthy();
      });
    });
  });

  describe('GetUser', () => {
    it('returns user details for existing user', async () => {
      provider
        .given('a user with ID user-001 exists')
        .uponReceiving('a request to get user details')
        .withRequest({
          method: 'POST',
          path: '/grpc/iam.IamService/GetUser',
          headers: { 'Content-Type': 'application/json' },
          body: { userId: like('user-001') },
        })
        .willRespondWith({
          status: 200,
          body: {
            id: uuid('user-001'),
            email: string('test@example.com'),
            name: string('Nguyễn Văn A'),
            role: string('USER'),
            status: like(1),
            avatar: string(''),
            createdAt: string('2025-01-01T00:00:00.000Z'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const response = await fetch(
          `${mockServer.url}/grpc/iam.IamService/GetUser`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: 'user-001' }),
          },
        );

        const result = await response.json();
        expect(result.id).toBeDefined();
        expect(result.email).toBeDefined();
        expect(result.name).toBeDefined();
        expect(result.role).toBeDefined();
      });
    });
  });

  describe('GetUsersByIds', () => {
    it('returns multiple users for batch request', async () => {
      provider
        .given('users with IDs user-001, user-002 exist')
        .uponReceiving('a batch request to get multiple users')
        .withRequest({
          method: 'POST',
          path: '/grpc/iam.IamService/GetUsersByIds',
          headers: { 'Content-Type': 'application/json' },
          body: { userIds: eachLike('user-001') },
        })
        .willRespondWith({
          status: 200,
          body: {
            users: eachLike({
              id: uuid(),
              email: string(),
              name: string(),
              role: string(),
              status: like(1),
              avatar: string(),
              createdAt: string(),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const response = await fetch(
          `${mockServer.url}/grpc/iam.IamService/GetUsersByIds`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userIds: ['user-001', 'user-002'] }),
          },
        );

        const result = await response.json();
        expect(result.users).toBeInstanceOf(Array);
        expect(result.users.length).toBeGreaterThan(0);
      });
    });
  });
});
```

### Provider Verification Test (IAM Service)

**File:** `services/iam-service/test/pact/iam-provider.pact.spec.ts`

```typescript
import { Verifier } from '@pact-foundation/pact';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';

describe('IAM Service Contract — Provider Verification', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.listen(0); // Random available port
  });

  afterAll(async () => {
    await app.close();
  });

  it('satisfies all consumer contracts', async () => {
    const address = app.getHttpServer().address();
    const port = typeof address === 'string' ? 3001 : address.port;

    const verifier = new Verifier({
      providerBaseUrl: `http://localhost:${port}`,
      provider: 'iam-service',

      // Option 1: Load from local pact files (for development)
      pactUrls: [
        'services/main-service/test/pacts/main-service-iam-service.json',
      ],

      // Option 2: Load from Pact Broker (for CI/CD)
      // pactBrokerUrl: process.env.PACT_BROKER_URL,
      // pactBrokerToken: process.env.PACT_BROKER_TOKEN,
      // publishVerificationResult: true,
      // providerVersion: process.env.GIT_COMMIT_SHA,

      // State handlers — setup test data for each "given" state
      stateHandlers: {
        'a valid user with ID abc-123 exists': async () => {
          // Seed test user in IAM DB
          // await prisma.user.upsert(...)
        },
        'no valid session exists': async () => {
          // Ensure no active sessions
        },
        'a user with ID user-001 exists': async () => {
          // Seed user user-001
        },
        'users with IDs user-001, user-002 exist': async () => {
          // Seed users user-001 and user-002
        },
      },
    });

    await verifier.verifyProvider();
  });
});
```

### CI/CD Integration

```yaml
# File: .github/workflows/pact.yml

name: Contract Tests

on:
  push:
    branches: [main, 'release/**']
  pull_request:
    branches: [main]

jobs:
  consumer-tests:
    name: Consumer Contract Tests (Main Service)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install dependencies
        run: cd services/main-service && npm ci

      - name: Run Pact consumer tests
        run: cd services/main-service && npm run test:pact

      - name: Upload pact files
        uses: actions/upload-artifact@v4
        with:
          name: pact-contracts
          path: services/main-service/test/pacts/*.json

  provider-verification:
    name: Provider Verification (IAM Service)
    runs-on: ubuntu-latest
    needs: consumer-tests
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_DB: iam_test
          POSTGRES_USER: test
          POSTGRES_PASSWORD: test
        ports:
          - 5432:5432
    steps:
      - uses: actions/checkout@v4

      - name: Download pact files
        uses: actions/download-artifact@v4
        with:
          name: pact-contracts
          path: services/main-service/test/pacts

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install dependencies
        run: cd services/iam-service && npm ci

      - name: Run Prisma migrations
        run: cd services/iam-service && npx prisma migrate deploy
        env:
          DATABASE_URL: postgresql://test:test@localhost:5432/iam_test

      - name: Verify provider contracts
        run: cd services/iam-service && npm run test:pact
        env:
          DATABASE_URL: postgresql://test:test@localhost:5432/iam_test
```

### Pact Broker (Tuỳ chọn)

Pact Broker là service trung tâm lưu trữ contracts. Cho phép:
- Xem tất cả contracts giữa các services trên web UI
- Tự động trigger provider verification khi consumer thay đổi contract
- **Can-I-Deploy** check: trước khi deploy service mới, kiểm tra contracts vẫn satisfied

```bash
# Docker Compose cho Pact Broker
# File: docker-compose.yml (thêm vào)

  pact-broker:
    image: pactfoundation/pact-broker:latest
    depends_on:
      - pact-broker-db
    ports:
      - "9292:9292"
    environment:
      PACT_BROKER_DATABASE_URL: postgresql://pact:pact@pact-broker-db:5432/pact
      PACT_BROKER_BASIC_AUTH_USERNAME: admin
      PACT_BROKER_BASIC_AUTH_PASSWORD: admin

  pact-broker-db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: pact
      POSTGRES_PASSWORD: pact
      POSTGRES_DB: pact
    volumes:
      - pact-broker-data:/var/lib/postgresql/data
```

---

## 18.10: Deployment & Infrastructure

### Docker — Multi-stage Build

**File:** `services/iam-service/Dockerfile`

```dockerfile
# Stage 1: Build
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files first for better layer caching
COPY package.json package-lock.json ./
RUN npm ci --only=production && cp -R node_modules /tmp/node_modules
RUN npm ci

# Copy source code
COPY . .

# Generate Prisma client
RUN npx prisma generate

# Build TypeScript
RUN npm run build

# Stage 2: Production
FROM node:20-alpine AS production

WORKDIR /app

# Security: run as non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copy production dependencies
COPY --from=builder /tmp/node_modules ./node_modules

# Copy built files
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/proto ./proto
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/src/generated ./src/generated
COPY --from=builder /app/package.json ./

# Keys are mounted as secrets, NOT copied into image
# COPY keys/ ./keys/  ← NEVER DO THIS

# Health check
HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3001/health || exit 1

# Switch to non-root user
USER appuser

EXPOSE 3001 50051

CMD ["node", "dist/main.js"]
```

### Docker Compose — Tất cả services

**File:** `docker-compose.yml` (root, bổ sung)

```yaml
services:
  # ==================== IAM Service ====================
  iam-service:
    build:
      context: ./services/iam-service
      dockerfile: Dockerfile
    ports:
      - "3001:3001"   # HTTP
      - "50051:50051"  # gRPC
    environment:
      - NODE_ENV=production
      - HTTP_PORT=3001
      - DATABASE_URL=postgresql://iam_admin:${IAM_DB_PASSWORD}@iam-postgres:5432/iam_db
      - KAFKA_BROKER=kafka:9092
      - JWT_PRIVATE_KEY_PATH=/run/secrets/jwt_private_key
      - JWT_PUBLIC_KEY_PATH=/run/secrets/jwt_public_key
      - JWT_ACCESS_EXPIRES=15m
      - JWT_REFRESH_EXPIRES=7d
    secrets:
      - jwt_private_key
      - jwt_public_key
    depends_on:
      iam-postgres:
        condition: service_healthy
      kafka:
        condition: service_started
    networks:
      - internal
      - iam-network
    deploy:
      replicas: 2
      resources:
        limits:
          memory: 512M
          cpus: '0.5'

  # ==================== Main Service (Monolith) ====================
  main-service:
    build:
      context: ./services/main-service
      dockerfile: Dockerfile
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - DATABASE_URL=postgresql://main_admin:${MAIN_DB_PASSWORD}@main-postgres:5432/flash_sale
      - KAFKA_BROKER=kafka:9092
      - IAM_GRPC_URL=iam-service:50051
      - IAM_JWKS_URL=http://iam-service:3001/iam/.well-known/jwks.json
    secrets:
      - jwt_public_key
    depends_on:
      main-postgres:
        condition: service_healthy
      iam-service:
        condition: service_started
      kafka:
        condition: service_started
    networks:
      - internal
      - main-network

  # ==================== API Gateway ====================
  api-gateway:
    image: nginx:1.25-alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./api-gateway/nginx/conf.d:/etc/nginx/conf.d:ro
      - ./api-gateway/nginx/ssl:/etc/nginx/ssl:ro
    depends_on:
      - iam-service
      - main-service
    networks:
      - internal

secrets:
  jwt_private_key:
    file: ./secrets/jwt_private.pem
  jwt_public_key:
    file: ./secrets/jwt_public.pem

networks:
  internal:
    driver: bridge
  iam-network:
    driver: bridge
    internal: true  # No external access
  main-network:
    driver: bridge
    internal: true
```

### Kubernetes (tham khảo)

Khi scale lên production thật, Docker Compose không đủ. Kubernetes manifest cho IAM service:

```yaml
# File: k8s/iam-service/deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: iam-service
  labels:
    app: iam-service
spec:
  replicas: 3
  selector:
    matchLabels:
      app: iam-service
  template:
    metadata:
      labels:
        app: iam-service
    spec:
      containers:
        - name: iam-service
          image: flash-sale/iam-service:latest
          ports:
            - containerPort: 3001
              name: http
            - containerPort: 50051
              name: grpc
          env:
            - name: NODE_ENV
              value: production
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: iam-db-credentials
                  key: url
          volumeMounts:
            - name: jwt-keys
              mountPath: /app/keys
              readOnly: true
          resources:
            requests:
              memory: "256Mi"
              cpu: "250m"
            limits:
              memory: "512Mi"
              cpu: "500m"
          livenessProbe:
            httpGet:
              path: /health
              port: http
            initialDelaySeconds: 30
            periodSeconds: 10
          readinessProbe:
            httpGet:
              path: /health/ready
              port: http
            initialDelaySeconds: 5
            periodSeconds: 5
      volumes:
        - name: jwt-keys
          secret:
            secretName: jwt-keys
---
# Service cho HTTP
apiVersion: v1
kind: Service
metadata:
  name: iam-service-http
spec:
  selector:
    app: iam-service
  ports:
    - port: 3001
      targetPort: http
---
# Service cho gRPC
apiVersion: v1
kind: Service
metadata:
  name: iam-service-grpc
spec:
  selector:
    app: iam-service
  ports:
    - port: 50051
      targetPort: grpc
      appProtocol: grpc # Important for gRPC load balancing
```

### Health Check Endpoints

**File:** `services/iam-service/src/health/health.controller.ts`

```typescript
import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Liveness probe — service is running.
   * Kubernetes restarts pod if this fails.
   */
  @Get()
  async liveness() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  /**
   * Readiness probe — service is ready to accept traffic.
   * Kubernetes removes pod from load balancer if this fails.
   */
  @Get('ready')
  async readiness() {
    try {
      // Check database connection
      await this.prisma.$queryRaw`SELECT 1`;

      return {
        status: 'ready',
        checks: {
          database: 'ok',
        },
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        status: 'not_ready',
        checks: {
          database: error.message,
        },
        timestamp: new Date().toISOString(),
      };
    }
  }
}
```

---

## Danh sách file & Thứ tự triển khai

### Danh sách file mới

| File | Mục đích |
|---|---|
| `services/iam-service/` | Toàn bộ IAM microservice project |
| `services/iam-service/proto/iam.proto` | gRPC interface definition |
| `services/iam-service/src/main.ts` | Bootstrap HTTP + gRPC + Kafka |
| `services/iam-service/src/app.module.ts` | Root module |
| `services/iam-service/src/jwt/jwt.service.ts` | RS256 signing/verification |
| `services/iam-service/src/jwt/jwks.controller.ts` | JWKS public key endpoint |
| `services/iam-service/src/jwt/key-rotation.service.ts` | Key rotation logic |
| `services/iam-service/src/grpc/iam-grpc.controller.ts` | gRPC request handlers |
| `services/iam-service/src/kafka/kafka-producer.service.ts` | Kafka event publisher |
| `services/iam-service/src/modules/auth/` | Auth module (login, register, refresh, logout) |
| `services/iam-service/src/modules/users/` | Users CRUD module |
| `services/iam-service/src/modules/permissions/` | RBAC module |
| `services/iam-service/src/modules/sessions/` | Session management module |
| `services/iam-service/src/health/health.controller.ts` | Health check probes |
| `services/iam-service/prisma/schema.prisma` | IAM-only Prisma schema |
| `services/iam-service/Dockerfile` | Multi-stage Docker build |
| `services/iam-service/keys/` | RS256 keys (gitignored!) |
| `packages/shared-types/src/events/iam.events.ts` | Shared Kafka event types |

### Danh sách file sửa

| File | Thay đổi |
|---|---|
| `services/main-service/src/clients/iam.client.ts` | TẠO MỚI — gRPC client |
| `services/main-service/src/clients/iam-client.module.ts` | TẠO MỚI — Module đăng ký gRPC |
| `services/main-service/src/clients/iam-cache.service.ts` | TẠO MỚI — User data caching |
| `services/main-service/src/clients/circuit-breaker.ts` | TẠO MỚI — Circuit breaker |
| `services/main-service/src/guards/jwt-auth.guard.ts` | SỬA — Dùng JWKS thay vì shared secret |
| `services/main-service/src/kafka/iam-events.consumer.ts` | TẠO MỚI — Kafka consumer |
| `services/main-service/test/pact/iam-consumer.pact.spec.ts` | TẠO MỚI — Consumer contract |
| `services/iam-service/test/pact/iam-provider.pact.spec.ts` | TẠO MỚI — Provider verification |
| `docker-compose.yml` | SỬA — Thêm Kafka, IAM DB, IAM service |
| `api-gateway/nginx/conf.d/default.conf` | TẠO MỚI — Route splitting |
| `.github/workflows/pact.yml` | TẠO MỚI — Contract testing CI |
| `.gitignore` | SỬA — Thêm keys/*.pem |

### Thứ tự triển khai

```
Tuần 1: Setup & Groundwork
├── Day 1: Monorepo restructure (Turborepo), shared-types package
├── Day 2: IAM service NestJS project setup, Prisma schema
├── Day 3: RS256 JWT implementation + JWKS endpoint
├── Day 4: Copy auth/users/permissions modules từ monolith → IAM service
└── Day 5: Unit tests cho JWT, Users, Auth modules

Tuần 2: gRPC & Kafka
├── Day 1: Protobuf definition, gRPC server implementation
├── Day 2: gRPC client in Main service, IamClientModule
├── Day 3: Kafka setup (Docker Compose), producer in IAM
├── Day 4: Kafka consumer in Main service, event handlers
└── Day 5: Integration tests (gRPC roundtrip, Kafka produce/consume)

Tuần 3: Database Migration & Testing
├── Day 1: Phase B — Logical separation (separate Prisma clients)
├── Day 2: Phase C — Physical separation (new IAM DB, data migration)
├── Day 3: Pact consumer tests (Main service)
├── Day 4: Pact provider verification (IAM service)
└── Day 5: End-to-end test (full flow: login → token → validate → order)

Tuần 4: Deployment & Cutover
├── Day 1: Docker build, Docker Compose full stack
├── Day 2: Shadow traffic mode — compare monolith vs IAM service
├── Day 3: Canary 5% → 25% → 50% → 90%
├── Day 4: 100% traffic cutover
└── Day 5: Cleanup, monitoring, documentation
```

---

## Pitfalls & Gotchas

### 1. SAI: JOIN cross-database

```sql
-- IMPOSSIBLE sau khi tách DB
SELECT o.*, u.name FROM main_db.orders o
JOIN iam_db.users u ON o.user_id = u.id;
```

**Đúng:** Query orders từ local DB, batch fetch users qua gRPC, merge trong application code.

### 2. SAI: Gọi gRPC đồng bộ cho mọi request

```typescript
// WRONG — gọi gRPC cho MỌI request → latency tăng 50-100ms mỗi request
async validateRequest(req) {
  const result = await this.iamClient.validateToken(req.token); // 50ms
  // ... handle request
}
```

**Đúng:** Cache token validation result (1 phút TTL). Với 100 request/giây từ cùng 1 user, chỉ cần 1 gRPC call/phút thay vì 6000 calls/phút.

### 3. SAI: Quên key rotation strategy

```typescript
// WRONG — hardcode 1 key, không bao giờ đổi
const privateKey = fs.readFileSync('keys/private.pem');
// Dùng suốt đời → nếu bị leak, phải emergency rotation + force logout tất cả users
```

**Đúng:** JWKS endpoint với multiple keys, rotation mỗi 90 ngày, overlap period cho old tokens.

### 4. SAI: Không có contract testing

```
IAM dev: "Tôi đổi response field từ userId sang user_id"
Main dev: "Sao API bị vỡ?! Tôi không được thông báo"
```

**Đúng:** Pact contract → IAM CI fail khi response không match consumer expectation → phát hiện TRƯỚC khi deploy.

### 5. SAI: Tách quá nhiều service cùng lúc

```
Sprint 1: Tách IAM + Catalog + Trading + Marketing
→ 4 services mới + 4 databases mới + N gRPC connections + Kafka topics
→ Debugging nightmare, rollback impossible
```

**Đúng:** Strangler Fig — tách 1 service/sprint, stabilize, rồi mới tách tiếp.

### 6. SAI: Event ordering không đảm bảo

```
Event 1: iam.user.registered (userId=abc)
Event 2: iam.user.banned (userId=abc)
→ Nếu Event 2 đến trước Event 1 → user bị tạo SAU khi bị ban → inconsistency
```

**Đúng:** Kafka partition by userId → tất cả events cùng userId xử lý tuần tự trong cùng 1 partition.

### 7. SAI: Không có circuit breaker

```
IAM service down 5 giây
→ Main service gửi 10,000 gRPC requests → tất cả timeout
→ Main service thread pool exhausted → Main service cũng down
→ Cascading failure
```

**Đúng:** Circuit breaker — sau 5 failed requests, ngắt mạch 30 giây, trả về cached result hoặc graceful degradation.

### 8. SAI: Private key trong Docker image

```dockerfile
# NEVER DO THIS
COPY keys/private.pem /app/keys/private.pem
# Docker image có thể bị pull bởi bất kỳ ai có registry access
```

**Đúng:** Mount private key qua Docker secrets hoặc Kubernetes secrets — không bao giờ copy vào image.

### 9. SAI: Idempotency không được đảm bảo

```
Kafka consumer xử lý iam.seller.approved → tạo shop
Kafka redelivery (vì consumer crash) → tạo shop LẦN NỮA → duplicate shop!
```

**Đúng:** Mỗi event có `eventId` unique. Consumer track đã xử lý eventId nào. Skip duplicates.

### 10. SAI: Không có fallback khi IAM down

```typescript
// User đang browse products → cần validate token → IAM down → 500 error
// WRONG: User không thể xem sản phẩm dù không cần auth
```

**Đúng:** Phân biệt endpoints cần auth và không cần auth. Public endpoints (browse products, search) không cần validate token. Khi IAM down, chỉ ảnh hưởng endpoints cần auth (checkout, profile).

---

## Interview HOT Questions

### 1. Tại sao tách IAM trước, không phải Order hay Catalog?

**Trả lời mẫu:**

IAM là bounded context có **afferent coupling = 0** — nó không phụ thuộc vào bất kỳ context nào khác, trong khi mọi context khác đều phụ thuộc IAM. Điều này có nghĩa khi tách IAM, code bên trong IAM service gần như KHÔNG CẦN thay đổi — chỉ cần các service khác chuyển từ direct database query sang gRPC call.

Nếu tách Order trước: Order phụ thuộc User (cần biết ai đặt), Product (cần biết giá + tồn kho), Payment (cần xử lý thanh toán), Coupon (cần áp mã giảm giá). Phải giải quyết distributed transaction giữa 4-5 services cùng lúc — quá phức tạp cho lần tách đầu tiên.

IAM cũng có lợi thế security: tách riêng = attack surface nhỏ hơn, audit riêng, compliance dễ hơn.

### 2. gRPC vs REST trade-off?

**Trả lời mẫu:**

REST phù hợp cho **external API** (client → server) vì: browser hỗ trợ native, dễ debug với curl/Postman, caching HTTP tự nhiên (GET + ETags), API documentation dễ viết (OpenAPI/Swagger).

gRPC phù hợp cho **internal API** (service → service) vì: Protobuf serialization nhỏ hơn JSON 3-10 lần, HTTP/2 multiplexing giảm connection overhead, type safety compile-time từ .proto file, hỗ trợ streaming native.

Trade-off của gRPC: khó debug (binary protocol), cần proxy cho browser (gRPC-Web), learning curve cao hơn, ecosystem tooling ít hơn REST.

Quyết định: **REST cho external, gRPC cho internal**. Trong tương lai nếu cần real-time feature (live chat, live bidding), gRPC streaming là lựa chọn tốt hơn WebSocket về type safety.

### 3. HS256 vs RS256?

**Trả lời mẫu:**

HS256 là **symmetric** — cùng 1 secret cho cả sign và verify. Phù hợp monolith (chỉ 1 nơi cần biết secret). Nhưng trong microservices, nếu service A (không cần sign) biết secret → nó có khả năng forge token → vi phạm principle of least privilege.

RS256 là **asymmetric** — private key (sign) chỉ IAM giữ, public key (verify) distribute tự do qua JWKS endpoint. Service khác CHỈ CÓ THỂ verify, KHÔNG THỂ forge.

Performance: HS256 nhanh hơn ~10x cho sign operation, nhưng trong thực tế sign chỉ xảy ra khi login (1 lần), verify xảy ra mỗi request. Verify RS256 vẫn dưới 1ms — không đáng lo.

Key rotation: HS256 phải đổi secret ở TẤT CẢ services cùng lúc (coordination nightmare). RS256 chỉ cần IAM generate new key pair, publish qua JWKS, services tự fetch.

### 4. Strangler Fig pattern hoạt động ra sao?

**Trả lời mẫu:**

Strangler Fig là pattern migrate từ monolith sang microservices **dần dần**, lấy tên từ loại cây ký sinh bao quanh cây chủ rồi thay thế hoàn toàn.

Quy trình: (1) Chọn 1 bounded context (IAM), (2) Xây service mới song song với monolith, (3) Route traffic dần dần: shadow mode → canary 5% → 25% → 50% → 100%, (4) Sau khi 100%, remove code cũ từ monolith.

Ưu điểm so với big-bang rewrite: rủi ro thấp hơn (mỗi bước nhỏ, rollback dễ), không cần maintain 2 hệ thống hoàn chỉnh, team chỉ cần hiểu 1 bounded context thay vì toàn bộ.

Thách thức: phải setup API gateway (Nginx/Kong) để route split, phải handle giai đoạn transitional khi cả monolith và microservice cùng tồn tại, monitoring phải cover cả 2 systems.

### 5. Distributed transaction sau khi tách service?

**Trả lời mẫu:**

Trong monolith, dùng database ACID transaction — 1 transaction cover nhiều tables. Sau khi tách, KHÔNG THỂ dùng database transaction xuyên 2 services (2 databases khác nhau).

Có 3 approach:

**Saga Pattern (Choreography):** Mỗi service publish event khi hoàn thành bước của mình. Service tiếp theo consume event và thực hiện bước tiếp. Nếu thất bại → publish compensating event để rollback các bước trước. Ưu điểm: loosely coupled, no central coordinator. Nhược điểm: khó debug, khó hiểu flow tổng thể.

**Saga Pattern (Orchestration):** Có 1 Saga Orchestrator điều phối thứ tự các bước. Nếu step N thất bại, orchestrator gọi compensating actions cho step N-1, N-2, ... Ưu điểm: flow rõ ràng, dễ debug. Nhược điểm: single point of failure (orchestrator), tight coupling.

**Two-Phase Commit (2PC):** Coordinator hỏi tất cả participants "sẵn sàng commit?", nếu ALL YES → commit, nếu ANY NO → rollback. Ưu điểm: strong consistency. Nhược điểm: blocking protocol, không scale, single point of failure.

Cho Flash Sale project: dùng **Choreography Saga** với Kafka events — đơn giản nhất, phù hợp team nhỏ, loosely coupled. 2PC không dùng vì blocking và không scale.

### 6. Làm sao đảm bảo data consistency khi không có FK cross-service?

**Trả lời mẫu:**

Chấp nhận **eventual consistency** thay vì strong consistency. Cụ thể:

1. **Event-driven sync:** Khi IAM xoá user, publish event `iam.user.deleted`. Trading service consume → soft-delete orders. Marketing service consume → deactivate coupons. Có delay nhưng cuối cùng consistent.

2. **Idempotent consumers:** Kafka có thể deliver event nhiều lần (at-least-once). Consumer phải track eventId đã xử lý để tránh xử lý trùng.

3. **Graceful degradation:** Nếu userId tồn tại trong orders nhưng không tồn tại trong IAM (orphan) → hiển thị "Deleted User" thay vì crash. Financial records (orders, payments) KHÔNG BAO GIỜ bị xoá dù user bị xoá — compliance requirement.

4. **Periodic reconciliation job:** Chạy batch job hàng đêm, so sánh userIds trong orders với userIds trong IAM, phát hiện orphan records, gửi alert.

### 7. Kafka vs RabbitMQ cho event-driven architecture?

**Trả lời mẫu:**

RabbitMQ là **message queue** — message được consume 1 lần rồi xoá. Phù hợp cho **task distribution** (worker queue pattern) và **RPC** (request-reply).

Kafka là **event log** — message được lưu lại (configurable retention), nhiều consumer groups có thể đọc cùng message. Phù hợp cho **event streaming**, **event sourcing**, **analytics**.

Chọn Kafka cho Flash Sale vì: (1) Event replay — khi thêm service mới, replay tất cả events để build state từ đầu, (2) Multiple consumers — 1 event `iam.user.registered` consumed bởi Email, Analytics, Marketing services, (3) Ordering guarantee — partition by userId đảm bảo events cùng user xử lý tuần tự, (4) Throughput — Kafka handle hàng triệu events/giây, phù hợp flash sale burst traffic.

Trade-off: Kafka operational complexity cao hơn (ZooKeeper/KRaft, partition management, consumer group rebalancing). Nếu chỉ cần simple task queue, RabbitMQ đơn giản hơn nhiều.

### 8. Circuit breaker pattern giải quyết vấn đề gì?

**Trả lời mẫu:**

Circuit breaker ngăn **cascading failure** trong distributed system. Khi service A gọi service B, nếu B down:

Không có circuit breaker: A tiếp tục gửi request → tất cả timeout → A thread pool exhausted → A cũng down → các service phụ thuộc A cũng down → **domino effect**.

Có circuit breaker: Sau N lần thất bại liên tiếp (threshold), circuit "OPEN" — request bị reject NGAY LẬP TỨC, không gửi đến B. Sau timeout (30s), chuyển sang "HALF-OPEN" — cho 1 request đi qua thử. Nếu thành công → "CLOSED" (trở lại bình thường). Nếu thất bại → "OPEN" lại.

Kết hợp với **fallback strategy**: khi circuit open, trả về cached result hoặc default response thay vì error. Ví dụ: IAM down → trả về cached user info (có thể stale nhưng tốt hơn 500 error).

### 9. Tại sao cần JWKS endpoint thay vì share public key qua file?

**Trả lời mẫu:**

Share file: mỗi khi rotate key → phải deploy lại TẤT CẢ services (cần update file). Nếu có 10 services → 10 deployments → coordination nightmare.

JWKS endpoint: services tự fetch public keys từ HTTP endpoint. Khi rotate key → chỉ cần update IAM service. Các services khác tự fetch key mới trong lần cache refresh tiếp theo (5 phút). Zero coordination.

JWKS cũng hỗ trợ **multiple keys** (key rotation overlap period). JWT header chứa `kid` (key ID) → service verify biết dùng public key nào. Trong file-based approach, chỉ có 1 key → rotation gây force logout tất cả users.

### 10. Làm sao monitor distributed system sau khi tách microservice?

**Trả lời mẫu:**

Ba trụ cột observability (đã setup Phase 15):

1. **Logs:** Mỗi service push structured logs (JSON) → Logstash → Elasticsearch. Quan trọng nhất là **correlation ID** — mỗi request từ gateway gán 1 UUID, truyền qua tất cả services → có thể trace toàn bộ journey của 1 request xuyên services.

2. **Metrics:** Mỗi service expose Prometheus metrics. Grafana dashboard per-service: request rate, error rate, latency percentiles (RED method). Dashboard cross-service: gRPC call latency, Kafka consumer lag, circuit breaker state.

3. **Distributed Tracing** (Phase 19 — OpenTelemetry): Mỗi request tạo 1 trace với nhiều spans. Span 1: API Gateway → Main Service. Span 2: Main Service → IAM gRPC ValidateToken. Span 3: IAM → PostgreSQL query. Visualize trên Jaeger/Tempo → thấy rõ bottleneck.

Alert quan trọng sau tách service:
- IAM gRPC error rate > 1% → page on-call
- Kafka consumer lag > 10,000 → consumers không kịp xử lý
- Circuit breaker OPEN → downstream service down
- JWKS endpoint unavailable → token verification sẽ fail sau khi cache hết hạn
