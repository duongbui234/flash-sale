# Phase 13 — Spec 1: App-Layer Resilience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the four app-layer resilience primitives (Circuit Breaker, Retry+Jitter, Graceful Shutdown, Token-Bucket Rate Limit) and wire them into existing call sites (Payment providers, Outbox publisher, Search sync, HTTP routes) without breaking Phase 11 search behavior.

**Architecture:** Three top-level NestJS modules — `backend/src/resilience/` (CB + Retry + ResilientCall), `backend/src/lifecycle/` (Shutdown + DrainTracker + ReadinessState), `backend/src/throttler/` (TokenBucket Lua + Guard) — siblings of existing `src/config/` and `src/observability/`. CB outside Retry composition for idempotent calls (`CB(Retry(action))`); CB-only for non-idempotent (payment). 3-phase shutdown (2s/20s/5s) with drain tracker. Atomic Redis Lua token bucket.

**Tech Stack:** NestJS 10 + opossum 8 (already installed Phase 11) + ioredis (already installed) + prom-client (already installed) + `@nestjs/schedule` for cron-based outbox loop. No new packages. Smoke scripts in `scripts/smoke/phase-13/` run via `tsx`. NO jest spec files (per project rule `feedback_no_jest.md`).

**Spec:** [docs/superpowers/specs/2026-05-24-phase-13-spec1-app-layer-resilience-design.md](../specs/2026-05-24-phase-13-spec1-app-layer-resilience-design.md)

**Verification pattern (replaces jest TDD)** — Per project rule:
- "Failing test" → write smoke script with assertion that should fail without impl
- "Run test" → `pnpm --filter backend exec tsx scripts/smoke/phase-13/<N>-<name>.ts` (expect exit 1)
- "Implement" → write code
- "Pass" → re-run smoke (expect exit 0)
- Plus `pnpm --filter backend exec tsc --noEmit` after every code change

**Commit cadence:** one commit per task using `type(phase-13-<area>): <action>` style (e.g. `feat(phase-13-resilience): CircuitBreakerService`). Do NOT add `Co-Authored-By` footer (per project rule `feedback_no_coauthor.md`).

---

## File Structure

### New top-level modules

```
backend/src/resilience/
├── error-classifier.ts                 PURE — isRetryable() decision
├── circuit-breaker.service.ts          Map<name, opossum CircuitBreaker>
├── retry.service.ts                    Exponential backoff + full jitter
├── resilient-call.service.ts           Composes CB(Retry(action))
├── resilience.metrics.ts               Scoped Prometheus Registry
├── resilience.config.ts                registerAs('resilience', ...)
└── resilience.module.ts                @Global() export

backend/src/lifecycle/
├── readiness-state.service.ts          Boolean flag for /health/ready
├── drain-tracker.service.ts            Map<scope, counter> + awaitDrain
├── drain-tracker.middleware.ts         HTTP enter/exit auto-wiring
├── shutdown.service.ts                 3-phase orchestrator
├── lifecycle.metrics.ts                Scoped Prometheus Registry
├── lifecycle.config.ts                 registerAs('lifecycle', ...)
└── lifecycle.module.ts                 @Global() export

backend/src/throttler/
├── token-bucket.lua                    Atomic refill + consume script
├── token-bucket-redis.store.ts         EVALSHA loader + fallback
├── token-bucket.decorator.ts           @TokenBucket() + @SkipTokenBucket()
├── token-bucket.guard.ts               NestJS Guard reads metadata
├── throttler.exceptions.ts             ThrottlerException + RedisUnavailableError
├── throttler.metrics.ts                Scoped Prometheus Registry
├── throttler.config.ts                 registerAs('throttler', ...)
└── throttler.module.ts                 @Global() with APP_GUARD
```

### Modified files

- `backend/src/app.module.ts` — import 3 new modules
- `backend/src/main.ts` — replace `app.enableShutdownHooks()` with explicit `ShutdownService` wiring
- `backend/src/config/env.validation.ts` — extend JOI schema with new ENV vars
- `backend/src/modules/search/infrastructure/search-circuit-breaker.ts` — delegate to `CircuitBreakerService`
- `backend/src/modules/outbox/outbox-publisher.service.ts` — use `ResilientCallService` + add `stopLoop` + DrainTracker
- `backend/src/modules/search/consumers/search-sync.consumer.ts` — use `ResilientCallService` for ES bulk
- `backend/src/modules/payment/providers/momo/momo.provider.ts` — wrap HTTP calls with `CircuitBreakerService`
- `backend/src/modules/payment/providers/vnpay/vnpay.provider.ts` — same
- `backend/src/modules/messaging/consumers/base-consumer.ts` — wrap handler with DrainTracker
- `backend/src/modules/jobs/processors/reservation-expiry.processor.ts` — wrap with DrainTracker
- `backend/src/modules/jobs/jobs.module.ts` — expose pause helper
- `backend/src/modules/search/controllers/search.controller.ts` — replace TODO with `@TokenBucket()`
- `backend/src/modules/auth/auth.controller.ts` — add `@TokenBucket()` on login
- `backend/src/modules/checkout/checkout.controller.ts` — add `@TokenBucket()` on POST
- `backend/src/modules/payment/*webhook*controller.ts` — add `@SkipTokenBucket()` (if exists)

### Smoke scripts (NEW)

```
backend/scripts/smoke/phase-13/
├── 01-cb-trips-after-failures.ts
├── 02-retry-succeeds-after-blip.ts
├── 03-resilient-call-rabbitmq.ts
├── 04-search-cb-migration.ts
├── 05-shutdown-clean-exit.ts
├── 06-shutdown-drain-mid-flight.ts
├── 07-token-bucket-burst.ts
├── 08-token-bucket-lua-atomic.ts
├── 09-trust-proxy-ip.ts
└── 10-integration-full.ts
```

---

## Task 1 — Resilience module scaffold

**Files:**
- Create: `backend/src/resilience/resilience.config.ts`
- Create: `backend/src/resilience/resilience.metrics.ts`
- Create: `backend/src/resilience/error-classifier.ts`
- Create: `backend/src/resilience/resilience.module.ts`
- Modify: `backend/src/app.module.ts` — register `ResilienceModule`
- Modify: `backend/src/config/env.validation.ts` — add new env vars

- [ ] **Step 1.1: Write `resilience.config.ts`**

```ts
// backend/src/resilience/resilience.config.ts
import { registerAs } from '@nestjs/config';

export type CbTargetConfig = {
    timeout: number;
    errorThresholdPercentage: number;
    volumeThreshold: number;
    rollingCountTimeout: number;
    resetTimeout: number;
};

export type ResilienceConfig = {
    targets: Record<string, CbTargetConfig>;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const resilienceConfig = registerAs('resilience', (): ResilienceConfig => {
    const baseDefaults: CbTargetConfig = {
        timeout: 3000,
        errorThresholdPercentage: 50,
        volumeThreshold: 5,
        rollingCountTimeout: 10_000,
        resetTimeout: 30_000,
    };
    return {
        targets: {
            'momo-charge': {
                ...baseDefaults,
                timeout: num('RESILIENCE_MOMO_CHARGE_TIMEOUT_MS', 5000),
                errorThresholdPercentage: num('RESILIENCE_MOMO_CHARGE_ERROR_THR_PCT', 50),
            },
            'vnpay-charge': {
                ...baseDefaults,
                timeout: num('RESILIENCE_VNPAY_CHARGE_TIMEOUT_MS', 5000),
                errorThresholdPercentage: num('RESILIENCE_VNPAY_CHARGE_ERROR_THR_PCT', 50),
            },
            'rabbitmq-publish': {
                ...baseDefaults,
                timeout: num('RESILIENCE_RABBITMQ_PUBLISH_TIMEOUT_MS', 2000),
                errorThresholdPercentage: num('RESILIENCE_RABBITMQ_PUBLISH_ERROR_THR_PCT', 30),
                volumeThreshold: 10,
                resetTimeout: 15_000,
            },
            'es-bulk-index': {
                ...baseDefaults,
                timeout: num('RESILIENCE_ES_BULK_INDEX_TIMEOUT_MS', 3000),
            },
            'es-search': {
                ...baseDefaults,
                timeout: 1500,
            },
        },
    };
});
```

- [ ] **Step 1.2: Write `resilience.metrics.ts`**

```ts
// backend/src/resilience/resilience.metrics.ts
import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';

@Injectable()
export class ResilienceMetrics {
    readonly registry = new Registry();

    readonly cbStateTransitions = new Counter({
        name: 'cb_state_transitions_total',
        help: 'Circuit breaker state transitions',
        labelNames: ['name', 'from', 'to'] as const,
        registers: [this.registry],
    });

    readonly cbCalls = new Counter({
        name: 'cb_calls_total',
        help: 'Circuit breaker call outcomes',
        labelNames: ['name', 'outcome'] as const,
        registers: [this.registry],
    });

    readonly cbState = new Gauge({
        name: 'cb_state',
        help: 'Circuit breaker current state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly retryAttempts = new Counter({
        name: 'retry_attempts_total',
        help: 'Retry attempts',
        labelNames: ['name', 'attempt'] as const,
        registers: [this.registry],
    });

    readonly retryExhausted = new Counter({
        name: 'retry_exhausted_total',
        help: 'Retry attempts exhausted',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly retrySucceededAfter = new Histogram({
        name: 'retry_succeeded_after_attempts',
        help: 'How many attempts before final success',
        labelNames: ['name'] as const,
        buckets: [1, 2, 3, 4, 5],
        registers: [this.registry],
    });
}
```

- [ ] **Step 1.3: Write `error-classifier.ts`**

```ts
// backend/src/resilience/error-classifier.ts

export function isRetryable(err: unknown): boolean {
    if (!err) return false;
    if (isCircuitBreakerOpenError(err)) return false;
    if (isClientError(err)) return false;
    if (isNetworkError(err)) return true;
    if (isServerError(err)) return true;
    if (isTimeoutError(err)) return true;
    if (isESClusterBlock(err)) return true;
    return false;
}

function isCircuitBreakerOpenError(err: unknown): boolean {
    return err instanceof Error && err.message?.includes('Breaker is open');
}

function isClientError(err: unknown): boolean {
    const status = (err as { response?: { status?: number }; status?: number } | undefined)?.response?.status
        ?? (err as { status?: number } | undefined)?.status;
    return typeof status === 'number' && status >= 400 && status < 500;
}

function isServerError(err: unknown): boolean {
    const status = (err as { response?: { status?: number }; status?: number } | undefined)?.response?.status
        ?? (err as { status?: number } | undefined)?.status;
    return typeof status === 'number' && status >= 500 && status < 600;
}

function isNetworkError(err: unknown): boolean {
    const code = (err as { code?: string } | undefined)?.code;
    return code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'ECONNREFUSED';
}

function isTimeoutError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    return err.name === 'TimeoutError' || err.message?.toLowerCase().includes('timeout');
}

function isESClusterBlock(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    return err.message?.includes('cluster_block_exception') ?? false;
}
```

- [ ] **Step 1.4: Write `resilience.module.ts`**

```ts
// backend/src/resilience/resilience.module.ts
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resilienceConfig } from './resilience.config';
import { ResilienceMetrics } from './resilience.metrics';

@Global()
@Module({
    imports: [ConfigModule.forFeature(resilienceConfig)],
    providers: [ResilienceMetrics],
    exports: [ResilienceMetrics],
})
export class ResilienceModule {}
```

- [ ] **Step 1.5: Register in `app.module.ts`**

Add to `imports` array of `AppModule`:
```ts
import { ResilienceModule } from './resilience/resilience.module';
// ... existing imports

@Module({
    imports: [
        // ... existing,
        ResilienceModule,
    ],
})
```

- [ ] **Step 1.6: Add ENV vars to `env.validation.ts`**

