# Phase 14 — Feature Flags & Zero-downtime Deploy (Design Spec)

> **Status:** Approved (brainstorm — 2026-05-28). Implementation plan tới sẽ được tách riêng.
> **Stage:** 2 — Production Hardening
> **Dependencies:** Phase 13 (ShutdownService, /health/live, /health/ready, PgBouncer)
> **Stack:** NestJS 11, Prisma 7, PostgreSQL 16 (qua PgBouncer), Redis 7, Kubernetes
> **Supersedes:** `.agents/implementation/impl_phase14.md` (viết trước Phase 13, một số chỗ outdated)

---

## 0. Mục tiêu

Cuối Phase 14 hệ thống có:

1. **Feature Flag system enterprise-grade** — runtime toggle / canary release / kill switch mà không cần redeploy.
2. **Kubernetes manifests** cho zero-downtime rolling deploy, leverage Phase 13 graceful shutdown.
3. **Expand-Contract migration discipline** được codify thành docs + pre-commit guard cho mọi schema change về sau.

**Out of scope** (defer hoặc thuộc phase khác):
- Multivariate / segment-rule engine flags (over-engineering ở giai đoạn này).
- Frontend SSE realtime push của flag updates (TTL 60s + bootstrap endpoint đủ).
- Blue-Green deploy implementation (chỉ ADR + docs — không có 2x infra budget).
- Helm chart (Kustomize đủ cho mid-size mono).
- Admin UI page (CRUD qua Swagger / Postman ban đầu).
- A/B experiment tracking & data warehouse (Phase 18+).

---

## 1. Architecture Decisions

### 1.1 Hybrid PG + Redis (ADR-014)

| | Redis-only | PG-only | **Hybrid (chọn)** |
|---|---|---|---|
| Latency (eval) | μs (cache) | ms (DB read) | μs (L1) |
| Source of truth | Redis (volatile) | PG (durable) | **PG** |
| Audit native | Không | Có (DB row history) | **Có** |
| Restart resilience | Phantom flag risk | Slow boot | **Warm L1 từ PG, fast eval** |
| Operational risk | Redis maintenance = mất data | Cache stampede | Cân bằng |

→ **PG = source of truth, Redis = cache layer.** Read path 2-tier (L1 memory → L2 Redis → PG). Write path luôn PG-first, sau đó invalidate cache.

### 1.2 Pub/Sub invalidation, không TTL-only (ADR-015)

Kill-switch propagation lag là rủi ro chính. TTL 5s → trong 5s "flash sale oversell" tiếp tục bán. Pub/Sub broadcast `feature-flags:invalidate` → mọi instance receive trong <100ms.

TTL 60s vẫn giữ làm **safety net** cho trường hợp Pub/Sub message bị lost (instance restart, network blip).

### 1.3 Fail-closed default, graceful degradation

- Boot fail nếu PG/Redis không reachable (fail-fast khi khởi tạo).
- Runtime: L1 cache luôn available sau boot warm → Redis down KHÔNG ảnh hưởng eval.
- Cache miss + Redis down → repository đọc thẳng PG (slow path, log warn + metric).
- Cache miss + Redis + PG down → return `false` (fail-closed), log error, alert qua metric `feature_flag_eval_errors_total{source=pg}`.

### 1.4 Kubernetes deploy target (ADR-017)

PM2 cluster mode loại bỏ — K8s đã handle multi-instance qua `replicas`. Tận dụng Phase 13 ShutdownService + `/health/{live,ready}` đã có sẵn.

### 1.5 Expand-Contract bắt buộc cho mọi schema change về sau (ADR-016)

Rolling deploy → mixed versions chạy đồng thời. Mọi migration phá backward-compat (RENAME COLUMN, DROP COLUMN, SET NOT NULL bừa, CREATE INDEX không CONCURRENTLY) **sẽ fail rollout**. Codify thành pre-commit guard script.

---

## 2. Feature Flags — Detailed Design

### 2.1 Module layout

