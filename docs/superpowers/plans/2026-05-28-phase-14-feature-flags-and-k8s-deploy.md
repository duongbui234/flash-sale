# Phase 14 — Feature Flags + K8s Zero-downtime Deploy + Expand-Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship enterprise-grade Feature Flag system + Kubernetes zero-downtime deploy manifests + Expand-Contract migration discipline for Stage 2 production hardening.

**Architecture:** PG-backed Feature Flags với 2-tier cache (L1 in-memory + L2 Redis) và Pub/Sub invalidation. K8s manifests leverage Phase 13 ShutdownService + `/health/{live,ready}`. Expand-Contract codified thành pre-commit guard.

**Tech Stack:** NestJS 11, Prisma 7 (multi-schema PG), Redis 7 (ioredis), PostgreSQL 16 qua PgBouncer, Kubernetes (Kustomize), Bash, Husky.

**Spec reference:** `docs/superpowers/specs/2026-05-28-phase-14-feature-flags-and-k8s-deploy-design.md`

**Conventions (project):**
- No jest — verify qua `tsc --noEmit` + smoke scripts (standalone TS, PASS/FAIL via exit code).
- Commit messages: Conventional Commits, scope `phase-14`, tiếng Việt cho mô tả.
- Code comments tiếng Anh, không Co-Authored-By footer.
- Prisma multi-file schema dưới `backend/prisma/models/{schema}/*.prisma`.
- Redis access qua `RedisService.getClient()` (không `@InjectRedis`).
- Audit qua `AuditService.log()` fire-and-forget.
- ID generation: `uuid_generate_v7()` (project convention).

---

## File Structure

### Files to create

**Section A — Feature Flags**
```
backend/prisma/models/platform/feature_flag.prisma                   # New schema
backend/src/core/feature-flags/feature-flags.module.ts               # @Global module
backend/src/core/feature-flags/feature-flags.service.ts              # Public API
backend/src/core/feature-flags/feature-flags.repository.ts           # PG access
backend/src/core/feature-flags/feature-flags.cache.ts                # L1+L2 cache
backend/src/core/feature-flags/feature-flags.pubsub.ts               # Redis Pub/Sub
backend/src/core/feature-flags/feature-flags.evaluator.ts            # Pure eval function
backend/src/core/feature-flags/feature-flags.defaults.ts             # Config-as-code seed
backend/src/core/feature-flags/feature-flag.decorator.ts             # @FeatureFlag
backend/src/core/feature-flags/feature-flag.guard.ts                 # APP_GUARD
backend/src/core/feature-flags/feature-flags.metrics.ts              # Prometheus counters
backend/src/core/feature-flags/feature-flags.config.ts               # Env config
backend/src/core/feature-flags/types.ts                              # Shared types
backend/src/modules/admin/admin.module.ts                            # Admin aggregator
backend/src/modules/admin/feature-flags-admin.controller.ts          # CRUD endpoints
backend/src/modules/admin/dto/feature-flag.dto.ts                    # DTOs
backend/src/modules/feature-flags/feature-flags.controller.ts        # Bootstrap endpoint (public)
backend/src/modules/feature-flags/feature-flags-public.module.ts     # Public wrapper

backend/scripts/smoke/phase-14/01-create-and-eval-flag.ts
backend/scripts/smoke/phase-14/02-percentage-rollout.ts
backend/scripts/smoke/phase-14/03-deterministic-hash.ts
backend/scripts/smoke/phase-14/04-allowlist-userid.ts
backend/scripts/smoke/phase-14/05-allowlist-role.ts
backend/scripts/smoke/phase-14/06-cache-pubsub-invalidation.ts
backend/scripts/smoke/phase-14/07-optimistic-lock-conflict.ts
backend/scripts/smoke/phase-14/08-redis-down-fallback.ts
backend/scripts/smoke/phase-14/09-pg-down-fail-closed.ts
backend/scripts/smoke/phase-14/10-audit-log-trail.ts
backend/scripts/smoke/phase-14/11-decorator-guard-404.ts
backend/scripts/smoke/phase-14/12-killswitch-integration.ts
backend/scripts/smoke/phase-14/13-bootstrap-endpoint.ts
```

**Section B — K8s Deploy**
```
backend/Dockerfile
backend/.dockerignore
deploy/k8s/base/kustomization.yaml
deploy/k8s/base/namespace.yaml
deploy/k8s/base/deployment.yaml
deploy/k8s/base/service.yaml
deploy/k8s/base/ingress.yaml
deploy/k8s/base/configmap.yaml
deploy/k8s/base/secret.example.yaml
deploy/k8s/base/pdb.yaml
deploy/k8s/base/hpa.yaml
deploy/k8s/base/serviceaccount.yaml
deploy/k8s/overlays/dev/kustomization.yaml
deploy/k8s/overlays/staging/kustomization.yaml
deploy/k8s/overlays/prod/kustomization.yaml
deploy/k8s/README.md
```

**Section C — Expand-Contract**
```
docs/architecture/expand-contract-migration.md
docs/adr/ADR-014-feature-flags-hybrid-pg-redis.md
docs/adr/ADR-015-feature-flags-pubsub-invalidation.md
docs/adr/ADR-016-expand-contract-required.md
docs/adr/ADR-017-k8s-stage2-deploy-target.md
backend/scripts/migration/check-safe-migration.sh
backend/scripts/migration/README.md
```

### Files to modify

```
backend/src/app.module.ts                       # Import FeatureFlagsModule + AdminModule + FeatureFlagsPublicModule
backend/src/modules/flash-sale/flash-sale.service.ts  # Kill switch gate
.husky/pre-commit                               # Wire check-safe-migration.sh
.agents/task-v2.md                              # Tick Phase 14 checklist
.agents/progress-log.md                         # Append Phase 14 entry
```

---

# SECTION A — Feature Flags Backend

## Task A1: Prisma model + migration

**Files:**
- Create: `backend/prisma/models/platform/feature_flag.prisma`
- Modify: Prisma migration file (auto-generated)

- [ ] **Step 1: Tạo Prisma model**

`backend/prisma/models/platform/feature_flag.prisma`:

```prisma
model FeatureFlag {
  id                String   @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  name              String   @unique @db.VarChar(64)
  description       String?  @db.Text
  enabled           Boolean  @default(false)
  rolloutPercentage Int      @default(0) @map("rollout_percentage")
  allowedUserIds    String[] @default([]) @map("allowed_user_ids")
  allowedRoles      String[] @default([]) @map("allowed_roles")
  clientVisible     Boolean  @default(false) @map("client_visible")
  killSwitch        Boolean  @default(false) @map("kill_switch")
  version           Int      @default(1)
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")
  createdById       String   @map("created_by_id") @db.Uuid
  updatedById       String   @map("updated_by_id") @db.Uuid

  @@index([enabled])
  @@map("feature_flags")
  @@schema("platform")
}
```

- [ ] **Step 2: Generate migration (create-only, không apply)**

Run: `cd backend && pnpm prisma migrate dev --create-only --name phase_14_feature_flags`
Expected: New migration folder `backend/prisma/migrations/<timestamp>_phase_14_feature_flags/migration.sql` tạo.

- [ ] **Step 3: Append CHECK constraints + comment vào migration**

Edit migration SQL file vừa tạo, thêm DUMP cuối file:

```sql
-- CHECK constraint: rolloutPercentage in [0, 100]
ALTER TABLE "platform"."feature_flags"
  ADD CONSTRAINT "feature_flags_rollout_percentage_check"
  CHECK ("rollout_percentage" >= 0 AND "rollout_percentage" <= 100);

-- CHECK constraint: name pattern (lowercase snake_case, 3-64 chars)
ALTER TABLE "platform"."feature_flags"
  ADD CONSTRAINT "feature_flags_name_format_check"
  CHECK ("name" ~ '^[a-z][a-z0-9_]{2,63}$');

-- Documentation
COMMENT ON TABLE "platform"."feature_flags" IS 'Feature flag definitions — PG source of truth, Redis cache layer';
COMMENT ON COLUMN "platform"."feature_flags"."version" IS 'Optimistic lock for concurrent admin updates';
COMMENT ON COLUMN "platform"."feature_flags"."kill_switch" IS 'Critical flag tag — toggle triggers alert via metrics';
```

- [ ] **Step 4: Apply migration**

Run: `cd backend && pnpm prisma migrate dev`
Expected: Migration applied, Prisma Client regenerated.

- [ ] **Step 5: Verify table tồn tại**

Run: `cd backend && pnpm prisma db execute --stdin <<< "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='platform' AND table_name='feature_flags' ORDER BY ordinal_position;"`
Expected: 13 cột liệt kê (`id`, `name`, `description`, `enabled`, `rollout_percentage`, ...).

- [ ] **Step 6: tsc verify Prisma type generation**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors. Loại `FeatureFlag` đã được Prisma sinh ra trong `src/generated/prisma/client`.

- [ ] **Step 7: Commit**

```bash
rtk git add backend/prisma/models/platform/feature_flag.prisma backend/prisma/migrations/
rtk git commit -m "feat(phase-14): thêm Prisma model FeatureFlag + migration"
```

---

## Task A2: Shared types

**Files:**
- Create: `backend/src/core/feature-flags/types.ts`

- [ ] **Step 1: Tạo types file**

`backend/src/core/feature-flags/types.ts`:

```typescript
import type { FeatureFlag as FeatureFlagModel } from 'src/generated/prisma/client';

export type FeatureFlag = FeatureFlagModel;

export type EvalContext = {
    userId?: string;
    role?: string;
};

export type FeatureFlagSeed = {
    name: string;
    description: string;
    enabled: boolean;
    rolloutPercentage: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
};

export type InvalidationMessage = {
    flagName: string;
    version: number;
    action: 'updated' | 'deleted';
};

export const FEATURE_FLAG_PUBSUB_CHANNEL = 'feature-flags:invalidate';
export const FEATURE_FLAG_L2_KEY = 'feature-flags:cache';
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/types.ts
rtk git commit -m "feat(phase-14): types cho feature-flags module"
```

---

## Task A3: Config (env validation)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.config.ts`
- Modify: `backend/src/config/env.validation.ts`

- [ ] **Step 1: Tạo config registerAs**

`backend/src/core/feature-flags/feature-flags.config.ts`:

```typescript
import { registerAs } from '@nestjs/config';

export type FeatureFlagsConfig = {
    l2TtlSeconds: number;
    pubsubChannel: string;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const featureFlagsConfig = registerAs(
    'featureFlags',
    (): FeatureFlagsConfig => ({
        l2TtlSeconds: num('FEATURE_FLAGS_L2_TTL_SECONDS', 60),
        pubsubChannel: process.env.FEATURE_FLAGS_PUBSUB_CHANNEL ?? 'feature-flags:invalidate',
    }),
);
```

- [ ] **Step 2: Thêm Joi validation vào env.validation.ts**

Tìm Joi schema trong `backend/src/config/env.validation.ts` và thêm:

```typescript
FEATURE_FLAGS_L2_TTL_SECONDS: Joi.number().integer().min(10).max(3600).default(60),
FEATURE_FLAGS_PUBSUB_CHANNEL: Joi.string().default('feature-flags:invalidate'),
```

- [ ] **Step 3: Update .env.example**

Edit `backend/.env.example`:

```bash
# Feature Flags
FEATURE_FLAGS_L2_TTL_SECONDS=60
FEATURE_FLAGS_PUBSUB_CHANNEL=feature-flags:invalidate
```

- [ ] **Step 4: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.config.ts backend/src/config/env.validation.ts backend/.env.example
rtk git commit -m "feat(phase-14): config + Joi validation cho feature-flags"
```

---

## Task A4: Evaluator (pure function)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.evaluator.ts`
- Test: `backend/scripts/smoke/phase-14/03-deterministic-hash.ts` (sẽ viết Task A16)

- [ ] **Step 1: Tạo evaluator**

`backend/src/core/feature-flags/feature-flags.evaluator.ts`:

