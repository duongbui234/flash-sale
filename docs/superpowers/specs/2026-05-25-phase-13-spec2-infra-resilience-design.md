# Phase 13 — Spec 2: Infra-Layer Resilience

**Date**: 2026-05-25
**Phase**: 13.4 (PgBouncer) + 13.5 (Health Checks)
**Status**: Approved design — ready for implementation planning
**Companion**: [Spec 1 — App-Layer Resilience](2026-05-24-phase-13-spec1-app-layer-resilience-design.md)

---

## 1. Overview

Spec 2 closes out Phase 13 by adding the two infrastructure-layer concerns that Spec 1 deliberately deferred: a Postgres connection pooler (PgBouncer) and split K8s-style health probes.

The motivating problems Spec 2 solves:

- **Connection exhaustion under scale**: each Prisma client opens up to 10 backend connections; multi-pod app at 5 replicas = 50 conns; Postgres `max_connections` default 100 starts to feel tight. PgBouncer multiplexes 1000 client conns over 20 backend conns at the transaction boundary, decoupling app scale from Postgres conn count.
- **Probe ambiguity for orchestrators**: the existing `GET /health` doesn't distinguish "process needs restart" from "don't route traffic right now". K8s + load balancers need separate liveness and readiness signals. Without that distinction, a transient DB blip causes K8s to restart the pod instead of just removing it from rotation.
- **Missing RabbitMQ check**: the existing health controller covers Postgres, Redis, and Elasticsearch but not RabbitMQ. The Outbox publisher silently fails when the broker is down — there's no signal to the orchestrator.
- **Readiness flip on shutdown**: Spec 1 introduced `ReadinessState` but never wired it into an HTTP endpoint. During `ShutdownService.Phase1` the readiness flag flips to false, but K8s has no way to read it.

## 2. Scope

### In scope (Spec 2)

| Sub-phase | Component | Output |
|---|---|---|
| 13.4 | `docker-compose.yml` pgbouncer service | Transaction-mode pool, 1000 client conns ↔ 20 backend conns |
| 13.4 | Prisma schema `directUrl` + `.env` split | `DATABASE_URL` via bouncer (port 6432), `DIRECT_URL` direct (5432) |
| 13.4 | `env.validation.ts` JOI for `DIRECT_URL` | Required env entry |
| 13.5 | `HealthController` split `/health/live` + `/health/ready` | K8s-style probe contract |
| 13.5 | `RabbitMqHealthIndicator` (Terminus) | `AmqpConnection.connected` check |
| 13.5 | Memory heap check on `/health/live` | 512MB threshold via Terminus `MemoryHealthIndicator` |
| 13.5 | Wire Spec 1 `ReadinessState` into `/health/ready` | Shutdown Phase 1 → 503 |

### Out of scope

- Postgres replica/read-replica setup (separate phase).
- PgBouncer high availability (HAProxy in front of multiple bouncers) — single bouncer for now.
- `/metrics` Prometheus endpoint aggregating module registries — Phase 15.
- Alerting rules on health failures — Phase 15.
- Disk space checks — backend writes minimal disk (logs only), MinIO is external; threshold hard to set sensibly. Skipped per Q2.
- Memory RSS check — V8 heap + native + OS-mapped = noisy signal; heap alone is the meaningful one. Skipped per Q2.

### Non-goals

- Replacing the existing `GET /health` endpoint. Keep as alias for `/health/ready` for backward compat with any existing monitoring.
- Swapping PgBouncer for an alternative pooler (PgCat, RDS Proxy, Supavisor). One pooler, one config.
- Adding pool tuning hot-reload. Static config; redeploy to change.

## 3. Decisions locked during brainstorming

