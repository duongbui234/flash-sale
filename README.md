# ⚡ Flash Sale E-Commerce

Enterprise-grade flash sale system built with a **Modular Monolith** architecture, designed to evolve into Microservices.

> 🎯 **Goal:** Handle 10,000+ concurrent users during flash sale events with real-time inventory management, atomic transactions, and zero overselling.

## Tech Stack

| Layer | Technology |
|---|---|
| **Backend** | NestJS + TypeScript (Strict Mode) |
| **Frontend** | Next.js + Tailwind + Zustand |
| **Database** | PostgreSQL 16 (Prisma ORM, Multi-file Schema) |
| **Cache** | Redis 7 (Cache, Lock, Rate Limit) |
| **Queue** | RabbitMQ 3 (DLQ, Saga, Outbox) |
| **Storage** | MinIO (S3-compatible, Presigned URL) |
| **Monitoring** | Winston Structured Logging |

## Project Structure

```
flash-sale/
├── backend/
│   ├── src/
│   │   ├── core/              # Infrastructure modules
│   │   │   ├── audit/         # Audit log (append-only)
│   │   │   ├── cache/         # Redis service
│   │   │   ├── database/      # Prisma ORM
│   │   │   ├── jwt/           # JWT configuration
│   │   │   ├── logger/        # Winston structured logging
│   │   │   └── storage/       # MinIO file storage
│   │   ├── common/            # NestJS pipeline
│   │   │   ├── decorators/    # @Roles, @ResponseMessage
│   │   │   ├── filters/       # HttpExceptionFilter
│   │   │   ├── guards/        # JwtAuth, Roles, RateLimit
│   │   │   ├── interceptors/  # Logging, Transform
│   │   │   ├── middleware/     # CorrelationId, RequestContext
│   │   │   └── pipes/         # Custom validation pipes
│   │   ├── shared/            # Domain types
│   │   │   ├── constants/     # Enums, role definitions
│   │   │   ├── dto/           # Pagination, Response DTOs
│   │   │   ├── types/         # TypeScript interfaces
│   │   │   └── value-objects/ # Money (Decimal precision)
│   │   ├── modules/           # Business features
│   │   │   ├── auth/          # JWT + bcrypt + refresh token
│   │   │   ├── product/       # CRUD + SKU variants
│   │   │   └── upload/        # Presigned URL upload
│   │   └── config/            # Environment validation (Joi)
│   └── prisma/                # Multi-file schema + migrations
├── frontend/                  # Next.js app
└── docker-compose.yml         # PostgreSQL, Redis, RabbitMQ, MinIO
```

## Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose

### 1. Start Infrastructure

```bash
docker compose up -d
```

This starts: PostgreSQL (5432), Redis (6379), RabbitMQ (5672/15672), MinIO (9000/9001)

### 2. Backend Setup

This project uses **pnpm workspaces**. Enable via `corepack enable && corepack prepare pnpm@latest --activate` if you don't have it.

```bash
pnpm install                              # Install all workspace deps from repo root
cd backend
cp .env.example .env                      # Configure environment variables
pnpm exec prisma migrate dev              # Run database migrations
pnpm exec prisma db seed                  # Seed sample data
pnpm --filter backend start:dev           # Start dev server → http://localhost:3000
```

From repo root you can also use the shortcut: `pnpm run dev:backend`.

### 3. API Documentation

Swagger UI available at: `http://localhost:3000/api/docs`

## Architecture Highlights

- **Clean Architecture:** Controller → Service → Repository → Database
- **Guard Chain:** JwtAuth → Permissions → Ownership → Controller
- **Money:** Integer cents (Decimal 19,4) — never Float for financial data
- **Soft Delete:** `deleted_at` for all business entities
- **Audit Log:** Append-only, fire-and-forget with auto correlationId
- **Request Tracing:** AsyncLocalStorage for correlationId propagation across async boundaries
- **Logging:** Winston structured JSON (4xx → warn, 5xx → error)
- **Rate Limiting:** Redis Sliding Window algorithm

## Roadmap

- [x] Phase 0 — Foundation (Money, Audit, Logging, Correlation ID)
- [x] Phase 1 — Project Setup (NestJS, Prisma, Docker)
- [x] Phase 2 — API Standards & Authentication (JWT, RBAC, Rate Limit)
- [ ] Phase 3 — Authorization & Access Control (Permissions, Ownership)
- [ ] Phase 4 — Seller Onboarding & Shop Management
- [ ] Phase 5 — Category & Search (Elasticsearch)
- [ ] Phase 6 — Cart & Wishlist
- [ ] Phase 7 — Flash Sale Engine (Atomic Stock, Redis Lock)
- [ ] Phase 8 — Order & Payment (Saga, Outbox)
- [ ] Phase 9 — Real-time (Socket.IO, Redis Pub/Sub)

## License

MIT
