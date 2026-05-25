# Phase 13 — Spec 2: Infra-Layer Resilience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add PgBouncer transaction-mode pooling between app and Postgres + split Terminus-backed health checks into K8s-style `/health/live` + `/health/ready` with RabbitMQ indicator and ReadinessState integration — closing out Phase 13.

**Architecture:** PgBouncer container in `docker-compose.yml` proxies port 6432→5432 with `POOL_MODE=transaction`. Prisma datasource gains `directUrl` so migrations bypass the bouncer (needed for session-level operations). HealthController extended with `live` (process+memory) + `ready` (DB+Redis+RabbitMQ+ES+ReadinessState) endpoints; legacy `/health` stays as alias for ready. ReadinessState (Spec 1) short-circuits ready to 503 during shutdown.

**Tech Stack:** Existing `@nestjs/terminus` (already integrated for Postgres+Redis+ES), `@golevelup/nestjs-rabbitmq` AmqpConnection.connected (no roundtrip), `edoburu/pgbouncer:1.22.1` Docker image, Prisma 5+ `directUrl` schema feature. No new npm packages.

**Spec:** [docs/superpowers/specs/2026-05-25-phase-13-spec2-infra-resilience-design.md](../specs/2026-05-25-phase-13-spec2-infra-resilience-design.md)

**Verification pattern (replaces jest TDD)** — Per project rule `feedback_no_jest.md`:
- "Failing test" → write smoke script with assertion that should fail without impl
- "Run test" → `pnpm --filter backend exec tsx scripts/smoke/phase-13/<N>-<name>.ts` (expect exit 1)
- "Implement" → write code
- "Pass" → re-run smoke (expect exit 0)
- Plus `pnpm --filter backend exec tsc --noEmit` after every code change

**Commit cadence:** one commit per task using `type(phase-13-<area>): <action>` style (e.g. `feat(phase-13-health): split live/ready endpoints`). Do NOT add `Co-Authored-By` footer (per project rule `feedback_no_coauthor.md`).

---

## File Structure

### docker-compose + env

```
docker-compose.yml                                   MODIFIED — add pgbouncer service
.env                                                 MODIFIED — split DATABASE_URL + DIRECT_URL
.env.example                                         MODIFIED — same shape with placeholders
backend/prisma/schema.prisma                         MODIFIED — datasource gets directUrl
backend/src/config/env.validation.ts                 MODIFIED — JOI for DIRECT_URL
```

### Health module

```
backend/src/health/health.controller.ts              MODIFIED — split live + ready + alias /health
backend/src/health/health.module.ts                  MODIFIED — import MessagingModule, register RabbitMqHealthIndicator
backend/src/health/rabbitmq.health.ts                NEW — Terminus HealthIndicator using AmqpConnection.connected
```

### Smoke scripts (NEW)

```
backend/scripts/smoke/phase-13/
├── 11-pgbouncer-conn.ts             Spawn pg client, ping port 6432 → SELECT 1
├── 12-prisma-via-bouncer.ts         PrismaClient with DATABASE_URL → SELECT 1 + raw query
├── 13-advisory-xact-lock.ts         2 concurrent tx call pg_try_advisory_xact_lock → exactly one acquires
├── 14-health-live.ts                Direct-instantiate HealthController → call live() → status='ok'
├── 15-health-ready-flip.ts          ready() ok; readiness.markNotReady(); ready() → 503
└── 16-rabbitmq-indicator.ts         Stub AmqpConnection { connected: false } → RabbitMqHealthIndicator throws
```

---

## Task 1 — Add PgBouncer service to docker-compose

**Files:**
- Modify: `docker-compose.yml` (root) — add `pgbouncer` service block
- Create: `backend/scripts/smoke/phase-13/11-pgbouncer-conn.ts`

- [ ] **Step 1.1: Write failing smoke `11-pgbouncer-conn.ts`**

```ts
// backend/scripts/smoke/phase-13/11-pgbouncer-conn.ts
/**
 * Phase 13 Smoke 11 — PgBouncer reachable on port 6432 via pg client.
 * Requires: docker compose up -d pgbouncer
 */
import 'dotenv/config';
import { Client } from 'pg';

async function main() {
    const user = process.env.POSTGRES_USER ?? 'flashsale';
    const password = process.env.POSTGRES_PASSWORD ?? '';
    const database = process.env.POSTGRES_DB ?? 'flashsale';
    const host = process.env.PGBOUNCER_HOST ?? 'localhost';
    const port = Number(process.env.PGBOUNCER_PORT ?? 6432);

    const client = new Client({ host, port, user, password, database });
    try {
        await client.connect();
        const { rows } = await client.query<{ one: number }>('SELECT 1 AS one');
        if (rows[0]?.one !== 1) {
            console.error(`FAIL: expected 1, got ${rows[0]?.one}`);
            process.exit(1);
        }
        console.log(`PASS: PgBouncer reachable at ${host}:${port}, SELECT 1 returned 1`);
        await client.end();
        process.exit(0);
    } catch (err) {
        console.error(`FAIL: ${(err as Error).message}`);
        await client.end().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 1.2: Run smoke, expect FAIL (PgBouncer not yet running)**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/11-pgbouncer-conn.ts
```
Expected: FAIL with ECONNREFUSED (no listener on 6432).