In the JOI schema add (after existing entries):
```ts
RESILIENCE_MOMO_CHARGE_TIMEOUT_MS: Joi.number().min(100).default(5000),
RESILIENCE_MOMO_CHARGE_ERROR_THR_PCT: Joi.number().min(1).max(100).default(50),
RESILIENCE_VNPAY_CHARGE_TIMEOUT_MS: Joi.number().min(100).default(5000),
RESILIENCE_VNPAY_CHARGE_ERROR_THR_PCT: Joi.number().min(1).max(100).default(50),
RESILIENCE_RABBITMQ_PUBLISH_TIMEOUT_MS: Joi.number().min(100).default(2000),
RESILIENCE_RABBITMQ_PUBLISH_ERROR_THR_PCT: Joi.number().min(1).max(100).default(30),
RESILIENCE_ES_BULK_INDEX_TIMEOUT_MS: Joi.number().min(100).default(3000),
```

- [ ] **Step 1.7: Run `tsc --noEmit`**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 1.8: Commit**

```bash
git add backend/src/resilience/ backend/src/app.module.ts backend/src/config/env.validation.ts
git commit -m "feat(phase-13-resilience): scaffold ResilienceModule with config + metrics + error-classifier"
```

---

## Task 2 — CircuitBreakerService

**Files:**
- Create: `backend/src/resilience/circuit-breaker.service.ts`
- Modify: `backend/src/resilience/resilience.module.ts` — add provider
- Create: `backend/scripts/smoke/phase-13/01-cb-trips-after-failures.ts`

- [ ] **Step 2.1: Write failing smoke `01-cb-trips-after-failures.ts`**

```ts
// backend/scripts/smoke/phase-13/01-cb-trips-after-failures.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { CircuitBreakerService } from '../../../src/resilience/circuit-breaker.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const cb = app.get(CircuitBreakerService);
    const failingAction = async () => {
        throw new Error('boom');
    };

    // Volume threshold=5, errorThreshold=50% → after 5 failures CB should trip
    let openedAt = -1;
    for (let i = 1; i <= 10; i++) {
        try {
            await cb.fire('smoke-test', failingAction, { volumeThreshold: 5, errorThresholdPercentage: 50, resetTimeout: 60_000 });
        } catch (e) {
            if ((e as Error).message?.includes('Breaker is open') && openedAt === -1) {
                openedAt = i;
            }
        }
    }

    if (openedAt < 0) {
        console.error('FAIL: CB never tripped after 10 failures');
        await app.close();
        process.exit(1);
    }
    if (openedAt > 7) {
        console.error(`FAIL: CB tripped too late at call ${openedAt}`);
        await app.close();
        process.exit(1);
    }

    console.log(`PASS: CB tripped at call ${openedAt}, state=${cb.getState('smoke-test')}`);
    await app.close();
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 2.2: Run smoke to confirm it fails**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/01-cb-trips-after-failures.ts
```
Expected: FAIL with "Cannot find module 'circuit-breaker.service'" or similar import error.

- [ ] **Step 2.3: Implement `CircuitBreakerService`**

opossum binds the action at construction time. To keep one breaker per name (so rolling stats accumulate across calls) while letting each `fire()` execute a different lambda, we use a small **action holder** pattern: the breaker's bound action reads from a holder slot we rewrite on every `fire()`.

```ts
// backend/src/resilience/circuit-breaker.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import CircuitBreaker from 'opossum';
import { ResilienceMetrics } from './resilience.metrics';
import { resilienceConfig, CbTargetConfig } from './resilience.config';

export type CbOptions = Partial<CbTargetConfig>;
export type CbState = 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'UNINITIALIZED';

type ActionHolder = { action: () => Promise<unknown> };
type BreakerEntry = { breaker: CircuitBreaker; holder: ActionHolder };

@Injectable()
export class CircuitBreakerService {
    private readonly logger = new Logger(CircuitBreakerService.name);
    private readonly entries = new Map<string, BreakerEntry>();

    constructor(
        @Inject(resilienceConfig.KEY) private readonly cfg: ConfigType<typeof resilienceConfig>,
        private readonly metrics: ResilienceMetrics,
    ) {}

    async fire<T>(name: string, action: () => Promise<T>, override?: CbOptions): Promise<T> {
        const entry = this.getOrCreate(name, override);
        entry.holder.action = action as () => Promise<unknown>;
        try {
            const result = (await entry.breaker.fire()) as T;
            this.metrics.cbCalls.inc({ name, outcome: 'success' });
            return result;
        } catch (err) {
            this.metrics.cbCalls.inc({ name, outcome: this.classifyOutcome(err) });
            throw err;
        }
    }

    isOpen(name: string): boolean {
        return this.entries.get(name)?.breaker.opened ?? false;
    }

    getState(name: string): CbState {
        const b = this.entries.get(name)?.breaker;
        if (!b) return 'UNINITIALIZED';
        if (b.opened) return 'OPEN';
        if (b.halfOpen) return 'HALF_OPEN';
        return 'CLOSED';
    }

    private getOrCreate(name: string, override?: CbOptions): BreakerEntry {
        const existing = this.entries.get(name);
        if (existing) return existing;

        const base = this.cfg.targets[name] ?? this.defaultConfig();
        const opts = { ...base, ...override, name };
        const holder: ActionHolder = { action: async () => undefined };
        const breaker = new CircuitBreaker(() => holder.action(), opts);

        breaker.on('open', () => {
            this.logger.warn({ event: 'cb_state', name, from: 'CLOSED', to: 'OPEN' });
            this.metrics.cbStateTransitions.inc({ name, from: 'CLOSED', to: 'OPEN' });
            this.metrics.cbState.set({ name }, 2);
        });
        breaker.on('halfOpen', () => {
            this.logger.log({ event: 'cb_state', name, from: 'OPEN', to: 'HALF_OPEN' });
            this.metrics.cbStateTransitions.inc({ name, from: 'OPEN', to: 'HALF_OPEN' });
            this.metrics.cbState.set({ name }, 1);
        });
        breaker.on('close', () => {
            this.logger.log({ event: 'cb_state', name, to: 'CLOSED' });
            this.metrics.cbStateTransitions.inc({ name, from: 'HALF_OPEN', to: 'CLOSED' });
            this.metrics.cbState.set({ name }, 0);
        });

        const entry: BreakerEntry = { breaker, holder };
        this.entries.set(name, entry);
        return entry;
    }

    private classifyOutcome(err: unknown): 'fail' | 'short-circuit' | 'timeout' {
        const msg = (err as Error)?.message ?? '';
        if (msg.includes('Breaker is open')) return 'short-circuit';
        if (msg.toLowerCase().includes('timed out') || msg.toLowerCase().includes('timeout')) return 'timeout';
        return 'fail';
    }

    private defaultConfig(): CbTargetConfig {
        return {
            timeout: 3000,
            errorThresholdPercentage: 50,
            volumeThreshold: 5,
            rollingCountTimeout: 10_000,
            resetTimeout: 30_000,
        };
    }
}
```

- [ ] **Step 2.4: Register `CircuitBreakerService` in `resilience.module.ts`**

```ts
import { CircuitBreakerService } from './circuit-breaker.service';

@Global()
@Module({
    imports: [ConfigModule.forFeature(resilienceConfig)],
    providers: [ResilienceMetrics, CircuitBreakerService],
    exports: [ResilienceMetrics, CircuitBreakerService],
})
export class ResilienceModule {}
```

- [ ] **Step 2.5: Run smoke — expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/01-cb-trips-after-failures.ts
```
Expected: `PASS: CB tripped at call N, state=OPEN` with N between 5 and 7.

- [ ] **Step 2.6: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```
Expected: 0 errors.

- [ ] **Step 2.7: Commit**

```bash
git add backend/src/resilience/circuit-breaker.service.ts backend/src/resilience/resilience.module.ts backend/scripts/smoke/phase-13/01-cb-trips-after-failures.ts
git commit -m "feat(phase-13-resilience): CircuitBreakerService with per-name breaker map"
```

---

## Task 3 — RetryService + ResilientCallService

**Files:**
- Create: `backend/src/resilience/retry.service.ts`
- Create: `backend/src/resilience/resilient-call.service.ts`
- Modify: `backend/src/resilience/resilience.module.ts` — add 2 providers
- Create: `backend/scripts/smoke/phase-13/02-retry-succeeds-after-blip.ts`

- [ ] **Step 3.1: Write failing smoke `02-retry-succeeds-after-blip.ts`**

```ts
// backend/scripts/smoke/phase-13/02-retry-succeeds-after-blip.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { RetryService } from '../../../src/resilience/retry.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const retry = app.get(RetryService);

    let attempts = 0;
    const flaky = async () => {
        attempts++;
        if (attempts < 3) {
            const e = new Error('transient 503') as Error & { status?: number };
            e.status = 503;
            throw e;
        }
        return 'ok';
    };

    const t0 = Date.now();
    const result = await retry.execute(flaky, {
        maxAttempts: 5,
        baseDelayMs: 100,
        maxDelayMs: 1000,
    });
    const elapsed = Date.now() - t0;

    if (result !== 'ok') {
        console.error(`FAIL: result=${result}, expected 'ok'`);
        await app.close();
        process.exit(1);
    }
    if (attempts !== 3) {
        console.error(`FAIL: attempts=${attempts}, expected 3`);
        await app.close();
        process.exit(1);
    }
    if (elapsed < 100 || elapsed > 3000) {
        console.error(`FAIL: elapsed=${elapsed}ms outside [100, 3000] (jitter window)`);
        await app.close();
        process.exit(1);
    }

    console.log(`PASS: result=${result}, attempts=${attempts}, elapsed=${elapsed}ms`);
    await app.close();
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 3.2: Run smoke, expect FAIL (module missing)**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/02-retry-succeeds-after-blip.ts
```

- [ ] **Step 3.3: Implement `retry.service.ts`**

```ts
// backend/src/resilience/retry.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ResilienceMetrics } from './resilience.metrics';
import { isRetryable as defaultIsRetryable } from './error-classifier';

export type RetryOptions = {
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    jitterStrategy: 'full' | 'equal';
    retryOn: (err: unknown) => boolean;
    metricsName?: string;
};

const DEFAULT_OPTS: RetryOptions = {
    maxAttempts: 3,
    baseDelayMs: 200,
    maxDelayMs: 5000,
    jitterStrategy: 'full',
    retryOn: defaultIsRetryable,
};

@Injectable()
export class RetryService {
    private readonly logger = new Logger(RetryService.name);

    constructor(private readonly metrics: ResilienceMetrics) {}

    async execute<T>(action: () => Promise<T>, opts?: Partial<RetryOptions>): Promise<T> {
        const cfg = { ...DEFAULT_OPTS, ...opts };
        const name = cfg.metricsName ?? 'unknown';
        let lastErr: unknown;
        for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
            this.metrics.retryAttempts.inc({ name, attempt: String(attempt) });
            try {
                const result = await action();
                if (attempt > 1) {
                    this.metrics.retrySucceededAfter.observe({ name }, attempt);
                    this.logger.log({ event: 'retry_succeeded', name, attempt });
                }
                return result;
            } catch (err) {
                lastErr = err;
                if (attempt === cfg.maxAttempts) break;
                if (!cfg.retryOn(err)) break;
                const delay = this.computeDelay(attempt, cfg);
                this.logger.warn({ event: 'retry_attempt', name, attempt, delayMs: delay });
                await this.sleep(delay);
            }
        }
        this.metrics.retryExhausted.inc({ name });
        throw lastErr;
    }

    private computeDelay(attempt: number, cfg: RetryOptions): number {
        const exp = Math.min(cfg.maxDelayMs, cfg.baseDelayMs * Math.pow(2, attempt - 1));
        if (cfg.jitterStrategy === 'equal') {
            const half = exp / 2;
            return half + Math.random() * half;
        }
        // 'full' jitter — AWS recommendation
        return Math.random() * exp;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((r) => setTimeout(r, ms));
    }
}
```