```
backend/src/core/feature-flags/
├── feature-flags.module.ts          # @Global module + APP_GUARD wiring
├── feature-flags.service.ts         # Public API: isEnabled, list/get/create/update/delete
├── feature-flags.repository.ts      # Prisma access (PG truth)
├── feature-flags.cache.ts           # 2-tier (L1 Map + L2 Redis hash)
├── feature-flags.pubsub.ts          # Redis Pub/Sub invalidation publisher + subscriber
├── feature-flags.evaluator.ts       # Pure function: evaluate(flag, ctx) → boolean
├── feature-flags.defaults.ts        # Config-as-code seed list
├── feature-flag.decorator.ts        # @FeatureFlag('name')
├── feature-flag.guard.ts            # Endpoint gating (404 on disabled — info hiding)
├── feature-flags.metrics.ts         # Prometheus counters
├── feature-flags.config.ts          # Joi-validated env (cache TTL, channel name)
└── types.ts

backend/src/modules/admin/
├── admin.module.ts                   # New module — admin endpoints aggregator
├── feature-flags-admin.controller.ts # CRUD + audit history endpoints
└── dto/feature-flag.dto.ts           # class-validator DTOs

backend/prisma/models/feature-flag.prisma  # New schema file (multi-file pattern)
```

### 2.2 Prisma schema

```prisma
model FeatureFlag {
  id                String   @id @default(uuid()) @db.Uuid
  name              String   @unique @db.VarChar(64)
  description       String?  @db.Text
  enabled           Boolean  @default(false)
  rolloutPercentage Int      @default(0)
  allowedUserIds    String[] @default([])
  allowedRoles      String[] @default([])
  clientVisible     Boolean  @default(false)        // Whitelist cho bootstrap endpoint
  killSwitch        Boolean  @default(false)        // Critical tag → alert on toggle
  version           Int      @default(1)            // Optimistic lock
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  createdById       String   @db.Uuid
  updatedById       String   @db.Uuid

  @@index([enabled])
  @@map("feature_flag")
}
```

Constraints (raw SQL trong migration):
- `CHECK (rolloutPercentage >= 0 AND rolloutPercentage <= 100)`
- `CHECK (name ~ '^[a-z][a-z0-9_]{2,63}$')`

Audit trail: **reuse `AuditLog`** existing table (Phase 0/3 đã có). Mỗi create/update/delete tạo 1 `AuditLog` entry với `entityType='feature_flag'`, `entityId=flag.id`, `diff` JSONB chứa `{from, to}` per-field.

### 2.3 Cache topology

```
Read path                                 Write path
─────────                                 ──────────
Request                                   Admin API POST/PATCH/DELETE
   │                                            │
   ▼ (~1μs)                                     ▼
┌─────────────┐                          ┌─────────────────┐
│ L1: Map<>   │ ← always available       │ Repository.save │
│ per instance│   after boot warm        │ (PG UPDATE,     │
└──────┬──────┘                          │  version++)     │
  miss │ (next read)                     └────────┬────────┘
   ▼   │                                          ▼
┌─────────────┐                          ┌─────────────────┐
│ L2: Redis   │                          │ AuditLog insert │
│ HGET cache  │                          └────────┬────────┘
│ (60s TTL)   │                                   ▼
└──────┬──────┘                          ┌─────────────────┐
  miss │                                 │ Pub/Sub PUBLISH │ ──┐
   ▼   │                                 │ feature-flags:  │   │ broadcast
┌─────────────┐                          │ invalidate      │   ▼
│ PG SELECT   │                          └─────────────────┘  All instances
└──────┬──────┘                                                receive:
   ▼   │                                                       1. DEL L1[name]
backfill L2 + L1                                               2. DEL L2[name]
                                                               3. next read reloads
```

**L1 cache (`Map<string, FeatureFlag>`)**:
- No TTL — chỉ invalidated qua Pub/Sub events.
- Boot: `repository.findAll()` → fill L1 (single PG query, ~ms).
- Memory footprint: ~50 flags × ~500 bytes = 25KB / instance. Negligible.

**L2 cache (Redis hash `feature:flags:cache`)**:
- TTL 60s per entry (safety net).
- HGET / HSET (atomic).

**Pub/Sub channel**: `feature-flags:invalidate`
- Message payload: `{flagName: string, version: number, action: 'updated'|'deleted'}`
- Subscriber per instance trong `feature-flags.pubsub.ts`.

### 2.4 Evaluation logic (pure function — `evaluator.ts`)