| ID | Decision | Source |
|---|---|---|
| D1 | Split probes: `/health/live` (process+memory) + `/health/ready` (DB+Redis+RabbitMQ+ES+ReadinessState). Keep `/health` as alias for ready. | Q1 |
| D2 | Memory heap check on liveness only (512MB threshold). Skip disk, skip RSS. | Q2 |
| D3 | `DATABASE_URL` via PgBouncer + `directUrl` for migrations. Industry standard with Prisma. | Q3 |
| D4 | PgBouncer pool mode: `transaction`. Verified compatible — codebase uses `pg_try_advisory_xact_lock` (transaction-scoped, auto-released at COMMIT), no `LISTEN/NOTIFY`, no session-level state. | Discovery |
| D5 | Reuse existing infra: `@nestjs/terminus` (already integrated), `edoburu/pgbouncer:1.22.1` image. No new packages. | Discovery |
| D6 | 5-step rollout, each step independently reversible. PgBouncer → schema → env DIRECT_URL → DATABASE_URL port switch → HealthModule. | Q4 |

## 4. Architecture

### 4.1 Topology (after rollout)

```
                                       ┌─────────────────┐
                                       │   K8s / PM2     │
                                       │   /health/live  │ ← liveness probe
                                       │   /health/ready │ ← readiness probe
                                       └────────┬────────┘
                                                │ HTTP :3000
                                                ▼
                       ┌────────────────────────────────────────┐
                       │      NestJS App (multi-instance)        │
                       │  HealthController                       │
                       │  (Terminus-backed, 4 indicators)        │
                       └─────┬─────────┬────────┬────────┬───────┘
                             │         │        │        │
                             ▼         ▼        ▼        ▼
                       ┌─────────┐ ┌─────┐ ┌──────────┐ ┌────────┐
                       │PgBouncer│ │Redis│ │ RabbitMQ │ │   ES   │
                       │  :6432  │ │:6379│ │  :5672   │ │ :9200  │
                       │ tx mode │ └─────┘ └──────────┘ └────────┘
                       │ 20×1000 │
                       └────┬────┘
                            │ session per backend conn
                            ▼
                       ┌─────────────────────────────────────────┐
                       │      Postgres :5432                      │
                       │  flashsale db                            │
                       │  Direct path also exposed for migrations │
                       │  (prisma migrate uses DIRECT_URL)        │
                       └─────────────────────────────────────────┘
```

### 4.2 File layout

```
docker-compose.yml                                   MODIFIED — add pgbouncer service
.env                                                 MODIFIED — split DATABASE_URL + DIRECT_URL
.env.example                                         MODIFIED — same shape, for new devs

backend/prisma/schema.prisma                         MODIFIED — datasource gets directUrl

backend/src/config/env.validation.ts                 MODIFIED — JOI for DIRECT_URL

backend/src/health/health.module.ts                  MODIFIED — import LifecycleModule + MessagingModule
backend/src/health/health.controller.ts              MODIFIED — split live + ready + alias /health
backend/src/health/rabbitmq.health.ts                NEW — Terminus HealthIndicator
```

No new top-level modules — extends existing `backend/src/health/`.

---

## 5. Health Module

### 5.1 Endpoints

| Path | Purpose | Indicators | Failure semantics |
|---|---|---|---|
| `GET /api/v1/health/live` | Liveness — process alive, heap healthy | `memory_heap` (512MB) | 503 → orchestrator restarts pod |
| `GET /api/v1/health/ready` | Readiness — can accept traffic | `database`, `redis`, `rabbitmq`, `elasticsearch`, plus `ReadinessState` short-circuit | 503 → orchestrator removes from rotation |
| `GET /api/v1/health` | Alias for `/health/ready` | Same as ready | Same as ready |

All endpoints `@Public()` (no auth), no rate limit (orchestrators poll every few seconds).

### 5.2 `HealthController`