- [ ] **Step 3.4: Implement `resilient-call.service.ts`**

```ts
// backend/src/resilience/resilient-call.service.ts
import { Injectable } from '@nestjs/common';
import { CircuitBreakerService, CbOptions } from './circuit-breaker.service';
import { RetryService, RetryOptions } from './retry.service';

export type ResilientOptions = {
    cb?: CbOptions;
    retry: Partial<RetryOptions>;
};

@Injectable()
export class ResilientCallService {
    constructor(
        private readonly cb: CircuitBreakerService,
        private readonly retry: RetryService,
    ) {}

    /**
     * Composes CB(Retry(action)) — Pattern A from spec §5.4.
     * - Retry runs inside the breaker action
     * - CB sees one sample per execute() call (the final outcome after retries)
     * - When CB is OPEN, retries are never attempted (short-circuit)
     */
    execute<T>(name: string, action: () => Promise<T>, opts: ResilientOptions): Promise<T> {
        return this.cb.fire(
            name,
            () => this.retry.execute(action, { ...opts.retry, metricsName: name }),
            opts.cb,
        );
    }
}
```

- [ ] **Step 3.5: Register both in `resilience.module.ts`**

```ts
import { RetryService } from './retry.service';
import { ResilientCallService } from './resilient-call.service';

@Global()
@Module({
    imports: [ConfigModule.forFeature(resilienceConfig)],
    providers: [ResilienceMetrics, CircuitBreakerService, RetryService, ResilientCallService],
    exports: [ResilienceMetrics, CircuitBreakerService, RetryService, ResilientCallService],
})
export class ResilienceModule {}
```

- [ ] **Step 3.6: Run smoke — expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/02-retry-succeeds-after-blip.ts
```
Expected: `PASS: result=ok, attempts=3, elapsed=<between 100 and 3000>ms`.

- [ ] **Step 3.7: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 3.8: Commit**

```bash
git add backend/src/resilience/retry.service.ts backend/src/resilience/resilient-call.service.ts backend/src/resilience/resilience.module.ts backend/scripts/smoke/phase-13/02-retry-succeeds-after-blip.ts
git commit -m "feat(phase-13-resilience): RetryService with full jitter + ResilientCallService composing CB(Retry)"
```

---

## Task 4 — Migrate SearchCircuitBreaker to delegate

**Files:**
- Modify: `backend/src/modules/search/infrastructure/search-circuit-breaker.ts`
- Create: `backend/scripts/smoke/phase-13/04-search-cb-migration.ts`

- [ ] **Step 4.1: Write smoke `04-search-cb-migration.ts`**

```ts
// backend/scripts/smoke/phase-13/04-search-cb-migration.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { SearchCircuitBreaker } from '../../../src/modules/search/infrastructure/search-circuit-breaker';
import { CircuitBreakerService } from '../../../src/resilience/circuit-breaker.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const search = app.get(SearchCircuitBreaker);
    const cb = app.get(CircuitBreakerService);

    const failing = async () => { throw new Error('es-down'); };
    const wrapped = search.wrap(failing);

    for (let i = 0; i < 7; i++) {
        try { await wrapped(); } catch {}
    }

    const sharedState = cb.getState('es-search');
    const localOpen = search.isOpen();

    if (sharedState !== 'OPEN') {
        console.error(`FAIL: es-search state=${sharedState}, expected OPEN`);
        await app.close();
        process.exit(1);
    }
    if (!localOpen) {
        console.error('FAIL: SearchCircuitBreaker.isOpen() returned false but shared CB is OPEN');
        await app.close();
        process.exit(1);
    }

    console.log(`PASS: SearchCircuitBreaker delegates correctly, es-search state=${sharedState}`);
    await app.close();
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 4.2: Replace `search-circuit-breaker.ts` body**

```ts
// backend/src/modules/search/infrastructure/search-circuit-breaker.ts
import { Injectable } from '@nestjs/common';
import { CircuitBreakerService } from '../../../resilience/circuit-breaker.service';

/**
 * Phase 13 migration — thin delegate over CircuitBreakerService.
 * Pattern: re-binds action via wrap() but executes through shared CB instance
 * keyed by 'es-search' so stats are shared and per-target config from
 * resilience.config.ts applies (timeout=1500, errorThr=50%, volTh=5).
 *
 * Fallback-to-Postgres logic stays in SearchService — this class only
 * provides the trip/half-open lifecycle.
 */
@Injectable()
export class SearchCircuitBreaker {
    private static readonly NAME = 'es-search';

    constructor(private readonly cb: CircuitBreakerService) {}

    wrap<TArgs extends unknown[], TResult>(
        action: (...args: TArgs) => Promise<TResult>,
    ): (...args: TArgs) => Promise<TResult> {
        return (...args: TArgs) =>
            this.cb.fire(SearchCircuitBreaker.NAME, () => action(...args));
    }

    isOpen(): boolean {
        return this.cb.isOpen(SearchCircuitBreaker.NAME);
    }
}
```

- [ ] **Step 4.3: Run smoke — expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/04-search-cb-migration.ts
```

- [ ] **Step 4.4: Run existing search smoke (if any) to ensure regression-free**

```bash
ls backend/scripts/smoke 2>/dev/null | grep -i search || echo "no existing search smoke"
# If any exist, run them:
# pnpm --filter backend exec tsx scripts/smoke/phase-11/<name>.ts
```

- [ ] **Step 4.5: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 4.6: Commit**

```bash
git add backend/src/modules/search/infrastructure/search-circuit-breaker.ts backend/scripts/smoke/phase-13/04-search-cb-migration.ts
git commit -m "refactor(phase-13-resilience): migrate SearchCircuitBreaker to delegate CircuitBreakerService"
```

---

## Task 5 — Wire ResilientCallService into OutboxPublisher

**Files:**
- Modify: `backend/src/modules/outbox/outbox-publisher.service.ts`
- Modify: `backend/src/modules/outbox/outbox.module.ts` (verify ResilienceModule available — should be auto via @Global)
- Create: `backend/scripts/smoke/phase-13/03-resilient-call-rabbitmq.ts`

- [ ] **Step 5.1: Inspect current `publishOne` to know wrapping point**

```bash
pnpm --filter backend exec rg -n "publishOne|publishToBroker|amqp" backend/src/modules/outbox/outbox-publisher.service.ts
```

- [ ] **Step 5.2: Inject `ResilientCallService` and wrap broker call inside `publishOne`**

In `outbox-publisher.service.ts`, change the constructor to inject `ResilientCallService`:

```ts
import { ResilientCallService } from '../../resilience/resilient-call.service';

// In constructor params:
constructor(
    // ... existing deps,
    private readonly resilient: ResilientCallService,
) {}
```

Wrap the actual broker publish call inside `publishOne` (the code that calls `amqp.publish` or similar):

```ts
// Replace the broker publish line:
//   await this.amqp.publish(exchange, routingKey, msg);
// with:
await this.resilient.execute(
    'rabbitmq-publish',
    () => this.amqp.publish(exchange, routingKey, msg),
    {
        retry: { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2000 },
    },
);
```

(Locate the exact existing line by inspection — the wrapper goes only around the network call, not around DB writes that mark the event published.)

- [ ] **Step 5.3: Write smoke `03-resilient-call-rabbitmq.ts`**

```ts
// backend/scripts/smoke/phase-13/03-resilient-call-rabbitmq.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { ResilientCallService } from '../../../src/resilience/resilient-call.service';
import { ResilienceMetrics } from '../../../src/resilience/resilience.metrics';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const rc = app.get(ResilientCallService);
    const metrics = app.get(ResilienceMetrics);

    let calls = 0;
    const transient = async () => {
        calls++;
        if (calls < 3) throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
        return 'published';
    };

    const result = await rc.execute('smoke-resilient', transient, {
        retry: { maxAttempts: 5, baseDelayMs: 50, maxDelayMs: 200 },
    });

    if (result !== 'published' || calls !== 3) {
        console.error(`FAIL: result=${result}, calls=${calls}`);
        await app.close();
        process.exit(1);
    }

    // Verify CB saw 1 sample (1 success), not 3
    const cbCallsSnapshot = await metrics.cbCalls.get();
    const successForName = cbCallsSnapshot.values.find(
        (v) => v.labels?.name === 'smoke-resilient' && v.labels?.outcome === 'success',
    );
    if (!successForName || successForName.value !== 1) {
        console.error(`FAIL: CB sample count = ${successForName?.value ?? 0}, expected 1`);
        await app.close();
        process.exit(1);
    }

    console.log(`PASS: retry happened ${calls} times, CB saw 1 sample`);
    await app.close();
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 5.4: Run smoke — expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/03-resilient-call-rabbitmq.ts
```

- [ ] **Step 5.5: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 5.6: Commit**

```bash
git add backend/src/modules/outbox/outbox-publisher.service.ts backend/scripts/smoke/phase-13/03-resilient-call-rabbitmq.ts
git commit -m "feat(phase-13-resilience): wrap outbox RabbitMQ publish with ResilientCallService"
```

---

## Task 6 — Wire ResilientCallService into SearchSyncConsumer

**Files:**
- Modify: `backend/src/modules/search/consumers/search-sync.consumer.ts`

- [ ] **Step 6.1: Locate ES bulk index call site**

```bash
pnpm --filter backend exec rg -n "bulk\(|index\(|client\.bulk|esClient" backend/src/modules/search/consumers/search-sync.consumer.ts
```

- [ ] **Step 6.2: Inject `ResilientCallService` and wrap ES bulk**

In `search-sync.consumer.ts`:

```ts
import { ResilientCallService } from '../../../resilience/resilient-call.service';

// constructor:
constructor(
    // ... existing,
    private readonly resilient: ResilientCallService,
) {}

// Replace bulk index call:
//   await this.esClient.bulk({ body: operations });
// with:
await this.resilient.execute(
    'es-bulk-index',
    () => this.esClient.bulk({ body: operations }),
    {
        retry: { maxAttempts: 3, baseDelayMs: 300, maxDelayMs: 3000 },
    },
);
```

- [ ] **Step 6.3: Verify no other ES write paths missed**

```bash
pnpm --filter backend exec rg -n "esClient\.bulk|client\.bulk" backend/src/modules/search/
```
Ensure all bulk write call sites in consumers are wrapped. Read endpoints (search/suggest) already protected via `SearchCircuitBreaker` (no change here).

- [ ] **Step 6.4: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 6.5: Commit**

```bash
git add backend/src/modules/search/consumers/search-sync.consumer.ts
git commit -m "feat(phase-13-resilience): wrap ES bulk index in SearchSyncConsumer with ResilientCallService"
```

---

## Task 7 — Wire CircuitBreakerService into MomoProvider + VNPayProvider

**Files:**
- Modify: `backend/src/modules/payment/providers/momo/momo.provider.ts`
- Modify: `backend/src/modules/payment/providers/vnpay/vnpay.provider.ts`

- [ ] **Step 7.1: Locate HTTP call sites in Momo**

```bash
pnpm --filter backend exec rg -n "HttpService|axios|httpClient\.|http\.post|http\.get" backend/src/modules/payment/providers/momo/
```

- [ ] **Step 7.2: Inject CB and wrap each remote call in `momo.provider.ts`**

```ts
import { CircuitBreakerService } from '../../../../resilience/circuit-breaker.service';

constructor(
    // ... existing,
    private readonly cb: CircuitBreakerService,
) {}