```ts
export type EvalContext = { userId?: string; role?: string };

export function evaluate(flag: FeatureFlag | null, ctx: EvalContext): boolean {
  if (!flag) return false;                                                // not found → fail-closed
  if (!flag.enabled) return false;
  if (ctx.userId && flag.allowedUserIds.includes(ctx.userId)) return true;
  if (ctx.role && flag.allowedRoles.includes(ctx.role)) return true;
  if (flag.rolloutPercentage >= 100) return true;
  if (flag.rolloutPercentage > 0 && ctx.userId) {
    const hash = sha256(`${flag.name}:${ctx.userId}`);
    const bucket = parseInt(hash.substring(0, 8), 16) % 100;
    return bucket < flag.rolloutPercentage;
  }
  return false;
}
```

Pure function → unit-testable không cần mock Redis/PG (theo project convention: smoke scripts, không jest).

### 2.5 Concurrency — optimistic locking

```sql
UPDATE feature_flag
SET enabled=$1, rolloutPercentage=$2, ..., version = version + 1
WHERE id = $3 AND version = $4
```

Mismatch → 0 rows affected → throw `ConflictException` (HTTP 409). Client refresh + retry.

### 2.6 Decorator + Guard

```ts
// feature-flag.decorator.ts
export const FEATURE_FLAG_KEY = 'feature_flag';
export const FeatureFlag = (name: string) => SetMetadata(FEATURE_FLAG_KEY, name);

// feature-flag.guard.ts (registered as APP_GUARD)
async canActivate(ctx: ExecutionContext): Promise<boolean> {
  const flagName = this.reflector.get<string>(FEATURE_FLAG_KEY, ctx.getHandler());
  if (!flagName) return true;
  const req = ctx.switchToHttp().getRequest();
  const enabled = await this.service.isEnabled(flagName, {
    userId: req.user?.id,
    role: req.user?.role,
  });
  if (!enabled) throw new NotFoundException();  // 404, not 403 — info hiding
  return true;
}
```

Global guard nhưng chỉ kích hoạt khi endpoint có `@FeatureFlag()`. Non-decorated routes pass through.

### 2.7 Admin API surface

```
GET    /api/v1/admin/feature-flags                  List all (paginate)
GET    /api/v1/admin/feature-flags/:name            Get one
POST   /api/v1/admin/feature-flags                  Create (idempotent: duplicate name → 409)
PATCH  /api/v1/admin/feature-flags/:name            Update (require version for optimistic lock)
DELETE /api/v1/admin/feature-flags/:name            Delete (hard delete OK — audit lưu lại)
GET    /api/v1/admin/feature-flags/:name/audit      Audit history (cursor-paginate via AuditLog)
```

Guards: `JwtAuthGuard` → `RolesGuard('ADMIN')`.

DTO validation theo class-validator (đã có sẵn trong project). Name regex `^[a-z][a-z0-9_]{2,63}$`.

### 2.8 Bootstrap endpoint cho frontend

```
GET /api/v1/feature-flags/bootstrap
Authorization: Bearer <user JWT>  (or anonymous for public flags)

Response 200:
{
  "flags": {
    "new_checkout_flow": true,
    "enable_review_images": false
  },
  "evaluatedAt": "2026-05-28T...Z"
}
```

- Chỉ trả flag có `clientVisible=true` → security (không leak feature roadmap).
- Eval theo userId+role của caller → deterministic per-user.
- Response cached per `(userId, version-snapshot)` ở Redis 60s.
- Frontend gọi 1 lần khi mount app + revalidate on focus / periodic.

### 2.9 Config-as-code defaults

```ts
// feature-flags.defaults.ts
export const DEFAULT_FLAGS: ReadonlyArray<FeatureFlagSeed> = [
  {
    name: 'flash_sale_kill_switch',
    description: 'Kill switch — set enabled=false khi phát hiện oversell',
    enabled: true,
    rolloutPercentage: 100,
    killSwitch: true,
    clientVisible: false,
  },
  {
    name: 'new_search_algorithm',
    description: 'Elasticsearch v2 ranking (canary)',
    enabled: false,
    rolloutPercentage: 0,
    clientVisible: false,
  },
  {
    name: 'loyalty_program',
    description: 'Loyalty cho seller (role-gated)',
    enabled: true,
    rolloutPercentage: 0,
    allowedRoles: ['SELLER'],
    clientVisible: true,
  },
  {
    name: 'enable_review_images',
    description: 'Upload ảnh review (gradual rollout)',
    enabled: true,
    rolloutPercentage: 50,
    clientVisible: true,
  },
  {
    name: 'new_checkout_flow',
    description: 'A/B test checkout flow mới',
    enabled: true,
    rolloutPercentage: 50,
    clientVisible: true,
  },
];
```