```typescript
import { createHash } from 'crypto';
import type { EvalContext, FeatureFlag } from './types';

/**
 * Pure evaluation function for feature flags.
 *
 * Order of resolution:
 *   1. Flag null/missing  → false (fail-closed)
 *   2. Flag disabled       → false
 *   3. userId in allowlist → true
 *   4. role in allowlist   → true
 *   5. rolloutPercentage >= 100 → true
 *   6. rolloutPercentage > 0 AND userId → SHA256(flagName + ":" + userId) % 100 < rolloutPercentage
 *   7. otherwise → false
 *
 * Deterministic hash: same (flagName, userId) always produces same bucket.
 * No flickering on refresh. Bucket changes if flagName renamed (expected).
 */
export function evaluateFlag(flag: FeatureFlag | null, ctx: EvalContext): boolean {
    if (!flag) return false;
    if (!flag.enabled) return false;
    if (ctx.userId && flag.allowedUserIds.includes(ctx.userId)) return true;
    if (ctx.role && flag.allowedRoles.includes(ctx.role)) return true;
    if (flag.rolloutPercentage >= 100) return true;
    if (flag.rolloutPercentage > 0 && ctx.userId) {
        return hashBucket(flag.name, ctx.userId) < flag.rolloutPercentage;
    }
    return false;
}

/** SHA256(flagName + ":" + userId), first 8 hex chars → int → mod 100. */
export function hashBucket(flagName: string, userId: string): number {
    const hash = createHash('sha256').update(`${flagName}:${userId}`).digest('hex');
    return parseInt(hash.substring(0, 8), 16) % 100;
}
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.evaluator.ts
rtk git commit -m "feat(phase-14): pure evaluator function cho feature flags"
```

---

## Task A5: Metrics

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.metrics.ts`

- [ ] **Step 1: Tạo metrics service**

`backend/src/core/feature-flags/feature-flags.metrics.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import { Counter, register } from 'prom-client';

@Injectable()
export class FeatureFlagsMetrics {
    /** Evaluations broken down by flag + decision (allow|deny). */
    readonly evaluations = new Counter({
        name: 'feature_flag_evaluations_total',
        help: 'Total feature flag evaluations',
        labelNames: ['flag', 'decision'] as const,
        registers: [register],
    });

    /** Cache hits by layer (l1 = memory, l2 = redis, pg = repo fallback). */
    readonly cacheHits = new Counter({
        name: 'feature_flag_cache_hits_total',
        help: 'Feature flag cache hits by layer',
        labelNames: ['layer'] as const,
        registers: [register],
    });

    /** Invalidations broadcast via Pub/Sub. */
    readonly invalidations = new Counter({
        name: 'feature_flag_invalidations_total',
        help: 'Feature flag cache invalidations broadcast',
        labelNames: ['flag', 'reason'] as const,
        registers: [register],
    });

    /** Errors during evaluation (Redis/PG unavailable). */
    readonly evalErrors = new Counter({
        name: 'feature_flag_eval_errors_total',
        help: 'Feature flag evaluation errors',
        labelNames: ['source'] as const,
        registers: [register],
    });

    /** Kill switch toggles — critical audit signal. */
    readonly killSwitchToggles = new Counter({
        name: 'feature_flag_kill_switch_toggles_total',
        help: 'Kill switch flag toggle events',
        labelNames: ['flag', 'new_state'] as const,
        registers: [register],
    });
}
```

- [ ] **Step 2: Verify prom-client đã cài**

Run: `cd backend && rtk grep -l "prom-client" package.json`
Expected: File khớp (prom-client đã trong dependencies).

Nếu chưa: `cd backend && pnpm add prom-client && pnpm add -D @types/prom-client` (Phase 15 sẽ cần dù sao).

- [ ] **Step 3: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.metrics.ts backend/package.json backend/pnpm-lock.yaml 2>/dev/null
rtk git commit -m "feat(phase-14): Prometheus metrics cho feature-flags"
```

---

## Task A6: Repository (PG access)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.repository.ts`

- [ ] **Step 1: Tạo repository**

`backend/src/core/feature-flags/feature-flags.repository.ts`:

```typescript
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { FeatureFlag } from './types';

@Injectable()
export class FeatureFlagsRepository {
    constructor(private readonly prisma: PrismaService) {}

    findAll(): Promise<FeatureFlag[]> {
        return this.prisma.featureFlag.findMany({ orderBy: { name: 'asc' } });
    }

    findByName(name: string): Promise<FeatureFlag | null> {
        return this.prisma.featureFlag.findUnique({ where: { name } });
    }

    create(data: {
        name: string;
        description?: string;
        enabled: boolean;
        rolloutPercentage: number;
        allowedUserIds: string[];
        allowedRoles: string[];
        clientVisible: boolean;
        killSwitch: boolean;
        createdById: string;
    }): Promise<FeatureFlag> {
        return this.prisma.featureFlag.create({
            data: {
                ...data,
                description: data.description ?? null,
                updatedById: data.createdById,
            },
        });
    }

    /**
     * Optimistic lock update.
     * Throws ConflictException if `version` mismatch (concurrent write).
     */
    async update(
        name: string,
        expectedVersion: number,
        patch: {
            description?: string | null;
            enabled?: boolean;
            rolloutPercentage?: number;
            allowedUserIds?: string[];
            allowedRoles?: string[];
            clientVisible?: boolean;
            killSwitch?: boolean;
        },
        updatedById: string,
    ): Promise<FeatureFlag> {
        const result = await this.prisma.featureFlag.updateMany({
            where: { name, version: expectedVersion },
            data: {
                ...patch,
                updatedById,
                version: { increment: 1 },
            },
        });

        if (result.count === 0) {
            const existing = await this.findByName(name);
            if (!existing) throw new NotFoundException(`Feature flag "${name}" not found`);
            throw new ConflictException(
                `Version mismatch: expected ${expectedVersion}, got ${existing.version}. Refresh và thử lại.`,
            );
        }

        const updated = await this.findByName(name);
        if (!updated) throw new NotFoundException(`Feature flag "${name}" disappeared after update`);
        return updated;
    }

    async delete(name: string): Promise<void> {
        const result = await this.prisma.featureFlag.deleteMany({ where: { name } });
        if (result.count === 0) throw new NotFoundException(`Feature flag "${name}" not found`);
    }

    /** Idempotent seed — only inserts if not exists. */
    async upsertSeed(seed: {
        name: string;
        description: string;
        enabled: boolean;
        rolloutPercentage: number;
        allowedUserIds: string[];
        allowedRoles: string[];
        clientVisible: boolean;
        killSwitch: boolean;
        systemUserId: string;
    }): Promise<void> {
        await this.prisma.featureFlag.upsert({
            where: { name: seed.name },
            create: {
                name: seed.name,
                description: seed.description,
                enabled: seed.enabled,
                rolloutPercentage: seed.rolloutPercentage,
                allowedUserIds: seed.allowedUserIds,
                allowedRoles: seed.allowedRoles,
                clientVisible: seed.clientVisible,
                killSwitch: seed.killSwitch,
                createdById: seed.systemUserId,
                updatedById: seed.systemUserId,
            },
            // Only refresh description — preserve admin changes to enabled/rollout
            update: { description: seed.description },
        });
    }
}
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.repository.ts
rtk git commit -m "feat(phase-14): repository cho feature-flags với optimistic lock"
```

---

## Task A7: Pub/Sub (publisher + subscriber)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.pubsub.ts`

- [ ] **Step 1: Tạo pubsub service**

`backend/src/core/feature-flags/feature-flags.pubsub.ts`:

```typescript
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { RedisService } from '../cache/redis.service';
import { AppConfig } from '@config/app.config';
import type { InvalidationMessage } from './types';

type InvalidationHandler = (msg: InvalidationMessage) => void | Promise<void>;

@Injectable()
export class FeatureFlagsPubSub implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(FeatureFlagsPubSub.name);
    private subscriber!: Redis;
    private readonly channel: string;
    private readonly handlers: Set<InvalidationHandler> = new Set();

    constructor(
        private readonly redisService: RedisService,
        private readonly configService: ConfigService<AppConfig>,
    ) {
        this.channel = process.env.FEATURE_FLAGS_PUBSUB_CHANNEL ?? 'feature-flags:invalidate';
    }

    async onModuleInit() {
        // Dedicated subscriber connection — ioredis SUBSCRIBE blocks the connection
        this.subscriber = new Redis({
            host: this.configService.getOrThrow('redis.host', { infer: true }),
            port: this.configService.getOrThrow('redis.port', { infer: true }),
            password: this.configService.get('redis.password', { infer: true }),
        });

        await this.subscriber.subscribe(this.channel);
        this.subscriber.on('message', (ch, raw) => {
            if (ch !== this.channel) return;
            try {
                const msg = JSON.parse(raw) as InvalidationMessage;
                for (const h of this.handlers) {
                    Promise.resolve(h(msg)).catch((err) =>
                        this.logger.error(`Handler error for ${msg.flagName}: ${err}`),
                    );
                }
            } catch (err) {
                this.logger.error(`Invalid invalidation payload: ${raw} — ${err}`);
            }
        });

        this.logger.log(`Subscribed to channel "${this.channel}"`);
    }

    async onModuleDestroy() {
        if (this.subscriber) {
            await this.subscriber.unsubscribe(this.channel).catch(() => undefined);
            await this.subscriber.quit().catch(() => undefined);
        }
    }

    /** Register a handler called when an invalidation message arrives. */
    onInvalidation(handler: InvalidationHandler): void {
        this.handlers.add(handler);
    }

    /** Publish invalidation to all instances. */
    async publish(message: InvalidationMessage): Promise<void> {
        const client = this.redisService.getClient();
        await client.publish(this.channel, JSON.stringify(message));
    }
}
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.pubsub.ts
rtk git commit -m "feat(phase-14): Redis Pub/Sub cho feature-flags cache invalidation"
```

---

## Task A8: Cache (L1 + L2 + invalidation wiring)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.cache.ts`

- [ ] **Step 1: Tạo cache service**

`backend/src/core/feature-flags/feature-flags.cache.ts`:

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../cache/redis.service';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsPubSub } from './feature-flags.pubsub';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { FEATURE_FLAG_L2_KEY } from './types';
import type { FeatureFlag } from './types';

@Injectable()
export class FeatureFlagsCache implements OnModuleInit {
    private readonly logger = new Logger(FeatureFlagsCache.name);
    private readonly l1: Map<string, FeatureFlag> = new Map();
    /** Negative cache — names confirmed not to exist (avoid repeated PG hits). */
    private readonly l1Negative: Set<string> = new Set();
    private readonly l2Key: string;
    private readonly l2TtlSeconds: number;

    constructor(
        private readonly repository: FeatureFlagsRepository,
        private readonly pubsub: FeatureFlagsPubSub,
        private readonly metrics: FeatureFlagsMetrics,
        private readonly redisService: RedisService,
        private readonly configService: ConfigService,
    ) {
        this.l2Key = FEATURE_FLAG_L2_KEY;
        this.l2TtlSeconds = Number(this.configService.get('featureFlags.l2TtlSeconds') ?? 60);
    }

    async onModuleInit() {
        // 1) Warm L1 from PG (single query)
        await this.warmL1();
        // 2) Wire invalidation handler
        this.pubsub.onInvalidation((msg) => {
            this.l1.delete(msg.flagName);
            this.l1Negative.delete(msg.flagName);
        });
        this.logger.log(`L1 warmed with ${this.l1.size} flags`);
    }

    private async warmL1(): Promise<void> {
        const flags = await this.repository.findAll();
        this.l1.clear();
        this.l1Negative.clear();
        for (const f of flags) this.l1.set(f.name, f);
    }

    /** Get flag — try L1, then L2, then PG. Returns null if not found anywhere. */
    async get(name: string): Promise<FeatureFlag | null> {
        // L1
        const l1Hit = this.l1.get(name);
        if (l1Hit) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return l1Hit;
        }
        if (this.l1Negative.has(name)) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return null;
        }

        // L2
        try {
            const client = this.redisService.getClient();
            const raw = await client.hget(this.l2Key, name);
            if (raw) {
                this.metrics.cacheHits.inc({ layer: 'l2' });
                const flag = JSON.parse(raw) as FeatureFlag;
                this.l1.set(name, flag);
                return flag;
            }
        } catch (err) {
            this.metrics.evalErrors.inc({ source: 'redis' });
            this.logger.warn(`L2 read failed for "${name}": ${err}`);
            // continue to PG fallback
        }

        // PG fallback
        try {
            const flag = await this.repository.findByName(name);
            this.metrics.cacheHits.inc({ layer: 'pg' });
            if (flag) {
                this.l1.set(name, flag);
                await this.writeL2Safe(name, flag);
                return flag;
            }
            this.l1Negative.add(name);
            return null;
        } catch (err) {
            this.metrics.evalErrors.inc({ source: 'pg' });
            this.logger.error(`PG read failed for "${name}": ${err}`);
            return null;
        }
    }

    /** Invalidate a flag across all instances. Called by service after write. */
    async invalidate(name: string, version: number, action: 'updated' | 'deleted'): Promise<void> {
        // 1) Local L1 (other instances handled by subscriber)
        this.l1.delete(name);
        this.l1Negative.delete(name);
        // 2) L2 (single source for all instances)
        await this.deleteL2Safe(name);
        // 3) Broadcast Pub/Sub
        await this.pubsub.publish({ flagName: name, version, action });
        this.metrics.invalidations.inc({ flag: name, reason: action });
    }

    private async writeL2Safe(name: string, flag: FeatureFlag): Promise<void> {
        try {
            const client = this.redisService.getClient();
            await client.hset(this.l2Key, name, JSON.stringify(flag));
            // TTL on the hash key as safety net (per-field TTL not native in Redis)
            await client.expire(this.l2Key, this.l2TtlSeconds);
        } catch (err) {
            this.logger.warn(`L2 write failed for "${name}": ${err}`);
        }
    }

    private async deleteL2Safe(name: string): Promise<void> {
        try {
            const client = this.redisService.getClient();
            await client.hdel(this.l2Key, name);
        } catch (err) {
            this.logger.warn(`L2 delete failed for "${name}": ${err}`);
        }
    }
}
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.cache.ts
rtk git commit -m "feat(phase-14): 2-tier cache (L1 memory + L2 Redis) cho feature-flags"
```

---

## Task A9: Defaults seeder

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.defaults.ts`