```ts
@Controller('health')
export class HealthController {
    constructor(
        private readonly health: HealthCheckService,
        private readonly memory: MemoryHealthIndicator,         // Terminus built-in
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly rabbitmq: RabbitMqHealthIndicator,     // NEW
        private readonly es: ElasticsearchHealthIndicator,      // existing
        private readonly readiness: ReadinessState,             // from Spec 1
    ) {}

    @Get('live')
    @Public()
    @HealthCheck()
    live(): Promise<HealthCheckResult> {
        return this.health.check([
            () => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
        ]);
    }

    @Get('ready')
    @Public()
    @HealthCheck()
    async ready(): Promise<HealthCheckResult> {
        // Short-circuit: ReadinessState flipped by ShutdownService.Phase1.
        // Throw before running checks so we don't waste DB roundtrips during shutdown.
        if (!this.readiness.isReady()) {
            throw new ServiceUnavailableException({
                status: 'error',
                info: {},
                error: { readiness: { status: 'down', reason: 'shutting_down' } },
                details: { readiness: { status: 'down', reason: 'shutting_down' } },
            });
        }
        return this.health.check([
            async () => {
                await this.prisma.$queryRaw`SELECT 1`;
                return { database: { status: 'up' } };
            },
            async () => {
                await this.redis.getClient().ping();
                return { redis: { status: 'up' } };
            },
            () => this.rabbitmq.isHealthy('rabbitmq'),
            () => this.es.isHealthy('elasticsearch'),
        ]);
    }

    @Get()
    @Public()
    @HealthCheck()
    legacy(): Promise<HealthCheckResult> {
        return this.ready();  // alias
    }
}
```

### 5.3 `RabbitMqHealthIndicator`

```ts
// backend/src/health/rabbitmq.health.ts
import { Injectable } from '@nestjs/common';
import { HealthCheckError, HealthIndicator, HealthIndicatorResult } from '@nestjs/terminus';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

@Injectable()
export class RabbitMqHealthIndicator extends HealthIndicator {
    constructor(private readonly amqp: AmqpConnection) {
        super();
    }

    async isHealthy(key = 'rabbitmq'): Promise<HealthIndicatorResult> {
        const connected = this.amqp.connected;
        const result = this.getStatus(key, connected, { connected });
        if (connected) return result;
        throw new HealthCheckError('RabbitMQ disconnected', result);
    }
}
```

Pattern matches existing `ElasticsearchHealthIndicator` — single boolean check on the underlying client's `connected` state. Doesn't do a roundtrip (`amqp-connection-manager` maintains state on reconnect loop).

### 5.4 `HealthModule` wiring

```ts
@Module({
    imports: [
        TerminusModule,
        PrismaModule,
        RedisModule,
        SearchModule,
        MessagingModule,        // NEW — gives AmqpConnection
        LifecycleModule,        // NEW (already @Global so not strictly needed, but explicit)
    ],
    controllers: [HealthController],
    providers: [RabbitMqHealthIndicator],
})
export class HealthModule {}
```

### 5.5 ReadinessState integration

`ReadinessState` is already provided globally by `LifecycleModule` (Spec 1). `HealthController` injects it; `ShutdownService.Phase1.registerPhase1('readiness-flip', () => readiness.markNotReady())` (already registered in `main.ts` per Spec 1) ensures the flag flips at the start of shutdown.

Result: during shutdown, K8s sees `/health/ready` → 503 within ~50ms and removes the pod from rotation before draining begins. The drain budget (Spec 1 Phase 2, 20s) covers in-flight requests with no new ones arriving.

---

## 6. PgBouncer

### 6.1 docker-compose service

```yaml
pgbouncer:
  image: edoburu/pgbouncer:1.22.1
  container_name: flash-sale-pgbouncer
  restart: unless-stopped
  depends_on:
    postgres:
      condition: service_healthy
  environment:
    DB_HOST: postgres
    DB_PORT: 5432
    DB_USER: ${POSTGRES_USER}
    DB_PASSWORD: ${POSTGRES_PASSWORD}
    DB_NAME: ${POSTGRES_DB}
    POOL_MODE: transaction
    MAX_CLIENT_CONN: 1000
    DEFAULT_POOL_SIZE: 20
    RESERVE_POOL_SIZE: 5
    RESERVE_POOL_TIMEOUT: 3
    SERVER_RESET_QUERY: DISCARD ALL
    IGNORE_STARTUP_PARAMETERS: extra_float_digits,search_path
    ADMIN_USERS: ${POSTGRES_USER}
    AUTH_TYPE: scram-sha-256
  ports:
    - '6432:6432'
  healthcheck:
    test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -p 6432 -U ${POSTGRES_USER}']
    interval: 10s
    timeout: 5s
    retries: 5
  networks:
    - flash-sale-net
```