**Upsert behavior** trong `OnModuleInit`:
- Flag chưa tồn tại trong PG → insert.
- Flag đã tồn tại → KHÔNG override `enabled`/`rolloutPercentage` (admin có thể đã điều chỉnh).
- Update `description` nếu thay đổi (codebase là source of truth cho description).

### 2.10 Prometheus metrics

| Metric | Type | Labels | Mục đích |
|---|---|---|---|
| `feature_flag_evaluations_total` | Counter | `flag`, `decision` | Eval count + distribution |
| `feature_flag_cache_hits_total` | Counter | `layer` (l1/l2/pg) | Cache efficiency |
| `feature_flag_invalidations_total` | Counter | `flag`, `reason` (update/delete) | Pub/Sub broadcast events |
| `feature_flag_eval_errors_total` | Counter | `source` (redis/pg) | Degradation alert |
| `feature_flag_kill_switch_toggles_total` | Counter | `flag`, `new_state` | Critical operation audit |

Integrate qua existing `observability/` module (Phase 13).

### 2.11 Sử dụng trong business code

```ts
// Kill switch flash sale
async purchaseFlashSaleItem(userId: string, ...) {
  const armed = await this.featureFlags.isEnabled('flash_sale_kill_switch', { userId });
  if (!armed) throw new ServiceUnavailableException('Flash sale tạm dừng');
  // ... normal logic
}

// Canary search
async search(q: string, userId?: string) {
  const useV2 = await this.featureFlags.isEnabled('new_search_algorithm', { userId });
  return useV2 ? this.esV2.search(q) : this.esV1.search(q);
}

// Endpoint gating
@Post(':reviewId/images')
@FeatureFlag('enable_review_images')
async uploadReviewImage(...) { /* ... */ }
```

---

## 3. Kubernetes Deploy — Detailed Design

### 3.1 File layout

```
backend/
├── Dockerfile                  # Multi-stage build
└── .dockerignore

deploy/k8s/
├── base/
│   ├── kustomization.yaml
│   ├── namespace.yaml
│   ├── deployment.yaml
│   ├── service.yaml
│   ├── ingress.yaml
│   ├── configmap.yaml
│   ├── secret.example.yaml
│   ├── pdb.yaml
│   ├── hpa.yaml
│   └── serviceaccount.yaml
└── overlays/
    ├── dev/kustomization.yaml
    ├── staging/kustomization.yaml
    └── prod/kustomization.yaml
```

### 3.2 Dockerfile (multi-stage)

```dockerfile
# Stage 1: deps
FROM node:20-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY backend/package.json ./backend/
COPY packages/ ./packages/
RUN pnpm install --frozen-lockfile

# Stage 2: build
FROM deps AS build
COPY backend/ ./backend/
WORKDIR /app/backend
RUN pnpm prisma generate && pnpm build

# Stage 3: runtime
FROM node:20-alpine AS runtime
RUN apk add --no-cache tini && \
    addgroup -g 1001 nodejs && \
    adduser -D -u 1001 -G nodejs nestjs
WORKDIR /app
COPY --from=build --chown=nestjs:nodejs /app/backend/dist ./dist
COPY --from=build --chown=nestjs:nodejs /app/backend/node_modules ./node_modules
COPY --from=build --chown=nestjs:nodejs /app/backend/package.json ./
COPY --from=build --chown=nestjs:nodejs /app/backend/prisma ./prisma
USER nestjs
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
```

**Key decisions:**
- Multi-stage → final image ~150MB.
- `tini` PID 1 → SIGTERM forward chuẩn tới Node (without tini, Node là PID 1 ignore default signal handlers).
- Non-root user (uid 1001) → security hardening prep cho Phase 16.

### 3.3 Deployment manifest

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: flash-sale-api
  labels: {app: flash-sale-api}
