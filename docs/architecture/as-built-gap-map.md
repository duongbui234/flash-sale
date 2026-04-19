# Flash Sale Architecture — As-Built + Gap Map

Updated: 2026-04-10  
Source references: `.agents/task-v2.md`, current codebase (`backend/`, `frontend/`, `packages/shared-types/`)

## 1) Understanding Summary
- Mục tiêu tài liệu: review kiến trúc hiện tại để chuẩn bị refactor phase tiếp theo.
- Phạm vi: Level 3 (chi tiết runtime + module + guard chain + data flow chính).
- Cách thể hiện: as-built trước, sau đó overlay gap theo `task-v2.md`.
- Trạng thái được phản ánh theo code hiện tại, không giả định phần chưa implement.
- Tập trung các trục chính: auth/authz, product, seller application, upload, infra.
- Có thêm NFR heatmap để ưu tiên refactor theo rủi ro kỹ thuật.

## 2) Assumptions
- "As-built" nghĩa là chỉ những gì đang có execution path thực tế trong runtime.
- "Gap" nghĩa là planned/chưa xong hoặc xong một phần theo `task-v2.md`.
- Đánh giá NFR theo thực trạng hiện tại, không cộng điểm cho kế hoạch tương lai.

## 3) As-Built Runtime Architecture

```mermaid
flowchart LR
  U[User Browser] --> FE[Next.js Frontend]
  FE -->|Axios + Bearer + Cookie| BE[NestJS API /api/v1]

  subgraph FEG[Frontend (as-built)]
    FE --> AP[AuthProvider + ProtectedRoute]
    FE --> ZS[Zustand Auth Store]
    FE --> UI[Modules UI: auth / product / seller-application]
  end

  subgraph BEG[Backend Runtime (as-built)]
    BE --> MW[CorrelationIdMiddleware + RequestContext ALS]
    BE --> GG[Global: ValidationPipe + HttpExceptionFilter + Transform/Logging Interceptors + RateLimitGuard]
    BE --> AM[AuthModule]
    BE --> AZ[AuthzModule]
    BE --> PM[ProductModule]
    BE --> SM[SellerApplicationModule]
    BE --> UM[UploadModule]
  end

  subgraph CORE[Core Services]
    PR[PrismaService]
    RD[RedisService]
    MN[MinioService]
    AU[AuditService]
    EV[EventEmitter2]
  end

  AM --> PR
  AM --> RD
  AM --> AZ
  AZ --> PR
  AZ --> RD
  PM --> PR
  PM --> AZ
  PM --> OW[OwnershipStrategy: Product -> Shop.ownerId]
  SM --> PR
  SM --> AU
  SM --> EV
  UM --> MN
  UM --> PR
  AU --> PR

  PR --> PG[(PostgreSQL 16)]
  RD --> RS[(Redis 7)]
  MN --> MI[(MinIO S3)]
  EV -.in-process events only.-> SM

  RQ[(RabbitMQ 3 container)]:::idle
  ES[(Elasticsearch)]:::idle
  SO[(Socket.IO)]:::idle
  classDef idle fill:#f5f5f5,stroke:#999,stroke-dasharray: 5 5;
```

## 4) Gap Overlay From `task-v2.md`

```mermaid
flowchart TB
  A[As-built Anchor\nPhase 0-3 mostly done]:::done
  B[Phase 4 Seller Onboarding\nDone core flow\nGap: ShopModule CRUD + seed update]:::partial
  C[Phase 5 Product & Upload\nDone CRUD + SKU + presigned upload\nGap: CQRS read model, cursor pagination,\nprice-change audit, SKU image flow]:::partial

  D[Phase 6 Search & DB Optimization\nIndexes + EXPLAIN + ES sync + faceted search]:::todo
  E[Phase 7 Flash Sale Concurrency\nPrewarm, virtual queue, per-user limit,\nDECRBY/lock strategy, stampede prevention]:::todo
  F[Phase 8 Order Processing & MQ\nIdempotency service, RabbitMQ consumer,\nSaga compensation, Outbox pattern]:::todo
  G[Phase 9 Payment & Schedulers\nWebhook HMAC, cron rollback, BullMQ delayed jobs]:::todo
  H[Phase 10 Realtime\nSocket.IO gateway + Redis adapter + stock push]:::todo

  I[Stage 2 Hardening\nCustom exceptions, resilience patterns,\nfeature flags, observability, security, tests/load test]:::todo
  J[Stage 3 Microservices Evolution\nIAM extraction + gRPC + API Gateway + tracing]:::todo

  A --> B --> C --> D --> E --> F --> G --> H --> I --> J

  K[Cross-cutting gap now\nNo end-to-end order path in runtime\nNo production observability baseline]:::risk
  F --> K
  I --> K

  classDef done fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20;
  classDef partial fill:#fff8e1,stroke:#f9a825,color:#8d6e00;
  classDef todo fill:#ffebee,stroke:#c62828,color:#b71c1c;
  classDef risk fill:#eceff1,stroke:#455a64,color:#263238,stroke-dasharray: 5 5;
```

## 5) NFR Heatmap (As-Built + Gap Aware)

| Domain / Module | Performance | Scale | Security | Reliability | Maintainability | Refactor note |
|---|---|---|---|---|---|---|
| Auth (JWT + refresh + blocklist) | Medium-High | Medium | High | Medium | Medium | Khá tốt; cần token-family + RS256 plan |
| AuthZ (permission cache + ownership) | High | Medium | High | Medium | High | Tốt; cần startup lock khi multi-instance |
| Product CRUD + SKU | Medium | Medium | Medium | Medium | Medium | Cần cursor + CQRS read model + cache strategy |
| Seller Application | Medium | Medium | Medium-High | Medium | Medium | Core flow ổn; thiếu shop management đầy đủ |
| Upload (MinIO presigned + dedup) | High | Medium | Medium | Medium | Medium | Thiết kế tốt; thiếu GC worker/lifecycle policy |
| API Pipeline (global guard/interceptor/filter) | Medium | Medium | Medium | Medium | Medium | Cần chuẩn hóa exception + PII sanitization |
| Redis usage (rate limit/cache/auth) | Medium | Medium | Medium | Medium | Medium | Thiếu idempotency service thống nhất |
| Order / Queue / Saga / Outbox | Low | Low | Medium | Low | Low | Gap lớn nhất; ưu tiên số 1 |
| Realtime (Socket.IO) | Low | Low | Low | Low | Low | Chưa implement |
| Search (Elasticsearch) | Low | Low | Low | Low | Low | Chưa implement |
| Observability (metrics/tracing/alerts) | Low | Low | Medium | Low | Low | Mới có logging cơ bản |
| Test & Load readiness | Low | Low | Medium | Low | Low | Chưa có coverage/service flow + k6 scenario |

Legend:
- Low: chưa sẵn sàng production cho tải flash-sale.
- Medium: có nền tảng cơ bản, cần hardening.
- High: hợp lý cho giai đoạn monolith hiện tại.

## 6) Decision Log
- DL-01: Chọn output "2 sơ đồ Mermaid + 1 bảng NFR" thay vì all-in-one.
- DL-02: As-built chỉ phản ánh execution path đang tồn tại trong code.
- DL-03: Gap overlay theo phase chain + cross-cutting risk node để ưu tiên backlog.
- DL-04: NFR chấm theo runtime hiện tại, không cộng điểm cho phần planned.

