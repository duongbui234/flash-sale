# Phase 13 — Spec 1: App-Layer Resilience

**Date**: 2026-05-24
**Phase**: 13.1, 13.2, 13.3, 13.6 (Spec 1 of 2; Spec 2 will cover 13.4 PgBouncer + 13.5 Health Checks)
**Status**: Approved design — ready for implementation planning

---

## 1. Overview

Phase 13 is the **Production Hardening** phase. It does not add user-facing features — it adds **fault isolation** and **failure recovery** primitives that make the system survive when downstream dependencies misbehave. Spec 1 covers the four sub-phases that live entirely inside the NestJS app: Circuit Breaker (13.1), Retry+Jitter (13.2), Graceful Shutdown (13.3), and Rate Limiting (13.6). Spec 2 will cover the two infrastructure-layer sub-phases (PgBouncer, Health Checks).

The motivating problems Spec 1 solves:

- **Cascading failure**: a slow/dead payment provider holds threads → server queues fill → entire app degrades. Circuit Breaker fails fast and bounds the blast radius.
- **Transient noise**: RabbitMQ blip, ES bulk index 429, network packet loss — without Retry+Jitter these become permanent message loss.
- **Lost work on deploy**: a SIGTERM during checkout drops the in-flight request, or kills the outbox publisher mid-publish (duplicate delivery on restart). Graceful Shutdown drains in-flight units before exit.
- **Anonymous abuse**: `/search`, `/login`, `/checkout` are unprotected — a bot or attacker can overload ES, brute-force credentials, or game inventory. Rate Limiting bounds per-user/IP request rate.

## 2. Scope

### In scope (Spec 1)

| Sub-phase | Component | Output |
|---|---|---|
| 13.1 | `CircuitBreakerService` | Generalized opossum wrapper, per-name singleton breakers |
| 13.2 | `RetryService` | Exponential backoff with full jitter, configurable retry predicate |
| 13.2 | `ResilientCallService` | Composes CB(Retry(action)) — Pattern A for idempotent calls |
| 13.3 | `ShutdownService` + `DrainTracker` + `ReadinessState` | 3-phase orchestrated shutdown |
| 13.6 | `TokenBucketRedisStore` + `TokenBucketGuard` + `@TokenBucket()` | Custom rate limiting via Lua-atomic token bucket |

### Out of scope (deferred to Spec 2)

- PgBouncer setup (13.4)
- `/health`, `/health/live`, `/health/ready` HTTP endpoints (13.5) — Spec 1 only defines `ReadinessState` interface and initial state machinery
- Prometheus aggregation endpoint `/metrics` (Phase 15) — Spec 1 modules expose own scoped `Registry`s
- Alerting rules (Phase 15)

### Non-goals

- Rewriting `SearchCircuitBreaker` to introduce new behavior. Spec 1 only **delegates** it to the generalized `CircuitBreakerService` — fallback-to-Postgres logic in `SearchService` stays untouched.
- Adding @nestjs/throttler — Spec 1 implements its own token bucket because (a) per-route auth-tier quotas and (b) atomic Lua are not first-class in `@nestjs/throttler`.

## 3. Decisions locked during brainstorming

| ID | Decision | Source |
|---|---|---|
| D1 | 2 specs (Spec 1 = app-layer, Spec 2 = infra-layer) | Q-scope |
| D2 | CB+Retry call surface = Payment + RabbitMQ outbox + ES write sync | Q1 |
| D3 | Composition: Payment = CB only (Pattern C); RabbitMQ + ES write = CB-outside-Retry (Pattern A) | Q2 |
| D4 | Shutdown = Centralized 3-phase orchestrator + DrainTracker; budget 2s/20s/5s | Q3 |
| D5 | Rate limit = Token Bucket + Lua Redis store + Hybrid tracker `user.id ?? ip` | Q4 |
| D6 | Deployment cross-compat: PM2 + K8s; handle SIGTERM + SIGINT; generic probes | Q5 |
| D7 | Module layout: three top-level dirs `src/resilience/`, `src/lifecycle/`, `src/throttler/` | Q-architecture |
| D8 | Reuse existing infra: opossum, prom-client, ioredis, `app.config.ts` pattern. No new packages. | Discovery |
| D9 | No jest spec files. Verification = `tsc --noEmit` + smoke scripts + autocannon load. | Project rule |

## 4. Architecture

### Module layout