- [ ] **Step 1: Tạo defaults**

`backend/src/core/feature-flags/feature-flags.defaults.ts`:

```typescript
import type { FeatureFlagSeed } from './types';

/**
 * Config-as-code default flags.
 * Boot upsert is idempotent: only inserts on first run, preserves admin
 * runtime changes to enabled/rolloutPercentage.
 */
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

/** Reserved system user UUID for seed audit. Must exist in `iam.users`. */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
```

- [ ] **Step 2: Add seeder SQL to ensure system user exists**

Tạo file mới `backend/prisma/migrations/<next-timestamp>_phase_14_system_user/migration.sql` (chạy `pnpm prisma migrate dev --create-only --name phase_14_system_user` rồi edit):

```sql
-- System user for automated operations (feature flag seed, etc.)
-- INSERT IF NOT EXISTS — safe to re-run
INSERT INTO "iam"."users" (id, email, password, name, role, status, deleted, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  'system@flash-sale.local',
  '__no_login__',
  'System',
  'ADMIN',
  1,
  0,
  NOW(),
  NOW()
)
ON CONFLICT (id) DO NOTHING;
```

- [ ] **Step 3: Apply migration**

Run: `cd backend && pnpm prisma migrate dev`
Expected: System user created.

- [ ] **Step 4: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.defaults.ts backend/prisma/migrations/
rtk git commit -m "feat(phase-14): default flags config-as-code + system user seed"
```

---

## Task A10: Service (orchestrator)

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.service.ts`

- [ ] **Step 1: Tạo service**

`backend/src/core/feature-flags/feature-flags.service.ts`:

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { FeatureFlagsCache } from './feature-flags.cache';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { evaluateFlag } from './feature-flags.evaluator';
import { DEFAULT_FLAGS, SYSTEM_USER_ID } from './feature-flags.defaults';
import type { EvalContext, FeatureFlag, FeatureFlagSeed } from './types';

export type CreateFlagInput = {
    name: string;
    description?: string;
    enabled?: boolean;
    rolloutPercentage?: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
    createdById: string;
};

export type UpdateFlagInput = {
    description?: string | null;
    enabled?: boolean;
    rolloutPercentage?: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
};

@Injectable()
export class FeatureFlagsService implements OnModuleInit {
    private readonly logger = new Logger(FeatureFlagsService.name);

    constructor(
        private readonly repository: FeatureFlagsRepository,
        private readonly cache: FeatureFlagsCache,
        private readonly metrics: FeatureFlagsMetrics,
        private readonly audit: AuditService,
    ) {}

    async onModuleInit() {
        // Idempotent default flag seeding
        for (const seed of DEFAULT_FLAGS) {
            await this.repository.upsertSeed({
                name: seed.name,
                description: seed.description,
                enabled: seed.enabled,
                rolloutPercentage: seed.rolloutPercentage,
                allowedUserIds: seed.allowedUserIds ?? [],
                allowedRoles: seed.allowedRoles ?? [],
                clientVisible: seed.clientVisible ?? false,
                killSwitch: seed.killSwitch ?? false,
                systemUserId: SYSTEM_USER_ID,
            });
        }
        this.logger.log(`Seeded ${DEFAULT_FLAGS.length} default flags`);
    }

    /** Primary public API — evaluate a flag for a context. */
    async isEnabled(name: string, ctx: EvalContext = {}): Promise<boolean> {
        const flag = await this.cache.get(name);
        const decision = evaluateFlag(flag, ctx);
        this.metrics.evaluations.inc({ flag: name, decision: decision ? 'allow' : 'deny' });
        return decision;
    }

    list(): Promise<FeatureFlag[]> {
        return this.repository.findAll();
    }

    get(name: string): Promise<FeatureFlag | null> {
        return this.cache.get(name);
    }

    async create(input: CreateFlagInput): Promise<FeatureFlag> {
        const flag = await this.repository.create({
            name: input.name,
            description: input.description,
            enabled: input.enabled ?? false,
            rolloutPercentage: input.rolloutPercentage ?? 0,
            allowedUserIds: input.allowedUserIds ?? [],
            allowedRoles: input.allowedRoles ?? [],
            clientVisible: input.clientVisible ?? false,
            killSwitch: input.killSwitch ?? false,
            createdById: input.createdById,
        });

        this.audit.log({
            userId: input.createdById,
            action: 'feature_flag.created',
            entityType: 'FeatureFlag',
            entityId: flag.id,
            newValue: this.serializeFlag(flag),
        });

        await this.cache.invalidate(flag.name, flag.version, 'updated');
        return flag;
    }

    async update(
        name: string,
        expectedVersion: number,
        patch: UpdateFlagInput,
        updatedById: string,
    ): Promise<FeatureFlag> {
        const before = await this.repository.findByName(name);
        const updated = await this.repository.update(name, expectedVersion, patch, updatedById);

        this.audit.log({
            userId: updatedById,
            action: 'feature_flag.updated',
            entityType: 'FeatureFlag',
            entityId: updated.id,
            oldValue: before ? this.serializeFlag(before) : undefined,
            newValue: this.serializeFlag(updated),
        });

        // Critical alert: kill switch toggled
        if (updated.killSwitch && before && before.enabled !== updated.enabled) {
            this.metrics.killSwitchToggles.inc({
                flag: updated.name,
                new_state: updated.enabled ? 'enabled' : 'disabled',
            });
            this.logger.warn(
                `Kill switch flag "${updated.name}" toggled to ${updated.enabled} by user ${updatedById}`,
            );
        }

        await this.cache.invalidate(updated.name, updated.version, 'updated');
        return updated;
    }

    async delete(name: string, deletedById: string): Promise<void> {
        const before = await this.repository.findByName(name);
        await this.repository.delete(name);

        if (before) {
            this.audit.log({
                userId: deletedById,
                action: 'feature_flag.deleted',
                entityType: 'FeatureFlag',
                entityId: before.id,
                oldValue: this.serializeFlag(before),
            });
            await this.cache.invalidate(name, before.version + 1, 'deleted');
        }
    }

    /** Bootstrap-friendly: evaluate all client-visible flags for one context. */
    async evaluateClientVisible(ctx: EvalContext): Promise<Record<string, boolean>> {
        const all = await this.repository.findAll();
        const result: Record<string, boolean> = {};
        for (const flag of all) {
            if (!flag.clientVisible) continue;
            result[flag.name] = evaluateFlag(flag, ctx);
            this.metrics.evaluations.inc({
                flag: flag.name,
                decision: result[flag.name] ? 'allow' : 'deny',
            });
        }
        return result;
    }

    private serializeFlag(flag: FeatureFlag): Record<string, unknown> {
        return {
            id: flag.id,
            name: flag.name,
            description: flag.description,
            enabled: flag.enabled,
            rolloutPercentage: flag.rolloutPercentage,
            allowedUserIds: flag.allowedUserIds,
            allowedRoles: flag.allowedRoles,
            clientVisible: flag.clientVisible,
            killSwitch: flag.killSwitch,
            version: flag.version,
        };
    }
}
```

- [ ] **Step 2: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.service.ts
rtk git commit -m "feat(phase-14): feature-flags service (orchestrator + seed + audit)"
```

---

## Task A11: Decorator + Guard

**Files:**
- Create: `backend/src/core/feature-flags/feature-flag.decorator.ts`
- Create: `backend/src/core/feature-flags/feature-flag.guard.ts`

- [ ] **Step 1: Tạo decorator**

`backend/src/core/feature-flags/feature-flag.decorator.ts`:

```typescript
import { SetMetadata } from '@nestjs/common';

export const FEATURE_FLAG_KEY = 'feature_flag';

/**
 * Gate endpoint behind a feature flag.
 *
 * Returns 404 (not 403) when flag disabled — information hiding to avoid
 * leaking the existence of an unreleased feature.
 *
 * Usage:
 *   @Post(':reviewId/images')
 *   @FeatureFlag('enable_review_images')
 *   async uploadReviewImage() { ... }
 */
export const FeatureFlag = (flagName: string) => SetMetadata(FEATURE_FLAG_KEY, flagName);
```

- [ ] **Step 2: Tạo guard**

`backend/src/core/feature-flags/feature-flag.guard.ts`:

```typescript
import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_FLAG_KEY } from './feature-flag.decorator';
import { FeatureFlagsService } from './feature-flags.service';
import type { EvalContext } from './types';

interface RequestWithUser {
    user?: { id?: string; role?: string };
}

@Injectable()
export class FeatureFlagGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly featureFlagsService: FeatureFlagsService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const flagName = this.reflector.get<string>(FEATURE_FLAG_KEY, context.getHandler());
        if (!flagName) return true; // No decorator → pass through

        const request = context.switchToHttp().getRequest<RequestWithUser>();
        const ctx: EvalContext = {
            userId: request.user?.id,
            role: request.user?.role,
        };

        const enabled = await this.featureFlagsService.isEnabled(flagName, ctx);
        if (!enabled) throw new NotFoundException(); // Info hiding
        return true;
    }
}
```

- [ ] **Step 3: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flag.decorator.ts backend/src/core/feature-flags/feature-flag.guard.ts
rtk git commit -m "feat(phase-14): @FeatureFlag decorator + guard với info-hiding 404"
```

---

## Task A12: Module assembly

**Files:**
- Create: `backend/src/core/feature-flags/feature-flags.module.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Tạo FeatureFlagsModule**

`backend/src/core/feature-flags/feature-flags.module.ts`:

```typescript
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from '../cache/cache.module';
import { AuditModule } from '../audit/audit.module';
import { FeatureFlagsService } from './feature-flags.service';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsCache } from './feature-flags.cache';
import { FeatureFlagsPubSub } from './feature-flags.pubsub';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { FeatureFlagGuard } from './feature-flag.guard';
import { featureFlagsConfig } from './feature-flags.config';

@Global()
@Module({
    imports: [ConfigModule.forFeature(featureFlagsConfig), CacheModule, AuditModule],
    providers: [
        FeatureFlagsRepository,
        FeatureFlagsPubSub,
        FeatureFlagsMetrics,
        FeatureFlagsCache,
        FeatureFlagsService,
        { provide: APP_GUARD, useClass: FeatureFlagGuard },
    ],
    exports: [FeatureFlagsService, FeatureFlagsMetrics],
})
export class FeatureFlagsModule {}
```

> **Note:** Verify module names `CacheModule` and `AuditModule` match existing exports. If they don't (e.g. named `RedisModule`), adjust imports accordingly.

- [ ] **Step 2: Kiểm tra tên module hiện hữu**

Run: `rtk grep -lE "^export class (Cache|Redis)Module" /Users/ddevtk/code/flash-sale/backend/src/core/cache/`
Expected: Tên export hợp lệ. Nếu tên khác → cập nhật import ở Step 1.

Run: `rtk grep -lE "^export class AuditModule" /Users/ddevtk/code/flash-sale/backend/src/core/audit/`
Expected: `audit.module.ts` match.

- [ ] **Step 3: Đăng ký vào AppModule**

Edit `backend/src/app.module.ts`. Tìm `imports: [...]` và thêm:

```typescript
import { FeatureFlagsModule } from './core/feature-flags/feature-flags.module';

// ...trong @Module({ imports: [...] }):
FeatureFlagsModule,
```

- [ ] **Step 4: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 5: Smoke boot check**

Run: `cd backend && timeout 30 pnpm start:dev 2>&1 | head -50`
Expected: App khởi động không lỗi, log có dòng `Seeded 5 default flags` + `L1 warmed with 5 flags` + `Subscribed to channel "feature-flags:invalidate"`.

Sau khi verify, Ctrl+C.

- [ ] **Step 6: Commit**

```bash
rtk git add backend/src/core/feature-flags/feature-flags.module.ts backend/src/app.module.ts
rtk git commit -m "feat(phase-14): assemble FeatureFlagsModule + global guard wiring"
```

---

## Task A13: Admin module — DTOs + controller