// Wrap each remote HTTP call. Example for the charge action:
async charge(req: ChargeRequest): Promise<ChargeResponse> {
    return this.cb.fire('momo-charge', async () => {
        // existing HTTP call body — moved inside the lambda unchanged
        const res = await firstValueFrom(this.http.post(this.endpoint, payload));
        return res.data;
    });
}
```

Repeat for other remote actions (`queryStatus`, `refund` if external HTTP).

- [ ] **Step 7.3: Same pattern in `vnpay.provider.ts`**

Use name `'vnpay-charge'` for the charge call. For VNPay's query/refund call use `'vnpay-charge'` if there's only one config bucket (per spec §5.1 table). If you create finer-grained names (`'vnpay-query'`), add them to `resilience.config.ts` targets.

- [ ] **Step 7.4: Pattern note — NO retry on Payment (locked decision D3)**

Confirm you used `cb.fire(...)` directly, NOT `resilient.execute(...)`. Payment is non-idempotent without idempotency keys; auto-retry risks double-charge.

- [ ] **Step 7.5: Run existing payment provider unit checks if any**

```bash
pnpm --filter backend exec rg -n "smoke|spec\.ts" backend/src/modules/payment/providers/ | head
# Existing spec files (e.g., momo.provider.spec.ts) — these are LEGACY pre-rule and we don't break them.
# They may still be in the repo but are not executed as part of regular CI.
```

- [ ] **Step 7.6: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 7.7: Commit**

```bash
git add backend/src/modules/payment/providers/momo/momo.provider.ts backend/src/modules/payment/providers/vnpay/vnpay.provider.ts
git commit -m "feat(phase-13-resilience): wrap Momo + VNPay HTTP calls with CircuitBreakerService (no retry — non-idempotent)"
```

---

## Task 8 — Lifecycle module scaffold (ReadinessState + DrainTracker + metrics + config)

**Files:**
- Create: `backend/src/lifecycle/lifecycle.config.ts`
- Create: `backend/src/lifecycle/lifecycle.metrics.ts`
- Create: `backend/src/lifecycle/readiness-state.service.ts`
- Create: `backend/src/lifecycle/drain-tracker.service.ts`
- Create: `backend/src/lifecycle/lifecycle.module.ts`
- Modify: `backend/src/app.module.ts` — import LifecycleModule
- Modify: `backend/src/config/env.validation.ts` — add shutdown env vars

- [ ] **Step 8.1: Write `lifecycle.config.ts`**

```ts
// backend/src/lifecycle/lifecycle.config.ts
import { registerAs } from '@nestjs/config';

export type LifecycleConfig = {
    phase1TimeoutMs: number;
    phase2TimeoutMs: number;
    phase3TimeoutMs: number;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const lifecycleConfig = registerAs('lifecycle', (): LifecycleConfig => ({
    phase1TimeoutMs: num('SHUTDOWN_PHASE1_MS', 2000),
    phase2TimeoutMs: num('SHUTDOWN_PHASE2_MS', 20_000),
    phase3TimeoutMs: num('SHUTDOWN_PHASE3_MS', 5000),
}));
```

- [ ] **Step 8.2: Write `lifecycle.metrics.ts`**

```ts
// backend/src/lifecycle/lifecycle.metrics.ts
import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';

@Injectable()
export class LifecycleMetrics {
    readonly registry = new Registry();

    readonly phaseDuration = new Histogram({
        name: 'shutdown_phase_duration_seconds',
        help: 'Shutdown phase duration',
        labelNames: ['phase'] as const,
        buckets: [0.1, 0.5, 1, 2, 5, 10, 20, 30],
        registers: [this.registry],
    });

    readonly hookDuration = new Histogram({
        name: 'shutdown_hook_duration_seconds',
        help: 'Shutdown hook duration',
        labelNames: ['phase', 'name', 'outcome'] as const,
        buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 20],
        registers: [this.registry],
    });

    readonly drainPending = new Gauge({
        name: 'shutdown_drain_pending',
        help: 'In-flight work pending drain',
        labelNames: ['scope'] as const,
        registers: [this.registry],
    });

    readonly shutdownTotal = new Counter({
        name: 'shutdown_total',
        help: 'Shutdown runs',
        labelNames: ['signal', 'outcome'] as const,
        registers: [this.registry],
    });
}
```

- [ ] **Step 8.3: Write `readiness-state.service.ts`**

```ts
// backend/src/lifecycle/readiness-state.service.ts
import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class ReadinessState {
    private readonly logger = new Logger(ReadinessState.name);
    private _ready = true;

    isReady(): boolean {
        return this._ready;
    }

    markReady(): void {
        if (!this._ready) {
            this.logger.log({ event: 'readiness_change', ready: true });
        }
        this._ready = true;
    }

    markNotReady(): void {
        if (this._ready) {
            this.logger.warn({ event: 'readiness_change', ready: false });
        }
        this._ready = false;
    }
}
```

- [ ] **Step 8.4: Write `drain-tracker.service.ts`**

```ts
// backend/src/lifecycle/drain-tracker.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { LifecycleMetrics } from './lifecycle.metrics';

@Injectable()
export class DrainTracker {
    private readonly logger = new Logger(DrainTracker.name);
    private readonly counters = new Map<string, number>();

    constructor(private readonly metrics: LifecycleMetrics) {}

    enter(scope: string): void {
        const next = (this.counters.get(scope) ?? 0) + 1;
        this.counters.set(scope, next);
        this.metrics.drainPending.set({ scope }, next);
    }

    exit(scope: string): void {
        const next = Math.max(0, (this.counters.get(scope) ?? 0) - 1);
        this.counters.set(scope, next);
        this.metrics.drainPending.set({ scope }, next);
    }

    pending(scope: string): number {
        return this.counters.get(scope) ?? 0;
    }

    async awaitDrain(scope: string, timeoutMs: number): Promise<'drained' | 'timeout'> {
        if (this.pending(scope) === 0) return 'drained';

        const start = Date.now();
        const pollMs = 50;

        return new Promise<'drained' | 'timeout'>((resolve) => {
            const tick = () => {
                if (this.pending(scope) === 0) {
                    resolve('drained');
                    return;
                }
                if (Date.now() - start >= timeoutMs) {
                    this.logger.warn({ event: 'drain_timeout', scope, pending: this.pending(scope) });
                    resolve('timeout');
                    return;
                }
                setTimeout(tick, pollMs);
            };
            tick();
        });
    }
}
```

- [ ] **Step 8.5: Write `lifecycle.module.ts`**

```ts
// backend/src/lifecycle/lifecycle.module.ts
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { lifecycleConfig } from './lifecycle.config';
import { LifecycleMetrics } from './lifecycle.metrics';
import { ReadinessState } from './readiness-state.service';
import { DrainTracker } from './drain-tracker.service';

@Global()
@Module({
    imports: [ConfigModule.forFeature(lifecycleConfig)],
    providers: [LifecycleMetrics, ReadinessState, DrainTracker],
    exports: [LifecycleMetrics, ReadinessState, DrainTracker],
})
export class LifecycleModule {}
```

- [ ] **Step 8.6: Register in `app.module.ts`**

```ts
import { LifecycleModule } from './lifecycle/lifecycle.module';

@Module({
    imports: [
        // ... existing,
        ResilienceModule,
        LifecycleModule,
    ],
})
```

- [ ] **Step 8.7: Add env vars to `env.validation.ts`**

```ts
SHUTDOWN_PHASE1_MS: Joi.number().min(500).max(10_000).default(2000),
SHUTDOWN_PHASE2_MS: Joi.number().min(1000).max(60_000).default(20_000),
SHUTDOWN_PHASE3_MS: Joi.number().min(500).max(10_000).default(5000),
```

- [ ] **Step 8.8: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 8.9: Commit**

```bash
git add backend/src/lifecycle/ backend/src/app.module.ts backend/src/config/env.validation.ts
git commit -m "feat(phase-13-lifecycle): scaffold LifecycleModule with ReadinessState + DrainTracker + metrics"
```

---

## Task 9 — ShutdownService

**Files:**
- Create: `backend/src/lifecycle/shutdown.service.ts`
- Modify: `backend/src/lifecycle/lifecycle.module.ts` — add provider

- [ ] **Step 9.1: Write `shutdown.service.ts`**

```ts
// backend/src/lifecycle/shutdown.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { lifecycleConfig } from './lifecycle.config';
import { LifecycleMetrics } from './lifecycle.metrics';

export type ShutdownHook = () => Promise<void> | void;

type Registration = {
    name: string;
    hook: ShutdownHook;
    timeoutMs?: number;
};

@Injectable()
export class ShutdownService {
    private readonly logger = new Logger(ShutdownService.name);
    private readonly phase1: Registration[] = [];
    private readonly phase2: Registration[] = [];
    private readonly phase3: Registration[] = [];
    private inProgress = false;

    constructor(
        @Inject(lifecycleConfig.KEY) private readonly cfg: ConfigType<typeof lifecycleConfig>,
        private readonly metrics: LifecycleMetrics,
    ) {}

    registerPhase1(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase1.push({ name, hook, timeoutMs });
    }
    registerPhase2(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase2.push({ name, hook, timeoutMs });
    }
    registerPhase3(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase3.push({ name, hook, timeoutMs });
    }

    async run(signal: 'SIGTERM' | 'SIGINT' | 'manual'): Promise<void> {
        if (this.inProgress) {
            this.logger.warn({ event: 'shutdown_already_in_progress', signal });
            return;
        }
        this.inProgress = true;
        this.logger.warn({ event: 'shutdown_start', signal });

        let outcome: 'completed' | 'timeout-hard-exit' = 'completed';
        try {
            await this.runPhase('1', this.phase1, this.cfg.phase1TimeoutMs);
            await this.runPhase('2', this.phase2, this.cfg.phase2TimeoutMs);
            await this.runPhase('3', this.phase3, this.cfg.phase3TimeoutMs);
        } catch (err) {
            outcome = 'timeout-hard-exit';
            this.logger.error({ event: 'shutdown_phase_error', err: (err as Error).message });
        }

        this.metrics.shutdownTotal.inc({ signal, outcome });
        this.logger.warn({ event: 'shutdown_complete', signal, outcome });

        // Hard exit — never trust event loop to drain naturally
        process.exit(outcome === 'completed' ? 0 : 1);
    }

    private async runPhase(phaseLabel: '1' | '2' | '3', regs: Registration[], phaseTimeoutMs: number): Promise<void> {
        const phaseStart = Date.now();
        const phaseDeadline = phaseStart + phaseTimeoutMs;

        for (const reg of regs) {
            const remaining = Math.max(0, phaseDeadline - Date.now());
            const hookTimeout = Math.min(reg.timeoutMs ?? phaseTimeoutMs, remaining);
            const hookStart = Date.now();
            const result = await this.runHook(phaseLabel, reg, hookTimeout);
            const durSec = (Date.now() - hookStart) / 1000;
            this.metrics.hookDuration.observe({ phase: phaseLabel, name: reg.name, outcome: result }, durSec);
        }

        const phaseDurSec = (Date.now() - phaseStart) / 1000;
        this.metrics.phaseDuration.observe({ phase: phaseLabel }, phaseDurSec);
        this.logger.log({ event: 'shutdown_phase_done', phase: phaseLabel, duration_ms: Date.now() - phaseStart });
    }

    private async runHook(
        phaseLabel: string,
        reg: Registration,
        timeoutMs: number,
    ): Promise<'ok' | 'timeout' | 'error'> {
        let timer: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                Promise.resolve(reg.hook()),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error(`hook timeout ${reg.name}`)), timeoutMs);
                }),
            ]);
            return 'ok';
        } catch (err) {
            const msg = (err as Error).message ?? '';
            if (msg.startsWith('hook timeout')) {
                this.logger.warn({ event: 'shutdown_hook_timeout', phase: phaseLabel, name: reg.name });
                return 'timeout';
            }
            this.logger.error({ event: 'shutdown_hook_error', phase: phaseLabel, name: reg.name, err: msg });
            return 'error';
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
}
```

- [ ] **Step 9.2: Add provider to `lifecycle.module.ts`**

```ts
import { ShutdownService } from './shutdown.service';