```
backend/src/resilience/
├── circuit-breaker.service.ts        Per-name breaker map, opossum-backed
├── retry.service.ts                  Exponential backoff + full jitter
├── resilient-call.service.ts         Composes CB(Retry(action))
├── error-classifier.ts               Decides retryable vs non-retryable
├── resilience.metrics.ts             Scoped Prometheus Registry
├── resilience.config.ts              registerAs('resilience', ...)
└── resilience.module.ts              Exports providers

backend/src/lifecycle/
├── shutdown.service.ts               3-phase orchestrator, SIGTERM/SIGINT
├── drain-tracker.service.ts          enter/exit/awaitDrain counter
├── readiness-state.service.ts        flag flipped by Phase 1
├── drain-tracker.middleware.ts       HTTP enter/exit auto-wiring
├── lifecycle.metrics.ts              Scoped Prometheus Registry
├── lifecycle.config.ts               registerAs('lifecycle', ...)
└── lifecycle.module.ts

backend/src/throttler/
├── token-bucket-redis.store.ts       Lua-atomic consume()
├── token-bucket.guard.ts             NestJS Guard reads metadata
├── token-bucket.decorator.ts         @TokenBucket() + @SkipTokenBucket()
├── token-bucket.lua                  Refill + consume script (single round-trip)
├── throttler.metrics.ts              Scoped Prometheus Registry
├── throttler.config.ts               registerAs('throttler', ...)
└── throttler.module.ts
```

Three modules live at `backend/src/` top level (sibling of existing `src/config/`, `src/observability/`) — not under `src/modules/`. Rationale: these are cross-cutting infrastructure used by feature modules, parallel to `config` and `observability`.

### Consumer wiring

```
PaymentService (Momo, VNPay)
    └─► CircuitBreakerService.fire('momo-charge', ...)         [Pattern C — CB only]

OutboxPublisher
    └─► ResilientCallService.execute('rabbitmq-publish', ...)  [Pattern A]

SearchSyncConsumer
    └─► ResilientCallService.execute('es-bulk-index', ...)     [Pattern A]

SearchController        @TokenBucket({ name: 'search', anon, auth })
SearchController        @TokenBucket({ name: 'suggest' })
SearchController        @TokenBucket({ name: 'popular' })
AuthController          @TokenBucket({ name: 'login' })
CheckoutController      @TokenBucket({ name: 'checkout' })
PaymentWebhookController @SkipTokenBucket()

main.ts (post-init)
    ShutdownService.registerPhase1(...) × 5
    ShutdownService.registerPhase2(...) × 4
    ShutdownService.registerPhase3(...) × 4
```

---

## 5. Resilience Module

### 5.1 `CircuitBreakerService`

```ts
type CbOptions = {
  timeout: number                  // ms, single-call timeout
  errorThresholdPercentage: number // default 50
  volumeThreshold: number          // default 5 — min calls in window before evaluating
  rollingCountTimeout: number      // default 10_000 — stats window
  resetTimeout: number             // default 30_000 — OPEN → HALF_OPEN delay
}

@Injectable()
class CircuitBreakerService {
  fire<T>(name: string, action: () => Promise<T>, opts?: Partial<CbOptions>): Promise<T>
  isOpen(name: string): boolean
  getState(name: string): 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'UNINITIALIZED'
}
```

Implementation: `Map<string, CircuitBreaker>` keyed by `name`. First `fire()` creates the breaker with merged defaults+opts; subsequent calls reuse the instance so opossum's rolling stats accumulate properly.

Per-name default config from `resilience.config.ts`:

| Name | timeout | errorThr% | volTh | resetMs |
|---|---|---|---|---|
| `momo-charge`, `vnpay-charge` | 5000 | 50 | 5 | 30_000 |
| `rabbitmq-publish` | 2000 | 30 | 10 | 15_000 |
| `es-bulk-index` | 3000 | 50 | 5 | 30_000 |
| `es-search` | 1500 | 50 | 5 | 30_000 |

ENV override pattern: `RESILIENCE_<NAME_UPPER>_TIMEOUT_MS`, `RESILIENCE_<NAME_UPPER>_ERROR_THR_PCT`, etc.

State transition hooks emit metrics + logs (§8).

### 5.2 `RetryService`