- [ ] **Step 1.3: Add pgbouncer service to `docker-compose.yml`**

Locate the `services:` block and append (preserve existing services + networks). Indentation matches the existing services in the file (typically 2 spaces under `services:`):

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

If the existing network is named differently in this repo's `docker-compose.yml`, replace `flash-sale-net` with the actual network name (grep for `networks:` block at file end to confirm).

If Postgres in this repo uses a different auth method (md5 vs scram-sha-256), match `AUTH_TYPE` to it. Postgres 14+ defaults to scram-sha-256; if `postgres` service uses image `postgres:13` or earlier, use `AUTH_TYPE: md5`.

- [ ] **Step 1.4: Start the bouncer**

```bash
docker compose up -d pgbouncer
docker compose ps pgbouncer
```
Expected: status `Up (healthy)` within ~30 seconds.

- [ ] **Step 1.5: Run smoke, expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/11-pgbouncer-conn.ts
```
Expected: `PASS: PgBouncer reachable at localhost:6432, SELECT 1 returned 1`.

- [ ] **Step 1.6: Verify pool inspection**

```bash
docker compose exec pgbouncer psql -h 127.0.0.1 -p 6432 -U ${POSTGRES_USER} pgbouncer -c 'SHOW POOLS'
```
Expected: at least one row with `database=flashsale, user=flashsale, cl_active=0, sv_active=0`.

- [ ] **Step 1.7: ⚠️ SKIP commit (user reviews and commits manually at end)**

---

## Task 2 — Add directUrl to schema.prisma + regen client

**Files:**
- Modify: `backend/prisma/schema.prisma` — datasource gets `directUrl`

- [ ] **Step 2.1: Inspect current datasource block**

```bash
pnpm --filter backend exec rg -n "^datasource db" backend/prisma/schema.prisma -A 5
```
Note the exact existing shape before editing.

- [ ] **Step 2.2: Add `directUrl` field to datasource**

In `backend/prisma/schema.prisma`, modify the `datasource db { ... }` block to add `directUrl`:

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
  // Preserve any other existing fields (schemas, extensions, shadowDatabaseUrl, etc.) — do not remove them.
}
```

- [ ] **Step 2.3: Regenerate Prisma client**

```bash
pnpm --filter backend exec prisma generate
```
Expected: `Generated Prisma Client (...) in XXms` with no errors. The generated `src/generated/prisma/client/` will be refreshed.