### 6.2 Configuration rationale

| Setting | Value | Why |
|---|---|---|
| `POOL_MODE` | `transaction` | Best multiplexing for typical web app — each tx is short, conn returns to pool quickly. Compatible with `pg_try_advisory_xact_lock` (verified). |
| `MAX_CLIENT_CONN` | 1000 | Cap on simultaneous Prisma client conns. With 2 app pods × Prisma `connection_limit=10` × 4 OS threads = headroom of ~50× before hitting cap. |
| `DEFAULT_POOL_SIZE` | 20 | Backend conns per (user, db) pool. Effective throughput ≈ 20 × queries-per-second-per-conn. Postgres `max_connections=100` default → 20 used by app, 80 spare for admin/replication. |
| `RESERVE_POOL_SIZE` | 5 | Burst capacity when default pool fully busy. Used when `RESERVE_POOL_TIMEOUT` elapses on a waiting client. |
| `RESERVE_POOL_TIMEOUT` | 3 sec | How long a client waits in the default queue before reserve kicks in. |
| `SERVER_RESET_QUERY` | `DISCARD ALL` | Wipes session state (prepared statements, temp tables, SET LOCAL) when conn returns to pool. Defense in depth against any code accidentally relying on session state. |
| `IGNORE_STARTUP_PARAMETERS` | `extra_float_digits,search_path` | Prisma sends these at startup. PgBouncer rejects unknown params unless explicitly ignored. Both are no-op in transaction mode. |
| `AUTH_TYPE` | `scram-sha-256` | Matches Postgres 14+ default. Switch to `md5` if Postgres < 14. |

### 6.3 Conn arithmetic worked example

- 2 app pods × Prisma `connection_limit=10` = 20 client-side conns from app to PgBouncer.
- PgBouncer multiplexes those 20 over `DEFAULT_POOL_SIZE=20` backend conns to Postgres.
- Postgres sees: 20 (app via pgbouncer) + 1-3 (occasional direct migration / Studio via DIRECT_URL) + 5-10 (admin, replication slots) = ~35 conns peak. Well under `max_connections=100`.
- Scaling app to 5 pods: client conns = 50, still under `MAX_CLIENT_CONN=1000`. Backend conns still 20 — Postgres conn count unchanged.

### 6.4 PgBouncer admin & monitoring

`SHOW POOLS` / `SHOW STATS` / `SHOW CLIENTS` accessible via `psql -p 6432 -U flashsale pgbouncer`. Useful during smoke and Spec 2 acceptance. No need to wire to Prometheus in this spec — Phase 15 can scrape if needed.

---

## 7. Prisma + Connection Strings

### 7.1 schema.prisma datasource

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")   // → PgBouncer :6432, tx mode
  directUrl = env("DIRECT_URL")     // → Postgres :5432, session, used by migrate + Studio
}
```

Prisma consults `directUrl` for:
- `prisma migrate dev`, `prisma migrate deploy`, `prisma migrate resolve`
- `prisma db push`, `prisma db pull`
- `prisma studio`
- Introspection (`prisma format`)

Runtime queries from `PrismaClient` always use `url`.

### 7.2 .env shape

```dotenv
# Runtime via PgBouncer — transaction mode, prepared statements OFF
DATABASE_URL=postgresql://flashsale:${POSTGRES_PASSWORD}@localhost:6432/flashsale?pgbouncer=true&connection_limit=10