```ts
type RetryOptions = {
  maxAttempts: number              // default 3
  baseDelayMs: number              // default 200
  maxDelayMs: number               // default 5000
  jitterStrategy: 'full' | 'equal' // default 'full'
  retryOn?: (err: unknown) => boolean  // default = isRetryable from error-classifier
}

@Injectable()
class RetryService {
  execute<T>(action: () => Promise<T>, opts: Partial<RetryOptions>): Promise<T>
}
```

Delay algorithm:

```
attempt N → delay = random(0, min(maxDelayMs, baseDelayMs * 2^(N-1)))   // 'full' jitter
attempt N → delay = baseDelayMs * 2^(N-1) / 2 + random(0, half)         // 'equal' jitter
```

Default `full` per AWS Architecture Blog "Exponential Backoff And Jitter" — best at avoiding thundering herd when many clients retry simultaneously.

### 5.3 `error-classifier.ts`

```ts
export function isRetryable(err: unknown): boolean {
  if (err instanceof CircuitBreakerOpenError) return false  // never retry CB-OPEN
  if (isClientError(err)) return false                       // 4xx never retryable
  if (isNetworkError(err)) return true                       // ECONNRESET, ETIMEDOUT, ENOTFOUND
  if (isServerError(err)) return true                        // 5xx
  if (isTimeoutError(err)) return true                       // RequestTimeoutError
  if (isESClusterBlock(err)) return true                     // cluster_block_exception
  return false
}
```

Consumers can override via `retryOn` callback. Centralizing the default keeps decisions auditable.

### 5.4 `ResilientCallService`

```ts
type ResilientOptions = {
  cb?: Partial<CbOptions>
  retry: Partial<RetryOptions>
}

@Injectable()
class ResilientCallService {
  execute<T>(name: string, action: () => Promise<T>, opts: ResilientOptions): Promise<T> {
    return this.cb.fire(name, () => this.retry.execute(action, opts.retry), opts.cb)
  }
}
```

Composition order: CB outside Retry. Every user-level call = 1 CB sample, and CB-OPEN errors short-circuit without burning retries (locked from Q2).

### 5.5 Migration of Phase 11 `SearchCircuitBreaker`

`SearchCircuitBreaker` becomes a thin delegate:

```ts
@Injectable()
export class SearchCircuitBreaker {
  constructor(private readonly cb: CircuitBreakerService) {}

  wrap<TArgs extends unknown[], TResult>(
    action: (...args: TArgs) => Promise<TResult>,
  ): (...args: TArgs) => Promise<TResult> {
    return (...args: TArgs) => this.cb.fire('es-search', () => action(...args))
  }

  isOpen(): boolean {
    return this.cb.isOpen('es-search')
  }
}
```

Fallback-to-Postgres logic in `SearchService` is unchanged — it still calls `isOpen()` and switches backend.

### 5.6 `ResilienceModule`

Global module (so any feature module can inject without re-import):

```ts
@Global()
@Module({
  imports: [ConfigModule.forFeature(resilienceConfig)],
  providers: [CircuitBreakerService, RetryService, ResilientCallService, ResilienceMetrics],
  exports: [CircuitBreakerService, RetryService, ResilientCallService, ResilienceMetrics],
})
export class ResilienceModule {}
```

---

## 6. Lifecycle Module

### 6.1 Phase budget

| Phase | Budget | Purpose |
|---|---|---|
| 1 — Stop accepting | 2 s | Readiness 503, HTTP keep-alive close, MQ basic.cancel, outbox loop clear, BullMQ pause |
| 2 — Drain in-flight | 20 s | Wait DrainTracker scopes: `http`, `mq-handler`, `outbox-publish`, `bullmq-job` |
| 3 — Close resources | 5 s | Prisma, ioredis, amqplib, OTel tracer |

Total worst-case = 27 s. K8s default `terminationGracePeriodSeconds=30s` → SIGKILL never reached. PM2 default unlimited → no concern.

### 6.2 `ShutdownService`

```ts
type ShutdownHook = () => Promise<void> | void

@Injectable()
class ShutdownService {
  registerPhase1(name: string, hook: ShutdownHook, timeoutMs?: number): void
  registerPhase2(name: string, hook: ShutdownHook, timeoutMs?: number): void
  registerPhase3(name: string, hook: ShutdownHook, timeoutMs?: number): void

  // Bootstrapped from main.ts after app.init()
  run(signal: 'SIGTERM' | 'SIGINT' | 'manual'): Promise<void>
}
```