spec:
  replicas: 3
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0      # PDB enforce — không bao giờ < 100% available
      maxSurge: 1            # Spin up 1 new pod trước khi tear old
  selector:
    matchLabels: {app: flash-sale-api}
  template:
    metadata:
      labels: {app: flash-sale-api}
    spec:
      serviceAccountName: flash-sale-api
      terminationGracePeriodSeconds: 45    # = 15s preStop + 27s shutdown + 3s buffer
      containers:
        - name: api
          image: registry.example.com/flash-sale-api:${IMAGE_TAG}
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 3000
              name: http
          envFrom:
            - configMapRef: {name: flash-sale-api-config}
            - secretRef: {name: flash-sale-api-secret}
          resources:
            requests: {cpu: 500m, memory: 512Mi}
            limits:   {cpu: 2000m, memory: 1Gi}
          readinessProbe:
            httpGet: {path: /health/ready, port: http}
            periodSeconds: 5
            failureThreshold: 3
            timeoutSeconds: 3
          livenessProbe:
            httpGet: {path: /health/live, port: http}
            periodSeconds: 10
            failureThreshold: 3
            initialDelaySeconds: 20
            timeoutSeconds: 3
          lifecycle:
            preStop:
              exec:
                command: ["/bin/sh", "-c", "sleep 15"]
          securityContext:
            runAsNonRoot: true
            runAsUser: 1001
            readOnlyRootFilesystem: true
            allowPrivilegeEscalation: false
            capabilities:
              drop: ["ALL"]
```

### 3.4 Shutdown timing (critical)

```
T=0   K8s rolling update → Pod gets termination
T=0   Parallel:
      a) Pod removed from Service endpoints (kube-proxy update)
      b) preStop hook starts (sleep 15s)
T=0-5 iptables rules propagate cluster-wide
T=15  preStop done → SIGTERM sent
T=15  Phase 13 ShutdownService:
        Phase 1 (2s):  ready=false, drain HTTP keepalive
        Phase 2 (20s): wait in-flight, close consumers
        Phase 3 (5s):  close PG/Redis/RabbitMQ pools
T=42  Process exit
T=45  terminationGracePeriodSeconds (last-resort SIGKILL)
```

`terminationGracePeriodSeconds` ≥ `preStop` + shutdown budget + buffer. Nếu < → K8s SIGKILL giữa shutdown → mất in-flight.

### 3.5 PodDisruptionBudget

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: flash-sale-api
spec:
  minAvailable: 2          # Node drain / cluster upgrade không thể kill all 3
  selector:
    matchLabels: {app: flash-sale-api}
```

### 3.6 HPA

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: flash-sale-api
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: flash-sale-api
  minReplicas: 3
  maxReplicas: 20
  metrics:
    - type: Resource
      resource: {name: cpu, target: {type: Utilization, averageUtilization: 70}}
    - type: Resource
      resource: {name: memory, target: {type: Utilization, averageUtilization: 80}}
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300    # Tránh thrash
    scaleUp:
      stabilizationWindowSeconds: 60
```

### 3.7 Ingress (cert-manager + TLS)

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: flash-sale-api
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/proxy-body-size: "10m"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "30"
    nginx.ingress.kubernetes.io/limit-rps: "100"
spec:
  ingressClassName: nginx
  tls:
    - hosts: [api.flashsale.vn]
      secretName: flash-sale-tls
  rules:
    - host: api.flashsale.vn
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: flash-sale-api
                port: {number: 3000}
```

### 3.8 Kustomize overlay structure

`base/` = shared manifests. `overlays/{dev,staging,prod}/` patch:
- `replicas` (1/2/3)
- `resources` (smaller in dev)
- `image tag` (env-specific)
- `ingress host` (api.dev / api.staging / api.flashsale.vn)
- ConfigMap values (LOG_LEVEL, etc.)

### 3.9 Defer (ngoài scope Phase 14)

- Cluster provisioning (kubeadm/EKS/GKE)
- CI/CD pipeline (build → push registry → kubectl apply) → Phase 17 hoặc dedicated CI phase
- External Secrets Operator / Sealed Secrets → Phase 16 (security hardening)
- NetworkPolicy hardening → Phase 16
- Service mesh (Istio/Linkerd) → Stage 3 microservices

---

## 4. Expand-Contract Migration Strategy

### 4.1 Deliverables

```
docs/architecture/expand-contract-migration.md   # Main guide
docs/adr/ADR-016-expand-contract-required.md     # Architectural decision
backend/scripts/migration/check-safe-migration.sh
backend/scripts/migration/README.md
.husky/pre-commit                                 # Wire check vào git hook
```

### 4.2 Doc structure (`expand-contract-migration.md`)