# Migrations + Studio — direct to Postgres, full feature set
DIRECT_URL=postgresql://flashsale:${POSTGRES_PASSWORD}@localhost:5432/flashsale
```

| Param | Why |
|---|---|
| `pgbouncer=true` | Prisma flag — disables prepared statement caching, suppresses `SET` startup commands. |
| `connection_limit=10` | Per-process Prisma client pool size. With 2 pods × 10 ≤ `MAX_CLIENT_CONN=1000`. |
| `connect_timeout=10` | (optional default 5) — tolerate brief PgBouncer reconnects. |
| `statement_cache_size` | NOT set. `pgbouncer=true` already implies 0. |
| `pool_timeout` | (default 10) — how long Prisma waits for a conn from its pool before throwing. |

### 7.3 env.validation.ts

```ts
DATABASE_URL: Joi.string().required(),     // already exists
DIRECT_URL: Joi.string().required(),       // NEW — enforce presence at startup
```

JOI fails fast at app boot if `DIRECT_URL` missing, preventing migration commands from silently using `DATABASE_URL` (which would now go through bouncer).

### 7.4 Compatibility audit

Verified during brainstorming via codebase scan:

| Check | Result |
|---|---|
| `pg_advisory_lock` (session-level) | ✗ not used |
| `pg_try_advisory_xact_lock` (transaction-scoped) | ✓ used in `outbox-cleanup.service.ts` + `idempotency-cleanup.service.ts` — compat with transaction mode |
| `LISTEN` / `NOTIFY` | ✗ not used |
| `SET LOCAL` outside transaction | ✗ not used |
| `CREATE TEMPORARY TABLE` outside transaction | ✗ not used |
| Prepared statements | Managed by Prisma — `pgbouncer=true` disables |
| Raw `pg.Pool` instance alongside Prisma | ⚠ Phase 8.7 added `pg.Pool max=30` reference in commit `3193e84`. Audit during step 1 of rollout — if a raw `pg.Pool` exists, update its URL to `DATABASE_URL` as well, or replace with Prisma. |

---

## 8. Rollout

5 steps, each independently reversible:

### Step 1 — Add PgBouncer to docker-compose

- Edit `docker-compose.yml`: append `pgbouncer` service block (see §6.1).
- `docker compose up -d pgbouncer`.
- Verify: `psql -h localhost -p 6432 -U $POSTGRES_USER -d $POSTGRES_DB -c 'SELECT 1'` returns `1`.
- Verify: `psql -p 6432 -U $POSTGRES_USER pgbouncer -c 'SHOW POOLS'` shows `flashsale` pool with `cl_active=0, sv_active=0`.
- App impact: none — app still uses `DATABASE_URL` pointing at 5432.
- Rollback: `docker compose stop pgbouncer && docker compose rm -f pgbouncer`.

### Step 2 — Add directUrl to schema.prisma + regen client

- Edit `backend/prisma/schema.prisma` datasource to add `directUrl = env("DIRECT_URL")`.
- Run `pnpm --filter backend exec prisma generate` to regen the client with the new datasource shape.
- App impact: none. Tsc passes. Runtime still falls back to `DATABASE_URL` for everything until `DIRECT_URL` is set.
- Rollback: revert the one-line schema change + re-run `prisma generate`.

### Step 3 — Set DIRECT_URL in .env (still pointing to 5432)

- Edit `.env`: add `DIRECT_URL=postgresql://...localhost:5432/flashsale`.
- Edit `.env.example`: same shape with placeholders.
- Edit `backend/src/config/env.validation.ts`: add `DIRECT_URL: Joi.string().required()`.
- Verify: `pnpm --filter backend exec prisma migrate status` succeeds (uses DIRECT_URL).
- App impact: none — both `DATABASE_URL` and `DIRECT_URL` still point direct to Postgres.
- Rollback: remove `DIRECT_URL` line and JOI entry.

### Step 4 — Switch DATABASE_URL to PgBouncer