Each hook runs with per-hook timeout via `Promise.race(hook(), timer)`. Hook throw or timeout → log + continue (does not block phase). Phases run sequentially.

Idempotent: `run()` sets `inProgress=true`; duplicate signal during shutdown logs and returns. Forced `process.exit(0)` after all phases regardless of outcome — never trust the event loop to drain to natural empty.

### 6.3 `DrainTracker`

```ts
@Injectable()
class DrainTracker {
  enter(scope: string): void
  exit(scope: string): void
  pending(scope: string): number
  awaitDrain(scope: string, timeoutMs: number): Promise<'drained' | 'timeout'>
}
```

Internal: `Map<scope, number>`. `awaitDrain` polls `pending(scope)===0` with `setImmediate` micro-yield + hard timer. Yields immediately if already zero (no setTimeout(0) tax).

### 6.4 `ReadinessState`

```ts
@Injectable()
class ReadinessState {
  private _ready = true
  isReady(): boolean { return this._ready }
  markReady(): void { this._ready = true }
  markNotReady(): void { this._ready = false }
}
```

Phase 1 calls `markNotReady()`. Spec 2 wires this into `/health/ready` controller.

### 6.5 HTTP DrainTracker middleware

```ts
@Injectable()
class DrainTrackerMiddleware implements NestMiddleware {
  constructor(private readonly tracker: DrainTracker) {}
  use(req: Request, res: Response, next: NextFunction) {
    this.tracker.enter('http')
    let released = false
    const release = () => { if (!released) { released = true; this.tracker.exit('http') } }
    res.on('finish', release)
    res.on('close', release)
    next()
  }
}
```

Wired globally in `AppModule.configure()`. Both `finish` and `close` are handled to cover client-disconnect cases without double-exit.

### 6.6 MQ consumer wrapper

`backend/src/modules/messaging/consumers/base-consumer.ts` already exists — wrap its message handler call to call `enter('mq-handler')`/`exit('mq-handler')`. Apply once in `BaseConsumer` to instrument every concrete consumer (notification-dispatch, search-sync, review-aggregation) without per-consumer changes.

### 6.7 Outbox + BullMQ wrappers

- `OutboxPublisher.publishOne()` → wrap with `enter('outbox-publish')`/`exit`.
- `OutboxPublisher.stopLoop()` → new method clearing `setInterval`/`setTimeout` for Phase 1.
- BullMQ workers → wrap processor function. `JobsManager.pauseAll()` calls `queue.pause(true /* doNotWaitActive */)` for Phase 1.

### 6.8 `main.ts` registration

```ts
async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  // ... existing setup ...
  await app.init()

  const shutdown = app.get(ShutdownService)
  const drain = app.get(DrainTracker)
  const readiness = app.get(ReadinessState)
  const messaging = app.get(MessagingService)
  const outbox = app.get(OutboxPublisherService)
  const jobs = app.get(JobsManager)
  const prisma = app.get(PrismaService)
  const redis = app.get(RedisManagerService)
  const tracer = app.get(TracerService)

  shutdown.registerPhase1('readiness-flip',       () => readiness.markNotReady())
  shutdown.registerPhase1('http-stop-accepting',  () => new Promise<void>(r => app.getHttpServer().close(() => r())))
  shutdown.registerPhase1('rabbitmq-cancel',      () => messaging.cancelConsumers())
  shutdown.registerPhase1('outbox-stop-loop',     () => outbox.stopLoop())
  shutdown.registerPhase1('bullmq-pause',         () => jobs.pauseAll())

  shutdown.registerPhase2('drain-http',           () => drain.awaitDrain('http', 20_000))
  shutdown.registerPhase2('drain-mq',             () => drain.awaitDrain('mq-handler', 20_000))
  shutdown.registerPhase2('drain-outbox',         () => drain.awaitDrain('outbox-publish', 20_000))
  shutdown.registerPhase2('drain-bullmq',         () => drain.awaitDrain('bullmq-job', 20_000))

  shutdown.registerPhase3('prisma-close',         () => prisma.$disconnect())
  shutdown.registerPhase3('redis-close',          () => redis.quitAll())
  shutdown.registerPhase3('rabbitmq-close',       () => messaging.close())
  shutdown.registerPhase3('otel-flush',           () => tracer.shutdown())

  process.on('SIGTERM', () => void shutdown.run('SIGTERM'))
  process.on('SIGINT',  () => void shutdown.run('SIGINT'))

  await app.listen(port)
}
```