- [ ] **Step 2.4: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors. (`directUrl` is internal to Prisma — it doesn't change the public client API.)

- [ ] **Step 2.5: ⚠️ SKIP commit**

---

## Task 3 — Add DIRECT_URL to .env + JOI validation

**Files:**
- Modify: `.env` (root) — add `DIRECT_URL` line
- Modify: `.env.example` (root) — same shape with placeholder
- Modify: `backend/src/config/env.validation.ts` — add JOI entry

- [ ] **Step 3.1: Locate existing DATABASE_URL in `.env`**

```bash
grep -n "DATABASE_URL" .env .env.example
```

- [ ] **Step 3.2: Append `DIRECT_URL` to `.env`**

Add the line directly below the existing `DATABASE_URL=...`. Use the same credentials as DATABASE_URL but force port 5432:

```dotenv
DIRECT_URL=postgresql://flashsale:${POSTGRES_PASSWORD}@localhost:5432/flashsale
```

If the existing `DATABASE_URL` uses a different user/db name than `flashsale`, mirror those values. Do NOT change `DATABASE_URL` in this task — that's Task 4.

- [ ] **Step 3.3: Append placeholder to `.env.example`**

```dotenv
DIRECT_URL=postgresql://flashsale:<password>@localhost:5432/flashsale
```

- [ ] **Step 3.4: Add JOI entry to `env.validation.ts`**

Locate the existing `DATABASE_URL: Joi.string().required(),` line and add immediately after:

```ts
DIRECT_URL: Joi.string().required(),
```

- [ ] **Step 3.5: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 3.6: Verify Prisma sees DIRECT_URL**

```bash
pnpm --filter backend exec prisma migrate status
```
Expected: command exits 0 with "Database schema is up to date" (or similar). It will use DIRECT_URL implicitly. If it complains about a missing env var, .env line is misformatted.

- [ ] **Step 3.7: ⚠️ SKIP commit**

---

## Task 4 — Switch DATABASE_URL to PgBouncer port

**Files:**
- Modify: `.env` (root) — DATABASE_URL port 5432 → 6432 + add `?pgbouncer=true&connection_limit=10`
- Modify: `.env.example` (root) — same shape with placeholder
- Create: `backend/scripts/smoke/phase-13/12-prisma-via-bouncer.ts`

- [ ] **Step 4.1: Write failing smoke `12-prisma-via-bouncer.ts`**

```ts
// backend/scripts/smoke/phase-13/12-prisma-via-bouncer.ts
/**
 * Phase 13 Smoke 12 — PrismaClient connects via DATABASE_URL (PgBouncer).
 * Verifies: no "prepared statement does not exist" when DATABASE_URL has ?pgbouncer=true.
 *
 * Requires: PgBouncer running + DATABASE_URL pointed at port 6432.
 */
import 'dotenv/config';
import { PrismaClient } from '../../../src/generated/prisma/client';

async function main() {
    const url = process.env.DATABASE_URL ?? '';
    if (!url.includes(':6432') || !url.includes('pgbouncer=true')) {
        console.error(`FAIL: DATABASE_URL must point at PgBouncer (port 6432) with ?pgbouncer=true. Got: ${url}`);
        process.exit(1);
    }

    const prisma = new PrismaClient();
    try {
        // Direct $queryRaw test
        const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1::int AS one`;
        if (rows[0]?.one !== 1) {
            console.error(`FAIL: $queryRaw returned ${JSON.stringify(rows)}`);
            process.exit(1);
        }

        // Repeat same query 5× to exercise prepared-statement cache (if compat broken, this fails)
        for (let i = 0; i < 5; i++) {
            await prisma.$queryRaw<{ one: number }[]>`SELECT ${i}::int AS one`;
        }

        console.log('PASS: Prisma via PgBouncer — SELECT 1 + 5 parametrized queries succeeded');
        await prisma.$disconnect();
        process.exit(0);
    } catch (err) {
        const msg = (err as Error).message;
        if (msg.includes('prepared statement') && msg.includes('does not exist')) {
            console.error(`FAIL: prepared statement leaked from a previous backend conn — pgbouncer=true not applied or PgBouncer pool mode wrong`);
        } else {
            console.error(`FAIL: ${msg}`);
        }
        await prisma.$disconnect().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 4.2: Run smoke, expect FAIL (DATABASE_URL still on 5432)**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/12-prisma-via-bouncer.ts
```
Expected: FAIL with message about port mismatch.

- [ ] **Step 4.3: Update `DATABASE_URL` in `.env`**

Change the port from `5432` to `6432` and append the bouncer flags. Final line shape:

```dotenv
DATABASE_URL=postgresql://flashsale:${POSTGRES_PASSWORD}@localhost:6432/flashsale?pgbouncer=true&connection_limit=10
```

Preserve user/db parts of the original — only port and query string change. Same edit in `.env.example` with placeholder password.

- [ ] **Step 4.4: Run smoke, expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/12-prisma-via-bouncer.ts
```
Expected: `PASS: Prisma via PgBouncer — SELECT 1 + 5 parametrized queries succeeded`.

- [ ] **Step 4.5: Verify pool now has active backend conn**

```bash
docker compose exec pgbouncer psql -h 127.0.0.1 -p 6432 -U ${POSTGRES_USER} pgbouncer -c 'SHOW POOLS'
```
Expected: row with `cl_active≥1, sv_active≥1` immediately after smoke runs (within rolling cleanup window).

- [ ] **Step 4.6: Quick raw-pg.Pool audit**

```bash
pnpm --filter backend exec rg -n "new Pool\(|pg\.Pool" backend/src/
```
If any matches outside of `prisma.service.ts` Prisma internals: read the file, ensure its connection string also uses the updated DATABASE_URL (it should — `process.env.DATABASE_URL` is shared) and that the code doesn't run session-level statements. Report findings.

- [ ] **Step 4.7: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 4.8: ⚠️ SKIP commit**

---

## Task 5 — Smoke 13: advisory_xact_lock through bouncer

**Files:**
- Create: `backend/scripts/smoke/phase-13/13-advisory-xact-lock.ts`

- [ ] **Step 5.1: Write smoke `13-advisory-xact-lock.ts`**

```ts
// backend/scripts/smoke/phase-13/13-advisory-xact-lock.ts
/**
 * Phase 13 Smoke 13 — pg_try_advisory_xact_lock works through PgBouncer transaction mode.
 *
 * Spawns 2 concurrent transactions racing for the same lock key. Expected:
 * exactly one acquires (true), the other returns false. Lock auto-released
 * at COMMIT — verified by re-acquiring in a 3rd transaction.
 */
import 'dotenv/config';
import { PrismaClient } from '../../../src/generated/prisma/client';

const LOCK_KEY = 999_999_001; // arbitrary, namespaced for this smoke

async function tryLock(prisma: PrismaClient, holdMs: number): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${LOCK_KEY}::bigint) AS locked
        `;
        const acquired = rows[0]?.locked === true;
        if (acquired) {
            await new Promise((r) => setTimeout(r, holdMs));
        }
        return acquired;
    });
}