Sections:
1. Problem statement (mixed-version rolling deploy)
2. 4-phase pattern: EXPAND → DUAL-WRITE → BACKFILL → CONTRACT
3. Worked examples:
   - **A**: Rename column (`users.fullname` → `users.display_name`)
   - **B**: Add `NOT NULL` column to large table
   - **C**: Split column (`address` → `street`+`city`+...)
   - **D**: Change column type
4. Forbidden operations table:

   | Operation | Why dangerous | Safe alternative |
   |---|---|---|
   | `RENAME COLUMN` | = DROP+ADD, old code crash | 4-phase Expand-Contract |
   | `DROP COLUMN` | Old code SELECT → crash | Wait 100% new code → DROP |
   | `SET NOT NULL` (un-backfilled) | Old code INSERT fail | Backfill → verify → SET |
   | `CREATE INDEX` (without CONCURRENTLY) | Lock entire table | `CREATE INDEX CONCURRENTLY` |
   | `ALTER COLUMN TYPE` (incompatible) | Lock-rewrite | Add new col → backfill → contract |

5. PgBouncer compatibility note (Phase 13):
   - `CREATE INDEX CONCURRENTLY` không chạy trong transaction
   - Prisma migration mặc định wrap transaction → cần tách migration riêng với `BEGIN`/`COMMIT` removal
   - Hoặc dùng `DIRECT_URL` (session mode) cho CONCURRENTLY operations

6. Per-migration checklist (incorporate vào PR template):
   - [ ] Reversible? Rollback SQL written.
   - [ ] Table > 10K rows? Batched backfill với SKIP LOCKED.
   - [ ] CONCURRENTLY index? Migration riêng, no transaction.
   - [ ] Backward compat verified? Old code path smoke test pass.
   - [ ] Pre-commit `check-safe-migration.sh` pass.

### 4.3 `check-safe-migration.sh`

Grep-based pre-commit guard. Scans `backend/prisma/migrations/**/*.sql`:

```bash
#!/usr/bin/env bash
set -euo pipefail

MIGRATIONS_DIR="${1:-backend/prisma/migrations}"
EXIT=0

scan() {
  local pattern="$1" reason="$2"
  local matches
  matches=$(grep -rEn --include='*.sql' -i "$pattern" "$MIGRATIONS_DIR" || true)
  if [[ -n "$matches" ]]; then
    echo "❌ DANGEROUS: $reason"
    echo "$matches"
    echo ""
    EXIT=1
  fi
}

scan 'RENAME COLUMN' \
  'RENAME COLUMN không backward-compat — dùng Expand-Contract 4 phases'
scan 'DROP COLUMN' \
  'DROP COLUMN: chỉ chạy khi 100% instances dùng code mới'
scan 'SET NOT NULL' \
  'SET NOT NULL: verify backfill xong (SELECT COUNT WHERE col IS NULL = 0)'
scan 'CREATE INDEX(?! CONCURRENTLY)' \
  'CREATE INDEX cần CONCURRENTLY để tránh lock table'
scan 'ALTER COLUMN .* TYPE' \
  'ALTER COLUMN TYPE: cân nhắc add-new-col + backfill thay vì in-place'

exit $EXIT
```

Husky integration (`.husky/pre-commit`):

```bash
bash backend/scripts/migration/check-safe-migration.sh || {
  echo "Migration safety check failed. Skip với --no-verify (KHÔNG khuyến nghị)."
  exit 1
}
```

### 4.4 Integrate với existing `audit-migration` skill

Project đã có slash command `audit-migration`. Tôi sẽ extend nó để gọi `check-safe-migration.sh` (skill = UX wrapper, script = engine) — single source of truth cho rules.

---

## 5. Testing Strategy

Theo project convention ([feedback_no_jest]): không jest, verify qua **tsc strict** + **smoke scripts**.