**Files:**
- Create: `backend/src/modules/admin/admin.module.ts`
- Create: `backend/src/modules/admin/feature-flags-admin.controller.ts`
- Create: `backend/src/modules/admin/dto/feature-flag.dto.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Tạo DTOs**

`backend/src/modules/admin/dto/feature-flag.dto.ts`:

```typescript
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsArray,
    IsBoolean,
    IsInt,
    IsOptional,
    IsString,
    Matches,
    Max,
    Min,
} from 'class-validator';

export class CreateFeatureFlagDto {
    @ApiProperty({ example: 'new_search_algorithm' })
    @IsString()
    @Matches(/^[a-z][a-z0-9_]{2,63}$/, {
        message: 'name must be lowercase snake_case, start with letter, 3-64 chars',
    })
    name!: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    description?: string;

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    rolloutPercentage?: number;

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedUserIds?: string[];

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedRoles?: string[];

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    clientVisible?: boolean;

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    killSwitch?: boolean;
}

export class UpdateFeatureFlagDto {
    @ApiProperty({ description: 'Optimistic lock version from previous GET' })
    @IsInt()
    @Min(1)
    expectedVersion!: number;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    description?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @ApiPropertyOptional({ minimum: 0, maximum: 100 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    rolloutPercentage?: number;

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedUserIds?: string[];

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedRoles?: string[];

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    clientVisible?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    killSwitch?: boolean;
}
```

- [ ] **Step 2: Tạo admin controller**

`backend/src/modules/admin/feature-flags-admin.controller.ts`:

```typescript
import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Patch,
    Post,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../core/auth/jwt-auth.guard';
import { RolesGuard } from '../../core/authz/roles.guard';
import { Roles } from '../../core/authz/roles.decorator';
import { CurrentUser } from '../../core/auth/current-user.decorator';
import { FeatureFlagsService } from '../../core/feature-flags/feature-flags.service';
import { CreateFeatureFlagDto, UpdateFeatureFlagDto } from './dto/feature-flag.dto';

@ApiTags('Admin — Feature Flags')
@ApiBearerAuth()
@Controller('api/v1/admin/feature-flags')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class FeatureFlagsAdminController {
    constructor(private readonly featureFlags: FeatureFlagsService) {}

    @Get()
    @ApiOperation({ summary: 'List all feature flags' })
    async list() {
        const flags = await this.featureFlags.list();
        return { data: flags, total: flags.length };
    }

    @Get(':name')
    @ApiOperation({ summary: 'Get single feature flag by name' })
    async get(@Param('name') name: string) {
        const flag = await this.featureFlags.get(name);
        return { data: flag };
    }

    @Post()
    @ApiOperation({ summary: 'Create feature flag' })
    @HttpCode(HttpStatus.CREATED)
    async create(
        @Body() dto: CreateFeatureFlagDto,
        @CurrentUser() user: { id: string },
    ) {
        const flag = await this.featureFlags.create({
            ...dto,
            createdById: user.id,
        });
        return { data: flag };
    }

    @Patch(':name')
    @ApiOperation({ summary: 'Update feature flag (optimistic lock via expectedVersion)' })
    async update(
        @Param('name') name: string,
        @Body() dto: UpdateFeatureFlagDto,
        @CurrentUser() user: { id: string },
    ) {
        const { expectedVersion, ...patch } = dto;
        const flag = await this.featureFlags.update(name, expectedVersion, patch, user.id);
        return { data: flag };
    }

    @Delete(':name')
    @ApiOperation({ summary: 'Delete feature flag' })
    @HttpCode(HttpStatus.NO_CONTENT)
    async delete(@Param('name') name: string, @CurrentUser() user: { id: string }) {
        await this.featureFlags.delete(name, user.id);
    }
}
```

- [ ] **Step 3: Verify tên file dependencies**

Run: `rtk find /Users/ddevtk/code/flash-sale/backend/src/core -name "jwt-auth.guard.ts" -o -name "roles.guard.ts" -o -name "current-user.decorator.ts" -o -name "roles.decorator.ts"`
Expected: 4 file tồn tại (đường dẫn có thể khác — nếu khác → cập nhật import).

- [ ] **Step 4: Tạo AdminModule**

`backend/src/modules/admin/admin.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { FeatureFlagsAdminController } from './feature-flags-admin.controller';

@Module({
    controllers: [FeatureFlagsAdminController],
})
export class AdminModule {}
```

- [ ] **Step 5: Register AdminModule trong AppModule**

Edit `backend/src/app.module.ts`, thêm import:

```typescript
import { AdminModule } from './modules/admin/admin.module';

// ...trong @Module({ imports: [...] }):
AdminModule,
```

- [ ] **Step 6: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 7: Commit**

```bash
rtk git add backend/src/modules/admin/
rtk git add backend/src/app.module.ts
rtk git commit -m "feat(phase-14): admin API cho CRUD feature flags + optimistic lock"
```

---

## Task A14: Bootstrap endpoint (frontend SDK)

**Files:**
- Create: `backend/src/modules/feature-flags/feature-flags.controller.ts`
- Create: `backend/src/modules/feature-flags/feature-flags-public.module.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Tạo controller**

`backend/src/modules/feature-flags/feature-flags.controller.ts`:

```typescript
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OptionalJwtAuthGuard } from '../../core/auth/optional-jwt-auth.guard';
import { FeatureFlagsService } from '../../core/feature-flags/feature-flags.service';

interface RequestWithOptionalUser {
    user?: { id?: string; role?: string };
}

@ApiTags('Feature Flags — Public')
@Controller('api/v1/feature-flags')
export class FeatureFlagsPublicController {
    constructor(private readonly featureFlags: FeatureFlagsService) {}

    @Get('bootstrap')
    @UseGuards(OptionalJwtAuthGuard)
    @ApiOperation({
        summary: 'Bootstrap client-visible flags for current user (anonymous allowed)',
    })
    async bootstrap(@Req() req: RequestWithOptionalUser) {
        const flags = await this.featureFlags.evaluateClientVisible({
            userId: req.user?.id,
            role: req.user?.role,
        });
        return {
            flags,
            evaluatedAt: new Date().toISOString(),
        };
    }
}
```

- [ ] **Step 2: Tạo OptionalJwtAuthGuard (nếu chưa tồn tại)**

Verify exists: `rtk find /Users/ddevtk/code/flash-sale/backend/src/core/auth -name "optional-jwt-auth.guard.ts"`

Nếu chưa: tạo `backend/src/core/auth/optional-jwt-auth.guard.ts`:

```typescript
import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * JWT guard that doesn't reject on missing/invalid token.
 * Populates req.user if valid, leaves undefined otherwise.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
    handleRequest<TUser = unknown>(_err: unknown, user: TUser): TUser {
        return user as TUser; // null/undefined OK
    }

    canActivate(context: ExecutionContext) {
        return super.canActivate(context);
    }
}
```

- [ ] **Step 3: Tạo public module**

`backend/src/modules/feature-flags/feature-flags-public.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { FeatureFlagsPublicController } from './feature-flags.controller';

@Module({
    controllers: [FeatureFlagsPublicController],
})
export class FeatureFlagsPublicModule {}
```

- [ ] **Step 4: Register trong AppModule**

Edit `backend/src/app.module.ts`:

```typescript
import { FeatureFlagsPublicModule } from './modules/feature-flags/feature-flags-public.module';

// trong imports:
FeatureFlagsPublicModule,
```

- [ ] **Step 5: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
rtk git add backend/src/modules/feature-flags/ backend/src/core/auth/optional-jwt-auth.guard.ts backend/src/app.module.ts
rtk git commit -m "feat(phase-14): bootstrap endpoint cho frontend SDK (anonymous-friendly)"
```

---

## Task A15: Flash Sale kill switch integration

**Files:**
- Modify: `backend/src/modules/flash-sale/flash-sale.service.ts`

- [ ] **Step 1: Tìm purchase method trong flash-sale service**

Run: `rtk grep -nE "(purchase|reserve|order)" /Users/ddevtk/code/flash-sale/backend/src/modules/flash-sale/flash-sale.service.ts | head -10`
Expected: Identify the method gating flash sale purchase (likely `purchaseFlashSaleItem` or similar).

- [ ] **Step 2: Inject FeatureFlagsService + add kill switch check**

Edit `backend/src/modules/flash-sale/flash-sale.service.ts`. Thêm import:

```typescript
import { ServiceUnavailableException } from '@nestjs/common';
import { FeatureFlagsService } from '../../core/feature-flags/feature-flags.service';
```

Thêm vào constructor:

```typescript
constructor(
    // ... existing deps,
    private readonly featureFlags: FeatureFlagsService,
) {}
```

Trong method purchase (đầu hàm, trước business logic):

```typescript
const armed = await this.featureFlags.isEnabled('flash_sale_kill_switch', { userId });
if (!armed) {
    throw new ServiceUnavailableException(
        'Flash sale tạm thời không khả dụng — vui lòng thử lại sau ít phút.',
    );
}
```

> **Note:** `FeatureFlagsModule` is `@Global` → `FeatureFlagsService` available without importing in flash-sale module. Nếu nay xảy ra DI error → check Task A12 `@Global` decorator.

- [ ] **Step 3: tsc verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
rtk git add backend/src/modules/flash-sale/flash-sale.service.ts
rtk git commit -m "feat(phase-14): tích hợp flash_sale_kill_switch vào purchase flow"
```

---

## Task A16: Smoke tests

**Files:**
- Create: `backend/scripts/smoke/phase-14/*.ts` (13 files)

> **Pattern:** Mỗi smoke = standalone TS, instantiate services trực tiếp HOẶC qua HTTP fetch nếu cần full DI. Console PASS/FAIL + exit code 0/1. Per Phase 13 convention.

- [ ] **Step 1: Smoke 01 — create + eval**

`backend/scripts/smoke/phase-14/01-create-and-eval-flag.ts`:

```typescript
/**
 * Phase 14 Smoke 01 — Create flag → eval returns expected.
 * Requires: backend running on localhost:3000 + valid ADMIN token in env ADMIN_TOKEN.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:3000';
const TOKEN = process.env.ADMIN_TOKEN;

async function main() {
    if (!TOKEN) {
        console.error('FAIL: ADMIN_TOKEN env required');
        process.exit(1);
    }

    const flagName = `smoke_test_${Date.now()}`;

    // Create
    const created = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ name: flagName, enabled: true, rolloutPercentage: 100 }),
    });
    if (created.status !== 201) {
        console.error(`FAIL: create returned ${created.status}`);
        process.exit(1);
    }

    // Bootstrap should not include (clientVisible defaulted false)
    const boot1 = await fetch(`${BASE}/api/v1/feature-flags/bootstrap`).then((r) => r.json());
    if (flagName in boot1.flags) {
        console.error(`FAIL: non-clientVisible flag leaked to bootstrap`);
        process.exit(1);
    }

    // Cleanup
    await fetch(`${BASE}/api/v1/admin/feature-flags/${flagName}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${TOKEN}` },
    });

    console.log(`PASS: create + eval works, clientVisible filter respected`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 2: Smoke 02 — percentage rollout (~50% ±5%)**

`backend/scripts/smoke/phase-14/02-percentage-rollout.ts`:

```typescript
import { evaluateFlag, hashBucket } from '../../../src/core/feature-flags/feature-flags.evaluator';

function fakeFlag(name: string, pct: number) {
    return {
        id: '00000000-0000-0000-0000-000000000000',
        name,
        description: null,
        enabled: true,
        rolloutPercentage: pct,
        allowedUserIds: [],
        allowedRoles: [],
        clientVisible: false,
        killSwitch: false,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdById: '00000000-0000-0000-0000-000000000000',
        updatedById: '00000000-0000-0000-0000-000000000000',
    };
}

async function main() {
    const flag = fakeFlag('rollout_test', 50);
    let enabled = 0;
    const N = 10_000;
    for (let i = 0; i < N; i++) {
        const userId = `user-${i}`;
        if (evaluateFlag(flag, { userId })) enabled++;
    }
    const ratio = enabled / N;
    if (ratio < 0.45 || ratio > 0.55) {
        console.error(`FAIL: 50% rollout produced ${(ratio * 100).toFixed(1)}% (expected 45-55%)`);
        process.exit(1);
    }
    console.log(`PASS: 50% rollout → ${(ratio * 100).toFixed(1)}% (within tolerance)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 3: Smoke 03 — deterministic hash**

`backend/scripts/smoke/phase-14/03-deterministic-hash.ts`:

```typescript
import { hashBucket } from '../../../src/core/feature-flags/feature-flags.evaluator';

async function main() {
    const cases = [
        ['flag_a', 'user_1'],
        ['flag_a', 'user_2'],
        ['flag_b', 'user_1'],
    ];

    for (const [flag, user] of cases) {
        const h1 = hashBucket(flag, user);
        const h2 = hashBucket(flag, user);
        if (h1 !== h2) {
            console.error(`FAIL: hashBucket("${flag}", "${user}") non-deterministic`);
            process.exit(1);
        }
        if (h1 < 0 || h1 >= 100) {
            console.error(`FAIL: hashBucket out of [0, 100) range: ${h1}`);
            process.exit(1);
        }
    }

    // Different (flag, user) tuples shouldn't always collide
    const unique = new Set(cases.map(([f, u]) => hashBucket(f, u)));
    if (unique.size === 1) {
        console.error(`FAIL: all hashes identical — hash not using full input`);
        process.exit(1);
    }

    console.log(`PASS: deterministic hash, in [0,100), uses full input`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 4: Smokes 04-13 — viết theo cùng pattern**

Tạo các file theo template Step 1-3. Mỗi file một concern:

| # | File | Test focus |
|---|---|---|
| 04 | `04-allowlist-userid.ts` | User in `allowedUserIds` → true bất kể rollout % |
| 05 | `05-allowlist-role.ts` | Role match → true bypass rollout |
| 06 | `06-cache-pubsub-invalidation.ts` | Update via instance A → instance B sees within 100ms (chỉ chạy được khi có 2 instance hoặc subscribe trực tiếp Redis pub/sub) |
| 07 | `07-optimistic-lock-conflict.ts` | PATCH với `expectedVersion` stale → 409 |
| 08 | `08-redis-down-fallback.ts` | `docker stop redis-test` → eval vẫn return từ L1 (in-memory) |
| 09 | `09-pg-down-fail-closed.ts` | Stop PG + clear L1 → eval returns false + metric increments |
| 10 | `10-audit-log-trail.ts` | Create/update/delete → 3 AuditLog rows với action prefix `feature_flag.*` |
| 11 | `11-decorator-guard-404.ts` | Endpoint với `@FeatureFlag('disabled_flag')` → 404 (không 403) |
| 12 | `12-killswitch-integration.ts` | Toggle `flash_sale_kill_switch` enabled=false → POST `/flash-sale/purchase` returns 503 |
| 13 | `13-bootstrap-endpoint.ts` | `clientVisible=true` flag xuất hiện trong bootstrap, `clientVisible=false` không |

Mỗi smoke giữ độ dài < 80 dòng. Use `evaluateFlag` từ pure module (không cần backend running) cho 02/03/04/05. Use HTTP fetch cho 01, 07, 10, 11, 12, 13. Smoke 06 dùng raw ioredis publish + subscribe.

- [ ] **Step 5: Add smoke runner script**

Thêm vào `backend/package.json` scripts:

```json
"smoke:phase-14": "for f in scripts/smoke/phase-14/*.ts; do echo \"=== $f ===\"; pnpm tsx $f || exit 1; done"
```

- [ ] **Step 6: Test pure smokes (02, 03)**

Run: `cd backend && pnpm tsx scripts/smoke/phase-14/02-percentage-rollout.ts && pnpm tsx scripts/smoke/phase-14/03-deterministic-hash.ts`
Expected: 2x `PASS:` lines + exit 0.

- [ ] **Step 7: HTTP-based smokes — manual run after dev server boots**

Smokes 01, 07, 10, 11, 12, 13 cần backend running + admin JWT. Document trong `backend/scripts/smoke/phase-14/README.md`:

```bash
# Boot server
pnpm start:dev

# Login as admin to get JWT
export ADMIN_TOKEN=$(curl -X POST localhost:3000/api/v1/auth/login \
  -d '{"email":"admin@flash-sale.local","password":"..."}' \
  -H 'Content-Type: application/json' | jq -r .accessToken)

# Run individual smoke
pnpm tsx scripts/smoke/phase-14/01-create-and-eval-flag.ts
```

- [ ] **Step 8: Commit**

```bash
rtk git add backend/scripts/smoke/phase-14/ backend/package.json
rtk git commit -m "test(phase-14): 13 smoke scripts cho feature flags"
```

---

## Task A17: Update progress log + task-v2

**Files:**
- Modify: `.agents/task-v2.md`
- Modify: `.agents/progress-log.md`

- [ ] **Step 1: Tick checkboxes trong task-v2.md**

Edit `.agents/task-v2.md`, đổi:

```markdown
## Phase 14: Feature Flags & Zero-downtime Deploy [NOT STARTED]

### 14.1 Feature Flags
- [ ] **[Redis] Feature flag storage**: ...
...
```

→

```markdown
## Phase 14: Feature Flags & Zero-downtime Deploy [PARTIAL — A done, B/C pending]

### 14.1 Feature Flags
- [x] **[PG+Redis] Feature flag storage**: PG truth + Redis cache + Pub/Sub invalidation
- [x] **[NestJS] FeatureFlagService**: isEnabled(name, ctx) với 2-tier cache
- [x] **[NestJS] @FeatureFlag decorator + FeatureFlagGuard**: 404 info-hiding
- [x] **[NestJS] Admin API**: CRUD + optimistic lock + bootstrap endpoint
```

- [ ] **Step 2: Append progress-log entry**

Edit `.agents/progress-log.md`, prepend (newest first):

```markdown
- [2026-MM-DD] Phase 14 Section A (Feature Flags backend) DONE. Greenfield implementation: PG = source of truth (table `platform.feature_flags` + Prisma model, `uuid_generate_v7()` id, CHECK constraints cho rolloutPercentage [0..100] + name regex), Redis = 2-tier cache (L1 in-memory Map + L2 Redis hash 60s TTL + Pub/Sub invalidation channel `feature-flags:invalidate`). Pure `evaluateFlag()` function + `hashBucket()` deterministic SHA256-based rollout. Service orchestrates repo + cache + audit (reuse existing AuditService với action prefix `feature_flag.*`). 5 default flags seeded idempotent qua OnModuleInit (`flash_sale_kill_switch`, `new_search_algorithm`, `loyalty_program`, `enable_review_images`, `new_checkout_flow`) + system user UUID `00000000-...`. `@FeatureFlag('name')` decorator + global APP_GUARD → 404 không phải 403 (info hiding). Admin API CRUD với optimistic lock qua `expectedVersion` (409 ConflictException khi mismatch). Bootstrap endpoint `/api/v1/feature-flags/bootstrap` cho frontend (anonymous + authenticated, filter `clientVisible=true`). Kill switch tích hợp vào flash-sale purchase flow (ServiceUnavailableException 503 khi disabled). Prometheus metrics: `feature_flag_evaluations_total`, `cache_hits_total{layer}`, `invalidations_total`, `eval_errors_total{source}`, `kill_switch_toggles_total` (Phase 15 alerts). 13 smoke scripts trong `scripts/smoke/phase-14/`. NO commits — user reviews manually. Section B (K8s deploy) + C (Expand-Contract) chưa làm.
```

(Replace `MM-DD` với date thực khi commit.)

- [ ] **Step 3: Commit**

```bash
rtk git add .agents/task-v2.md .agents/progress-log.md
rtk git commit -m "docs(phase-14): cập nhật task-v2 + progress log cho Section A"
```

---

# SECTION B — K8s Deploy

## Task B1: Dockerfile + .dockerignore

**Files:**
- Create: `backend/Dockerfile`
- Create: `backend/.dockerignore`

- [ ] **Step 1: Tạo .dockerignore**

`backend/.dockerignore`:

```
node_modules
dist
.env
.env.*
*.log
.git
.vscode
.idea
coverage
scripts/smoke
__tests__
test
*.spec.ts
*.test.ts
```

- [ ] **Step 2: Tạo Dockerfile multi-stage**

`backend/Dockerfile`:

```dockerfile
# syntax=docker/dockerfile:1.7
# Stage 1: deps
FROM node:20-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@latest --activate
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

- [ ] **Step 3: Local build test**

Run: `cd /Users/ddevtk/code/flash-sale && docker build -f backend/Dockerfile -t flash-sale-api:local .`
Expected: Build succeeds. Final image ~150-200MB.

> **Skip step nếu Docker không khả dụng local** — verify ở CI sau.

- [ ] **Step 4: Inspect image size**

Run: `docker image inspect flash-sale-api:local --format='{{.Size}}'`
Expected: < 300_000_000 bytes (300MB).

- [ ] **Step 5: Commit**

```bash
rtk git add backend/Dockerfile backend/.dockerignore
rtk git commit -m "feat(phase-14): multi-stage Dockerfile cho backend (tini + non-root)"
```

---

## Task B2: K8s base manifests

**Files:**
- Create: `deploy/k8s/base/*.yaml` (10 files)

- [ ] **Step 1: Tạo namespace**

`deploy/k8s/base/namespace.yaml`:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: flash-sale
  labels:
    name: flash-sale
```

- [ ] **Step 2: Tạo serviceaccount**

`deploy/k8s/base/serviceaccount.yaml`:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: flash-sale-api
  namespace: flash-sale
```

- [ ] **Step 3: Tạo configmap (non-secret env)**

`deploy/k8s/base/configmap.yaml`:

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: flash-sale-api-config
  namespace: flash-sale
data:
  NODE_ENV: "production"
  PORT: "3000"
  LOG_LEVEL: "info"
  FEATURE_FLAGS_L2_TTL_SECONDS: "60"
  FEATURE_FLAGS_PUBSUB_CHANNEL: "feature-flags:invalidate"
  SHUTDOWN_PHASE1_MS: "2000"
  SHUTDOWN_PHASE2_MS: "20000"
  SHUTDOWN_PHASE3_MS: "5000"
```

- [ ] **Step 4: Tạo secret example (template, real secret git-ignored)**

`deploy/k8s/base/secret.example.yaml`:

```yaml
# Template — copy to secret.yaml và fill real values BEFORE applying.
# Real secret.yaml MUST be git-ignored.
apiVersion: v1
kind: Secret
metadata:
  name: flash-sale-api-secret
  namespace: flash-sale
type: Opaque
stringData:
  DATABASE_URL: "postgresql://user:pass@pgbouncer:6432/flashsale?pgbouncer=true"
  DIRECT_URL: "postgresql://user:pass@postgres:5432/flashsale"
  REDIS_HOST: "redis"
  REDIS_PORT: "6379"
  REDIS_PASSWORD: "REPLACE_ME"
  JWT_SECRET: "REPLACE_ME"
  RABBITMQ_URL: "amqp://user:pass@rabbitmq:5672"
  ELASTICSEARCH_URL: "http://elasticsearch:9200"
```

- [ ] **Step 5: Tạo service**

`deploy/k8s/base/service.yaml`:

```yaml
apiVersion: v1
kind: Service
metadata:
  name: flash-sale-api
  namespace: flash-sale
  labels:
    app: flash-sale-api
spec:
  type: ClusterIP
  selector:
    app: flash-sale-api
  ports:
    - name: http
      port: 3000
      targetPort: http
      protocol: TCP
```

- [ ] **Step 6: Tạo deployment (canonical)**

`deploy/k8s/base/deployment.yaml`:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: flash-sale-api
  namespace: flash-sale
  labels:
    app: flash-sale-api
spec:
  replicas: 3
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0
      maxSurge: 1
  selector:
    matchLabels:
      app: flash-sale-api
  template:
    metadata:
      labels:
        app: flash-sale-api
    spec:
      serviceAccountName: flash-sale-api
      terminationGracePeriodSeconds: 45
      containers:
        - name: api
          image: registry.example.com/flash-sale-api:placeholder
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 3000
              name: http
              protocol: TCP
          envFrom:
            - configMapRef:
                name: flash-sale-api-config
            - secretRef:
                name: flash-sale-api-secret
          resources:
            requests:
              cpu: 500m
              memory: 512Mi
            limits:
              cpu: 2000m
              memory: 1Gi
          readinessProbe:
            httpGet:
              path: /health/ready
              port: http
            periodSeconds: 5
            failureThreshold: 3
            timeoutSeconds: 3
          livenessProbe:
            httpGet:
              path: /health/live
              port: http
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
              drop:
                - ALL
```

- [ ] **Step 7: Tạo PDB**

`deploy/k8s/base/pdb.yaml`:

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: flash-sale-api
  namespace: flash-sale
spec:
  minAvailable: 2
  selector:
    matchLabels:
      app: flash-sale-api
```

- [ ] **Step 8: Tạo HPA**

`deploy/k8s/base/hpa.yaml`:

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: flash-sale-api
  namespace: flash-sale
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: flash-sale-api
  minReplicas: 3
  maxReplicas: 20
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
    scaleDown:
      stabilizationWindowSeconds: 300
    scaleUp:
      stabilizationWindowSeconds: 60
```

- [ ] **Step 9: Tạo ingress**

`deploy/k8s/base/ingress.yaml`:

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: flash-sale-api
  namespace: flash-sale
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/proxy-body-size: "10m"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "30"
    nginx.ingress.kubernetes.io/limit-rps: "100"
spec:
  ingressClassName: nginx
  tls:
    - hosts:
        - api.flashsale.vn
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
                port:
                  number: 3000
```

- [ ] **Step 10: Tạo kustomization (base)**

`deploy/k8s/base/kustomization.yaml`:

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: flash-sale
resources:
  - namespace.yaml
  - serviceaccount.yaml
  - configmap.yaml
  - service.yaml
  - deployment.yaml
  - pdb.yaml
  - hpa.yaml
  - ingress.yaml
commonLabels:
  app: flash-sale-api
```

- [ ] **Step 11: Add secret.yaml to .gitignore**

Edit `.gitignore`, append:

```
# K8s real secrets (use Sealed Secrets / External Secrets in prod)
deploy/k8s/**/secret.yaml
```

- [ ] **Step 12: Commit**

```bash
rtk git add deploy/k8s/base/ .gitignore
rtk git commit -m "feat(phase-14): K8s base manifests (deployment + service + ingress + PDB + HPA)"
```

---

## Task B3: Kustomize overlays

**Files:**
- Create: `deploy/k8s/overlays/dev/kustomization.yaml`
- Create: `deploy/k8s/overlays/staging/kustomization.yaml`
- Create: `deploy/k8s/overlays/prod/kustomization.yaml`

- [ ] **Step 1: Dev overlay**

`deploy/k8s/overlays/dev/kustomization.yaml`:

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: flash-sale-dev
resources:
  - ../../base
patches:
  - target:
      kind: Deployment
      name: flash-sale-api
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 1
      - op: replace
        path: /spec/template/spec/containers/0/resources/requests/cpu
        value: 100m
      - op: replace
        path: /spec/template/spec/containers/0/resources/requests/memory
        value: 256Mi
  - target:
      kind: Ingress
      name: flash-sale-api
    patch: |-
      - op: replace
        path: /spec/rules/0/host
        value: api.dev.flashsale.vn
      - op: replace
        path: /spec/tls/0/hosts/0
        value: api.dev.flashsale.vn
  - target:
      kind: PodDisruptionBudget
      name: flash-sale-api
    patch: |-
      - op: replace
        path: /spec/minAvailable
        value: 0
images:
  - name: registry.example.com/flash-sale-api
    newTag: dev-latest
```

- [ ] **Step 2: Staging overlay**

`deploy/k8s/overlays/staging/kustomization.yaml`:

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: flash-sale-staging
resources:
  - ../../base
patches:
  - target:
      kind: Deployment
      name: flash-sale-api
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 2
  - target:
      kind: Ingress
      name: flash-sale-api
    patch: |-
      - op: replace
        path: /spec/rules/0/host
        value: api.staging.flashsale.vn
      - op: replace
        path: /spec/tls/0/hosts/0
        value: api.staging.flashsale.vn
images:
  - name: registry.example.com/flash-sale-api
    newTag: staging-latest
```

- [ ] **Step 3: Prod overlay**

`deploy/k8s/overlays/prod/kustomization.yaml`:

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: flash-sale-prod
resources:
  - ../../base
# Prod uses base defaults (3 replicas, full resources)
# Image tag injected by CI: kustomize edit set image registry/...:vX.Y.Z
```

- [ ] **Step 4: Commit**

```bash
rtk git add deploy/k8s/overlays/
rtk git commit -m "feat(phase-14): Kustomize overlays cho dev/staging/prod"
```

---

## Task B4: Verify với kubectl --dry-run

**Files:** No new files; this is a verification step.

- [ ] **Step 1: Verify kubectl + kustomize installed**

Run: `which kubectl && kubectl version --client --short 2>/dev/null`
Expected: kubectl version output. Nếu missing → skip task này, defer cho khi setup cluster.

- [ ] **Step 2: Kustomize build base**

Run: `cd /Users/ddevtk/code/flash-sale && kubectl kustomize deploy/k8s/base > /tmp/base.yaml && head -20 /tmp/base.yaml`
Expected: YAML output bao gồm Namespace, ServiceAccount, ConfigMap, Service, Deployment, PDB, HPA, Ingress.

- [ ] **Step 3: Server-side dry-run** (cần real cluster — defer nếu không có)

```bash
kubectl kustomize deploy/k8s/overlays/dev | kubectl apply --dry-run=client -f -
```

Expected: All resources "created (dry run)" — no schema errors.

- [ ] **Step 4: Client-side YAML lint** (alternative khi không có cluster)

Run: `cd /Users/ddevtk/code/flash-sale && for f in deploy/k8s/base/*.yaml; do echo "=== $f ==="; node -e "require('js-yaml').loadAll(require('fs').readFileSync('$f','utf8'))" 2>&1 || echo "INVALID $f"; done`

Expected: No "INVALID" output. (Cần `js-yaml` installed — `pnpm add -D js-yaml @types/js-yaml -w` nếu chưa.)

---

## Task B5: README + commit deploy commands

**Files:**
- Create: `deploy/k8s/README.md`

- [ ] **Step 1: Tạo README**

`deploy/k8s/README.md`:

```markdown
# Kubernetes Manifests — flash-sale-api

## Layout

- `base/` — canonical resources (Namespace, Deployment, Service, Ingress, PDB, HPA, ConfigMap)
- `overlays/{dev,staging,prod}/` — environment-specific patches

## Prerequisites trên cluster

- nginx-ingress-controller
- cert-manager + ClusterIssuer `letsencrypt-prod`
- metrics-server (cho HPA)
- (Phase 16) External Secrets Operator hoặc Sealed Secrets

## Build & push image

```bash
# From repo root
docker build -f backend/Dockerfile -t registry.example.com/flash-sale-api:v0.14.0 .
docker push registry.example.com/flash-sale-api:v0.14.0
```

## Deploy

```bash
# 1. Create real secret (one-time setup)
cp deploy/k8s/base/secret.example.yaml deploy/k8s/base/secret.yaml
# Edit secret.yaml với real values, then:
kubectl apply -f deploy/k8s/base/secret.yaml

# 2. Update image tag in overlay
cd deploy/k8s/overlays/prod
kustomize edit set image registry.example.com/flash-sale-api=registry.example.com/flash-sale-api:v0.14.0

# 3. Apply
kubectl apply -k deploy/k8s/overlays/prod

# 4. Watch rollout
kubectl rollout status deployment/flash-sale-api -n flash-sale-prod

# 5. Rollback if needed
kubectl rollout undo deployment/flash-sale-api -n flash-sale-prod
```

## Shutdown timing (align với Phase 13 ShutdownService)

| T (s) | Event |
|---|---|
| 0 | K8s sends termination signal + preStop hook starts (sleep 15) |
| 0-5 | Pod removed from Service endpoints, iptables propagation |
| 15 | preStop done → SIGTERM sent to container |
| 15-17 | ShutdownService Phase 1: ready=false, drain HTTP |
| 17-37 | ShutdownService Phase 2: wait in-flight, close consumers |
| 37-42 | ShutdownService Phase 3: close DB/Redis/RabbitMQ |
| 42 | Process exits cleanly |
| 45 | terminationGracePeriodSeconds — last-resort SIGKILL |

## Tuning HPA

Default scales 3-20 pods based on CPU 70% / memory 80%. Adjust trong `base/hpa.yaml` hoặc qua patch trong overlay.

## Defer cho phase sau

- CI/CD pipeline build + push (Phase 17 hoặc dedicated)
- External Secrets Operator (Phase 16)
- NetworkPolicy (Phase 16)
- Custom metrics scaling (Phase 15 — RabbitMQ queue depth → KEDA)
- Service mesh (Stage 3 microservices)
```

- [ ] **Step 2: Update progress log + task-v2 cho Section B**

Edit `.agents/progress-log.md`, prepend:

```markdown
- [2026-MM-DD] Phase 14 Section B (K8s deploy manifests) DONE. Multi-stage Dockerfile (deps→build→runtime, tini PID 1, non-root uid 1001, ~150MB final). K8s manifests dưới `deploy/k8s/`: base (Namespace flash-sale, Deployment 3 replicas RollingUpdate maxUnavailable=0/maxSurge=1, Service ClusterIP, Ingress với cert-manager TLS + edge rate-limit 100rps, PDB minAvailable=2, HPA CPU70/mem80 scale 3-20, ConfigMap + Secret template, ServiceAccount). terminationGracePeriodSeconds=45s = preStop sleep 15s + Phase 13 shutdown budget 27s + 3s buffer. preStop sleep cần thiết để kube-proxy/LB drain trước SIGTERM. Kustomize overlays dev (replicas=1, host api.dev), staging (replicas=2), prod (defaults từ base). securityContext hardened: readOnlyRootFilesystem, drop ALL caps, runAsNonRoot. NOT APPLIED — chỉ tạo manifests, cần cluster setup riêng. README mô tả deploy + rollback flow.
```

Edit `.agents/task-v2.md` Phase 14.2:

```markdown
### 14.2 Zero-downtime Deploy
- [x] **[K8s] Deployment + rolling update**: maxUnavailable=0, maxSurge=1, 3 replicas
- [x] **[K8s] Ingress + readiness/liveness probes**: leverage Phase 13 /health/{live,ready}
- [x] **[K8s] PDB + HPA + Kustomize overlays**
```

- [ ] **Step 3: Commit**

```bash
rtk git add deploy/k8s/README.md .agents/progress-log.md .agents/task-v2.md
rtk git commit -m "docs(phase-14): K8s deploy README + cập nhật progress log"
```

---

# SECTION C — Expand-Contract Migration Strategy

## Task C1: ADRs

**Files:**
- Create: `docs/adr/ADR-014-feature-flags-hybrid-pg-redis.md`
- Create: `docs/adr/ADR-015-feature-flags-pubsub-invalidation.md`
- Create: `docs/adr/ADR-016-expand-contract-required.md`
- Create: `docs/adr/ADR-017-k8s-stage2-deploy-target.md`

- [ ] **Step 1: Check existing ADR format**

Run: `rtk ls /Users/ddevtk/code/flash-sale/docs/adr/ 2>/dev/null || mkdir -p /Users/ddevtk/code/flash-sale/docs/adr`
Expected: Either existing ADRs (use their format) or directory created.

Nếu có ADR khác đã tồn tại → mirror format. Nếu không → use Context → Options → Trade-offs → Decision → Regret template (project convention).

- [ ] **Step 2: ADR-014**

`docs/adr/ADR-014-feature-flags-hybrid-pg-redis.md`:

```markdown
# ADR-014: Feature Flags — Hybrid PG + Redis

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14

## Context

Need runtime feature toggling for: kill switches (flash sale oversell), canary releases (search v2), role/user gating (loyalty program), A/B testing. Must support:
- Sub-ms eval latency (10K RPS flash sale)
- Durable across restarts
- Audit trail (regulatory)
- Multi-instance consistency

## Options

**A. Redis-only:** All flags in Redis. Pros: low latency. Cons: volatile (maintenance = data loss), no native audit, phantom flag risk khi network partition.

**B. PostgreSQL-only:** Flags trong PG table. Pros: durable, audit native qua row history. Cons: ms-level latency per eval, DB load tăng linearly với traffic.

**C. Hybrid PG truth + Redis cache (chọn):** PG canonical store, Redis cache layer with Pub/Sub invalidation. Pros: durable + low latency + audit. Cons: 2 systems to manage, cache consistency complexity.

## Decision

**Option C.** PG = source of truth. Redis = L2 cache (60s TTL) + Pub/Sub channel for cross-instance invalidation. L1 in-memory cache per instance (warmed at boot from PG) gives sub-μs eval. Audit reuses existing `platform.audit_logs` table với `entityType='FeatureFlag'`.

## Trade-offs

- **Cost:** L1+L2 cache code (~200 LOC) + Pub/Sub wiring. Mitigation: pattern reusable cho other domains về sau.
- **Consistency:** 60s TTL window between PG truth and L2 cache if Pub/Sub message drops. Mitigation: explicit invalidate on every write; TTL only as safety net.
- **Operational:** Redis maintenance still affects (degraded fallback to PG, not failure). Mitigation: smoke 08 verifies graceful degradation.

## Regret scenario

If volume drops to <10 RPS sustained: L1+L2 over-engineered for PG-only. Cost to revert: delete cache.ts + pubsub.ts, point service straight at repository. Reversibility: easy (< 1 day).
```

- [ ] **Step 3: ADR-015**

`docs/adr/ADR-015-feature-flags-pubsub-invalidation.md`:

```markdown
# ADR-015: Feature Flags — Pub/Sub Invalidation

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14
**Related:** ADR-014

## Context

L1+L2 cache must reflect PG truth across all instances within seconds (kill switch use case). Two strategies:
- **TTL-only:** Each cache entry expires after N seconds; instances poll/lazy-reload.
- **Push invalidation:** Active broadcast on write; instances react immediately.

## Options

**A. TTL 5s only:** Simple. Cons: kill switch propagation lag up to 5s — during flash sale oversell that's hundreds of bad orders.

**B. TTL 60s + Pub/Sub broadcast (chọn):** Pub/Sub propagates within ~50ms. TTL acts as safety net for missed messages (Redis restart, network blip).

**C. Pub/Sub only, no TTL:** Risk of permanent stale cache if message lost during instance restart.

## Decision

**Option B.** Pub/Sub channel `feature-flags:invalidate` on every write. Each instance subscribes, deletes L1 entry on receipt. L2 TTL 60s as defense-in-depth.

## Trade-offs

- **Network overhead:** N instances × M flag writes/min × O(100 bytes) = negligible.
- **Subscriber connection:** Each instance holds 1 dedicated ioredis subscriber connection (SUBSCRIBE blocks the connection).
- **Boot ordering:** Subscriber must be ready before first write — handled by NestJS `OnModuleInit` order.

## Regret scenario

If Pub/Sub adds operational complexity exceeding kill switch value: drop to TTL 30s only. Reversibility: easy.
```

- [ ] **Step 4: ADR-016**

`docs/adr/ADR-016-expand-contract-required.md`:

```markdown
# ADR-016: Expand-Contract — Required for All Schema Changes

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14
**Scope:** All future migrations (Phase 15+)

## Context

K8s rolling deploy = mixed-version state in cluster for seconds to minutes. Any non-backward-compatible schema change crashes old pods during rollout. Specifically:
- `RENAME COLUMN` = DROP + ADD → old code SELECT crashes.
- `DROP COLUMN` → old code crashes.
- `SET NOT NULL` (un-backfilled) → old code INSERT fails.
- `CREATE INDEX` (no CONCURRENTLY) → lock entire table.

## Decision

**Every schema change must follow 4-phase Expand-Contract:**
1. EXPAND: ADD nullable column / new table / new index CONCURRENTLY
2. DUAL-WRITE: Deploy app that writes both old + new
3. BACKFILL: Batched UPDATE with SKIP LOCKED
4. CONTRACT: After 100% pods running new code → DROP old

Enforced via:
- `backend/scripts/migration/check-safe-migration.sh` pre-commit guard
- PR template checklist
- Doc: `docs/architecture/expand-contract-migration.md`

## Trade-offs

- **Speed:** Single rename = 3 deploys spread over days (monitor each phase). Mitigation: only required for breaking changes; greenfield CREATE TABLE/INDEX unaffected.
- **Cognitive load:** Devs must think 4 phases ahead. Mitigation: doc + examples + guard script catches mistakes.

## Regret scenario

If never deploy more than 1 replica → discipline unnecessary. Reversibility: relax via single phase change.
```

- [ ] **Step 5: ADR-017**

`docs/adr/ADR-017-k8s-stage2-deploy-target.md`:

```markdown
# ADR-017: K8s as Stage 2 Deploy Target

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14

## Context

Stage 2 (Production Hardening) needs zero-downtime deploy + multi-instance scaling. Options range from PM2 cluster on single VM to full K8s with HPA.

## Options

**A. PM2 cluster mode** (recommended in original Phase 14 spec): Simple, single VM. Cons: vertical scaling only, no built-in multi-host failover.

**B. Docker Compose multi-host:** Slightly more complex. No native rolling update.

**C. Kubernetes (chọn):** Industry-standard orchestration. Pros: declarative, HPA, multi-host, PDB, mature ecosystem. Cons: ops overhead.

## Decision

**Option C.** K8s for Stage 2. Phase 13 already provides probes (/health/{live,ready}) and graceful shutdown (ShutdownService 27s budget). Phase 14 ships Kustomize manifests with rolling update strategy, PDB, HPA, security contexts.

Cluster provisioning (kubeadm/EKS/GKE), CI/CD pipeline, External Secrets — all defer to dedicated phases.

## Trade-offs

- **Ops complexity:** K8s learning curve. Mitigation: standard manifests, documented commands.
- **Cost:** Control plane overhead (~$70/mo on managed services). Mitigation: justified by HA + autoscale value at flash sale traffic.

## Regret scenario

If team < 3 engineers and traffic < 1K RPS sustained: K8s overkill. Reversibility: manifests work locally with kind/minikube; can downgrade to docker-compose without losing application code.
```

- [ ] **Step 6: Commit**

```bash
rtk git add docs/adr/
rtk git commit -m "docs(phase-14): ADR 014-017 cho feature flags hybrid + K8s + Expand-Contract"
```

---

## Task C2: Expand-Contract main doc

**Files:**
- Create: `docs/architecture/expand-contract-migration.md`

- [ ] **Step 1: Tạo doc**

`docs/architecture/expand-contract-migration.md`:

```markdown
# Expand-Contract Migration Pattern

**Required reading** trước khi viết bất kỳ Prisma migration nào về sau (Phase 15+).

## Vấn đề

Kubernetes rolling deploy = cluster có **mixed versions** chạy đồng thời trong vài giây tới vài phút:

```
T=0:  3 pod (v1) đọc column `fullname`
T=15: pod-0 restart sang v2 (đọc `display_name`)
      pod-1, pod-2 vẫn v1 (đọc `fullname`)
T=30: pod-1 restart sang v2
      pod-2 vẫn v1
T=45: pod-2 restart sang v2
```

Nếu migration trong v1→v2 transition làm RENAME `fullname` → `display_name`: từ T=15 trở đi, pod-1 + pod-2 (vẫn v1) SELECT `fullname` → **crash 502**. Đây là rủi ro hàng đầu của rolling deploy.

## 4-phase pattern

```
┌────────────┐  ┌──────────────┐  ┌──────────┐  ┌─────────────┐
│ 1. EXPAND  │→ │ 2. DUAL-WRITE│→ │3.BACKFILL│→ │ 4. CONTRACT │
└────────────┘  └──────────────┘  └──────────┘  └─────────────┘
ADD nullable    App v2: write     UPDATE        Wait 100% v2 →
column / table  cả old + new      old rows      DROP old col
(migration 1)   (deploy)          (migration 2) (migration 3)
```

**Mỗi phase phải backward-compatible** với phase trước. Nếu cần rollback (v3 phát hiện bug): pause tại v2, không mất data.

## Example A — Rename column

Goal: `users.fullname` → `users.display_name`.

### Migration 1 — EXPAND

```sql
-- Add new column, nullable (old code không biết đến → cứ để NULL)
ALTER TABLE users ADD COLUMN display_name VARCHAR(255);
```

Deploy app v2 đồng thời.

### App v2 — DUAL-WRITE

```typescript
async create(data: CreateUserDto) {
    return this.prisma.user.create({
        data: {
            fullname: data.displayName,      // old (backward compat)
            display_name: data.displayName,  // new
        },
    });
}

async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return { displayName: user.display_name ?? user.fullname };  // prefer new, fallback old
}
```

### Migration 2 — BACKFILL

Bảng lớn → batched với `SKIP LOCKED`:

```sql
DO $$
DECLARE
  batch_size INT := 1000;
  affected INT;
BEGIN
  LOOP
    UPDATE users SET display_name = fullname
    WHERE id IN (
      SELECT id FROM users
      WHERE display_name IS NULL
      LIMIT batch_size
      FOR UPDATE SKIP LOCKED
    );
    GET DIAGNOSTICS affected = ROW_COUNT;
    EXIT WHEN affected = 0;
    PERFORM pg_sleep(0.1);  -- giảm lock contention
  END LOOP;
END $$;
```

Verify: `SELECT COUNT(*) FROM users WHERE display_name IS NULL` → 0.

### App v3 — SWITCH (read/write only new column)

Deploy, monitor 24h.

### Migration 3 — CONTRACT

Chỉ chạy khi 100% pods chạy v3:

```sql
ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
ALTER TABLE users DROP COLUMN fullname;
```

## Example B — Add NOT NULL column

Thay vì:
```sql
ALTER TABLE products ADD COLUMN sku VARCHAR(64) NOT NULL;  -- fail nếu có rows
```

Làm:
```sql
-- Phase 1: EXPAND
ALTER TABLE products ADD COLUMN sku VARCHAR(64);

-- Phase 2: app v2 writes sku, dual-handle reads (sku ?? fallback)

-- Phase 3: BACKFILL
UPDATE products SET sku = id::text WHERE sku IS NULL;

-- Phase 4: CONTRACT
ALTER TABLE products ALTER COLUMN sku SET NOT NULL;
```

## Example C — Split column

`addresses.full_address` → `street + city + postal_code`.

Same 4-phase, parse logic lives in app v2.

## Example D — Change column type

`orders.status` from VARCHAR to ENUM:

```sql
-- Phase 1: EXPAND
ALTER TABLE orders ADD COLUMN status_v2 order_status_enum;

-- Phase 2: dual-write (cast in app)

-- Phase 3: BACKFILL
UPDATE orders SET status_v2 = status::order_status_enum WHERE status_v2 IS NULL;

-- Phase 4: CONTRACT
ALTER TABLE orders DROP COLUMN status;
ALTER TABLE orders RENAME COLUMN status_v2 TO status;  -- safe NOW (only one version reads new)
```

## Forbidden operations table

| Operation | Why dangerous | Safe alternative |
|---|---|---|
| `RENAME COLUMN` | = DROP + ADD, old code crash | Expand-Contract 4 phases |
| `DROP COLUMN` | Old code SELECT → crash | Wait 100% new code → DROP |
| `SET NOT NULL` (un-backfilled) | Old code INSERT fail | Backfill → verify → SET |
| `CREATE INDEX` (no CONCURRENTLY) | Lock entire table | `CREATE INDEX CONCURRENTLY` |
| `ALTER COLUMN TYPE` (incompatible) | Lock-rewrite | Add new col + backfill + contract |

## PgBouncer compatibility (Phase 13)

PgBouncer transaction mode KHÔNG hỗ trợ:
- `LISTEN`/`NOTIFY` (cross-tx state)
- `CREATE INDEX CONCURRENTLY` (cannot run trong transaction)

Solution: dùng `DIRECT_URL` (port 5432, session mode) cho migration. Project đã wire: `prisma.config.ts` consumes `DIRECT_URL`. Trong migration SQL, các CONCURRENTLY operations sẽ chạy qua direct connection — không cần thay đổi gì thêm. Nhưng cẩn thận:

- Prisma migration mặc định wrap each `.sql` file trong `BEGIN`/`COMMIT` block. `CREATE INDEX CONCURRENTLY` không tương thích.
- Workaround: tách CONCURRENTLY thành migration riêng, name có `_concurrent` suffix. Prisma sẽ run nguyên file, không tự wrap nếu file mở đầu bằng comment `-- prisma-cli: no-transaction`. (Verify với `pnpm prisma migrate dev --create-only` rồi inspect output.)

## Per-migration checklist (PR template)

Before opening PR with migration:

- [ ] Reversible? Rollback SQL written below.
- [ ] Bảng > 10K rows? Backfill batched với `SKIP LOCKED`.
- [ ] CONCURRENTLY index? Migration riêng, no transaction wrapper.
- [ ] Backward-compat verified? Old code path passes smoke.
- [ ] `bash backend/scripts/migration/check-safe-migration.sh` exits 0.

## Real-world flow ví dụ

```
Day 1 morning:  Deploy Migration 1 (EXPAND) — pure additive
Day 1 afternoon: Deploy App v2 (DUAL-WRITE) — rolling
Day 1 evening:  Run Migration 2 (BACKFILL) — batched
Day 2:          Monitor; verify NULL count = 0
Day 3 morning:  Deploy App v3 (READ-ONLY-NEW)
Day 3-7:        Monitor; ready to rollback to v2 if bug
Day 8 morning:  Deploy Migration 3 (CONTRACT) — DROP old
```

Total: 1 week for a single column rename in production. Slow by design — safety > speed.

## References

- ADR-016 — Expand-Contract required
- Phase 14 spec § 4
- `backend/scripts/migration/check-safe-migration.sh`
```

- [ ] **Step 2: Commit**

```bash
rtk git add docs/architecture/expand-contract-migration.md
rtk git commit -m "docs(phase-14): Expand-Contract migration pattern (guide đầy đủ + ví dụ)"
```

---

## Task C3: check-safe-migration.sh

**Files:**
- Create: `backend/scripts/migration/check-safe-migration.sh`
- Create: `backend/scripts/migration/README.md`

- [ ] **Step 1: Tạo script**

`backend/scripts/migration/check-safe-migration.sh`:

```bash
#!/usr/bin/env bash
# Pre-commit guard for Prisma migration safety.
# Scans backend/prisma/migrations/**/*.sql for dangerous patterns.
# Exit 0 = safe; Exit 1 = dangerous patterns found.

set -euo pipefail

# Resolve script-relative path to migrations dir
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="${1:-$SCRIPT_DIR/../../prisma/migrations}"

if [[ ! -d "$MIGRATIONS_DIR" ]]; then
  echo "INFO: migrations dir not found at $MIGRATIONS_DIR — skipping check"
  exit 0
fi

EXIT=0
RED='\033[0;31m'
NC='\033[0m'

scan() {
  local pattern="$1"
  local reason="$2"
  local matches
  matches=$(grep -rEn --include='*.sql' -i "$pattern" "$MIGRATIONS_DIR" 2>/dev/null || true)
  if [[ -n "$matches" ]]; then
    echo -e "${RED}❌ DANGEROUS:${NC} $reason"
    echo "$matches" | sed 's/^/   /'
    echo ""
    EXIT=1
  fi
}

scan 'RENAME COLUMN' \
  'RENAME COLUMN không backward-compat. Dùng Expand-Contract 4 phases (docs/architecture/expand-contract-migration.md).'

scan 'DROP COLUMN' \
  'DROP COLUMN: chỉ chạy khi 100% pods dùng code mới (CONTRACT phase).'

scan 'SET NOT NULL' \
  'SET NOT NULL: verify backfill xong (SELECT COUNT WHERE col IS NULL = 0) trước khi thêm constraint.'

scan 'CREATE INDEX(?! CONCURRENTLY)' \
  'CREATE INDEX cần CONCURRENTLY để tránh lock table. Tách migration riêng cho CONCURRENTLY.'

scan 'ALTER COLUMN .* TYPE' \
  'ALTER COLUMN TYPE: có thể lock-rewrite. Add-new-col + backfill + contract thường an toàn hơn.'

if [[ $EXIT -eq 0 ]]; then
  echo "✅ Migration safety check passed."
fi

exit $EXIT
```

- [ ] **Step 2: chmod +x**

Run: `chmod +x backend/scripts/migration/check-safe-migration.sh`
Expected: No output. File now executable.

- [ ] **Step 3: Test script với existing migrations**

Run: `bash backend/scripts/migration/check-safe-migration.sh`
Expected: Either:
- `✅ Migration safety check passed.` (preferred — current migrations are clean), OR
- Specific violations listed (legacy migrations may have CREATE INDEX without CONCURRENTLY — note for future cleanup)

If violations found in existing migrations: document trong README that current findings predate this guard; only new migrations enforced.

- [ ] **Step 4: Tạo README**

`backend/scripts/migration/README.md`:

```markdown
# Migration scripts

## `check-safe-migration.sh`

Pre-commit guard. Grep-scans `backend/prisma/migrations/**/*.sql` for dangerous patterns. Exit 1 if any found.

### Usage

```bash
bash backend/scripts/migration/check-safe-migration.sh
# Or from anywhere:
bash $(git rev-parse --show-toplevel)/backend/scripts/migration/check-safe-migration.sh
```

### What it catches

- `RENAME COLUMN`
- `DROP COLUMN`
- `SET NOT NULL`
- `CREATE INDEX` (without CONCURRENTLY)
- `ALTER COLUMN ... TYPE`

See `docs/architecture/expand-contract-migration.md` cho safe alternatives.

### Wired into Husky

`.husky/pre-commit` runs this automatically. Skip with `git commit --no-verify` (KHÔNG khuyến nghị).

### Override khi cần thiết

Trong rare case (greenfield CREATE TABLE + index — old data does not exist):
1. Document trong PR mô tả vì sao safe
2. Skip pre-commit với `--no-verify` (chỉ 1 lần)
3. Add `-- @safe: greenfield` comment trên line vi phạm để dễ grep về sau

### Audit existing migrations

Run once: `bash backend/scripts/migration/check-safe-migration.sh > /tmp/migration-audit.txt`. Document findings, plan cleanup nếu cần.
```

- [ ] **Step 5: Commit**

```bash
rtk git add backend/scripts/migration/
rtk git commit -m "feat(phase-14): check-safe-migration.sh pre-commit guard"
```

---

## Task C4: Husky integration

**Files:**
- Modify: `.husky/pre-commit`

- [ ] **Step 1: Inspect existing pre-commit**

Run: `rtk read /Users/ddevtk/code/flash-sale/.husky/pre-commit 2>/dev/null`
Expected: Show current pre-commit content.

- [ ] **Step 2: Append guard invocation**

Edit `.husky/pre-commit`. Append at end (before bất kỳ existing exit):

```bash
# Phase 14 — Expand-Contract guard
if [ -x backend/scripts/migration/check-safe-migration.sh ]; then
  bash backend/scripts/migration/check-safe-migration.sh || {
    echo ""
    echo "Migration safety check failed."
    echo "Read docs/architecture/expand-contract-migration.md cho safe alternatives."
    echo "Override với 'git commit --no-verify' (KHÔNG khuyến nghị)."
    exit 1
  }
fi
```

- [ ] **Step 3: Test pre-commit hook**

Tạo tạm file vi phạm (chỉ để test):

```bash
echo "ALTER TABLE foo DROP COLUMN bar;" > /tmp/test-migration.sql
mkdir -p backend/prisma/migrations/99999999_test/
cp /tmp/test-migration.sql backend/prisma/migrations/99999999_test/migration.sql
git add backend/prisma/migrations/99999999_test/
git commit -m "test commit" 2>&1 | head -10
```

Expected: Commit fails with "DROP COLUMN" violation message.

Cleanup: `git reset HEAD && rm -rf backend/prisma/migrations/99999999_test/`

- [ ] **Step 4: Commit (real)**

```bash
rtk git add .husky/pre-commit
rtk git commit -m "feat(phase-14): wire check-safe-migration.sh vào Husky pre-commit"
```

---

## Task C5: Final progress log + close Phase 14

**Files:**
- Modify: `.agents/progress-log.md`
- Modify: `.agents/task-v2.md`

- [ ] **Step 1: Tick Phase 14 task-v2 hoàn toàn**

Edit `.agents/task-v2.md`, Phase 14 header:

```markdown
## Phase 14: Feature Flags & Zero-downtime Deploy [DONE]
```

Tick all checkboxes 14.1 + 14.2 (đã tick partial trong A17, B5; giờ tick 14.3 Expand-Contract):

```markdown
### 14.2 Zero-downtime Deploy
- [x] **[K8s] Deployment + Rolling Update**: 3 replicas, maxUnavailable=0/maxSurge=1
- [x] **[K8s] Ingress + probes + PDB + HPA**: cert-manager TLS, scale 3-20
- [x] **[Database] Expand-Contract migration pattern**: doc + pre-commit guard + ADR-016
```

- [ ] **Step 2: Append final progress log entry**

Edit `.agents/progress-log.md`, prepend:

```markdown
- [2026-MM-DD] Phase 14 Section C (Expand-Contract migration discipline) DONE → Closes Phase 14. ADRs 014-017 documented (hybrid PG+Redis, Pub/Sub invalidation, Expand-Contract required, K8s Stage 2). Main guide `docs/architecture/expand-contract-migration.md` với 4 examples (rename column, add NOT NULL, split column, change type), forbidden ops table, PgBouncer + CONCURRENTLY note, per-migration PR checklist. `backend/scripts/migration/check-safe-migration.sh` grep-scans cho 5 dangerous patterns (RENAME COLUMN, DROP COLUMN, SET NOT NULL, CREATE INDEX no CONCURRENTLY, ALTER COLUMN TYPE) — wired Husky pre-commit. Manual test verified hook rejects `DROP COLUMN` commit. Phase 14 hoàn thành: 1) Feature Flag system enterprise-grade (PG truth + Redis 2-tier cache + Pub/Sub + audit + metrics + bootstrap endpoint + kill switch tích hợp flash sale), 2) K8s manifests (Dockerfile multi-stage, base + 3 overlays Kustomize, terminationGracePeriodSeconds=45s align Phase 13 ShutdownService), 3) Expand-Contract codified. Defer to phase sau: cluster provisioning + CI/CD pipeline (Phase 17 hoặc dedicated), External Secrets Operator (Phase 16), custom-metric HPA + alerts cho kill_switch_toggles_total (Phase 15).
```

- [ ] **Step 3: Run `/log-progress` slash command nếu có**

Slash command tự generate entry theo template. Verify entry vừa thêm match template; otherwise manual append OK.

- [ ] **Step 4: Final tsc + integration smoke verify**

Run: `cd backend && pnpm tsc --noEmit`
Expected: 0 errors.

Run: `cd backend && bash backend/scripts/migration/check-safe-migration.sh`
Expected: `✅ Migration safety check passed.` (or documented exceptions).

- [ ] **Step 5: Commit**

```bash
rtk git add .agents/task-v2.md .agents/progress-log.md
rtk git commit -m "docs(phase-14): close Phase 14 — tick task-v2 + final progress log"
```

---

# Self-Review Checklist

After implementation, verify these against spec section by section:

## Spec § 2.1-2.3 (FF module layout, schema, cache)
- [x] Module layout matches: Tasks A2, A4-A12 cover all files
- [x] Schema fields: Task A1 (all 14 columns + CHECK + COMMENT)
- [x] 2-tier cache: Task A8 (L1 Map + L2 Redis hash)
- [x] Pub/Sub invalidation: Task A7 + A8 wiring

## Spec § 2.4-2.5 (evaluator, optimistic lock)
- [x] Pure evaluator function: Task A4
- [x] Optimistic lock 409: Task A6 (`update()` method)

## Spec § 2.6-2.10 (decorator/guard, admin API, bootstrap, defaults, metrics)
- [x] @FeatureFlag decorator + 404 guard: Task A11
- [x] Admin API CRUD: Task A13
- [x] Bootstrap endpoint: Task A14
- [x] Config-as-code defaults: Task A9 (+ A10 OnModuleInit upsert)
- [x] Prometheus metrics: Task A5

## Spec § 2.11 (business usage)
- [x] Flash sale kill switch: Task A15

## Spec § 3 (K8s)
- [x] Dockerfile multi-stage: Task B1
- [x] All manifests (deployment, service, ingress, configmap, secret, pdb, hpa, sa, ns): Task B2
- [x] Kustomize overlays: Task B3
- [x] Shutdown timing 45s = 15+27+3: Task B2 deployment + B5 README

## Spec § 4 (Expand-Contract)
- [x] expand-contract-migration.md: Task C2
- [x] ADRs 014-017: Task C1
- [x] check-safe-migration.sh: Task C3
- [x] Husky integration: Task C4

## Spec § 5 (Testing)
- [x] 13 smoke scripts: Task A16

## Spec § 7 (ADRs)
- [x] All 4 ADRs: Task C1

## Spec § 11 (Open questions)
- [x] AuditLog.diff field: Confirmed during exploration — schema uses `oldValue`/`newValue` Json columns (works for diff).
- [x] Bootstrap anonymous: Task A14 uses `OptionalJwtAuthGuard` (no rejection, ctx.userId undefined for anon — evaluator handles).
- [x] HPA custom metric defer to Phase 15: ADR-017 notes this.

## Placeholder scan
- [x] No "TBD", "TODO", "implement later" in code blocks
- [x] No "add appropriate error handling" without showing code
- [x] All file paths explicit
- [x] All commands have expected output

## Type consistency
- [x] `FeatureFlag` type reused from Prisma model (Task A2)
- [x] `EvalContext` consistent across evaluator (A4), service (A10), guard (A11), controller (A14)
- [x] `InvalidationMessage` consistent across pubsub (A7), cache (A8), service (A10)
- [x] Method names: `isEnabled`, `list`, `get`, `create`, `update`, `delete`, `evaluateClientVisible` — used consistently in service + admin controller + bootstrap controller

---

# Notes for executor

**Spec memory consistency:** Per project memory, do NOT append Co-Authored-By footer to commits. All commit messages above already exclude it.

**Phase 13 alignment:** ShutdownService budget = 2s+20s+5s = 27s. terminationGracePeriodSeconds=45s = preStop 15s + 27s + 3s buffer. Verified in `backend/src/lifecycle/lifecycle.config.ts`.

**System user UUID:** `00000000-0000-0000-0000-000000000000` reserved for automated audit entries (feature flag seed). Must be inserted in `iam.users` table — Task A9 Step 2 handles this.

**No jest:** All verification qua `pnpm tsc --noEmit` + smoke scripts. No `*.spec.ts` jest tests.

**Section independence:** A → B → C can each be merged + deployed independently. Recommended order matches dependency chain (FF backend first, then K8s, then Expand-Contract guardrails for future migrations).

**Effort estimate (spec § 10):** ~4-5 ngày solo dev.