@Global()
@Module({
    imports: [ConfigModule.forFeature(lifecycleConfig)],
    providers: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService],
    exports: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService],
})
export class LifecycleModule {}
```

- [ ] **Step 9.3: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 9.4: Commit**

```bash
git add backend/src/lifecycle/shutdown.service.ts backend/src/lifecycle/lifecycle.module.ts
git commit -m "feat(phase-13-lifecycle): ShutdownService with 3-phase orchestrator + per-hook timeout"
```

---

## Task 10 — DrainTrackerMiddleware + instrument consumers/outbox/bullmq

**Files:**
- Create: `backend/src/lifecycle/drain-tracker.middleware.ts`
- Modify: `backend/src/lifecycle/lifecycle.module.ts` — add middleware export
- Modify: `backend/src/app.module.ts` — wire `configure()` to apply middleware
- Modify: `backend/src/modules/messaging/consumers/base-consumer.ts` — wrap handler
- Modify: `backend/src/modules/outbox/outbox-publisher.service.ts` — wrap publishOne + add stopLoop
- Modify: `backend/src/modules/jobs/processors/reservation-expiry.processor.ts` — wrap process
- Modify: `backend/src/modules/jobs/jobs.module.ts` — expose `JobsManager.pauseAll()` (NEW small service)

- [ ] **Step 10.1: Write `drain-tracker.middleware.ts`**

```ts
// backend/src/lifecycle/drain-tracker.middleware.ts
import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { DrainTracker } from './drain-tracker.service';

@Injectable()
export class DrainTrackerMiddleware implements NestMiddleware {
    constructor(private readonly tracker: DrainTracker) {}

    use(_req: Request, res: Response, next: NextFunction): void {
        this.tracker.enter('http');
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            this.tracker.exit('http');
        };
        res.on('finish', release);
        res.on('close', release);
        next();
    }
}
```

- [ ] **Step 10.2: Export from `lifecycle.module.ts`**

Add to providers + exports:
```ts
providers: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService, DrainTrackerMiddleware],
exports: [LifecycleMetrics, ReadinessState, DrainTracker, ShutdownService, DrainTrackerMiddleware],
```

- [ ] **Step 10.3: Apply middleware globally in `app.module.ts`**

```ts
import { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { DrainTrackerMiddleware } from './lifecycle/drain-tracker.middleware';

export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
        consumer.apply(DrainTrackerMiddleware).forRoutes('*');
    }
}
```

If `AppModule` already implements `NestModule.configure`, merge by adding `.apply(DrainTrackerMiddleware).forRoutes('*')` to existing consumer chain.

- [ ] **Step 10.4: Instrument `base-consumer.ts` (wraps every concrete MQ consumer)**

Inspect the existing class:
```bash
pnpm --filter backend exec rg -n "class BaseConsumer|handleMessage|handler" backend/src/modules/messaging/consumers/base-consumer.ts
```

Inject `DrainTracker` and wrap the actual handler invocation:

```ts
import { DrainTracker } from '../../../lifecycle/drain-tracker.service';

constructor(
    // ... existing deps,
    private readonly drainTracker: DrainTracker,
) {}

// In the message-processing method (e.g. processMessage / handle):
this.drainTracker.enter('mq-handler');
try {
    await this.handle(message);  // existing handler body
} finally {
    this.drainTracker.exit('mq-handler');
}
```

(Exact insertion depends on the existing method shape. The pattern: wrap the `handle()` call, not the connection loop.)

- [ ] **Step 10.5: Add `stopLoop()` to `outbox-publisher.service.ts` + wrap publishOne**

Outbox uses `@Cron`. Add a `shouldStop` flag plus DrainTracker wrap:

```ts
import { DrainTracker } from '../../lifecycle/drain-tracker.service';

constructor(
    // ... existing,
    private readonly drainTracker: DrainTracker,
) {}

private shouldStop = false;

stopLoop(): void {
    this.shouldStop = true;
}

// At the top of every @Cron handler:
@Cron(CronExpression.EVERY_5_SECONDS)
async run(): Promise<void> {
    if (this.shouldStop) return;
    // ... existing loop body
}

// Wrap publishOne body:
private async publishOne(event: OutboxRow): Promise<boolean> {
    this.drainTracker.enter('outbox-publish');
    try {
        // ... existing body (already includes resilient.execute() from Task 5)
        return result;
    } finally {
        this.drainTracker.exit('outbox-publish');
    }
}
```

- [ ] **Step 10.6: Wrap BullMQ processor + add `JobsManager.pauseAll()`**

Create `backend/src/modules/jobs/jobs.manager.ts`:

```ts
// backend/src/modules/jobs/jobs.manager.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { RESERVATION_EXPIRY_QUEUE } from './jobs.constants';

@Injectable()
export class JobsManager {
    private readonly logger = new Logger(JobsManager.name);

    constructor(
        @InjectQueue(RESERVATION_EXPIRY_QUEUE) private readonly reservationQueue: Queue,
    ) {}

    async pauseAll(): Promise<void> {
        // pause(true) = do not wait for active jobs (Phase 1 stop-accept semantics)
        await this.reservationQueue.pause(true);
        this.logger.warn({ event: 'bullmq_paused', queue: RESERVATION_EXPIRY_QUEUE });
    }
}
```

Register in `jobs.module.ts`:
```ts
import { JobsManager } from './jobs.manager';

@Global()
@Module({
    // ... existing,
    providers: [/* existing, */ JobsManager],
    exports: [/* existing, */ JobsManager, BullModule],
})
```

Wrap the processor in `reservation-expiry.processor.ts`:

```ts
import { DrainTracker } from '../../../lifecycle/drain-tracker.service';

constructor(
    // ... existing,
    private readonly drainTracker: DrainTracker,
) { super(); }

async process(job: Job): Promise<void> {
    this.drainTracker.enter('bullmq-job');
    try {
        // ... existing process body
    } finally {
        this.drainTracker.exit('bullmq-job');
    }
}
```

- [ ] **Step 10.7: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 10.8: Commit**

```bash
git add backend/src/lifecycle/drain-tracker.middleware.ts \
        backend/src/lifecycle/lifecycle.module.ts \
        backend/src/app.module.ts \
        backend/src/modules/messaging/consumers/base-consumer.ts \
        backend/src/modules/outbox/outbox-publisher.service.ts \
        backend/src/modules/jobs/jobs.manager.ts \
        backend/src/modules/jobs/jobs.module.ts \
        backend/src/modules/jobs/processors/reservation-expiry.processor.ts
git commit -m "feat(phase-13-lifecycle): DrainTrackerMiddleware + instrument MQ/outbox/BullMQ + JobsManager.pauseAll"
```

---

## Task 11 — main.ts ShutdownService registration

**Files:**
- Modify: `backend/src/main.ts`
- Create: `backend/scripts/smoke/phase-13/05-shutdown-clean-exit.ts`
- Create: `backend/scripts/smoke/phase-13/06-shutdown-drain-mid-flight.ts`

- [ ] **Step 11.1: Update `main.ts`**

Find current `app.enableShutdownHooks()` (line 78) and replace block as follows. Locate where `await app.listen(port)` is — `ShutdownService` wiring goes BEFORE `app.listen`:

```ts
// backend/src/main.ts (excerpt — preserve all other existing setup)
import { ShutdownService } from './lifecycle/shutdown.service';
import { DrainTracker } from './lifecycle/drain-tracker.service';
import { ReadinessState } from './lifecycle/readiness-state.service';
import { MessagingService } from './modules/messaging/messaging.service';      // adjust path if different
import { OutboxPublisherService } from './modules/outbox/outbox-publisher.service';
import { JobsManager } from './modules/jobs/jobs.manager';
import { PrismaService } from './infrastructure/database/prisma.service';      // adjust path
// ...

async function bootstrap() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { /* existing */ });
    // ... existing setup until just before listen ...

    // REMOVE: app.enableShutdownHooks();

    const shutdown = app.get(ShutdownService);
    const drain = app.get(DrainTracker);
    const readiness = app.get(ReadinessState);
    const messaging = app.get(MessagingService);
    const outbox = app.get(OutboxPublisherService);
    const jobs = app.get(JobsManager);
    const prisma = app.get(PrismaService);

    // PHASE 1 — stop accepting new work
    shutdown.registerPhase1('readiness-flip', () => readiness.markNotReady());
    shutdown.registerPhase1('http-stop-accepting', () => new Promise<void>((resolve) => {
        app.getHttpServer().close(() => resolve());
    }));
    shutdown.registerPhase1('rabbitmq-cancel', async () => {
        if (typeof (messaging as { cancelConsumers?: () => Promise<void> }).cancelConsumers === 'function') {
            await (messaging as { cancelConsumers: () => Promise<void> }).cancelConsumers();
        }
    });
    shutdown.registerPhase1('outbox-stop-loop', () => outbox.stopLoop());
    shutdown.registerPhase1('bullmq-pause', () => jobs.pauseAll());

    // PHASE 2 — drain in-flight
    shutdown.registerPhase2('drain-http',          async () => { await drain.awaitDrain('http', 20_000); });
    shutdown.registerPhase2('drain-mq',            async () => { await drain.awaitDrain('mq-handler', 20_000); });
    shutdown.registerPhase2('drain-outbox',        async () => { await drain.awaitDrain('outbox-publish', 20_000); });
    shutdown.registerPhase2('drain-bullmq',        async () => { await drain.awaitDrain('bullmq-job', 20_000); });

    // PHASE 3 — close resources
    shutdown.registerPhase3('prisma-close', () => prisma.$disconnect());
    shutdown.registerPhase3('rabbitmq-close', async () => {
        if (typeof (messaging as { close?: () => Promise<void> }).close === 'function') {
            await (messaging as { close: () => Promise<void> }).close();
        }
    });

    process.on('SIGTERM', () => { void shutdown.run('SIGTERM'); });
    process.on('SIGINT',  () => { void shutdown.run('SIGINT'); });

    await app.listen(port);
}
```

If `MessagingService` lacks `cancelConsumers` / `close`, the optional-chained calls degrade gracefully (no-op). Add real methods to `messaging.service.ts` in a follow-up commit if needed (see Step 11.2).

- [ ] **Step 11.2: Add `cancelConsumers()` + `close()` to `messaging.service.ts` if missing**

Inspect:
```bash
pnpm --filter backend exec rg -n "cancelConsumers|close\(\)" backend/src/modules/messaging/messaging.service.ts
```

If absent, add minimal implementations that no-op gracefully (depending on the existing `amqplib` connection holder pattern in the file). The actual logic: iterate the consumer registry and call `channel.cancel(consumerTag)` for each. If the file uses a wrapper library (`@golevelup/nestjs-rabbitmq`), use its provided shutdown method instead.

Skip this step if the file already exposes these methods.

- [ ] **Step 11.3: Write smoke `05-shutdown-clean-exit.ts`**

```ts
// backend/scripts/smoke/phase-13/05-shutdown-clean-exit.ts
// Spawns the backend with `tsx src/main.ts`, waits for it to listen,
// sends SIGTERM, and asserts exit code 0 within 27s.

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