`app.enableShutdownHooks()` (current line 78) is removed — `ShutdownService` replaces it entirely. Existing `OnApplicationShutdown` implementations (if any) are migrated to explicit phase registration; none currently exist (verified by grep on 2026-05-24).

---

## 7. Throttler Module

### 7.1 Token bucket Lua script

```lua
-- KEYS[1]  bucket key
-- ARGV[1]  capacity
-- ARGV[2]  refillPerSec
-- ARGV[3]  cost (default 1)
-- ARGV[4]  now (ms, server-supplied to avoid Redis TIME round-trip in cluster mode)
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

Loaded once via `SCRIPT LOAD` at module init; subsequent calls use `EVALSHA` with `EVAL` fallback on `NOSCRIPT`. Single round-trip per request.

### 7.2 `TokenBucketRedisStore`

```ts
type ConsumeResult = { allowed: boolean; remaining: number; resetMs: number }

@Injectable()
class TokenBucketRedisStore {
  consume(key: string, capacity: number, refillPerSec: number, cost?: number): Promise<ConsumeResult>
}
```

Implementation handles `NOSCRIPT` fallback transparently. On Redis connection error → throws `RedisUnavailableError` (caught by guard's fail-open path).

### 7.3 `@TokenBucket()` decorator

```ts
type TokenBucketOptions = {
  name: string             // identifier, used in metrics and key
  rate?: number            // tokens/sec; required if anon/auth not given
  capacity?: number
  anon?: { rate: number; capacity: number }   // anonymous user quota
  auth?: { rate: number; capacity: number }   // authenticated user quota
  cost?: number            // default 1 — for expensive endpoints
}

function TokenBucket(opts: TokenBucketOptions): MethodDecorator
function SkipTokenBucket(): MethodDecorator
```

`@TokenBucket()` stores opts via `SetMetadata`; guard reads at request time. `@SkipTokenBucket()` sets a skip flag.

### 7.4 `TokenBucketGuard`

```ts
@Injectable()
class TokenBucketGuard implements CanActivate {
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const handler = ctx.getHandler()
    if (this.reflector.get(SKIP_KEY, handler)) return true

    const opts = this.reflector.get<TokenBucketOptions>(TB_KEY, handler)
    if (!opts) return true   // not annotated → no throttle

    const req = ctx.switchToHttp().getRequest<Request>()
    const subject = req.user?.id ?? req.ip
    const key = `tb:${opts.name}:${subject}`
    const cfg = this.pickTier(opts, req.user)