```
backend/scripts/smoke/phase-14/
├── 01-create-and-eval-flag.ts        # POST create → GET → isEnabled() match
├── 02-percentage-rollout.ts          # 50% → 1000 users → ~500 enabled (±5%)
├── 03-deterministic-hash.ts          # Same (userId, flagName) → same result
├── 04-allowlist-userid.ts            # User trong allowlist → true bất kể rollout
├── 05-allowlist-role.ts              # Role match → true (bypass rollout)
├── 06-cache-pubsub-invalidation.ts   # 2 connections: update via A → eval via B within 100ms
├── 07-optimistic-lock-conflict.ts    # Concurrent PATCH với stale version → 409
├── 08-redis-down-fallback.ts         # docker stop redis → eval still works từ L1
├── 09-pg-down-fail-closed.ts         # PG down + L1 evicted → returns false + metric
├── 10-audit-log-trail.ts             # Create/update/delete → AuditLog entries chính xác
├── 11-decorator-guard-404.ts         # @FeatureFlag → flag off → 404 (không 403)
├── 12-killswitch-integration.ts      # Set kill switch off → /flash-sale/purchase → 503
└── 13-bootstrap-endpoint.ts          # GET /bootstrap → chỉ trả flags clientVisible=true
```

K8s deploy không có smoke trong Phase 14 (cần real cluster). Defer tới khi có staging env.

---

## 6. Migration & Rollout Strategy cho Phase 14 itself

1. **Prisma migration**: Tạo bảng `feature_flag` + reuse `AuditLog`. Greenfield → không cần Expand-Contract.
2. **Backend deploy**: Standard. Default flags seeded qua `OnModuleInit` upsert (idempotent).
3. **Frontend**: Optionally consume bootstrap endpoint. Có thể defer.
4. **K8s manifests**: Tạo trong `deploy/k8s/` nhưng KHÔNG `kubectl apply` trong scope Phase 14 — cần real cluster setup.
5. **`check-safe-migration.sh`**: Add Husky hook ngay. Dogfood trên migration mới của Phase 14.

---

## 7. ADRs cần ghi nhận

```
docs/adr/
├── ADR-014-feature-flags-hybrid-pg-redis.md
├── ADR-015-feature-flags-pubsub-invalidation.md
├── ADR-016-expand-contract-required.md
└── ADR-017-k8s-stage2-deploy-target.md
```

Mỗi ADR theo Context → Options → Trade-offs → Decision → Regret format (project convention).

---

## 8. Integration với phases khác

| Phase | Integration |
|---|---|
| **13** (DONE) | ShutdownService budget alignment, /health probes |
| **15** (Observability) | FF metrics expose /metrics, alerts cho kill switch toggle + eval errors |
| **16** (Security) | Admin API behind ADMIN role (existing). K8s securityContext + Secret hardening. |
| **17** (Load test) | Benchmark FF eval ở 10K RPS → L1 cache hit ≥99.9%, p99 < 1ms |
| **18+** (Microservices) | FF service có thể extract sau (giờ giữ inline) |

---

## 9. Pitfalls đã tính trước

1. **Pub/Sub message loss** → L2 TTL 60s safety net + metric counter để detect.
2. **Race condition seed vs admin** → upsert chỉ insert nếu chưa tồn tại, không override admin changes.
3. **Optimistic lock UX** → admin client phải refresh + retry; document trong API docs.
4. **Kill switch hash đảo lộn khi rename flag** → SHA256(`${flagName}:${userId}`) — đổi flagName = đổi bucket. Đây là expected behavior, document rõ.
5. **K8s preStop sleep vs SIGTERM** → preStop chạy trước SIGTERM (K8s spec), confirmed.
6. **PgBouncer + CONCURRENTLY** → migration script dùng DIRECT_URL hoặc tách riêng (đã document trong section 4.2).
7. **Flag debt** → quy tắc: rollout 100% + ổn định 2 tuần → xóa flag + remove code check. ADR-014 ghi rule.

---

## 10. Effort estimate

| Hạng mục | Effort (rough) |
|---|---|
| 14.1 Feature Flags (code + schema + tests + ADRs) | 2-3 ngày |
| 14.2 K8s manifests + Dockerfile | 1 ngày |
| 14.3 Expand-Contract docs + script + ADR | 0.5 ngày |
| 14.4 Blue-Green ADR only | 0.5 giờ |
| Smoke tests | 0.5 ngày |
| Total | **~4-5 ngày solo dev** |

---

## 11. Open questions cho implementation plan

- Cần verify: existing `AuditLog` schema có đủ field cho FF diff không (`diff` JSONB)?
- Bootstrap endpoint có cần JWT optional (anonymous user → eval với role=null)?
- HPA dùng custom metric (RabbitMQ queue depth) ở Phase 15 — Phase 14 chỉ CPU+memory đủ.