async function main() {
    const proc = spawn('pnpm', ['--filter', 'backend', 'exec', 'tsx', 'src/main.ts'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_ENV: 'test' },
    });

    let started = false;
    proc.stdout.on('data', (b: Buffer) => {
        const s = b.toString();
        process.stdout.write(s);
        if (s.includes('Application is running') || s.includes('Nest application successfully started')) {
            started = true;
        }
    });
    proc.stderr.on('data', (b: Buffer) => process.stderr.write(b));

    // Wait up to 60s for startup
    const startAt = Date.now();
    while (!started && Date.now() - startAt < 60_000) {
        await sleep(500);
    }
    if (!started) {
        console.error('FAIL: app did not start within 60s');
        proc.kill('SIGKILL');
        process.exit(1);
    }

    // Send SIGTERM
    const shutdownStart = Date.now();
    proc.kill('SIGTERM');

    const exit = await new Promise<number | null>((resolve) => {
        proc.on('exit', (code) => resolve(code));
    });
    const elapsed = Date.now() - shutdownStart;

    if (exit !== 0) {
        console.error(`FAIL: exit code ${exit}, expected 0`);
        process.exit(1);
    }
    if (elapsed > 27_000) {
        console.error(`FAIL: shutdown took ${elapsed}ms, expected < 27000`);
        process.exit(1);
    }

    console.log(`PASS: clean exit after ${elapsed}ms`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 11.4: Write smoke `06-shutdown-drain-mid-flight.ts`**

```ts
// backend/scripts/smoke/phase-13/06-shutdown-drain-mid-flight.ts
// Starts backend, fires a request that the backend handles slowly,
// then SIGTERM mid-flight, asserts request still completes (200).

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

async function main() {
    const proc = spawn('pnpm', ['--filter', 'backend', 'exec', 'tsx', 'src/main.ts'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_ENV: 'test' },
    });
    let started = false;
    proc.stdout.on('data', (b: Buffer) => {
        const s = b.toString();
        if (s.includes('Application is running') || s.includes('successfully started')) started = true;
    });

    const t0 = Date.now();
    while (!started && Date.now() - t0 < 60_000) await sleep(500);
    if (!started) { proc.kill('SIGKILL'); console.error('FAIL: no start'); process.exit(1); }

    // Health endpoint (any GET that exists) — replace with a known fast endpoint
    const url = 'http://localhost:3000/health/live';   // adjust if your project differs

    // Fire a deliberately delayed request: tunneled via a fake-slow path or simulate by:
    // sending request, waiting 100ms, then SIGTERM, and checking the request completes.
    const reqPromise = fetch(url).then((r) => r.status).catch((e) => `error:${(e as Error).message}`);
    await sleep(100);
    proc.kill('SIGTERM');

    const status = await reqPromise;
    const exit = await new Promise<number | null>((resolve) => proc.on('exit', (c) => resolve(c)));

    if (status !== 200) {
        console.error(`FAIL: in-flight request status=${status}, expected 200 (or test-friendly slow path returns 200)`);
        process.exit(1);
    }
    if (exit !== 0) {
        console.error(`FAIL: exit=${exit}`);
        process.exit(1);
    }
    console.log(`PASS: in-flight request completed with status ${status}; clean exit ${exit}`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

Note: this smoke is best-effort — it requires the health endpoint to exist (Spec 2 will add `/health/live`; until then, point at any existing fast GET like `/`). If no suitable endpoint exists yet, mark this smoke as deferred and run after Spec 2 lands.

- [ ] **Step 11.5: Run smokes**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/05-shutdown-clean-exit.ts
# If a known fast GET exists, also:
pnpm --filter backend exec tsx scripts/smoke/phase-13/06-shutdown-drain-mid-flight.ts
```

- [ ] **Step 11.6: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 11.7: Commit**

```bash
git add backend/src/main.ts \
        backend/src/modules/messaging/messaging.service.ts \
        backend/scripts/smoke/phase-13/05-shutdown-clean-exit.ts \
        backend/scripts/smoke/phase-13/06-shutdown-drain-mid-flight.ts
git commit -m "feat(phase-13-lifecycle): wire ShutdownService in main.ts; replace app.enableShutdownHooks"
```

---

## Task 12 — Throttler module scaffold + Lua script

**Files:**
- Create: `backend/src/throttler/token-bucket.lua`
- Create: `backend/src/throttler/throttler.config.ts`
- Create: `backend/src/throttler/throttler.metrics.ts`
- Create: `backend/src/throttler/throttler.exceptions.ts`
- Create: `backend/src/throttler/token-bucket-redis.store.ts`
- Create: `backend/src/throttler/throttler.module.ts`
- Modify: `backend/src/app.module.ts` — import ThrottlerModule
- Modify: `backend/src/config/env.validation.ts` — add throttler env vars

- [ ] **Step 12.1: Write `token-bucket.lua`**

```lua
-- backend/src/throttler/token-bucket.lua
-- KEYS[1]  bucket key
-- ARGV[1]  capacity
-- ARGV[2]  refillPerSec
-- ARGV[3]  cost
-- ARGV[4]  now (ms)
local key      = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])
local cost     = tonumber(ARGV[3])
local now      = tonumber(ARGV[4])

local data    = redis.call('HMGET', key, 'tokens', 'updated')
local tokens  = tonumber(data[1]) or capacity
local updated = tonumber(data[2]) or now

local elapsedSec = math.max(0, (now - updated) / 1000)
tokens = math.min(capacity, tokens + elapsedSec * rate)

local allowed = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
end

redis.call('HMSET',  key, 'tokens', tokens, 'updated', now)
redis.call('PEXPIRE', key, math.ceil((capacity / rate) * 1000 * 2))

local resetMs = 0
if allowed == 0 then
  resetMs = math.ceil(((cost - tokens) / rate) * 1000)
end

return { allowed, math.floor(tokens), resetMs }
```

- [ ] **Step 12.2: Write `throttler.config.ts`**

```ts
// backend/src/throttler/throttler.config.ts
import { registerAs } from '@nestjs/config';

export type RouteLimit = { rate: number; capacity: number };
export type RouteConfig = {
    anon?: RouteLimit;
    auth?: RouteLimit;
};

export type ThrottlerConfig = {
    failOpen: boolean;
    routes: Record<string, RouteConfig>;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);
const bool = (key: string, def: boolean) => {
    const v = process.env[key];
    if (v === undefined) return def;
    return v === 'true' || v === '1';
};

export const throttlerConfig = registerAs('throttler', (): ThrottlerConfig => ({
    failOpen: bool('THROTTLER_FAIL_OPEN', true),
    routes: {
        search: {
            anon: { rate: num('THROTTLER_SEARCH_ANON_RATE', 1.0), capacity: num('THROTTLER_SEARCH_ANON_CAP', 60) },
            auth: { rate: num('THROTTLER_SEARCH_AUTH_RATE', 2.0), capacity: num('THROTTLER_SEARCH_AUTH_CAP', 120) },
        },
        suggest: {
            anon: { rate: num('THROTTLER_SUGGEST_RATE', 5.0), capacity: num('THROTTLER_SUGGEST_CAP', 300) },
            auth: { rate: num('THROTTLER_SUGGEST_RATE', 5.0), capacity: num('THROTTLER_SUGGEST_CAP', 300) },
        },
        popular: {
            anon: { rate: num('THROTTLER_POPULAR_RATE', 0.5), capacity: num('THROTTLER_POPULAR_CAP', 30) },
            auth: { rate: num('THROTTLER_POPULAR_RATE', 0.5), capacity: num('THROTTLER_POPULAR_CAP', 30) },
        },
        login: {
            anon: { rate: num('THROTTLER_LOGIN_RATE', 0.083), capacity: num('THROTTLER_LOGIN_CAP', 5) },
        },
        checkout: {
            anon: { rate: num('THROTTLER_CHECKOUT_RATE', 0.166), capacity: num('THROTTLER_CHECKOUT_CAP', 10) },
            auth: { rate: num('THROTTLER_CHECKOUT_RATE', 0.166), capacity: num('THROTTLER_CHECKOUT_CAP', 10) },
        },
    },
}));
```

- [ ] **Step 12.3: Write `throttler.metrics.ts`**

```ts
// backend/src/throttler/throttler.metrics.ts
import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

@Injectable()
export class ThrottlerMetrics {
    readonly registry = new Registry();

    readonly decisions = new Counter({
        name: 'throttler_decisions_total',
        help: 'Throttler decisions',
        labelNames: ['name', 'outcome'] as const,
        registers: [this.registry],
    });

    readonly redisFailures = new Counter({
        name: 'throttler_redis_failures_total',
        help: 'Throttler redis failures (fail-open path)',
        labelNames: ['name'] as const,
        registers: [this.registry],
    });

    readonly redisLatency = new Histogram({
        name: 'throttler_redis_latency_seconds',
        help: 'Lua call duration',
        labelNames: ['name'] as const,
        buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
        registers: [this.registry],
    });
}
```

- [ ] **Step 12.4: Write `throttler.exceptions.ts`**

```ts
// backend/src/throttler/throttler.exceptions.ts
import { HttpException, HttpStatus } from '@nestjs/common';

export class ThrottlerException extends HttpException {
    constructor(public readonly limitName: string, public readonly resetMs: number) {
        super(
            {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                message: `Rate limit exceeded for '${limitName}'. Retry after ${Math.ceil(resetMs / 1000)}s.`,
                error: 'Too Many Requests',
            },
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }
}

export class RedisUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RedisUnavailableError';
    }
}
```

- [ ] **Step 12.5: Write `token-bucket-redis.store.ts`**

Inspect existing ioredis client provider:
```bash
pnpm --filter backend exec rg -n "@InjectRedis|REDIS_CLIENT|new Redis" backend/src/ | head -10
```

Use the project's existing Redis injection token (likely from a shared `redis` module). Replace the import in the code below as needed.

```ts
// backend/src/throttler/token-bucket-redis.store.ts
import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Redis from 'ioredis';
import { ThrottlerMetrics } from './throttler.metrics';
import { RedisUnavailableError } from './throttler.exceptions';

// Adjust this token to match the project's existing Redis provider:
import { REDIS_CLIENT } from '../modules/messaging/messaging.constants';  // EXAMPLE — REPLACE with actual

export type ConsumeResult = {
    allowed: boolean;
    remaining: number;
    resetMs: number;
};

@Injectable()
export class TokenBucketRedisStore implements OnModuleInit {
    private readonly logger = new Logger(TokenBucketRedisStore.name);
    private readonly script: string;
    private sha?: string;

    constructor(
        @Inject(REDIS_CLIENT) private readonly redis: Redis,
        private readonly metrics: ThrottlerMetrics,
    ) {
        this.script = readFileSync(join(__dirname, 'token-bucket.lua'), 'utf-8');
    }

    async onModuleInit(): Promise<void> {
        try {
            this.sha = await this.redis.script('LOAD', this.script) as string;
            this.logger.log({ event: 'lua_loaded', sha: this.sha });
        } catch (err) {
            this.logger.warn({ event: 'lua_load_failed', err: (err as Error).message });
        }
    }

    async consume(name: string, key: string, capacity: number, rate: number, cost = 1): Promise<ConsumeResult> {
        const start = Date.now();
        const args = [String(capacity), String(rate), String(cost), String(Date.now())];
        try {
            let raw: unknown;
            if (this.sha) {
                try {
                    raw = await this.redis.evalsha(this.sha, 1, key, ...args);
                } catch (err) {
                    if ((err as Error).message?.includes('NOSCRIPT')) {
                        this.sha = await this.redis.script('LOAD', this.script) as string;
                        raw = await this.redis.evalsha(this.sha, 1, key, ...args);
                    } else {
                        throw err;
                    }
                }
            } else {
                raw = await this.redis.eval(this.script, 1, key, ...args);
            }
            const [allowed, remaining, resetMs] = raw as [number, number, number];
            return { allowed: allowed === 1, remaining, resetMs };
        } catch (err) {
            const msg = (err as Error).message ?? '';
            if (msg.includes('ECONNREFUSED') || msg.includes('Connection is closed') || msg.includes('READONLY')) {
                this.metrics.redisFailures.inc({ name });
                throw new RedisUnavailableError(msg);
            }
            throw err;
        } finally {
            this.metrics.redisLatency.observe({ name }, (Date.now() - start) / 1000);
        }
    }
}
```

> **IMPORTANT — adjust REDIS_CLIENT import:** locate the actual injection token by `rg -n "REDIS_CLIENT|REDIS_TOKEN|@InjectRedis"` in `backend/src/`. Replace the example import with the real one before running tsc.

- [ ] **Step 12.6: Write `throttler.module.ts`**

```ts
// backend/src/throttler/throttler.module.ts
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { throttlerConfig } from './throttler.config';
import { ThrottlerMetrics } from './throttler.metrics';
import { TokenBucketRedisStore } from './token-bucket-redis.store';

@Global()
@Module({
    imports: [ConfigModule.forFeature(throttlerConfig)],
    providers: [ThrottlerMetrics, TokenBucketRedisStore],
    exports: [ThrottlerMetrics, TokenBucketRedisStore],
})
export class ThrottlerModule {}
```

- [ ] **Step 12.7: Register in `app.module.ts`**

```ts
import { ThrottlerModule } from './throttler/throttler.module';

@Module({
    imports: [
        // ...,
        ResilienceModule,
        LifecycleModule,
        ThrottlerModule,
    ],
})
```

- [ ] **Step 12.8: Add env vars to `env.validation.ts`**

```ts
THROTTLER_FAIL_OPEN: Joi.boolean().default(true),
THROTTLER_SEARCH_ANON_CAP: Joi.number().min(1).default(60),
THROTTLER_SEARCH_ANON_RATE: Joi.number().min(0.01).default(1.0),
THROTTLER_SEARCH_AUTH_CAP: Joi.number().min(1).default(120),
THROTTLER_SEARCH_AUTH_RATE: Joi.number().min(0.01).default(2.0),
THROTTLER_SUGGEST_CAP: Joi.number().min(1).default(300),
THROTTLER_SUGGEST_RATE: Joi.number().min(0.01).default(5.0),
THROTTLER_POPULAR_CAP: Joi.number().min(1).default(30),
THROTTLER_POPULAR_RATE: Joi.number().min(0.01).default(0.5),
THROTTLER_LOGIN_CAP: Joi.number().min(1).default(5),
THROTTLER_LOGIN_RATE: Joi.number().min(0.001).default(0.083),
THROTTLER_CHECKOUT_CAP: Joi.number().min(1).default(10),
THROTTLER_CHECKOUT_RATE: Joi.number().min(0.001).default(0.166),
```

- [ ] **Step 12.9: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 12.10: Commit**

```bash
git add backend/src/throttler/ backend/src/app.module.ts backend/src/config/env.validation.ts
git commit -m "feat(phase-13-throttler): scaffold ThrottlerModule with Lua atomic token-bucket store"
```

---

## Task 13 — TokenBucketGuard + decorators + global registration

**Files:**
- Create: `backend/src/throttler/token-bucket.decorator.ts`
- Create: `backend/src/throttler/token-bucket.guard.ts`
- Modify: `backend/src/throttler/throttler.module.ts` — register `APP_GUARD`
- Create: `backend/scripts/smoke/phase-13/07-token-bucket-burst.ts`
- Create: `backend/scripts/smoke/phase-13/08-token-bucket-lua-atomic.ts`

- [ ] **Step 13.1: Write `token-bucket.decorator.ts`**

```ts
// backend/src/throttler/token-bucket.decorator.ts
import { SetMetadata } from '@nestjs/common';
import { RouteLimit } from './throttler.config';

export const TB_METADATA = 'tb:options';
export const TB_SKIP    = 'tb:skip';

export type TokenBucketDecoratorOptions = {
    name: string;
    /** Single tier — applied to all callers regardless of auth. */
    rate?: number;
    capacity?: number;
    /** Per-tier — guard picks based on req.user presence. */
    anon?: RouteLimit;
    auth?: RouteLimit;
    /** Token cost per request, default 1. */
    cost?: number;
};

export function TokenBucket(opts: TokenBucketDecoratorOptions): MethodDecorator {
    return SetMetadata(TB_METADATA, opts);
}

export function SkipTokenBucket(): MethodDecorator {
    return SetMetadata(TB_SKIP, true);
}
```

- [ ] **Step 13.2: Write `token-bucket.guard.ts`**

```ts
// backend/src/throttler/token-bucket.guard.ts
import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { throttlerConfig, RouteLimit } from './throttler.config';
import { TokenBucketRedisStore } from './token-bucket-redis.store';
import { ThrottlerMetrics } from './throttler.metrics';
import { ThrottlerException, RedisUnavailableError } from './throttler.exceptions';
import { TB_METADATA, TB_SKIP, TokenBucketDecoratorOptions } from './token-bucket.decorator';

type AuthedRequest = Request & { user?: { id?: string | number } };

@Injectable()
export class TokenBucketGuard implements CanActivate {
    private readonly logger = new Logger(TokenBucketGuard.name);

    constructor(
        private readonly reflector: Reflector,
        private readonly store: TokenBucketRedisStore,
        private readonly metrics: ThrottlerMetrics,
        @Inject(throttlerConfig.KEY) private readonly cfg: ConfigType<typeof throttlerConfig>,
    ) {}

    async canActivate(ctx: ExecutionContext): Promise<boolean> {
        const handler = ctx.getHandler();
        const cls = ctx.getClass();

        if (this.reflector.getAllAndOverride<boolean>(TB_SKIP, [handler, cls])) return true;

        const opts = this.reflector.getAllAndOverride<TokenBucketDecoratorOptions>(TB_METADATA, [handler, cls]);
        if (!opts) return true;

        const req = ctx.switchToHttp().getRequest<AuthedRequest>();
        const res = ctx.switchToHttp().getResponse<Response>();
        const limit = this.pickTier(opts, req);
        if (!limit) return true;

        const subject = req.user?.id ?? req.ip;
        const key = `tb:${opts.name}:${subject}`;

        try {
            const result = await this.store.consume(opts.name, key, limit.capacity, limit.rate, opts.cost ?? 1);
            this.attachHeaders(res, limit.capacity, result.remaining, result.resetMs);
            if (!result.allowed) {
                this.metrics.decisions.inc({ name: opts.name, outcome: 'deny' });
                this.logger.warn({
                    event: 'throttler_deny',
                    name: opts.name,
                    key,
                    remaining: 0,
                    reset_ms: result.resetMs,
                });
                throw new ThrottlerException(opts.name, result.resetMs);
            }
            this.metrics.decisions.inc({ name: opts.name, outcome: 'allow' });
            return true;
        } catch (err) {
            if (err instanceof RedisUnavailableError && this.cfg.failOpen) {
                this.logger.warn({ event: 'throttler_fail_open', name: opts.name, err: err.message });
                return true;
            }
            throw err;
        }
    }

    private pickTier(opts: TokenBucketDecoratorOptions, req: AuthedRequest): RouteLimit | undefined {
        const isAuth = Boolean(req.user?.id);
        // Decorator-level explicit single tier
        if (opts.rate && opts.capacity) return { rate: opts.rate, capacity: opts.capacity };
        // Decorator-level dual tier
        if (isAuth && opts.auth) return opts.auth;
        if (!isAuth && opts.anon) return opts.anon;
        if (opts.anon) return opts.anon;
        if (opts.auth) return opts.auth;
        // Fallback to config-file tier
        const route = this.cfg.routes[opts.name];
        if (!route) return undefined;
        if (isAuth && route.auth) return route.auth;
        if (route.anon) return route.anon;
        return route.auth;
    }

    private attachHeaders(res: Response, capacity: number, remaining: number, resetMs: number): void {
        res.setHeader('X-RateLimit-Limit', capacity);
        res.setHeader('X-RateLimit-Remaining', Math.max(0, remaining));
        const resetUnix = Math.ceil((Date.now() + resetMs) / 1000);
        res.setHeader('X-RateLimit-Reset', resetUnix);
        if (resetMs > 0 && remaining === 0) {
            res.setHeader('Retry-After', Math.ceil(resetMs / 1000));
        }
    }
}
```

- [ ] **Step 13.3: Register `APP_GUARD` in `throttler.module.ts`**

```ts
import { APP_GUARD } from '@nestjs/core';
import { TokenBucketGuard } from './token-bucket.guard';

@Global()
@Module({
    imports: [ConfigModule.forFeature(throttlerConfig)],
    providers: [
        ThrottlerMetrics,
        TokenBucketRedisStore,
        TokenBucketGuard,
        { provide: APP_GUARD, useClass: TokenBucketGuard },
    ],
    exports: [ThrottlerMetrics, TokenBucketRedisStore],
})
export class ThrottlerModule {}
```

- [ ] **Step 13.4: Write smoke `07-token-bucket-burst.ts`**

```ts
// backend/scripts/smoke/phase-13/07-token-bucket-burst.ts
// Directly exercises TokenBucketRedisStore in 70 sequential consumes against a 60-cap bucket.
// Expects exactly 60 allowed + 10 denied.

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { TokenBucketRedisStore } from '../../../src/throttler/token-bucket-redis.store';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const store = app.get(TokenBucketRedisStore);

    const key = `tb:smoke-burst:${Date.now()}`;   // unique to avoid leftover state
    const capacity = 60;
    const rate = 1.0;

    let allowed = 0;
    let denied = 0;
    for (let i = 0; i < 70; i++) {
        const r = await store.consume('smoke-burst', key, capacity, rate, 1);
        if (r.allowed) allowed++;
        else denied++;
    }

    if (allowed !== 60 || denied !== 10) {
        console.error(`FAIL: allowed=${allowed}, denied=${denied}, expected 60/10`);
        await app.close();
        process.exit(1);
    }
    console.log(`PASS: allowed=${allowed}, denied=${denied}`);
    await app.close();
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 13.5: Write smoke `08-token-bucket-lua-atomic.ts`**

```ts
// backend/scripts/smoke/phase-13/08-token-bucket-lua-atomic.ts
// Spawns 5 child processes that each try to consume 20 tokens against the same key.
// Total allowed across all processes must equal capacity (no overshoot from race condition).

import { spawn } from 'node:child_process';

async function spawnWorker(idx: number, key: string): Promise<{ allowed: number; denied: number }> {
    return new Promise((resolve, reject) => {
        const worker = spawn('pnpm', [
            '--filter', 'backend', 'exec', 'tsx',
            'scripts/smoke/phase-13/_lua-worker.ts',
            key,
        ], { stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        worker.stdout.on('data', (b) => { out += b.toString(); });
        worker.on('exit', (code) => {
            if (code !== 0) return reject(new Error(`worker ${idx} exit ${code}`));
            try {
                const lastLine = out.trim().split('\n').pop() ?? '';
                resolve(JSON.parse(lastLine));
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function main() {
    const key = `tb:atomic:${Date.now()}`;
    const workers = await Promise.all([1, 2, 3, 4, 5].map((i) => spawnWorker(i, key)));
    const totalAllowed = workers.reduce((s, w) => s + w.allowed, 0);
    const totalDenied = workers.reduce((s, w) => s + w.denied, 0);

    const capacity = 60;
    if (totalAllowed > capacity) {
        console.error(`FAIL: totalAllowed=${totalAllowed} > capacity=${capacity} (race condition)`);
        process.exit(1);
    }
    console.log(`PASS: allowed=${totalAllowed}, denied=${totalDenied}, capacity=${capacity}`);
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

And the worker:

```ts
// backend/scripts/smoke/phase-13/_lua-worker.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';
import { TokenBucketRedisStore } from '../../../src/throttler/token-bucket-redis.store';

async function main() {
    const key = process.argv[2];
    const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
    const store = app.get(TokenBucketRedisStore);
    let allowed = 0, denied = 0;
    for (let i = 0; i < 20; i++) {
        const r = await store.consume('atomic', key, 60, 1.0, 1);
        if (r.allowed) allowed++; else denied++;
    }
    process.stdout.write(JSON.stringify({ allowed, denied }) + '\n');
    await app.close();
}

main();
```

- [ ] **Step 13.6: Run smokes — expect PASS**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/07-token-bucket-burst.ts
pnpm --filter backend exec tsx scripts/smoke/phase-13/08-token-bucket-lua-atomic.ts
```

- [ ] **Step 13.7: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 13.8: Commit**

```bash
git add backend/src/throttler/token-bucket.guard.ts \
        backend/src/throttler/token-bucket.decorator.ts \
        backend/src/throttler/throttler.module.ts \
        backend/scripts/smoke/phase-13/07-token-bucket-burst.ts \
        backend/scripts/smoke/phase-13/08-token-bucket-lua-atomic.ts \
        backend/scripts/smoke/phase-13/_lua-worker.ts
git commit -m "feat(phase-13-throttler): TokenBucketGuard + decorators + APP_GUARD wiring"
```

---

## Task 14 — Apply `@TokenBucket()` decorators to controllers

**Files:**
- Modify: `backend/src/modules/search/controllers/search.controller.ts` (or wherever SearchController lives — verify via rg)
- Modify: `backend/src/modules/auth/auth.controller.ts`
- Modify: `backend/src/modules/checkout/checkout.controller.ts`
- Modify (if exists): payment webhook controller — add `@SkipTokenBucket()`

- [ ] **Step 14.1: Locate the controllers**

```bash
pnpm --filter backend exec rg -n "class SearchController|class AuthController|class CheckoutController" backend/src/
pnpm --filter backend exec rg -n "webhook" backend/src/modules/payment/ -l
```

- [ ] **Step 14.2: Decorate SearchController**

```ts
// In SearchController file
import { TokenBucket } from '../../../throttler/token-bucket.decorator';

@Controller('search')
export class SearchController {
    @TokenBucket({ name: 'search' })       // tiers come from throttler.config.ts route 'search'
    @Get()
    async search(/* ... */) { /* existing */ }

    @TokenBucket({ name: 'suggest' })
    @Get('suggest')
    async suggest(/* ... */) { /* existing */ }

    @TokenBucket({ name: 'popular' })
    @Get('popular')
    async popular(/* ... */) { /* existing */ }
}
```

Remove any pre-existing TODO comments mentioning rate limiting (Phase 11 left these placeholders).

- [ ] **Step 14.3: Decorate AuthController login**

```ts
import { TokenBucket } from '../../throttler/token-bucket.decorator';

@Post('login')
@TokenBucket({ name: 'login' })   // 5/min from config
async login(/* ... */) { /* existing */ }
```

- [ ] **Step 14.4: Decorate CheckoutController POST**

```ts
import { TokenBucket } from '../../throttler/token-bucket.decorator';

@Post()
@TokenBucket({ name: 'checkout' })   // 10/min from config
async create(/* ... */) { /* existing */ }
```

- [ ] **Step 14.5: Skip on payment webhook (if exists)**

```bash
pnpm --filter backend exec rg -n "@Post.*webhook|/webhook" backend/src/modules/payment/
```

If a webhook controller exists, decorate the handler:

```ts
import { SkipTokenBucket } from '../../throttler/token-bucket.decorator';

@Post('webhook')
@SkipTokenBucket()
async handleWebhook(/* ... */) { /* existing */ }
```

- [ ] **Step 14.6: Verify trust-proxy is set**

Check `backend/src/main.ts` for:
```bash
pnpm --filter backend exec rg -n "trust proxy|set\('trust" backend/src/main.ts
```

If missing, add right after `NestFactory.create()`:
```ts
app.set('trust proxy', true);
```

- [ ] **Step 14.7: Write smoke `09-trust-proxy-ip.ts`**

```ts
// backend/scripts/smoke/phase-13/09-trust-proxy-ip.ts
// Smoke that verifies req.ip reflects X-Forwarded-For when trust-proxy is on.
// Done as a unit-style test against an in-process Express app harness.

import { Test } from '@nestjs/testing';
import { INestApplication, Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';

@Controller('echo')
class EchoController {
    @Get('ip')
    ip(@Req() req: Request) {
        return { ip: req.ip };
    }
}

async function main() {
    const moduleRef = await Test.createTestingModule({ controllers: [EchoController] }).compile();
    const app = moduleRef.createNestApplication();
    app.set('trust proxy', true);  // must match main.ts
    await app.init();

    const server = app.getHttpServer();
    const http = await import('node:http');
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;

    const res = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
            { host: '127.0.0.1', port, path: '/echo/ip', method: 'GET', headers: { 'X-Forwarded-For': '1.2.3.4' } },
            (r) => {
                let body = '';
                r.on('data', (c) => { body += c; });
                r.on('end', () => resolve({ status: r.statusCode ?? 0, body }));
            },
        );
        req.on('error', reject);
        req.end();
    });

    const parsed = JSON.parse(res.body) as { ip: string };
    if (parsed.ip !== '1.2.3.4') {
        console.error(`FAIL: req.ip=${parsed.ip}, expected 1.2.3.4`);
        await app.close();
        process.exit(1);
    }
    console.log(`PASS: req.ip=${parsed.ip}`);
    await app.close();
    process.exit(0);
}

main().catch((e) => { console.error('FAIL: uncaught', e); process.exit(1); });
```

- [ ] **Step 14.8: Run smoke**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/09-trust-proxy-ip.ts
```

- [ ] **Step 14.9: Run tsc**

```bash
pnpm --filter backend exec tsc --noEmit
```

- [ ] **Step 14.10: Commit**

```bash
git add backend/src/modules/search/controllers/search.controller.ts \
        backend/src/modules/auth/auth.controller.ts \
        backend/src/modules/checkout/checkout.controller.ts \
        backend/src/main.ts \
        backend/scripts/smoke/phase-13/09-trust-proxy-ip.ts
# Add payment webhook controller if decorated
git commit -m "feat(phase-13-throttler): apply @TokenBucket() to search/auth/checkout controllers + trust-proxy smoke"
```

---

## Task 15 — Integration smoke + final cleanup

**Files:**
- Create: `backend/scripts/smoke/phase-13/10-integration-full.ts`
- Modify: `.agents/task-v2.md` — tick 13.1/13.2/13.3/13.6 boxes
- Append: `.agents/progress-log.md` — phase entry

- [ ] **Step 15.1: Write `10-integration-full.ts`**

```ts
// backend/scripts/smoke/phase-13/10-integration-full.ts
// Runs all per-feature smoke scripts in sequence + autocannon load assertion.

import { execSync } from 'node:child_process';

const smokes = [
    '01-cb-trips-after-failures.ts',
    '02-retry-succeeds-after-blip.ts',
    '03-resilient-call-rabbitmq.ts',
    '04-search-cb-migration.ts',
    '07-token-bucket-burst.ts',
    '08-token-bucket-lua-atomic.ts',
    '09-trust-proxy-ip.ts',
    // 05/06 require a running server — invoke separately in manual matrix
];

for (const s of smokes) {
    console.log(`\n=== ${s} ===`);
    try {
        execSync(`pnpm --filter backend exec tsx scripts/smoke/phase-13/${s}`, { stdio: 'inherit' });
    } catch {
        console.error(`FAIL: ${s} exited non-zero`);
        process.exit(1);
    }
}

console.log('\n=== ALL PASS ===');
console.log('Manual: run scripts 05/06 with `tsx scripts/smoke/phase-13/05-shutdown-clean-exit.ts` (kills its own spawned server)');
console.log('Manual: autocannon -c 70 -d 60 http://localhost:3000/search?q=test → expect ~60 OK + ~10 429');
```

- [ ] **Step 15.2: Run the integration suite**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/10-integration-full.ts
```
Expected: all 7 sub-smokes PASS, final `=== ALL PASS ===`.

- [ ] **Step 15.3: Run manual SIGTERM smoke**

```bash
pnpm --filter backend exec tsx scripts/smoke/phase-13/05-shutdown-clean-exit.ts
```

- [ ] **Step 15.4: Optional: autocannon load test**

```bash
# Start backend in one terminal:
#   pnpm --filter backend dev
# In another:
npx autocannon -c 70 -d 60 'http://localhost:3000/search?q=test'
# Expect: ~60 successful responses + the remaining are 429
# Check headers on first failed response include `Retry-After`
```

- [ ] **Step 15.5: Update `.agents/task-v2.md`**

Tick:
- [x] All `13.1 Circuit Breaker` boxes
- [x] All `13.2 Retry + Jitter` boxes
- [x] All `13.3 Graceful Shutdown` boxes
- [x] All `13.6 Rate Limiting` boxes (replace TODO references — Phase 11 SearchController TODOs are now resolved by Task 14)

Leave `13.4 PgBouncer` and `13.5 Health Checks` unticked (Spec 2 deferred).

- [ ] **Step 15.6: Append entry to `.agents/progress-log.md`**

```markdown
## 2026-05-24 — Phase 13 Spec 1 (App-Layer Resilience) complete

Shipped: CircuitBreakerService, RetryService, ResilientCallService, ShutdownService, DrainTracker, ReadinessState, TokenBucketRedisStore + Lua atomic, TokenBucketGuard. Migrated Phase 11 SearchCircuitBreaker to delegate. Wired payment providers, outbox publisher, ES sync consumer, search/auth/checkout controllers.

Deferred to Spec 2: PgBouncer (13.4) + Health Checks (13.5).
```

- [ ] **Step 15.7: Commit**

```bash
git add backend/scripts/smoke/phase-13/10-integration-full.ts \
        .agents/task-v2.md \
        .agents/progress-log.md
git commit -m "chore(phase-13): integration smoke + task-v2 progress mark for Spec 1"
```

---

## Self-review checklist

Before declaring done, verify:

| Check | Verification |
|---|---|
| Each spec section §5–§9 has at least one corresponding Task | §5 → Tasks 1-7; §6 → Tasks 8-11; §7 → Tasks 12-14; §8 metrics → embedded in Tasks 1, 8, 12; §9 config → embedded in Tasks 1, 8, 12 |
| No `TBD`/`TODO`/`...` placeholders in code blocks | grep the plan: `rg 'TBD|TODO|\.\.\.\.|XXX|FIXME' docs/superpowers/plans/2026-05-24-phase-13-spec1-app-layer-resilience.md` |
| Type names consistent | `CbOptions`, `RetryOptions`, `ResilientOptions`, `TokenBucketDecoratorOptions`, `ConsumeResult`, `RouteLimit`, `RouteConfig` — all defined once and referenced consistently |
| Rollout step count matches spec §11 (11 steps) | Plan has 15 tasks because spec rollout step 7 (DrainTrackerMiddleware + instrumentation) is broken into setup (Task 10) and main.ts wiring (Task 11) for atomic commits; throttler split into scaffold (Task 12) + guard (Task 13) + apply (Task 14) |
| Commit message style follows project convention | All use `type(phase-13-<area>): <action>`; no `Co-Authored-By` footer (project rule) |
| Verification per task either tsc + smoke or just tsc | Tasks 2, 3, 4, 5, 11, 13, 14 have smoke; others have tsc only (skeletons + simple migrations) |

---

## Done definition

Spec 1 is complete when all 15 tasks above are committed AND:

- [ ] `pnpm --filter backend exec tsc --noEmit` exits 0
- [ ] `pnpm --filter backend exec tsx scripts/smoke/phase-13/10-integration-full.ts` exits 0
- [ ] `pnpm --filter backend exec tsx scripts/smoke/phase-13/05-shutdown-clean-exit.ts` exits 0 in under 27s
- [ ] Manual autocannon test produces ~60 allow + ~10 deny on `/search` at 70 req/min
- [ ] `.agents/task-v2.md` boxes 13.1, 13.2, 13.3, 13.6 ticked
- [ ] `.agents/progress-log.md` entry appended

Spec 2 (PgBouncer + Health Checks) brainstorming begins next.