    try {
      const result = await this.store.consume(key, cfg.capacity, cfg.rate, opts.cost ?? 1)
      this.attachHeaders(ctx, opts.name, cfg.capacity, result)
      if (!result.allowed) {
        this.metrics.deny(opts.name)
        throw new ThrottlerException(opts.name, result.resetMs)
      }
      this.metrics.allow(opts.name)
      return true
    } catch (err) {
      if (err instanceof RedisUnavailableError && this.config.failOpen) {
        this.metrics.redisFailure(opts.name)
        this.logger.warn({ event: 'throttler_fail_open', name: opts.name })
        return true
      }
      throw err
    }
  }
}
```

Registered globally via `APP_GUARD` so every route is opt-in via decorator. No annotation → no overhead (early return on metadata absence).

### 7.5 Per-route configuration

| Endpoint | name | anon rate/cap | auth rate/cap | Cost |
|---|---|---|---|---|
| `GET /search` | `search` | 1.0 / 60 (60/min) | 2.0 / 120 | 1 |
| `GET /search/suggest` | `suggest` | 5.0 / 300 (300/min) | 5.0 / 300 | 1 |
| `GET /search/popular` | `popular` | 0.5 / 30 (30/min) | 0.5 / 30 | 1 |
| `POST /auth/login` | `login` | 0.083 / 5 (5/min) | — | 1 |
| `POST /checkout` | `checkout` | 0.166 / 10 (10/min) | 0.166 / 10 | 1 |
| `POST /payment/webhook` | — (skip) | — | — | — |
| `GET /health*` | — (skip via guard early-exit on path prefix) | — | — | — |
| `GET /metrics` | — (skip) | — | — | — |

Defaults declared in `throttler.config.ts`; per-route ENV override possible (e.g., `THROTTLER_SEARCH_ANON_CAP=120`).

### 7.6 Response headers

On both allow and deny:
```
X-RateLimit-Limit: <capacity>
X-RateLimit-Remaining: <remaining>
X-RateLimit-Reset: <unix-seconds-when-full>
```

On deny additionally:
```
Retry-After: <ceil(resetMs/1000)>
HTTP 429 Too Many Requests
{
  "statusCode": 429,
  "message": "Rate limit exceeded for '<name>'. Retry after Ns.",
  "error": "Too Many Requests"
}
```

Header pattern follows GitHub / Stripe convention. `Retry-After` is the standard HTTP header for throttle responses.

### 7.7 Trust-proxy verification

`app.set('trust proxy', true)` must be set in `main.ts` (verify Phase 1 bootstrap). Without it, `req.ip` returns the nginx IP instead of the real client → entire anon population shares one bucket. Spec includes a smoke check.

### 7.8 Fail-open semantics

When Redis is unreachable, guard returns `true` (allow) and emits `throttler_redis_failures_total`. Rationale: protecting against a Redis outage by 429'ing every request would extend the outage to a P0 incident; allowing requests through degrades the rate limit but keeps the app serving. Flag `THROTTLER_FAIL_OPEN=false` exists for explicit fail-closed.

---

## 8. Observability

Each module exports a scoped `prom-client` `Registry` (pattern from `SearchMetrics`, Phase 11):

### 8.1 `ResilienceMetrics`

| Metric | Type | Labels |
|---|---|---|
| `cb_state_transitions_total` | Counter | `name`, `from`, `to` |
| `cb_calls_total` | Counter | `name`, `outcome={success,fail,short-circuit,timeout}` |
| `cb_state` | Gauge | `name` (0=CLOSED, 1=HALF_OPEN, 2=OPEN) |
| `retry_attempts_total` | Counter | `name`, `attempt` |
| `retry_exhausted_total` | Counter | `name` |
| `retry_succeeded_after_attempts` | Histogram | `name` (buckets: 1, 2, 3, 4, 5) |

Structured log on state change: `event=cb_state, name=momo-charge, from=CLOSED, to=OPEN, reason=errorThreshold`.

### 8.2 `LifecycleMetrics`

| Metric | Type | Labels |
|---|---|---|
| `shutdown_phase_duration_seconds` | Histogram | `phase={1,2,3}` |
| `shutdown_hook_duration_seconds` | Histogram | `phase`, `name`, `outcome={ok,timeout,error}` |
| `shutdown_drain_pending` | Gauge | `scope` |
| `shutdown_total` | Counter | `signal`, `outcome={completed,timeout-hard-exit}` |

Structured log per hook: `event=shutdown_hook, phase=2, name=drain-mq, duration_ms=12340, outcome=drained`.

### 8.3 `ThrottlerMetrics`

| Metric | Type | Labels |
|---|---|---|
| `throttler_decisions_total` | Counter | `name`, `outcome={allow,deny}` |
| `throttler_redis_failures_total` | Counter | `name` |
| `throttler_redis_latency_seconds` | Histogram | `name` |

Structured log on deny: `event=throttler_deny, name=search, key=user:42, remaining=0, reset_ms=12000`.

### 8.4 Aggregation deferred

Spec 1 does not expose `/metrics`. Phase 15 will provide `MetricsController` that collects registries from `ResilienceMetrics`, `LifecycleMetrics`, `ThrottlerMetrics`, and existing `SearchMetrics` into one endpoint.

---

## 9. Configuration

### 9.1 Files

```
backend/src/resilience/resilience.config.ts
backend/src/lifecycle/lifecycle.config.ts
backend/src/throttler/throttler.config.ts
```

Each uses `registerAs('<namespace>', factory)` and is imported via `ConfigModule.forFeature()` in the module that owns it.

### 9.2 ENV vars added

```
# Resilience — per-target CB
RESILIENCE_MOMO_CHARGE_TIMEOUT_MS=5000
RESILIENCE_MOMO_CHARGE_ERROR_THR_PCT=50
RESILIENCE_VNPAY_CHARGE_TIMEOUT_MS=5000
RESILIENCE_RABBITMQ_PUBLISH_TIMEOUT_MS=2000
RESILIENCE_RABBITMQ_PUBLISH_ERROR_THR_PCT=30
RESILIENCE_ES_BULK_INDEX_TIMEOUT_MS=3000