async function main() {
    const prisma = new PrismaClient();
    try {
        // Round 1: race two concurrent tx for same lock. Hold 200ms so they overlap.
        const [a, b] = await Promise.all([tryLock(prisma, 200), tryLock(prisma, 200)]);
        const acquiredCount = [a, b].filter(Boolean).length;
        if (acquiredCount !== 1) {
            console.error(`FAIL: expected exactly 1 acquired, got ${acquiredCount} (a=${a}, b=${b})`);
            await prisma.$disconnect();
            process.exit(1);
        }

        // Round 2: lock should be released now — single tx must succeed.
        const released = await tryLock(prisma, 50);
        if (!released) {
            console.error('FAIL: lock not released after first tx commit');
            await prisma.$disconnect();
            process.exit(1);
        }

        console.log(`PASS: advisory_xact_lock works through PgBouncer — round 1 acquired=${a}/${b}, round 2 acquired=${released}`);
        await prisma.$disconnect();
        process.exit(0);
    } catch (err) {
        console.error(`FAIL: ${(err as Error).message}`);
        await prisma.$disconnect().catch(() => undefined);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 5.2: Run smoke, expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/13-advisory-xact-lock.ts
```
Expected: `PASS: advisory_xact_lock works through PgBouncer — round 1 acquired=true/false (or false/true), round 2 acquired=true`.

If FAIL with "exactly 1 acquired, got 0" → PgBouncer pool size may be 1; check `DEFAULT_POOL_SIZE` in docker-compose. If FAIL with deadlock or hang → bouncer pool is exhausted; bump.

- [ ] **Step 5.3: ⚠️ SKIP commit**

---

## Task 6 — RabbitMqHealthIndicator + Smoke 16

**Files:**
- Create: `backend/src/health/rabbitmq.health.ts`
- Create: `backend/scripts/smoke/phase-13/16-rabbitmq-indicator.ts`

- [ ] **Step 6.1: Write failing smoke `16-rabbitmq-indicator.ts`**

```ts
// backend/scripts/smoke/phase-13/16-rabbitmq-indicator.ts
/**
 * Phase 13 Smoke 16 — RabbitMqHealthIndicator returns up/down based on AmqpConnection.connected.
 *
 * Standalone: stub AmqpConnection to avoid running broker.
 */
import { RabbitMqHealthIndicator } from '../../../src/health/rabbitmq.health';
import { HealthCheckError } from '@nestjs/terminus';
import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

async function main() {
    const upStub = { connected: true } as unknown as AmqpConnection;
    const downStub = { connected: false } as unknown as AmqpConnection;

    const upIndicator = new RabbitMqHealthIndicator(upStub);
    const downIndicator = new RabbitMqHealthIndicator(downStub);

    // Up case
    const upResult = await upIndicator.isHealthy('rabbitmq');
    if (upResult.rabbitmq?.status !== 'up') {
        console.error(`FAIL: connected=true expected status=up, got ${JSON.stringify(upResult)}`);
        process.exit(1);
    }

    // Down case — throws HealthCheckError
    try {
        await downIndicator.isHealthy('rabbitmq');
        console.error('FAIL: connected=false expected throw, got resolve');
        process.exit(1);
    } catch (err) {
        if (!(err instanceof HealthCheckError)) {
            console.error(`FAIL: connected=false threw ${(err as Error).constructor.name}, expected HealthCheckError`);
            process.exit(1);
        }
    }

    console.log('PASS: RabbitMqHealthIndicator up→status=up, down→HealthCheckError');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 6.2: Run smoke, expect FAIL (module missing)**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/16-rabbitmq-indicator.ts
```
Expected: FAIL with `Cannot find module '../../../src/health/rabbitmq.health'`.

- [ ] **Step 6.3: Implement `rabbitmq.health.ts`**

```ts
// backend/src/health/rabbitmq.health.ts
import { Injectable } from '@nestjs/common';
import { HealthCheckError, HealthIndicator, HealthIndicatorResult } from '@nestjs/terminus';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

/**
 * Phase 13 Spec 2 — RabbitMQ readiness check via AmqpConnection.connected.
 *
 * `amqp-connection-manager` (used by @golevelup/nestjs-rabbitmq) maintains
 * connection state on its background reconnect loop; checking `.connected`
 * is a O(1) field read — no broker roundtrip needed.
 */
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

- [ ] **Step 6.4: Run smoke, expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/16-rabbitmq-indicator.ts
```
Expected: `PASS: RabbitMqHealthIndicator up→status=up, down→HealthCheckError`.

- [ ] **Step 6.5: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors. (Provider not yet registered — that's Task 8. Tsc is happy because the file is self-contained.)

- [ ] **Step 6.6: ⚠️ SKIP commit**

---

## Task 7 — HealthController split live/ready/legacy + Smoke 14, 15

**Files:**
- Modify: `backend/src/health/health.controller.ts` — replace single `check()` with `live`, `ready`, `legacy`
- Create: `backend/scripts/smoke/phase-13/14-health-live.ts`
- Create: `backend/scripts/smoke/phase-13/15-health-ready-flip.ts`

- [ ] **Step 7.1: Write smoke `14-health-live.ts`**

```ts
// backend/scripts/smoke/phase-13/14-health-live.ts
/**
 * Phase 13 Smoke 14 — HealthController.live() returns ok when heap under threshold.
 *
 * Standalone: instantiate HealthCheckService + MemoryHealthIndicator + controller
 * directly. No AppModule bootstrap (avoids DI issues in createApplicationContext).
 */
import { HealthCheckService, MemoryHealthIndicator } from '@nestjs/terminus';
import { TerminusModule } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { HealthController } from '../../../src/health/health.controller';

async function main() {
    // Stub deps that controller needs but live() doesn't touch.
    const stubPrisma = { $queryRaw: async () => [] };
    const stubRedis = { getClient: () => ({ ping: async () => 'PONG' }) };
    const stubRabbit = { isHealthy: async () => ({ rabbitmq: { status: 'up' as const } }) };
    const stubEs = { isHealthy: async () => ({ elasticsearch: { status: 'up' as const } }) };
    const stubReadiness = { isReady: () => true, markNotReady: () => undefined, markReady: () => undefined };

    const moduleRef = await Test.createTestingModule({
        imports: [TerminusModule],
        controllers: [HealthController],
        providers: [
            { provide: 'PrismaService', useValue: stubPrisma },
            { provide: 'RedisService', useValue: stubRedis },
            { provide: 'RabbitMqHealthIndicator', useValue: stubRabbit },
            { provide: 'ElasticsearchHealthIndicator', useValue: stubEs },
            { provide: 'ReadinessState', useValue: stubReadiness },
        ],
    })
        .overrideProvider(HealthController)
        .useFactory({
            factory: (
                health: HealthCheckService,
                memory: MemoryHealthIndicator,
            ) =>
                new HealthController(
                    health,
                    memory,
                    stubPrisma as never,
                    stubRedis as never,
                    stubRabbit as never,
                    stubEs as never,
                    stubReadiness as never,
                ),
            inject: [HealthCheckService, MemoryHealthIndicator],
        })
        .compile();

    const controller = moduleRef.get(HealthController);
    const result = await controller.live();

    if (result.status !== 'ok') {
        console.error(`FAIL: live() status=${result.status}, expected ok`);
        console.error(JSON.stringify(result, null, 2));
        process.exit(1);
    }
    if (result.info?.memory_heap?.status !== 'up') {
        console.error(`FAIL: memory_heap not up: ${JSON.stringify(result.info)}`);
        process.exit(1);
    }

    console.log('PASS: live() returns ok with memory_heap up');
    await moduleRef.close();
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 7.2: Write smoke `15-health-ready-flip.ts`**

```ts
// backend/scripts/smoke/phase-13/15-health-ready-flip.ts
/**
 * Phase 13 Smoke 15 — HealthController.ready() returns ok when readiness up,
 * throws ServiceUnavailableException when readiness flipped to not-ready.
 *
 * Standalone: stub all deps; controller instantiated directly.
 */
import { HealthCheckService, MemoryHealthIndicator } from '@nestjs/terminus';
import { TerminusModule } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../../../src/health/health.controller';

async function main() {
    const stubPrisma = { $queryRaw: async () => [{ '?column?': 1 }] };
    const stubRedis = { getClient: () => ({ ping: async () => 'PONG' }) };
    const stubRabbit = { isHealthy: async () => ({ rabbitmq: { status: 'up' as const } }) };
    const stubEs = { isHealthy: async () => ({ elasticsearch: { status: 'up' as const } }) };
    let readyFlag = true;
    const readiness = {
        isReady: () => readyFlag,
        markNotReady: () => { readyFlag = false; },
        markReady: () => { readyFlag = true; },
    };

    const moduleRef = await Test.createTestingModule({
        imports: [TerminusModule],
        providers: [
            {
                provide: HealthController,
                useFactory: (health: HealthCheckService, memory: MemoryHealthIndicator) =>
                    new HealthController(
                        health,
                        memory,
                        stubPrisma as never,
                        stubRedis as never,
                        stubRabbit as never,
                        stubEs as never,
                        readiness as never,
                    ),
                inject: [HealthCheckService, MemoryHealthIndicator],
            },
        ],
    }).compile();

    const controller = moduleRef.get(HealthController);

    // 1. Happy path: ready returns ok with 4 indicators up.
    const okResult = await controller.ready();
    if (okResult.status !== 'ok') {
        console.error(`FAIL: ready() status=${okResult.status}, expected ok`);
        process.exit(1);
    }
    const expected = ['database', 'redis', 'rabbitmq', 'elasticsearch'];
    for (const k of expected) {
        if (okResult.info?.[k]?.status !== 'up') {
            console.error(`FAIL: ${k} status=${okResult.info?.[k]?.status}, expected up`);
            process.exit(1);
        }
    }

    // 2. Flip readiness → ready() must throw.
    readiness.markNotReady();
    try {
        await controller.ready();
        console.error('FAIL: ready() did not throw after markNotReady()');
        process.exit(1);
    } catch (err) {
        if (!(err instanceof ServiceUnavailableException)) {
            console.error(`FAIL: threw ${(err as Error).constructor.name}, expected ServiceUnavailableException`);
            process.exit(1);
        }
    }

    console.log('PASS: ready() ok when ready, throws 503 after markNotReady');
    await moduleRef.close();
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 7.3: Run smokes, expect FAIL (new methods don't exist yet)**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/14-health-live.ts
```
Expected: FAIL or compile error — `live` method missing on `HealthController`.

- [ ] **Step 7.4: Replace `health.controller.ts` body**

Current file has a single `@Get() check()` method. Replace the entire class body:

```ts
// backend/src/health/health.controller.ts
import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
    HealthCheck,
    HealthCheckResult,
    HealthCheckService,
    HealthIndicatorResult,
    MemoryHealthIndicator,
} from '@nestjs/terminus';
import { PrismaService } from '../core/database/prisma.service';
import { RedisService } from '../core/cache/redis.service';
import { Public } from '../common/decorators/public.decorator';
import { ElasticsearchHealthIndicator } from '../modules/search/infrastructure/elasticsearch.health';
import { RabbitMqHealthIndicator } from './rabbitmq.health';
import { ReadinessState } from '../lifecycle/readiness-state.service';

@Controller('health')
export class HealthController {
    constructor(
        private readonly health: HealthCheckService,
        private readonly memory: MemoryHealthIndicator,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly rabbitmq: RabbitMqHealthIndicator,
        private readonly esIndicator: ElasticsearchHealthIndicator,
        private readonly readiness: ReadinessState,
    ) {}

    @Get('live')
    @Public()
    @HealthCheck()
    live(): Promise<HealthCheckResult> {
        // Liveness — process alive + heap healthy. Memory threshold 512MB.
        // Triggers K8s pod restart if heap leak suspected.
        return this.health.check([
            (): Promise<HealthIndicatorResult> => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
        ]);
    }

    @Get('ready')
    @Public()
    @HealthCheck()
    async ready(): Promise<HealthCheckResult> {
        // Readiness short-circuit: ShutdownService.Phase1 flips this; bail before
        // running DB roundtrips during shutdown. Throw ServiceUnavailableException
        // so Terminus returns 503 with structured body.
        if (!this.readiness.isReady()) {
            const downDetail = {
                readiness: { status: 'down', reason: 'shutting_down' },
            };
            throw new ServiceUnavailableException({
                status: 'error',
                info: {},
                error: downDetail,
                details: downDetail,
            });
        }
        return this.health.check([
            async (): Promise<HealthIndicatorResult> => {
                await this.prisma.$queryRaw`SELECT 1`;
                return { database: { status: 'up' } };
            },
            async (): Promise<HealthIndicatorResult> => {
                await this.redis.getClient().ping();
                return { redis: { status: 'up' } };
            },
            (): Promise<HealthIndicatorResult> => this.rabbitmq.isHealthy('rabbitmq'),
            (): Promise<HealthIndicatorResult> => this.esIndicator.isHealthy('elasticsearch'),
        ]);
    }

    @Get()
    @Public()
    @HealthCheck()
    legacy(): Promise<HealthCheckResult> {
        // Backward compat — existing monitors hitting /health continue to work.
        return this.ready();
    }
}
```

- [ ] **Step 7.5: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors. (Module wiring isn't done yet — but the controller file is self-contained and types resolve from existing imports.)

- [ ] **Step 7.6: Run smokes 14 + 15**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/14-health-live.ts
pnpm --filter backend exec tsx scripts/smoke/phase-13/15-health-ready-flip.ts
```
Expected:
- 14: `PASS: live() returns ok with memory_heap up`
- 15: `PASS: ready() ok when ready, throws 503 after markNotReady`

- [ ] **Step 7.7: ⚠️ SKIP commit**

---

## Task 8 — HealthModule wiring

**Files:**
- Modify: `backend/src/health/health.module.ts` — add MessagingModule import, register RabbitMqHealthIndicator provider

- [ ] **Step 8.1: Inspect current health.module.ts**

```bash
cat backend/src/health/health.module.ts
```

Note the current imports + providers list.

- [ ] **Step 8.2: Add MessagingModule import + RabbitMqHealthIndicator provider**

Replace `health.module.ts` content with:

```ts
// backend/src/health/health.module.ts
import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { PrismaModule } from '../core/database/prisma.module';
import { RedisModule } from '../core/cache/redis.module';
import { SearchModule } from '../modules/search/search.module';
import { MessagingModule } from '../modules/messaging/messaging.module';

import { HealthController } from './health.controller';
import { RabbitMqHealthIndicator } from './rabbitmq.health';

@Module({
    imports: [
        TerminusModule,
        PrismaModule,
        RedisModule,
        SearchModule,
        MessagingModule,
    ],
    controllers: [HealthController],
    providers: [RabbitMqHealthIndicator],
})
export class HealthModule {}
```

`LifecycleModule` is `@Global` (Spec 1) so `ReadinessState` is automatically available without explicit import. `MessagingModule` must be imported to inject `AmqpConnection` into `RabbitMqHealthIndicator`.

- [ ] **Step 8.3: Verify MessagingModule exports AmqpConnection**

```bash
pnpm --filter backend exec rg -n "AmqpConnection|export" backend/src/modules/messaging/messaging.module.ts
```

If `AmqpConnection` is not in the exports of `MessagingModule`: open it and add to `exports: [...]`. Typically `@golevelup/nestjs-rabbitmq.RabbitMQModule.forRootAsync(...)` already exports AmqpConnection — verify by checking the existing module imports/exports.

If MessagingModule re-exports from `RabbitMQModule`, the import alone is sufficient.

- [ ] **Step 8.4: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 8.5: Start backend, verify endpoints**

```bash
pnpm --filter backend dev
```

In another terminal (after server starts):

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/v1/health/live
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/v1/health/ready
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/v1/health
```

Expected: all 3 return `200` if all backing services are up. `/health` and `/health/ready` produce identical bodies.

Sample body for `/health/ready`:

```bash
curl -s http://localhost:3000/api/v1/health/ready | jq
```

Expected:
```json
{
  "status": "ok",
  "info": {
    "database": { "status": "up" },
    "redis": { "status": "up" },
    "rabbitmq": { "status": "up", "connected": true },
    "elasticsearch": { "status": "up" }
  },
  "error": {},
  "details": { /* same as info */ }
}
```

- [ ] **Step 8.6: ⚠️ SKIP commit**

---

## Task 9 — Integration smoke runner update + task-v2 mark + progress log

**Files:**
- Modify: `backend/scripts/smoke/phase-13/10-integration-full.ts` — add new smokes to the list
- Modify: `.agents/task-v2.md` — tick 13.4 + 13.5 boxes, mark Phase 13 DONE
- Modify: `.agents/progress-log.md` — append Spec 2 entry

- [ ] **Step 9.1: Extend `10-integration-full.ts` smoke list**

Open existing file. Locate the `smokes` array (added by Spec 1) and append new entries:

```ts
const smokes = [
    '01-cb-trips-after-failures.ts',
    '01b-cb-concurrent-no-action-mixing.ts',
    '02-retry-succeeds-after-blip.ts',
    '04-search-cb-migration.ts',
    // Phase 13 Spec 2 — infra resilience
    '11-pgbouncer-conn.ts',
    '12-prisma-via-bouncer.ts',
    '13-advisory-xact-lock.ts',
    '14-health-live.ts',
    '15-health-ready-flip.ts',
    '16-rabbitmq-indicator.ts',
];
```

Also update the "Manual tests still required" section at the bottom to remove items now covered.

- [ ] **Step 9.2: Run the integration runner**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/10-integration-full.ts
```

Expected: all listed smokes exit 0, final `=== ALL STANDALONE SMOKES PASS ===` line.

Smokes 11-13 require PgBouncer running (`docker compose up -d pgbouncer`) + DATABASE_URL pointing at 6432. Smokes 14-16 are standalone (stub deps).

- [ ] **Step 9.3: Update `.agents/task-v2.md`**

Locate the Phase 13 block. Update the header:

```markdown
## Phase 13: Error Handling & Resilience [DONE]
```

For sub-phase 13.4:

```markdown
### 13.4 PgBouncer Setup [DONE]
- [x] **[Docker Compose] PgBouncer** container (`edoburu/pgbouncer:1.22.1`)
  - pool_mode = transaction
  - max_client_conn = 1000
  - default_pool_size = 20
  - reserve_pool_size = 5
  - ignore_startup_parameters = extra_float_digits,search_path
- [x] **[Prisma] Update DATABASE_URL** to point to PgBouncer (port 6432) with `?pgbouncer=true&connection_limit=10`
- [x] **[Prisma] DIRECT_URL** added to schema.prisma + .env for migrations bypass
- [x] **[Verified compat]** Codebase uses `pg_try_advisory_xact_lock` (tx-scoped) — compat with transaction mode. No LISTEN/NOTIFY, no SET LOCAL.
```

For sub-phase 13.5:

```markdown
### 13.5 Health Checks [DONE]
- [x] **[NestJS] HealthController**: split into `/health/live` (process+memory_heap 512MB) + `/health/ready` (DB+Redis+RabbitMQ+ES+ReadinessState short-circuit). `/health` retained as alias for ready (backward compat).
  - [x] Database connectivity (Prisma $queryRaw)
  - [x] Redis connectivity (ioredis ping)
  - [x] RabbitMQ connectivity (new `RabbitMqHealthIndicator` using AmqpConnection.connected)
  - [x] Elasticsearch connectivity (existing `ElasticsearchHealthIndicator` — Phase 11)
  - [x] Memory heap check on liveness (Terminus `MemoryHealthIndicator.checkHeap` 512MB threshold)
  - Skipped disk + RSS per Spec 2 brainstorm (low signal-to-noise for backend without heavy disk I/O)
- [x] **[NestJS] ReadinessState wiring**: `/health/ready` returns 503 within ~50ms of ShutdownService.Phase1 `readiness.markNotReady()` — K8s removes pod from rotation before drain begins.
```

- [ ] **Step 9.4: Append entry to `.agents/progress-log.md`**

Append a new top entry (newest first, matching existing pattern):

```markdown
- [2026-05-25] Phase 13 Spec 2 (infra-layer resilience) DONE. Closes Phase 13 end-to-end. Shipped: PgBouncer service in docker-compose.yml (edoburu/pgbouncer:1.22.1, transaction mode, 1000 client × 20 backend conns, scram-sha-256 auth, ignore_startup_parameters extra_float_digits+search_path), Prisma datasource gains directUrl for migrations bypass, DATABASE_URL switched to port 6432 with ?pgbouncer=true&connection_limit=10, DIRECT_URL added to .env + .env.example + JOI required validation. HealthController split into /health/live (memory_heap 512MB threshold) + /health/ready (DB+Redis+RabbitMQ+ES + ReadinessState short-circuit) + /health alias for ready. New RabbitMqHealthIndicator (extends Terminus, reads AmqpConnection.connected — no broker roundtrip). 6 new smoke scripts (11-pgbouncer-conn, 12-prisma-via-bouncer, 13-advisory-xact-lock 2-tx race, 14-health-live, 15-health-ready-flip, 16-rabbitmq-indicator). Compat verified: pg_try_advisory_xact_lock (used in outbox-cleanup + idempotency-cleanup) is transaction-scoped, no LISTEN/NOTIFY, no session-level state in codebase. 5-step rollout each reversible (PgBouncer container → schema directUrl → DIRECT_URL env → DATABASE_URL port switch → HealthModule). No new npm packages. NO commits — user reviews changes manually then commits.
```

- [ ] **Step 9.5: Run final tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 9.6: ⚠️ SKIP commit (user reviews + commits whole Spec 2 manually)**

---

## Self-review checklist

| Check | Verification |
|---|---|
| Spec §5 (Health Module) coverage | Task 6 (RabbitMqHealthIndicator) + Task 7 (controller split + memory + ReadinessState) + Task 8 (module wiring) |
| Spec §6 (PgBouncer) coverage | Task 1 (docker-compose service with full config from §6.1) |
| Spec §7 (Prisma + ENV) coverage | Task 2 (schema directUrl) + Task 3 (env + JOI) + Task 4 (DATABASE_URL switch) |
| Spec §8 (Rollout 5 steps) coverage | Tasks 1, 2, 3, 4, 7+8 cover the 5 spec steps; Task 5 + 6 add smoke verification gaps spec §9 calls out; Task 9 closes acceptance |
| Spec §9 (Testing) — all 6 smokes implemented | 11 (T1), 12 (T4), 13 (T5), 14 (T7), 15 (T7), 16 (T6) ✓ |
| No placeholders | grep: 0 matches for TBD/TODO/FIXME in plan code blocks |
| Type consistency | `RabbitMqHealthIndicator` name consistent across Task 6, 7, 8; `MemoryHealthIndicator.checkHeap` consistent across Task 7 + smoke 14; `ReadinessState.isReady/markNotReady` names match Spec 1 service |
| Commit style + no auto-commit | All tasks end with explicit "⚠️ SKIP commit" — matches user instruction from Spec 1 session ("code xong tôi mới review") |
| No jest spec files | All verification uses smoke scripts + tsc per project rule |

---

## Done definition

Spec 2 is complete when all 9 tasks above are applied AND:

- [ ] `pnpm --filter backend exec tsc --noEmit` exits 0
- [ ] `pnpm --filter backend exec tsx scripts/smoke/phase-13/10-integration-full.ts` exits 0 (all 10 smokes)
- [ ] `curl http://localhost:3000/api/v1/health/live` returns 200 with `memory_heap: up`
- [ ] `curl http://localhost:3000/api/v1/health/ready` returns 200 with 4 indicators up
- [ ] `curl http://localhost:3000/api/v1/health` returns identical body to /ready (backward compat)
- [ ] Manual: kill -SIGTERM the app, immediately curl /health/ready → 503 within ~50ms
- [ ] Manual: docker stop the rabbitmq container, curl /health/ready → 503 with rabbitmq down
- [ ] Manual: docker compose exec pgbouncer psql -p 6432 pgbouncer -c 'SHOW POOLS' shows active conns under load
- [ ] `.agents/task-v2.md` 13.4 + 13.5 boxes ticked, Phase 13 marked DONE
- [ ] `.agents/progress-log.md` Spec 2 entry appended

Phase 13 = Spec 1 + Spec 2 fully shipped. Stage 2 hardening on production-readiness checklist next: Phase 14 feature flags + Phase 15 observability.