- Edit `.env`: change `DATABASE_URL` port `5432` → `6432`, append `?pgbouncer=true&connection_limit=10`.
- Restart backend: `pnpm --filter backend dev` (dev) or container restart (staging).
- Verify: app starts, hit `GET /api/v1/health` returns 200.
- Verify: smoke test existing flows (search via `curl /api/v1/search?q=test`, login, checkout preview) — expect 0 "prepared statement does not exist" errors.
- Verify: `psql -p 6432 -U $POSTGRES_USER pgbouncer -c 'SHOW POOLS'` shows `cl_active > 0, sv_active > 0`.
- App impact: runtime queries now multiplex through PgBouncer. Migrations still direct.
- Rollback: revert .env DATABASE_URL to port 5432 (drop `?pgbouncer=true`) → restart → app reconnects direct.

### Step 5 — Extend HealthModule

- Create `backend/src/health/rabbitmq.health.ts` (§5.3).
- Modify `backend/src/health/health.controller.ts` — split into `live` + `ready` + `legacy` (§5.2).
- Modify `backend/src/health/health.module.ts` — add MessagingModule import + RabbitMqHealthIndicator provider (§5.4).
- App impact: 3 endpoints now. `GET /health` behavior identical (alias to ready).
- Rollback: revert the 3 modified files.

Steps 1-4 form the PgBouncer track and can ship in one PR (or 4 small ones). Step 5 is orthogonal to PgBouncer and can ship before or after — recommend after so the new readiness probe immediately benefits from PgBouncer being live.

---

## 9. Testing

No jest spec files (project rule). Verification via `tsc --noEmit` + smoke scripts + manual checks.

### 9.1 Smoke scripts

```
backend/scripts/smoke/phase-13/
├── 11-pgbouncer-conn.ts         psql-style ping via port 6432 (uses pg client lib directly)
├── 12-prisma-via-bouncer.ts     Instantiate PrismaClient with DATABASE_URL → SELECT 1 + raw query
├── 13-advisory-xact-lock.ts     Spawn 2 concurrent transactions calling pg_try_advisory_xact_lock — exactly one acquires
├── 14-health-live.ts            Bootstrap HealthController standalone → call live() → expect status='ok'
├── 15-health-ready-flip.ts      Bootstrap → call ready() → expect 'ok'; call readiness.markNotReady() → call ready() → expect 503
└── 16-rabbitmq-indicator.ts     Stub AmqpConnection { connected: false } → RabbitMqHealthIndicator throws HealthCheckError
```

Pattern: direct instantiation where possible (no full AppModule bootstrap — same pattern established in Spec 1 smokes).

### 9.2 Manual verification matrix

| Check | Method | Pass condition |
|---|---|---|
| PgBouncer reachable | `psql -h localhost -p 6432 -c 'SELECT 1'` | Returns 1 |
| Pool sizing | `psql -p 6432 pgbouncer -c 'SHOW POOLS'` | `cl_active ≤ 1000`, `sv_active ≤ 20` under steady load |
| Prisma compat | Start app, hit `/api/v1/cart` and `/api/v1/search` each 10× | No "prepared statement does not exist" in logs |
| Migrations via direct | `pnpm --filter backend exec prisma migrate dev --create-only --name probe` | Creates migration file successfully |
| Advisory lock under load | 2 outbox-cleanup ticks concurrent (manual trigger if needed) | Exactly one logs "acquired lock"; other logs "skipped" |
| Liveness | `curl http://localhost:3000/api/v1/health/live` | 200 + `{ memory_heap: { status: 'up' } }` |
| Readiness happy | `curl http://localhost:3000/api/v1/health/ready` | 200 + all 4 indicators `up` |
| Readiness during shutdown | `kill -SIGTERM $(pgrep -f 'tsx src/main.ts')`, immediately `curl /health/ready` | 503 within ~50ms with `readiness: { status: 'down', reason: 'shutting_down' }` |
| Readiness RabbitMQ down | `docker stop flash-sale-rabbitmq`, curl ready | 503 + `rabbitmq: { status: 'down' }` |
| Memory heap leak detection | Synthetic test: allocate 600MB Buffer → curl live | 503 + `memory_heap: { status: 'down' }` |