# Lifecycle
SHUTDOWN_PHASE1_MS=2000
SHUTDOWN_PHASE2_MS=20000
SHUTDOWN_PHASE3_MS=5000

# Throttler
THROTTLER_FAIL_OPEN=true
THROTTLER_SEARCH_ANON_CAP=60
THROTTLER_SEARCH_ANON_RATE=1.0
THROTTLER_SEARCH_AUTH_CAP=120
THROTTLER_SEARCH_AUTH_RATE=2.0
THROTTLER_SUGGEST_CAP=300
THROTTLER_SUGGEST_RATE=5.0
THROTTLER_POPULAR_CAP=30
THROTTLER_POPULAR_RATE=0.5
THROTTLER_LOGIN_CAP=5
THROTTLER_LOGIN_RATE=0.083
THROTTLER_CHECKOUT_CAP=10
THROTTLER_CHECKOUT_RATE=0.166
```

`env.validation.ts` JOI schema appended with the above. All have defaults, so `.env` need not set them in dev.

---

## 10. Testing strategy

No jest spec files (project rule). Verification via `tsc --noEmit` for type safety + smoke scripts for behavioral validation.

### 10.1 Smoke script tree

```
scripts/smoke/phase-13/
├── cb-trips-after-failures.ts      Mock action fails 6 times → CB OPEN log + metric
├── retry-succeeds-after-blip.ts    Mock action fails 2× then succeeds → 3 attempts logged
├── resilient-call-rabbitmq.ts      Use real OutboxPublisher with broken RabbitMQ → see retry+CB
├── shutdown-clean-exit.ts          Start app, fire request, kill -SIGTERM → exit code 0 in <27s
├── shutdown-drain-mid-flight.ts    Start request that sleeps 5s, kill -SIGTERM → request finishes before exit
├── token-bucket-burst.ts           60 concurrent reqs to /search → 60 allowed; 70 → 60 + 10×429
├── token-bucket-lua-atomic.ts      5 parallel processes × 20 reqs/each → total allowed == capacity
├── trust-proxy-ip.ts               Curl with X-Forwarded-For → req.ip = forwarded value
└── search-cb-migration.ts          Verify SearchCircuitBreaker still trips correctly post-migration
```

Each script: `tsx scripts/smoke/phase-13/<name>.ts`. Exit 0 = pass, non-zero = fail. Output goes to stdout + structured log assertions.

### 10.2 Load test (manual)

`autocannon -c 70 -d 60 http://localhost:3000/search?q=test` — expect approximately 60 OK + the rest 429, with `X-RateLimit-Remaining` decreasing then hitting 0.

`autocannon -c 100 -d 30 http://localhost:3000/payment/...` against a mock payment endpoint that fails 100% — expect CB to trip after `volumeThreshold=5` and subsequent requests fast-fail (sub-millisecond latency in p99).

### 10.3 Manual verification matrix

| Component | Pass condition |
|---|---|
| `CircuitBreakerService` | After 6 failures (5 needed + 1), state log shows `CLOSED→OPEN`; next call returns `CircuitBreakerOpenError` in <2ms |
| `RetryService` | 3 attempts with delays ~200ms, ~400ms, ~800ms (±jitter) |
| `ResilientCallService` | RabbitMQ broken → retry 3× then CB sample increments by 1 (not 3) |
| `ShutdownService` | `kill -SIGTERM <pid>` → phase 1 log → phase 2 drain log → phase 3 close log → exit 0 |
| `DrainTracker` | Request mid-flight + SIGTERM → request completes before exit |
| `TokenBucketGuard` | 70 reqs/min → 60 allow + 10 deny; auth user gets 120 quota |
| Lua atomic | 5 concurrent processes × 20 reqs → total allowed exactly == capacity (no overshoot) |
| Trust proxy | `curl -H 'X-Forwarded-For: 1.2.3.4'` → log shows `req.ip=1.2.3.4` |
| Search migration | Search still trips to Postgres fallback when ES is down |

---

## 11. Rollout order

Eleven commit-sized steps. Each step is verifiable in isolation:

1. **Create `ResilienceModule`** with `CircuitBreakerService`, `RetryService`, `ResilientCallService`, `ErrorClassifier`, `ResilienceMetrics`, `resilience.config.ts`. Register in `AppModule`. No consumer wired yet.
2. **Migrate `SearchCircuitBreaker`** to delegate to `CircuitBreakerService.fire('es-search', ...)`. Run `search-cb-migration.ts` smoke.
3. **Wire `ResilientCallService` into `OutboxPublisher`** (`rabbitmq-publish`). Verify outbox lag metric unchanged.
4. **Wire `ResilientCallService` into `SearchSyncConsumer`** (`es-bulk-index`).
5. **Wire `CircuitBreakerService` into `MomoProvider` and `VNPayProvider`** (Pattern C — CB only, no retry).
6. **Create `LifecycleModule`** with `ShutdownService`, `DrainTracker`, `ReadinessState`, `DrainTrackerMiddleware`, `LifecycleMetrics`, `lifecycle.config.ts`.
7. **Apply `DrainTrackerMiddleware` globally** in `AppModule.configure()`. Add `enter`/`exit` wrappers to `BaseConsumer`, `OutboxPublisher.publishOne`, and BullMQ processors.
8. **Wire `ShutdownService` registration in `main.ts`**. Remove `app.enableShutdownHooks()`. Run `shutdown-clean-exit.ts` and `shutdown-drain-mid-flight.ts` smoke.
9. **Create `ThrottlerModule`** with `TokenBucketRedisStore`, Lua script loader, `TokenBucketGuard`, `@TokenBucket()`/`@SkipTokenBucket()` decorators, `ThrottlerMetrics`, `throttler.config.ts`. Register `APP_GUARD`.
10. **Apply `@TokenBucket()` decorators** to `SearchController` (replace Phase 11 TODO comments), `AuthController.login`, `CheckoutController.create`. Add `@SkipTokenBucket()` to `PaymentWebhookController`.
11. **Full integration smoke**: run all `scripts/smoke/phase-13/*.ts` + autocannon load tests + 5-process Lua atomic test.

Steps 1–5 = resilience track. Steps 6–8 = lifecycle. Steps 9–10 = throttler. Step 11 = phase gate before marking Phase 13 Spec 1 done.

---

## 12. Coupling with Spec 2 (deferred)

| Interface | Spec 1 provides | Spec 2 consumes |
|---|---|---|
| `ReadinessState` | Service + initial state | `HealthController` injects, returns 503 when `!isReady()` |
| `DrainTracker` | Service used by lifecycle Phase 2 | Not consumed — Spec 2 has no drain concept |
| `LifecycleMetrics` | Scoped registry | Spec 2 reads for `shutdown_total` panel |

Spec 1 ships fully independent of Spec 2. Spec 2 will add `/health/*` endpoints that bind to Spec 1's `ReadinessState` plus check DB/Redis/RabbitMQ liveness (orthogonal concern).

---

## 13. Risks & open questions

| Risk | Mitigation |
|---|---|
| `ResilientCallService` retries non-idempotent op by mistake | Centralized `error-classifier` + per-target retryOn override. Code review checklist: "is this call idempotent?" before wrapping. |
| HTTP middleware misses `enter`/`exit` for streaming / SSE responses | DrainTrackerMiddleware listens both `finish` and `close`; SSE will fire `close` on disconnect. Verified in smoke. |
| Lua script `EVALSHA` cache miss after Redis restart | Store + script loader handles `NOSCRIPT` and re-`SCRIPT LOAD` automatically. |
| Phase 2 drain timeout for slow consumers (e.g., ES bulk under heavy load) | Per-scope timeout 20s. Hard exit at 27s total budget. Slow draining logged + measured via histogram — Phase 15 alert if median Phase 2 > 15s. |
| Rate limit fail-open masks real abuse during Redis outage | Metric `throttler_redis_failures_total` should alert. ENV flag allows fail-closed for environments where availability matters less than security. |

---

## 14. Definition of done

Spec 1 is complete when:

- [ ] All 11 rollout steps committed
- [ ] All smoke scripts in `scripts/smoke/phase-13/` exit 0
- [ ] `tsc --noEmit` passes on backend
- [ ] Manual autocannon test confirms ~60 allow + ~10 deny at 70 req/min
- [ ] Manual SIGTERM test confirms exit code 0 within 27s with active traffic
- [ ] Manual payment failure test confirms CB trips and recovers
- [ ] Task-v2 checkboxes ticked for 13.1, 13.2, 13.3, 13.6
- [ ] `.agents/progress-log.md` entry appended