### 9.3 Load smoke

After steps 1-4 land, run autocannon at the existing search endpoint (already protected by Spec 1 TokenBucket) and watch `SHOW POOLS` mid-run:

```bash
autocannon -c 50 -d 30 http://localhost:3000/api/v1/search?q=test &
psql -p 6432 -U $POSTGRES_USER pgbouncer -c 'SHOW POOLS' \\watch 2
```

Expectation: `cl_active` rises to ~50, `sv_active` stays ≤ 20, `cl_waiting` near 0. If `cl_waiting > 0` persistently, `DEFAULT_POOL_SIZE` needs to be tuned up.

---

## 10. Coupling with Spec 1

| Spec 1 export | Spec 2 consumer | Direction |
|---|---|---|
| `ReadinessState` | `HealthController` `/health/ready` short-circuit | Read |
| `ShutdownService.registerPhase1('readiness-flip', ...)` | Already registered in `main.ts` (Spec 1) — flips before `/health/ready` is polled | Already wired |
| `LifecycleMetrics` | Not consumed by Spec 2 | None |
| `DrainTracker` | Not consumed by Spec 2 | None |

Spec 2 doesn't add new exports back to Spec 1. The relationship is one-way: Spec 2 reads `ReadinessState`.

---

## 11. Risks & open questions

| Risk | Mitigation |
|---|---|
| PgBouncer single point of failure: if the bouncer container dies, all app DB conns fail | Health check on PgBouncer container; `restart: unless-stopped` policy; alert when restart count > 0. For production, run multiple bouncers behind HAProxy — deferred to a future phase. |
| Phase 8.7 added raw `pg.Pool` — if it exists, the URL switch in step 4 won't apply | Step 1 includes a code grep for `new Pool(` / `pg.Pool` in `backend/src/`. If found, decide: route through PgBouncer too (update its URL), or document why it stays direct. |
| `pg_try_advisory_xact_lock` is technically session-scoped per the docs but auto-released at COMMIT — could there be edge cases under transaction mode? | Smoke 13 verifies 2 concurrent tx behavior. If it fails, fall back to PgBouncer session mode just for the cleanup services (separate user with `pool_mode=session` in `pgbouncer.userlist.txt`). Not expected. |
| Memory threshold 512MB might be wrong for this app (node baseline + V8 heap) | Tune after observation. Start at 512MB; if production heap regularly sits at 400MB+ under normal load, raise to 1GB. Track via `process.memoryUsage().heapUsed` log every 60s during initial rollout. |
| Prisma client pool exhaustion: `connection_limit=10` × 2 pods = 20 client conns. If queries are slow, pool exhausts before PgBouncer pool. | Spec 1's CB + Retry already handle the upstream symptoms. Monitor via `prisma_client_queries_active` if available; tune `connection_limit` up if pool waits show in logs. |
| Health probe poll frequency too aggressive → adds load to all backing services | Terminus checks are lightweight (single ping). Recommend orchestrator polls at 10-30s intervals — tune separately in K8s manifests, not in app code. |

---

## 12. Definition of done

- [ ] All 5 rollout steps committed
- [ ] All 6 smoke scripts in `backend/scripts/smoke/phase-13/11-16-*.ts` exit 0
- [ ] `pnpm --filter backend exec tsc --noEmit` exits 0
- [ ] Manual verification matrix passes (10 items §9.2)
- [ ] Manual autocannon + `SHOW POOLS` confirms `sv_active ≤ 20` under 50 concurrent clients
- [ ] `.agents/task-v2.md` 13.4 + 13.5 ticked, Phase 13 marked DONE
- [ ] `.agents/progress-log.md` entry appended
- [ ] No regression in existing search / checkout / payment smoke tests
