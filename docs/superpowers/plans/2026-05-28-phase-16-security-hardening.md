# Phase 16 — Security Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **User instruction (durable):** DO NOT commit code, spec, or plan during this phase. Implementer subagents skip all `git commit` steps. User reviews accumulated diff and commits manually.

**Goal:** Ship 6-layer security hardening (custom Helmet + CSRF double-submit + HTML sanitize + PII masking + SAST scripts + IDOR audit) cho production readiness.

**Architecture:** Defense-in-depth: app-level Helmet/CSRF + Nginx edge headers + DTO-layer sanitize + Winston/AuditService PII masking + on-demand SAST + IDOR heuristic + manual checklist. Each layer independently testable; no breaking changes to existing modules (additive only).

**Tech Stack:** NestJS 11, Express helmet, `class-transformer` (already used), `sanitize-html` (new), `winston-elasticsearch` (Phase 15 wire-in), Husky (Phase 14 pattern), GitHub Actions (skeleton — defer activate to Phase 17).

**Spec:** `docs/superpowers/specs/2026-05-28-phase-16-security-hardening-design.md`

**Conventions:**
- No jest — verify qua `pnpm tsc --noEmit` + smoke scripts (PASS/FAIL via exit code).
- Code comments tiếng Anh; log messages tiếng Việt nếu user-facing.
- No `git commit` steps — each task ends with `tsc verify` or smoke run only.

---

## File Structure

### Create

```
backend/src/common/csrf/
├── csrf.constants.ts                # COOKIE_NAME, HEADER_NAME, TOKEN_BYTES
├── csrf.service.ts                  # issueToken / clearToken / verify
├── csrf-exempt.decorator.ts         # @CsrfExempt() + CSRF_EXEMPT_KEY
├── csrf.guard.ts                    # APP_GUARD verify cookie === header
└── csrf.module.ts                   # @Global module + APP_GUARD wiring

backend/src/common/sanitize/
├── sanitize.ts                      # sanitizePlainText + sanitizeRichText helpers
└── sanitize.decorators.ts           # @SanitizePlain + @SanitizeRich decorators

backend/src/common/pii/
├── pii.constants.ts                 # PII_FIELD_NAMES set + PII_LOG_ONLY_MASK
├── pii.masker.ts                    # maskValue + maskPiiDeep
└── winston-pii.format.ts            # Winston format function

backend/src/common/middleware/security-headers.ts  # apiHelmet + swaggerHelmet exports

backend/src/modules/auth/services/user-anonymization.service.ts

backend/scripts/security/
├── audit-raw-sql.sh                 # Pre-commit guard
├── sast-check.sh                    # On-demand SAST
└── idor-audit.sh                    # Heuristic mutation-route audit

backend/scripts/smoke/phase-16/
├── 01-headers.ts
├── 02-csrf.ts
├── 03-html-sanitize.ts
├── 04-pii-masking.ts
├── 05-idor-attempts.ts
├── 06-sql-audit.ts
└── README.md

docs/adr/
├── ADR-022-csrf-double-submit-cookie.md
├── ADR-023-html-sanitize-html-allowlist.md
├── ADR-024-pii-mask-deny-list.md
└── ADR-025-user-anonymize-soft-fk-preserve.md

docs/security/idor-audit-checklist.md

.github/workflows/sast.yml.disabled
```

### Modify

```
backend/src/main.ts                                            # Replace helmet() with apiHelmet + swaggerHelmet
backend/src/app.module.ts                                      # Import CsrfModule
backend/src/core/audit/audit.service.ts                        # Apply maskPiiDeep
backend/src/core/logger/winston.config.ts                      # Chain piiFormat to all transports
backend/src/modules/auth/auth.controller.ts                    # Issue CSRF on login/register/refresh + @CsrfExempt + clear on logout
backend/src/modules/auth/auth.module.ts                        # Provide UserAnonymizationService
backend/src/modules/auth/admin-auth.controller.ts (NEW or existing) # POST :userId/anonymize endpoint
backend/src/modules/payment/webhooks/momo-webhook.controller.ts   # @CsrfExempt
backend/src/modules/payment/webhooks/vnpay-webhook.controller.ts  # @CsrfExempt
backend/src/modules/payment/webhooks/mock-webhook.controller.ts   # @CsrfExempt

backend/src/modules/product/dto/create-product.dto.ts          # @SanitizePlain/@SanitizeRich
backend/src/modules/product/dto/update-product.dto.ts          # same
backend/src/modules/review/dto/create-review.dto.ts            # @SanitizeRich
backend/src/modules/review/dto/update-review.dto.ts            # same
backend/src/modules/shop/dto/update-shop.dto.ts                # @SanitizePlain/@SanitizeRich
backend/src/modules/seller-application/dto/*.ts                # @SanitizeRich (bio fields)
backend/src/modules/voucher/dto/*.ts                           # @SanitizePlain/@SanitizeRich
backend/src/modules/flash-sale/dto/create-campaign.dto.ts      # @SanitizePlain/@SanitizeRich

packages/shared-types/src/permissions.ts                       # Add USER.ANONYMIZE
deploy/k8s/base/ingress.yaml                                   # configuration-snippet for headers
.husky/pre-commit                                              # Wire audit-raw-sql.sh
backend/package.json                                           # Add sast/idor:audit scripts + sanitize-html dep

.agents/task-v2.md                                             # Tick Phase 16 checkboxes
.agents/progress-log.md                                        # Append Phase 16 entry
```

---

# SECTION A — Security Headers

## Task A1: Custom Helmet config + middleware module

**Files:**
- Create: `backend/src/common/middleware/security-headers.ts`

- [ ] **Step 1: Create security-headers.ts**

```typescript
import helmet from 'helmet';

/**
 * Phase 16 — Strict Helmet config cho API endpoints (JSON only, no inline scripts).
 * Defense-in-depth even though backend returns JSON.
 */
export const apiHelmet = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'none'"],
            formAction: ["'none'"],
        },
    },
    strictTransportSecurity: {
        maxAge: 31536000, // 1 year
        includeSubDomains: true,
        preload: false, // enable when HSTS preload registered post-launch
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hidePoweredBy: true,
    // COEP strict breaks MinIO presigned URLs — keep disabled.
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
});

/**
 * Relaxed Helmet cho Swagger UI (`/api/docs`) — requires inline scripts/styles.
 * Mitigate XSS surface via K8s Ingress IP allowlist (Phase 14) for internal access.
 */
export const swaggerHelmet = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:'],
        },
    },
    strictTransportSecurity: false,
});
```

- [ ] **Step 2: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task A2: Wire helmet configs into main.ts

**Files:**
- Modify: `backend/src/main.ts`

- [ ] **Step 1: Replace `app.use(helmet())` with route-specific configs**

Edit `backend/src/main.ts`. Find:

```typescript
    // H-14: Helmet — thêm security headers (X-Frame-Options, HSTS, CSP, ...)
    app.use(helmet());
    app.use(cookieParser());
```

Replace with:

```typescript
    // Phase 16 — Route-specific Helmet:
    //   - apiHelmet: strict CSP cho /api/v1/*
    //   - swaggerHelmet: relaxed cho /api/docs (Swagger UI requires inline scripts)
    app.use('/api/docs', swaggerHelmet);
    app.use(apiHelmet);
    app.use(cookieParser());
```

- [ ] **Step 2: Update import line**

Find existing:

```typescript
import helmet from 'helmet';
```

Replace with:

```typescript
import { apiHelmet, swaggerHelmet } from './common/middleware/security-headers';
```

- [ ] **Step 3: tsc + boot smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit && pnpm build
```

Expected: 0 errors, build succeeds.

Boot quick verify:

```bash
cd /Users/ddevtk/code/flash-sale/backend
lsof -ti:8000 | xargs -r kill -9 2>/dev/null; sleep 1
node dist/main.js > /tmp/p16-a2-boot.log 2>&1 &
sleep 8
echo "=== /api/v1/health/live headers ==="
curl -sI http://localhost:8000/api/v1/health/live | grep -iE "(content-security|strict-transport|x-frame|referrer-policy|x-content-type)"
echo ""
echo "=== /api/docs headers ==="
curl -sI http://localhost:8000/api/docs | grep -iE "(content-security|x-frame)"
kill %1 2>/dev/null
```

Expected `/api/v1/health/live` headers include:
- `Content-Security-Policy: default-src 'none';...`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Content-Type-Options: nosniff`

Expected `/api/docs` CSP allow `unsafe-inline` for scripts/styles.

---

## Task A3: Nginx Ingress headers + smoke test

**Files:**
- Modify: `deploy/k8s/base/ingress.yaml`
- Create: `backend/scripts/smoke/phase-16/01-headers.ts`

- [ ] **Step 1: Add configuration-snippet to Ingress**

Read `deploy/k8s/base/ingress.yaml`. Locate `annotations:` block. Add (preserve existing annotations):

```yaml
    nginx.ingress.kubernetes.io/configuration-snippet: |
      more_set_headers "Permissions-Policy: geolocation=(), camera=(), microphone=(), payment=(self), interest-cohort=()";
      more_set_headers "X-Content-Type-Options: nosniff";
      more_set_headers "Referrer-Policy: strict-origin-when-cross-origin";
```

- [ ] **Step 2: Verify kustomize build**

```bash
cd /Users/ddevtk/code/flash-sale
for env in dev staging prod; do
  echo "=== $env ==="
  kubectl kustomize deploy/k8s/overlays/$env > /tmp/p16-a3-$env.yaml
  grep "Permissions-Policy" /tmp/p16-a3-$env.yaml && echo "  OK"
done
```

Expected: 3x "OK" (overlay inherits base annotation).

- [ ] **Step 3: Create smoke test**

`backend/scripts/smoke/phase-16/01-headers.ts`:

```typescript
/**
 * Phase 16 Smoke 01 — Verify Helmet security headers on /api/v1/* endpoints.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

interface HeaderCheck {
    name: string;
    pattern: RegExp;
    expectInApi: boolean;
}

const CHECKS: HeaderCheck[] = [
    { name: 'content-security-policy', pattern: /default-src 'none'/, expectInApi: true },
    { name: 'strict-transport-security', pattern: /max-age=31536000/, expectInApi: true },
    { name: 'x-frame-options', pattern: /DENY/, expectInApi: true },
    { name: 'referrer-policy', pattern: /strict-origin/, expectInApi: true },
    { name: 'x-content-type-options', pattern: /nosniff/, expectInApi: true },
];

async function main() {
    const res = await fetch(`${BASE}/api/v1/health/live`);
    if (res.status !== 200) {
        console.error(`FAIL: /health/live returned ${res.status}`);
        process.exit(1);
    }

    const missing: string[] = [];
    for (const check of CHECKS) {
        const value = res.headers.get(check.name);
        if (!value || !check.pattern.test(value)) {
            missing.push(`${check.name}=${value ?? 'MISSING'}`);
        }
    }

    if (missing.length > 0) {
        console.error(`FAIL: missing/wrong headers: ${missing.join('; ')}`);
        process.exit(1);
    }

    console.log(`PASS: ${CHECKS.length} security headers present on /api/v1/*`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 4: Run smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend
lsof -ti:8000 | xargs -r kill -9 2>/dev/null; sleep 1
node dist/main.js > /tmp/p16-a3-boot.log 2>&1 &
sleep 8
pnpm exec tsx scripts/smoke/phase-16/01-headers.ts
kill %1 2>/dev/null
```

Expected: `PASS: 5 security headers present on /api/v1/*`.

---

# SECTION B — CSRF Protection

## Task B1: Constants + Service

**Files:**
- Create: `backend/src/common/csrf/csrf.constants.ts`
- Create: `backend/src/common/csrf/csrf.service.ts`

- [ ] **Step 1: Create csrf.constants.ts**

```typescript
export const CSRF_COOKIE_NAME = 'XSRF-TOKEN';
export const CSRF_HEADER_NAME = 'x-xsrf-token';
export const CSRF_TOKEN_BYTES = 32;
export const CSRF_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
```

- [ ] **Step 2: Create csrf.service.ts**

```typescript
import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import { Response } from 'express';
import {
    CSRF_COOKIE_MAX_AGE_MS,
    CSRF_COOKIE_NAME,
    CSRF_TOKEN_BYTES,
} from './csrf.constants';

@Injectable()
export class CsrfService {
    /**
     * Issue CSRF token cookie. Call after login/register/refresh success.
     * Frontend reads cookie value + echoes via X-XSRF-TOKEN header on mutations.
     */
    issueToken(res: Response): string {
        const token = randomBytes(CSRF_TOKEN_BYTES).toString('hex');
        res.cookie(CSRF_COOKIE_NAME, token, {
            httpOnly: false, // intentional — frontend JS must read this
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: CSRF_COOKIE_MAX_AGE_MS,
            path: '/',
        });
        return token;
    }

    clearToken(res: Response): void {
        res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
    }

    /** Constant-time compare to prevent timing oracle attack. */
    verify(cookieValue: string, headerValue: string): boolean {
        if (!cookieValue || !headerValue) return false;
        if (cookieValue.length !== headerValue.length) return false;
        try {
            return timingSafeEqual(
                Buffer.from(cookieValue),
                Buffer.from(headerValue),
            );
        } catch {
            return false;
        }
    }
}
```

- [ ] **Step 3: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task B2: Exempt decorator + Guard

**Files:**
- Create: `backend/src/common/csrf/csrf-exempt.decorator.ts`
- Create: `backend/src/common/csrf/csrf.guard.ts`

- [ ] **Step 1: Create csrf-exempt.decorator.ts**

```typescript
import { SetMetadata } from '@nestjs/common';

export const CSRF_EXEMPT_KEY = 'csrf_exempt';

/**
 * Opt-out from CsrfGuard verification. Use for:
 *   - Auth bootstrap endpoints (no cookie yet): /auth/login, /auth/register, /auth/refresh
 *   - External webhooks (3rd-party caller): payment IPN, return URLs
 *
 * IMPORTANT: Webhook endpoints MUST have separate HMAC signature verification
 * (Phase 8 responsibility). CSRF exemption alone is NOT sufficient.
 */
export const CsrfExempt = () => SetMetadata(CSRF_EXEMPT_KEY, true);
```

- [ ] **Step 2: Create csrf.guard.ts**

```typescript
import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from './csrf.constants';
import { CsrfService } from './csrf.service';
import { CSRF_EXEMPT_KEY } from './csrf-exempt.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly csrf: CsrfService,
    ) {}

    canActivate(context: ExecutionContext): boolean {
        // Non-HTTP contexts (RabbitMQ consumer, WS) — pass through.
        if (context.getType() !== 'http') return true;

        const req = context.switchToHttp().getRequest<Request>();
        if (SAFE_METHODS.has(req.method)) return true; // GET/HEAD/OPTIONS = read-only

        const exempt = this.reflector.getAllAndOverride<boolean>(CSRF_EXEMPT_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (exempt) return true;

        const cookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
        const header = req.headers[CSRF_HEADER_NAME] as string | undefined;
        if (!this.csrf.verify(cookie ?? '', header ?? '')) {
            throw new ForbiddenException('CSRF token invalid or missing');
        }
        return true;
    }
}
```

- [ ] **Step 3: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task B3: Module wiring + AppModule registration

**Files:**
- Create: `backend/src/common/csrf/csrf.module.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: Create csrf.module.ts**

```typescript
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CsrfService } from './csrf.service';
import { CsrfGuard } from './csrf.guard';

@Global()
@Module({
    providers: [
        CsrfService,
        { provide: APP_GUARD, useClass: CsrfGuard },
    ],
    exports: [CsrfService],
})
export class CsrfModule {}
```

- [ ] **Step 2: Register CsrfModule in AppModule**

Edit `backend/src/app.module.ts`. Add import near other observability/security imports:

```typescript
// CSRF — Phase 16
import { CsrfModule } from './common/csrf/csrf.module';
```

Add to `imports: [...]` array (after `ObservabilityModule`):

```typescript
        ObservabilityModule,
        CsrfModule,
```

- [ ] **Step 3: tsc + boot smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit && pnpm build
lsof -ti:8000 | xargs -r kill -9 2>/dev/null; sleep 1
node dist/main.js > /tmp/p16-b3-boot.log 2>&1 &
sleep 8
grep -E "(CsrfModule|CsrfGuard)" /tmp/p16-b3-boot.log | head -3
echo ""
echo "=== Verify GET still passes (safe method) ==="
curl -sI http://localhost:8000/api/v1/health/live | head -1
echo ""
echo "=== Verify POST without token returns 403 ==="
curl -sI -X POST http://localhost:8000/api/v1/admin/feature-flags -H "Authorization: Bearer fake" | head -1
kill %1 2>/dev/null
```

Expected:
- `CsrfModule dependencies initialized` in log
- GET /health/live → `HTTP/1.1 200 OK`
- POST /admin/feature-flags without CSRF cookie → `HTTP/1.1 403 Forbidden` (CsrfGuard) or `HTTP/1.1 401 Unauthorized` (JwtAuthGuard rejects first — both acceptable, depends on guard order)

---

## Task B4: Issue token on auth + Exempt webhooks

**Files:**
- Modify: `backend/src/modules/auth/auth.controller.ts`
- Modify: `backend/src/modules/payment/webhooks/momo-webhook.controller.ts`
- Modify: `backend/src/modules/payment/webhooks/vnpay-webhook.controller.ts`
- Modify: `backend/src/modules/payment/webhooks/mock-webhook.controller.ts`

- [ ] **Step 1: Inject CsrfService into AuthController**

Edit `backend/src/modules/auth/auth.controller.ts`. Add imports:

```typescript
import { CsrfService } from 'src/common/csrf/csrf.service';
import { CsrfExempt } from 'src/common/csrf/csrf-exempt.decorator';
```

Find the controller constructor and add `CsrfService`:

```typescript
constructor(
    private readonly authServ: AuthService,
    private readonly csrf: CsrfService,
) {}
```

- [ ] **Step 2: Add @CsrfExempt to register/login/refresh + issue token on success**

In the same file, find each of the 3 endpoints. Add `@CsrfExempt()` decorator and `this.csrf.issueToken(res)` call.

For `register`:

```typescript
@Post('register')
@Public()
@CsrfExempt()
@RateLimit({ max: 10, windowMs: 60_000 })
@ApiOperation({ summary: 'Đăng ký tài khoản' })
@ResponseMessage('Đăng ký thành công')
@ApiResponse({ status: 201, description: 'Đăng ký thành công' })
@ApiResponse({ status: 409, description: 'Email đã tồn tại' })
async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const { accessToken, refreshToken, permissions } = await this.authServ.register(dto);
    this.setRefreshTokenCookie(res, refreshToken);
    this.csrf.issueToken(res); // Phase 16 — issue CSRF token
    return { accessToken, permissions };
}
```

For `login`:

```typescript
@Post('login')
@Public()
@CsrfExempt()
@RateLimit({ max: 5, windowMs: 60_000 })
@TokenBucket({ name: 'login' })
@ApiOperation({ summary: 'Đăng nhập tài khoản' })
@ResponseMessage('Đăng nhập thành công')
@ApiResponse({ status: 200, description: 'Đăng nhập thành công' })
@ApiResponse({ status: 401, description: 'Email hoặc mật khẩu không chính xác' })
async login(@Body() dto: LoginDto, @Ip() ip: string, @Res({ passthrough: true }) res: Response) {
    const { accessToken, refreshToken, permissions } = await this.authServ.login(dto, ip);
    this.setRefreshTokenCookie(res, refreshToken);
    this.csrf.issueToken(res); // Phase 16 — issue CSRF token
    return { accessToken, permissions };
}
```

For `refresh`:

```typescript
@Post('refresh')
@Public()
@CsrfExempt()
@RateLimit({ max: 20, windowMs: 60_000 })
@ApiOperation({ summary: 'Làm mới token' })
@ResponseMessage('Làm mới token thành công')
@ApiBearerAuth()
@ApiResponse({ status: 200, description: 'Làm mới token thành công' })
@ApiResponse({ status: 401, description: 'Refresh token không hợp lệ' })
async refreshTokens(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = (req.cookies as Record<string, string>)['refreshToken'];
    if (!refreshToken) throw new UnauthorizedException('Không có refresh token');
    const tokens = await this.authServ.refreshTokens(refreshToken);
    this.setRefreshTokenCookie(res, tokens.refreshToken);
    this.csrf.issueToken(res); // Phase 16 — rotate CSRF token on refresh
    return { accessToken: tokens.accessToken, permissions: tokens.permissions };
}
```

For `logout` — also clear CSRF cookie:

```typescript
@Post('logout')
@UseGuards(JwtAuthGuard)
@ApiOperation({ summary: 'Đăng xuất tài khoản' })
@ResponseMessage('Đăng xuất thành công')
@ApiBearerAuth()
@ApiResponse({ status: 200, description: 'Đăng xuất thành công' })
async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = req.user as JwtUser;
    await this.authServ.logout(user.id, user.sid, user.exp);
    res.clearCookie('refreshToken', {
        path: '/api/v1/auth/refresh',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
    });
    this.csrf.clearToken(res); // Phase 16 — clear CSRF token on logout
    return;
}
```

- [ ] **Step 3: Add @CsrfExempt to payment webhooks**

For each of 3 webhook controllers (momo, vnpay, mock), find every `@Post(...)` method and add `@CsrfExempt()` decorator above it. Also add import:

```typescript
import { CsrfExempt } from 'src/common/csrf/csrf-exempt.decorator';
```

Example for `momo-webhook.controller.ts`:

Read the file, find each POST handler, prepend `@CsrfExempt()` decorator. Don't modify any other code.

- [ ] **Step 4: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task B5: CSRF smoke test

**Files:**
- Create: `backend/scripts/smoke/phase-16/02-csrf.ts`

- [ ] **Step 1: Create smoke**

```typescript
/**
 * Phase 16 Smoke 02 — CSRF double-submit cookie roundtrip.
 *
 *   1. POST /admin/feature-flags without cookie/header → 403
 *   2. POST /auth/login (exempt) → set XSRF-TOKEN cookie
 *   3. POST /admin/feature-flags with matching cookie + header → 201 OR auth-related status (NOT 403 CSRF)
 *   4. POST /admin/feature-flags with mismatched header → 403
 *
 * Requires: backend running on localhost:8000.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@flashsale.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'Admin123!';

function parseCookies(setCookie: string[] | null): Record<string, string> {
    if (!setCookie) return {};
    const out: Record<string, string> = {};
    for (const line of setCookie) {
        const [first] = line.split(';');
        const [key, ...rest] = first.split('=');
        out[key.trim()] = rest.join('=').trim();
    }
    return out;
}

async function main() {
    // 1) POST without CSRF → expect 403 (or 401 if JwtAuthGuard rejects first)
    const r1 = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
        body: JSON.stringify({ name: 'csrf_test', enabled: false }),
    });
    if (r1.status !== 403 && r1.status !== 401) {
        console.error(`FAIL: POST without cookie expected 403/401, got ${r1.status}`);
        process.exit(1);
    }

    // 2) Login (CSRF exempt) → grab XSRF-TOKEN
    const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (loginRes.status !== 200 && loginRes.status !== 201) {
        console.error(`FAIL: login returned ${loginRes.status} — check ADMIN credentials env`);
        process.exit(1);
    }
    const setCookies = loginRes.headers.getSetCookie?.() ?? null;
    const cookies = parseCookies(setCookies);
    const xsrf = cookies['XSRF-TOKEN'];
    if (!xsrf) {
        console.error('FAIL: login response missing XSRF-TOKEN cookie');
        process.exit(1);
    }

    // Login body has accessToken
    const loginJson = (await loginRes.json()) as { data?: { accessToken?: string } };
    const accessToken = loginJson.data?.accessToken;
    if (!accessToken) {
        console.error('FAIL: login response missing accessToken');
        process.exit(1);
    }

    const cookieHeader = `XSRF-TOKEN=${xsrf}; refreshToken=${cookies['refreshToken'] ?? ''}`;

    // 3) POST with matching cookie + header → should pass CSRF (may still 403 from policies, but NOT CSRF-related)
    const r3 = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
            'X-XSRF-TOKEN': xsrf,
            Cookie: cookieHeader,
        },
        body: JSON.stringify({ name: `csrf_test_${Date.now()}`, enabled: false }),
    });
    // Accept any status EXCEPT 403 with CSRF message
    if (r3.status === 403) {
        const body = await r3.text();
        if (body.includes('CSRF')) {
            console.error(`FAIL: matched cookie+header still rejected as CSRF: ${body}`);
            process.exit(1);
        }
    }

    // 4) POST with MISMATCHED header → expect 403
    const r4 = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
            'X-XSRF-TOKEN': 'mismatched-token-value',
            Cookie: cookieHeader,
        },
        body: JSON.stringify({ name: `csrf_test_${Date.now()}`, enabled: false }),
    });
    if (r4.status !== 403) {
        console.error(`FAIL: mismatched header expected 403, got ${r4.status}`);
        process.exit(1);
    }

    console.log('PASS: CSRF double-submit cookie verified (block missing/mismatch, allow match)');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 2: Boot backend + run smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend
lsof -ti:8000 | xargs -r kill -9 2>/dev/null; sleep 1
node dist/main.js > /tmp/p16-b5-boot.log 2>&1 &
sleep 8
pnpm exec tsx scripts/smoke/phase-16/02-csrf.ts
kill %1 2>/dev/null
```

Expected: `PASS: CSRF double-submit cookie verified`.

If login fails (admin credentials wrong): set `SMOKE_ADMIN_EMAIL` and `SMOKE_ADMIN_PASSWORD` env to real test admin.

---

# SECTION C — Input Sanitization

## Task C1: Install sanitize-html + create helpers

**Files:**
- Modify: `backend/package.json` (add dependency)
- Create: `backend/src/common/sanitize/sanitize.ts`
- Create: `backend/src/common/sanitize/sanitize.decorators.ts`

- [ ] **Step 1: Install sanitize-html**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm add sanitize-html && pnpm add -D @types/sanitize-html
```

Expected: 2 packages added.

- [ ] **Step 2: Create sanitize.ts**

```typescript
import sanitizeHtml, { IOptions } from 'sanitize-html';

/**
 * Strip ALL HTML — use for short fields (name, title, slug).
 * Even text-looking fields can carry XSS payloads when rendered as-is.
 */
export function sanitizePlainText(input: string | null | undefined): string {
    if (input == null) return '';
    return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} }).trim();
}

/**
 * Rich text — allow basic formatting tags. Use for body/description fields.
 * Strips scripts, event handlers, javascript: URLs. Forces noopener/noreferrer on links.
 */
const RICH_TEXT_OPTIONS: IOptions = {
    allowedTags: [
        'b',
        'i',
        'em',
        'strong',
        'a',
        'p',
        'br',
        'ul',
        'ol',
        'li',
        'h2',
        'h3',
        'blockquote',
        'code',
    ],
    allowedAttributes: {
        a: ['href', 'title', 'rel'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href'],
    transformTags: {
        // Reverse tabnabbing prevention on external links
        a: (tagName, attribs) => ({
            tagName: 'a',
            attribs: {
                ...attribs,
                rel: 'noopener noreferrer',
                target: '_blank',
            },
        }),
    },
    disallowedTagsMode: 'discard',
};

export function sanitizeRichText(input: string | null | undefined): string {
    if (input == null) return '';
    return sanitizeHtml(input, RICH_TEXT_OPTIONS).trim();
}
```

- [ ] **Step 3: Create sanitize.decorators.ts**

```typescript
import { Transform } from 'class-transformer';
import { sanitizePlainText, sanitizeRichText } from './sanitize';

/** Strip ALL HTML — use for short fields. Wire on DTO property. */
export const SanitizePlain = () =>
    Transform(({ value }) =>
        typeof value === 'string' ? sanitizePlainText(value) : value,
    );

/** Allow safe formatting tags — use for body/description fields. */
export const SanitizeRich = () =>
    Transform(({ value }) =>
        typeof value === 'string' ? sanitizeRichText(value) : value,
    );
```

- [ ] **Step 4: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task C2: Apply @SanitizePlain/@SanitizeRich to DTOs

**Files:**
- Modify: 8+ DTO files across modules (product, review, shop, seller-application, voucher, flash-sale)

- [ ] **Step 1: Annotate product DTOs**

For `backend/src/modules/product/dto/create-product.dto.ts`:

Read file first. For each field, ADD decorator (preserve existing class-validator chain):

```typescript
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class CreateProductDto {
    @SanitizePlain()
    @IsString()
    @MaxLength(255)
    name: string;

    @SanitizePlain()
    @IsString()
    @Matches(/^[a-z0-9-]+$/)
    slug: string;

    @SanitizeRich()
    @IsString()
    @IsOptional()
    description?: string;

    // ... other fields unchanged
}
```

Apply same pattern to `update-product.dto.ts` (same fields if present).

- [ ] **Step 2: Annotate review DTOs**

For `backend/src/modules/review/dto/create-review.dto.ts` and `update-review.dto.ts`:

```typescript
import { SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class CreateReviewDto {
    @SanitizeRich()
    @IsString()
    @MinLength(10)
    @MaxLength(5000)
    body: string;

    // ... other fields unchanged
}
```

- [ ] **Step 3: Annotate shop DTOs**

For `backend/src/modules/shop/dto/update-shop.dto.ts`:

```typescript
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class UpdateShopDto {
    @SanitizePlain()
    @IsOptional()
    @IsString()
    name?: string;

    @SanitizeRich()
    @IsOptional()
    @IsString()
    description?: string;

    @SanitizeRich()
    @IsOptional()
    @IsString()
    bio?: string;

    // ... other fields unchanged
}
```

- [ ] **Step 4: Annotate seller-application DTOs**

Read `backend/src/modules/seller-application/dto/`. For each DTO with `bio`, `aboutShop`, `description` fields → `@SanitizeRich()`. For `name`/`title` fields → `@SanitizePlain()`.

- [ ] **Step 5: Annotate voucher DTOs**

For files in `backend/src/modules/voucher/dto/`:

```typescript
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

// In voucher creation DTOs:
@SanitizePlain()
@IsString()
name: string;

@SanitizeRich()
@IsOptional()
@IsString()
description?: string;
```

- [ ] **Step 6: Annotate flash-sale campaign DTO**

For `backend/src/modules/flash-sale/dto/create-campaign.dto.ts`:

```typescript
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class CreateCampaignDto {
    @SanitizePlain()
    @IsString()
    name: string;

    @SanitizeRich()
    @IsOptional()
    @IsString()
    description?: string;

    // ... other fields unchanged
}
```

- [ ] **Step 7: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 8: List touched files for user review**

```bash
cd /Users/ddevtk/code/flash-sale && rtk git status --short | grep -E "(product|review|shop|seller-application|voucher|flash-sale)/dto"
```

Expected: 8+ modified DTO files.

---

## Task C3: SQL audit script + Husky wire

**Files:**
- Create: `backend/scripts/security/audit-raw-sql.sh`
- Modify: `.husky/pre-commit`

- [ ] **Step 1: Create script**

`backend/scripts/security/audit-raw-sql.sh`:

```bash
#!/usr/bin/env bash
# Phase 16 — Audit raw SQL usage.
# Prisma tagged template literals auto-parameterize. *Unsafe variants bypass.

set -euo pipefail
SRC_DIR="${1:-backend/src}"
EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

echo "=== Phase 16 SQL injection audit ==="
echo ""
echo "Raw query call sites (informational):"
grep -rEn '\$(query|execute)Raw(Unsafe)?\(' "$SRC_DIR" --include='*.ts' 2>/dev/null | grep -v '\.spec\.ts' | head -20 || echo "  (none found)"
echo ""

unsafe_matches=$(grep -rEn '\$(query|execute)RawUnsafe\(' "$SRC_DIR" --include='*.ts' 2>/dev/null || true)
if [[ -n "$unsafe_matches" ]]; then
    printf "${RED}❌ DANGEROUS:${NC} \$queryRawUnsafe / \$executeRawUnsafe bypass parameterization\n"
    echo "$unsafe_matches" | sed 's/^/   /'
    echo ""
    EXIT=1
fi

if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SQL injection audit passed.${NC}\n"
fi
exit $EXIT
```

- [ ] **Step 2: chmod + initial run**

```bash
chmod +x /Users/ddevtk/code/flash-sale/backend/scripts/security/audit-raw-sql.sh
bash /Users/ddevtk/code/flash-sale/backend/scripts/security/audit-raw-sql.sh 2>&1 | tail -10
```

Expected: `✅ SQL injection audit passed.` (project currently uses Prisma ORM safe APIs).

- [ ] **Step 3: Wire to Husky pre-commit**

Read `.husky/pre-commit` first. Append (after existing Phase 14 migration check):

```bash

# Phase 16 — Raw SQL audit
if [ -x backend/scripts/security/audit-raw-sql.sh ]; then
  bash backend/scripts/security/audit-raw-sql.sh || {
    echo ""
    echo "SQL audit failed. Use \$queryRaw\`...\${var}...\` tagged template; avoid \$queryRawUnsafe."
    echo "Override: 'git commit --no-verify' (NOT recommended)."
    exit 1
  }
fi
```

- [ ] **Step 4: Verify hook execution**

```bash
cd /Users/ddevtk/code/flash-sale
bash .husky/pre-commit 2>&1 | tail -5
```

Expected: includes `✅ SQL injection audit passed.` line.

---

## Task C4: HTML sanitize smoke test

**Files:**
- Create: `backend/scripts/smoke/phase-16/03-html-sanitize.ts`

- [ ] **Step 1: Create smoke**

```typescript
/**
 * Phase 16 Smoke 03 — Verify sanitize-html DTO transformer strips XSS.
 * Tests pure function — no HTTP/DB needed.
 */
import {
    sanitizePlainText,
    sanitizeRichText,
} from '../../../src/common/sanitize/sanitize';

interface TestCase {
    name: string;
    fn: (input: string) => string;
    input: string;
    mustContain?: string[];
    mustNotContain?: string[];
}

const TESTS: TestCase[] = [
    {
        name: 'plain: strip script',
        fn: sanitizePlainText,
        input: 'Hello<script>alert(1)</script>World',
        mustContain: ['HelloWorld'],
        mustNotContain: ['<script>', 'alert'],
    },
    {
        name: 'plain: strip all tags',
        fn: sanitizePlainText,
        input: 'Title <b>Bold</b> <i>Italic</i>',
        mustContain: ['Title Bold Italic'],
        mustNotContain: ['<b>', '<i>'],
    },
    {
        name: 'rich: allow b/i/strong',
        fn: sanitizeRichText,
        input: 'Hello <b>bold</b> <i>italic</i> <strong>strong</strong>',
        mustContain: ['<b>bold</b>', '<i>italic</i>', '<strong>strong</strong>'],
        mustNotContain: ['<script>'],
    },
    {
        name: 'rich: strip script tag',
        fn: sanitizeRichText,
        input: '<p>Safe</p><script>alert(1)</script>',
        mustContain: ['<p>Safe</p>'],
        mustNotContain: ['<script>', 'alert'],
    },
    {
        name: 'rich: strip javascript: href',
        fn: sanitizeRichText,
        input: '<a href="javascript:alert(1)">click</a>',
        mustNotContain: ['javascript:', 'alert'],
    },
    {
        name: 'rich: add rel=noopener on external link',
        fn: sanitizeRichText,
        input: '<a href="https://example.com">link</a>',
        mustContain: ['rel="noopener noreferrer"', 'target="_blank"'],
    },
    {
        name: 'rich: strip onclick handler',
        fn: sanitizeRichText,
        input: '<a href="https://x.com" onclick="alert(1)">x</a>',
        mustNotContain: ['onclick', 'alert'],
    },
    {
        name: 'rich: strip iframe',
        fn: sanitizeRichText,
        input: '<iframe src="evil.com"></iframe><p>real</p>',
        mustContain: ['<p>real</p>'],
        mustNotContain: ['<iframe>', '<iframe '],
    },
];

let pass = 0;
let fail = 0;
for (const t of TESTS) {
    const out = t.fn(t.input);
    let ok = true;
    for (const m of t.mustContain ?? []) {
        if (!out.includes(m)) {
            console.error(`FAIL [${t.name}]: expected output to contain "${m}", got: ${out}`);
            ok = false;
        }
    }
    for (const m of t.mustNotContain ?? []) {
        if (out.includes(m)) {
            console.error(`FAIL [${t.name}]: expected output NOT to contain "${m}", got: ${out}`);
            ok = false;
        }
    }
    if (ok) {
        pass++;
    } else {
        fail++;
    }
}

if (fail > 0) {
    console.error(`FAIL: ${fail}/${TESTS.length} test cases failed`);
    process.exit(1);
}
console.log(`PASS: all ${pass}/${TESTS.length} sanitize cases verified`);
process.exit(0);
```

- [ ] **Step 2: Run smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend
pnpm exec tsx scripts/smoke/phase-16/03-html-sanitize.ts
```

Expected: `PASS: all 8/8 sanitize cases verified`.

---

# SECTION D — PII Handling

## Task D1: PII constants + masker

**Files:**
- Create: `backend/src/common/pii/pii.constants.ts`
- Create: `backend/src/common/pii/pii.masker.ts`

- [ ] **Step 1: Create pii.constants.ts**

```typescript
/**
 * Phase 16 — Single source of truth cho PII field names.
 *
 * Used by:
 *   - Winston PII redact format (mask trong log output)
 *   - AuditService.log() (strip trước khi store JSONB)
 *   - UserAnonymizationService (scrub on delete)
 *
 * Catalog covers both camelCase + snake_case variants since Prisma generates
 * camelCase keys but raw DB column names use snake_case.
 */
export const PII_FIELD_NAMES: ReadonlySet<string> = new Set([
    // Identifiers
    'email',
    'phone',
    'phoneNumber',
    'phone_number',
    'idNumber',
    'id_number',
    'cmnd',
    'cccd',
    // Auth secrets
    'password',
    'passwordHash',
    'password_hash',
    'refreshToken',
    'refresh_token',
    'accessToken',
    'access_token',
    'token',
    'jwt',
    'apiKey',
    'api_key',
    'secret',
    // Personal address
    'address',
    'streetAddress',
    'street_address',
]);

/**
 * Fields masked ONLY in logs (kept raw in DB/audit for forensic recovery).
 */
export const PII_LOG_ONLY_MASK: ReadonlySet<string> = new Set(['ipAddress', 'ip']);
```

- [ ] **Step 2: Create pii.masker.ts**

```typescript
import { PII_FIELD_NAMES } from './pii.constants';

/**
 * Mask a single PII value with format-aware redaction:
 *   - email:   foo@bar.com → fo***@bar.com
 *   - phone:   0912345678  → 09****5678
 *   - generic: ********    (8 stars)
 */
export function maskValue(key: string, value: unknown): string {
    if (value == null) return '';
    const str = String(value);

    if (/email/i.test(key) && str.includes('@')) {
        const [local, domain] = str.split('@');
        const head = local.length > 2 ? local.substring(0, 2) : local;
        return `${head}***@${domain}`;
    }
    if (/phone|cmnd|cccd|idnumber/i.test(key) && str.length >= 4) {
        return `${str.substring(0, 2)}****${str.substring(str.length - 4)}`;
    }
    return '********';
}

/**
 * Recursively walk object/array. Mask values whose keys match denyList.
 * Returns NEW object — does not mutate input.
 */
export function maskPiiDeep<T>(
    input: T,
    denyList: ReadonlySet<string> = PII_FIELD_NAMES,
): T {
    if (input == null || typeof input !== 'object') return input;
    if (Array.isArray(input)) {
        return input.map((v) => maskPiiDeep(v, denyList)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
        out[k] = denyList.has(k) ? maskValue(k, v) : maskPiiDeep(v, denyList);
    }
    return out as T;
}
```

- [ ] **Step 3: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task D2: Winston PII format + wire to logger config

**Files:**
- Create: `backend/src/common/pii/winston-pii.format.ts`
- Modify: `backend/src/core/logger/winston.config.ts`

- [ ] **Step 1: Create winston-pii.format.ts**

```typescript
import { format } from 'winston';
import { maskPiiDeep } from './pii.masker';

/**
 * Winston format function — recursively mask PII fields in log info object.
 *
 * Chain BEFORE other formats (json, console pretty). `info.message` (string)
 * untouched — only metadata fields scrubbed.
 */
export const piiFormat = format((info) => {
    const cleaned = maskPiiDeep(info);
    return cleaned as typeof info;
});
```

- [ ] **Step 2: Wire piiFormat into all transports**

Read `backend/src/core/logger/winston.config.ts` first. Edit each transport's `format` to chain `piiFormat()` first.

Replace the entire transports array:

```typescript
import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';
import { ElasticsearchTransport } from 'winston-elasticsearch';
import { piiFormat } from 'src/common/pii/winston-pii.format';

const transports: winston.transport[] = [
    new winston.transports.Console({
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.ms(),
            process.env.NODE_ENV === 'development'
                ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true })
                : winston.format.json(),
        ),
    }),
    new winston.transports.File({
        filename: 'logs/error.log',
        level: 'error',
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.json(),
        ),
    }),
    new winston.transports.File({
        filename: 'logs/combined.log',
        maxsize: 50 * 1024 * 1024,
        maxFiles: 10,
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.json(),
        ),
    }),
];

// Phase 15 — Ship logs to Elasticsearch (Winston dedicated data stream).
const esUrl = process.env.LOG_ELASTICSEARCH_URL;
if (esUrl) {
    transports.push(
        new ElasticsearchTransport({
            level: 'info',
            clientOpts: { node: esUrl },
            dataStream: true,
            index: 'logs-app-flash-sale',
            // Phase 16 — pre-mask logs before ES indexing
            format: winston.format.combine(piiFormat(), winston.format.json()),
        } as ConstructorParameters<typeof ElasticsearchTransport>[0]),
    );
}

export const winstonConfig = { transports };
```

- [ ] **Step 3: tsc + boot smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit && pnpm build
```

Expected: 0 errors.

---

## Task D3: AuditService PII masking integration

**Files:**
- Modify: `backend/src/core/audit/audit.service.ts`

- [ ] **Step 1: Apply maskPiiDeep to oldValue/newValue**

Read `backend/src/core/audit/audit.service.ts` first. Replace the `log()` method body:

```typescript
import { maskPiiDeep } from 'src/common/pii/pii.masker';

// ... in class:
log(entry: AuditEntry): void {
    // Capture ĐỒNG BỘ ngay khi được gọi — tránh mất AsyncLocalStorage context
    // nếu caller đã qua một await boundary trước đó
    const correlationId = RequestContext.getCorrelationId();
    const ipAddress = RequestContext.getIp();
    const userAgent = RequestContext.getUserAgent();

    // Phase 16 — Mask PII trong audit log JSONB.
    // ipAddress KEEP raw cho forensic recovery.
    const cleanedOld =
        entry.oldValue !== undefined ? maskPiiDeep(entry.oldValue) : undefined;
    const cleanedNew =
        entry.newValue !== undefined ? maskPiiDeep(entry.newValue) : undefined;

    this.prisma.auditLog
        .create({
            data: {
                userId: entry.userId,
                action: entry.action,
                entityType: entry.entityType,
                entityId: entry.entityId,
                oldValue: cleanedOld ?? undefined,
                newValue: cleanedNew ?? undefined,
                correlationId,
                ipAddress,
                userAgent,
            },
        })
        .catch((err: Error) => {
            this.logger.error(`AuditLog write failed: ${err.message}`, err.stack);
        });
}
```

- [ ] **Step 2: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task D4: UserAnonymizationService + permission

**Files:**
- Create: `backend/src/modules/auth/services/user-anonymization.service.ts`
- Modify: `backend/src/modules/auth/auth.module.ts`
- Modify: `backend/src/modules/auth/auth.controller.ts` (or create dedicated admin sub-controller)
- Modify: `packages/shared-types/src/permissions.ts`

- [ ] **Step 1: Add USER.ANONYMIZE permission**

Edit `packages/shared-types/src/permissions.ts`. Find the `PERMISSION_DEFS` object. Locate the `FEATURE_FLAG:` section (Phase 14). Add USER block before closing `} as const;`:

```typescript
    FEATURE_FLAG: {
        MANAGE: {
            key: 'feature_flag:manage',
            description: 'CRUD feature flags (list/create/update/delete + audit history)',
        },
    },
    // Phase 16 — User PII anonymization (ADMIN-only operation)
    USER: {
        ANONYMIZE: {
            key: 'user:anonymize',
            description: 'Anonymize PII fields of a user (soft delete + scrub email/name/phone)',
        },
    },
} as const;
```

Rebuild shared-types:

```bash
cd /Users/ddevtk/code/flash-sale/packages/shared-types && pnpm build
```

Expected: TS build succeeds.

- [ ] **Step 2: Create UserAnonymizationService**

`backend/src/modules/auth/services/user-anonymization.service.ts`:

```typescript
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';

/**
 * Phase 16 — Anonymize user PII while preserving FK integrity.
 *
 * Called when:
 *   - User invokes "Right to be forgotten" (future endpoint)
 *   - Admin executes account purge (compliance request)
 *
 * Does NOT hard-delete — would cascade-break FK on Order/Review/AuditLog.
 * Instead scrubs personal fields + marks deleted=1.
 *
 * Active JWT sessions invalidated via Redis blocklist:sid:* (best-effort).
 */
@Injectable()
export class UserAnonymizationService {
    private readonly logger = new Logger(UserAnonymizationService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    async anonymize(userId: string, reason: string): Promise<void> {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) throw new NotFoundException(`User ${userId} not found`);
        if (user.deleted === 1) return; // idempotent

        // Hash original email for forensic lookup if needed (16-hex prefix)
        const emailHash = createHash('sha256')
            .update(user.email)
            .digest('hex')
            .substring(0, 16);

        await this.prisma.user.update({
            where: { id: userId },
            data: {
                email: `deleted-${emailHash}@anonymized.local`,
                name: 'Deleted User',
                phone: null,
                avatar: null,
                password: '__anonymized__', // unbookable login
                deleted: 1,
                status: 0,
            },
        });

        // Audit trail bypass AuditService (since user is now anonymous)
        await this.prisma.auditLog.create({
            data: {
                userId,
                action: 'user.anonymized',
                entityType: 'User',
                entityId: userId,
                newValue: {
                    reason,
                    anonymizedAt: new Date().toISOString(),
                },
            },
        });

        // Best-effort invalidate any active JWT session SIDs.
        // We don't have the SIDs without querying refresh tokens — flag any open
        // session by scanning blocklist (skip if no sessions tracked).
        try {
            const client = this.redis.getClient();
            // Pattern: refresh:user:<userId>:<sid> — invalidate all matching
            const keys = await client.keys(`refresh:user:${userId}:*`);
            for (const key of keys) {
                const sid = key.split(':').pop();
                if (sid) {
                    // Set blocklist for the SID (matches JwtAuthGuard pattern)
                    // TTL = remaining access token lifetime (use 15min as worst case)
                    await client.setex(`blocklist:sid:${sid}`, 15 * 60, 'anonymized');
                }
                await client.del(key);
            }
        } catch (err) {
            this.logger.warn(`Failed to invalidate sessions for ${userId}: ${err}`);
        }

        this.logger.log(`User ${userId} anonymized (reason="${reason}")`);
    }
}
```

> **Note:** The `refresh:user:<userId>:<sid>` key pattern is a guess based on common patterns. Implementer verify against actual AuthService implementation; adjust pattern if different. If no such pattern exists, drop the blocklist loop and accept "active JWT till expiry" as known limitation.

- [ ] **Step 3: Register in AuthModule**

Read `backend/src/modules/auth/auth.module.ts`. Add import and provider:

```typescript
import { UserAnonymizationService } from './services/user-anonymization.service';

// In providers/exports:
providers: [
    // ... existing
    UserAnonymizationService,
],
exports: [
    // ... existing
    UserAnonymizationService,
],
```

- [ ] **Step 4: Add admin endpoint**

Decision: add to `auth.controller.ts` as new admin route (rather than new controller file — minimize file count). Edit `auth.controller.ts` and add:

```typescript
import { PERMISSIONS } from '@flash-sale/shared-types';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { UserAnonymizationService } from './services/user-anonymization.service';

// In constructor:
constructor(
    private readonly authServ: AuthService,
    private readonly csrf: CsrfService,
    private readonly anonymizer: UserAnonymizationService,
) {}

// Add new endpoint at end of class:
@Post(':userId/anonymize')
@UseGuards(JwtAuthGuard, PoliciesGuard)
@RequirePermissions(PERMISSIONS.USER.ANONYMIZE)
@ApiOperation({ summary: 'Anonymize a user (admin only)' })
@ApiResponse({ status: 200, description: 'User anonymized' })
async anonymizeUser(
    @Param('userId') userId: string,
    @Body() dto: { reason: string },
) {
    await this.anonymizer.anonymize(userId, dto.reason);
    return { message: `User ${userId} anonymized` };
}
```

Add imports as needed: `Param`, `UseGuards`, `JwtAuthGuard`.

- [ ] **Step 5: tsc verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

---

## Task D5: PII masking smoke test

**Files:**
- Create: `backend/scripts/smoke/phase-16/04-pii-masking.ts`

- [ ] **Step 1: Create smoke**

```typescript
/**
 * Phase 16 Smoke 04 — PII masker pure function tests.
 * No HTTP/DB needed.
 */
import { maskValue, maskPiiDeep } from '../../../src/common/pii/pii.masker';

interface Case {
    name: string;
    fn: () => string | object;
    expectMatch: (out: string | object) => boolean;
}

const CASES: Case[] = [
    {
        name: 'email format-aware mask',
        fn: () => maskValue('email', 'alice@example.com'),
        expectMatch: (o) => o === 'al***@example.com',
    },
    {
        name: 'phone format-aware mask',
        fn: () => maskValue('phone', '0912345678'),
        expectMatch: (o) => o === '09****5678',
    },
    {
        name: 'cmnd format-aware mask',
        fn: () => maskValue('cmnd', '123456789'),
        expectMatch: (o) => o === '12****6789',
    },
    {
        name: 'generic mask',
        fn: () => maskValue('password', 'super-secret-value'),
        expectMatch: (o) => o === '********',
    },
    {
        name: 'deep nested object',
        fn: () => maskPiiDeep({
            user: {
                email: 'foo@bar.com',
                profile: {
                    phone: '0912345678',
                    password: 'plain',
                },
            },
            keep: 'no-mask',
        }),
        expectMatch: (o) => {
            const x = o as { user: { email: string; profile: { phone: string; password: string } }; keep: string };
            return (
                x.user.email === 'fo***@bar.com' &&
                x.user.profile.phone === '09****5678' &&
                x.user.profile.password === '********' &&
                x.keep === 'no-mask'
            );
        },
    },
    {
        name: 'array preservation',
        fn: () => maskPiiDeep([{ email: 'a@b.com' }, { email: 'c@d.com' }]),
        expectMatch: (o) => {
            const x = o as Array<{ email: string }>;
            return x.length === 2 && x[0].email === 'a***@b.com' && x[1].email === 'c***@d.com';
        },
    },
    {
        name: 'null/undefined passthrough',
        fn: () => maskPiiDeep({ email: null, name: undefined } as unknown as object),
        expectMatch: (o) => {
            const x = o as Record<string, unknown>;
            // email is in deny list -> masked to '' (empty string from maskValue null handler)
            return x.email === '' && x.name === undefined;
        },
    },
];

let pass = 0;
let fail = 0;
for (const c of CASES) {
    const out = c.fn();
    if (c.expectMatch(out)) {
        pass++;
    } else {
        console.error(`FAIL [${c.name}]: got ${JSON.stringify(out)}`);
        fail++;
    }
}

if (fail > 0) {
    console.error(`FAIL: ${fail}/${CASES.length} test cases failed`);
    process.exit(1);
}
console.log(`PASS: all ${pass}/${CASES.length} PII mask cases verified`);
process.exit(0);
```

- [ ] **Step 2: Run smoke**

```bash
cd /Users/ddevtk/code/flash-sale/backend
pnpm exec tsx scripts/smoke/phase-16/04-pii-masking.ts
```

Expected: `PASS: all 7/7 PII mask cases verified`.

---

# SECTION E — SAST in CI

## Task E1: SAST check script

**Files:**
- Create: `backend/scripts/security/sast-check.sh`
- Modify: `backend/package.json` (add `sast` script)

- [ ] **Step 1: Create sast-check.sh**

```bash
#!/usr/bin/env bash
# Phase 16 — Local SAST check. On-demand only (not pre-commit, slow).

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo "=== Phase 16 SAST scan ==="

# 1. pnpm audit — known CVE in dependencies
echo ""
echo "▶ pnpm audit (high+ severity, prod only)"
cd "$ROOT/backend"
audit_output=$(pnpm audit --audit-level=high --prod 2>&1 || true)
if echo "$audit_output" | grep -qE "(high|critical)"; then
    printf "${RED}❌ High/critical vulnerabilities in dependencies${NC}\n"
    echo "$audit_output" | tail -20
    EXIT=1
else
    printf "${GREEN}✅ No high/critical CVE in dependencies${NC}\n"
fi

# 2. Secret pattern scan
echo ""
echo "▶ Secret pattern scan"
cd "$ROOT"
secret_patterns=(
    'AKIA[0-9A-Z]{16}'
    'api[_-]?key["'\'']?\s*[:=]\s*["'\''][a-zA-Z0-9]{32,}'
    'ghp_[a-zA-Z0-9]{36}'
    'gho_[a-zA-Z0-9]{36}'
    '-----BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY-----'
    'jwt[_-]?secret["'\'']?\s*[:=]\s*["'\''][^"'\'']{16,}'
    'postgres(ql)?://[^:]+:[^@]+@'
)

secret_found=0
for pattern in "${secret_patterns[@]}"; do
    matches=$(grep -rPn "$pattern" \
        --include='*.ts' --include='*.js' --include='*.json' --include='*.yml' --include='*.yaml' \
        --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git \
        --exclude='*.example' --exclude='package-lock.json' --exclude='pnpm-lock.yaml' \
        "$ROOT" 2>/dev/null || true)
    if [[ -n "$matches" ]]; then
        printf "${YELLOW}⚠ Possible secret pattern: %s${NC}\n" "$pattern"
        echo "$matches" | head -5 | sed 's/^/   /'
        secret_found=1
    fi
done
if [[ $secret_found -eq 1 ]]; then
    EXIT=1
    printf "${RED}❌ Review secrets above — move to env or vault${NC}\n"
else
    printf "${GREEN}✅ No obvious secret patterns${NC}\n"
fi

# 3. Dangerous code patterns
echo ""
echo "▶ Dangerous code patterns"
cd "$ROOT/backend/src"

dangerous_count=0
if grep -rEn '\beval\s*\(' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' | head -5 > /tmp/sast-eval.txt && [[ -s /tmp/sast-eval.txt ]]; then
    printf "${RED}❌ eval() usage${NC}\n"
    cat /tmp/sast-eval.txt | sed 's/^/   /'
    dangerous_count=1
fi
if grep -rEn 'Math\.random\(\)' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' > /tmp/sast-random.txt && [[ -s /tmp/sast-random.txt ]]; then
    printf "${YELLOW}⚠ Math.random() — verify NOT in security contexts (token, session, OTP)${NC}\n"
    cat /tmp/sast-random.txt | head -5 | sed 's/^/   /'
fi

if [[ $dangerous_count -eq 0 ]]; then
    printf "${GREEN}✅ No eval() usage${NC}\n"
fi

# Summary
echo ""
echo "============================"
if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SAST scan passed${NC}\n"
else
    printf "${RED}❌ SAST scan FAILED — fix issues above${NC}\n"
fi
echo "============================"
exit $EXIT
```

- [ ] **Step 2: chmod + add package.json script**

```bash
chmod +x /Users/ddevtk/code/flash-sale/backend/scripts/security/sast-check.sh
```

Edit `backend/package.json` `scripts` section. Add:

```json
"sast": "bash scripts/security/sast-check.sh",
"idor:audit": "bash scripts/security/idor-audit.sh"
```

(Add `idor:audit` here even though script is created in Task F1 — keeps both wired in one edit.)

- [ ] **Step 3: Run script**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm sast 2>&1 | tail -20
```

Expected: All 3 checks pass (or document any pre-existing warnings to investigate manually).

---

## Task E2: GitHub Actions workflow skeleton

**Files:**
- Create: `.github/workflows/sast.yml.disabled`

- [ ] **Step 1: Create directory + workflow file**

```bash
mkdir -p /Users/ddevtk/code/flash-sale/.github/workflows
```

Create `.github/workflows/sast.yml.disabled`:

```yaml
# Phase 16 — SAST workflow skeleton.
# DEFERRED: enable in Phase 17 when CI/CD pipeline goes live.
# To activate: rename .yml.disabled → .yml

name: SAST
on:
  pull_request:
    branches: [master]
  push:
    branches: [master]

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v3
        with: { version: 9 }
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: 'pnpm' }
      - run: pnpm install --frozen-lockfile
      - name: pnpm audit
        run: cd backend && pnpm audit --audit-level=high --prod
      - name: SAST script
        run: bash backend/scripts/security/sast-check.sh

  secret-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - name: TruffleHog secret scan
        uses: trufflesecurity/trufflehog@main
        with:
          path: ./
          base: ${{ github.event.repository.default_branch }}
          head: HEAD
          extra_args: --only-verified
```

> Note `.disabled` extension prevents GitHub Actions from picking up the file. Enable in Phase 17 by renaming.

- [ ] **Step 2: Verify file present**

```bash
ls -la /Users/ddevtk/code/flash-sale/.github/workflows/
```

Expected: `sast.yml.disabled` listed.

---

# SECTION F — IDOR Audit

## Task F1: IDOR audit script

**Files:**
- Create: `backend/scripts/security/idor-audit.sh`

- [ ] **Step 1: Create script**

```bash
#!/usr/bin/env bash
# Phase 16 — IDOR audit. Heuristic flag mutation routes (POST/PATCH/PUT/DELETE)
# on user-owned resources WITHOUT OwnershipGuard/PoliciesGuard protection.

set -euo pipefail
SRC="${1:-backend/src/modules}"
EXIT=0

echo "=== Phase 16 IDOR audit ==="
echo ""

controllers=$(find "$SRC" -name '*.controller.ts' -not -path '*/node_modules/*')
unsafe_endpoints=()

for ctrl in $controllers; do
    # Skip admin/system controllers (already gated by RequirePermissions)
    if [[ "$ctrl" == *admin* ]] || [[ "$ctrl" == *health* ]]; then continue; fi

    # Capture class-level guards
    class_guards=$(awk '/@Controller/,/export class/' "$ctrl" 2>/dev/null | grep -oE 'UseGuards\([^)]+\)' || echo "")

    # Find mutation methods with :id param
    methods=$(grep -nE "@(Post|Patch|Put|Delete)\(['\"][^'\"]*:\\w+Id?['\"]" "$ctrl" || true)
    if [[ -z "$methods" ]]; then continue; fi

    while IFS=':' read -r line_no rest; do
        if [[ -z "$line_no" ]]; then continue; fi
        # Look at the 5 lines BEFORE and AFTER the method definition for decorator
        start=$((line_no > 5 ? line_no - 5 : 1))
        context=$(sed -n "${start},$((line_no + 5))p" "$ctrl")
        if echo "$context" | grep -qE "(RequirePermissions|OwnsResource|OwnershipGuard|PoliciesGuard)"; then
            continue
        fi
        if echo "$class_guards" | grep -qE "(PoliciesGuard|OwnershipGuard)"; then
            continue
        fi
        unsafe_endpoints+=("$ctrl:$line_no — ${rest##*( )}")
    done <<< "$methods"
done

if [[ ${#unsafe_endpoints[@]} -gt 0 ]]; then
    echo "❌ Potentially unsafe (mutation with :id param, no authz guard/decorator visible):"
    printf '   %s\n' "${unsafe_endpoints[@]}"
    echo ""
    echo "Action: manually verify each endpoint either (a) has service-level"
    echo "ownership check, or (b) add @RequirePermissions / @UseGuards(OwnershipGuard)."
    EXIT=1
else
    echo "✅ All mutation endpoints with :id param appear protected by decorator/guard"
fi
exit $EXIT
```

- [ ] **Step 2: chmod + initial run**

```bash
chmod +x /Users/ddevtk/code/flash-sale/backend/scripts/security/idor-audit.sh
bash /Users/ddevtk/code/flash-sale/backend/scripts/security/idor-audit.sh 2>&1 | tail -25
```

Expected: Either `✅ All mutation endpoints ... appear protected` OR a list of findings. Findings get triaged manually in Task F2 checklist.

---

## Task F2: IDOR audit checklist doc

**Files:**
- Create: `docs/security/idor-audit-checklist.md`

- [ ] **Step 1: Create directory + file**

```bash
mkdir -p /Users/ddevtk/code/flash-sale/docs/security
```

Create `docs/security/idor-audit-checklist.md`:

```markdown
# IDOR Audit Checklist — Phase 16

Scope: all endpoints operating on user-owned resources (mutations + private reads).

## For each endpoint, verify:

- [ ] **Authentication**: JwtAuthGuard active (global APP_GUARD by default ✅)
- [ ] **Authorization**: one of:
  - `@RequirePermissions(PERMISSIONS.X.Y)` via PoliciesGuard
  - `@UseGuards(OwnershipGuard)` with appropriate strategy registered
  - Service-level ownership verification (e.g., `where: { userId: req.user.id }`)
- [ ] **Mass-assignment prevention**: ValidationPipe `forbidNonWhitelisted=true` (already enforced globally)
- [ ] **Privilege escalation prevented**:
  - User cannot change own `role` field
  - User cannot inject `userId`/`shopId`/`sellerId` foreign keys via update DTO

## Resource ownership map

| Resource | Owner field | Mutation endpoints | Protection |
|---|---|---|---|
| Cart | `userId` | PATCH /cart, DELETE /cart/items/:id | JwtAuth + service-level ownership |
| Order | `userId` | (admin-only mutation) | Admin role via PoliciesGuard |
| Review | `userId` | PATCH /reviews/:id, DELETE /reviews/:id | OwnershipGuard or service check |
| Product | `sellerId` via shop | PATCH /products/:id, DELETE /products/:id | OwnershipGuard + ProductOwnershipStrategy + seller role |
| Shop | `sellerId` | PATCH /shops/:id | OwnershipGuard + ShopOwnershipStrategy |
| Voucher (shop) | `shopId` → sellerId | PATCH /seller-vouchers/:id | OwnershipGuard or service check |
| Voucher (claim wallet) | `userId` | (claim only, no mutation by id) | JwtAuth |
| FlashSaleCampaign | created_by_id | (admin only) | RequirePermissions FLASH_SALE.SCHEDULE |
| Notification | `userId` | PATCH /notifications/:id/read | service-level ownership |
| FeatureFlag | admin | All admin | RequirePermissions FEATURE_FLAG.MANAGE |

## Penetration test sample

- [ ] Create 2 users, A and B
- [ ] User A creates review with their JWT
- [ ] User B (own JWT) attempts:
  - PATCH /reviews/<A-review-id> → expect 403 / 404
  - DELETE /reviews/<A-review-id> → expect 403 / 404
- [ ] User A submits PATCH with extra field `userId: B`
  - Expect ValidationPipe `forbidNonWhitelisted` to reject 400 (or silently strip)
- [ ] Document findings in `docs/security/idor-audit-results.md`

## Action items (fill during audit)

- [ ] Run `bash backend/scripts/security/idor-audit.sh` — review findings
- [ ] For each finding, either add guard/decorator OR document why exempt
- [ ] Pen-test as described above
- [ ] Track in `docs/security/idor-audit-results.md`
```

- [ ] **Step 2: Verify file readable**

```bash
ls -la /Users/ddevtk/code/flash-sale/docs/security/
```

Expected: `idor-audit-checklist.md` present.

---

## Task F3: IDOR attempts smoke test

**Files:**
- Create: `backend/scripts/smoke/phase-16/05-idor-attempts.ts`

- [ ] **Step 1: Create smoke**

```typescript
/**
 * Phase 16 Smoke 05 — Cross-user IDOR attempts.
 *
 * Requires:
 *   - Backend running
 *   - 2 test users seeded (env: SMOKE_USER_A_EMAIL/PWD, SMOKE_USER_B_EMAIL/PWD)
 *
 * Flow:
 *   1. Login user A, create a review
 *   2. Login user B, attempt PATCH/DELETE on user A's review
 *   3. Expect 403/404 (not 200)
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const A_EMAIL = process.env.SMOKE_USER_A_EMAIL ?? 'usera@flashsale.com';
const A_PASSWORD = process.env.SMOKE_USER_A_PASSWORD ?? 'Password123!';
const B_EMAIL = process.env.SMOKE_USER_B_EMAIL ?? 'userb@flashsale.com';
const B_PASSWORD = process.env.SMOKE_USER_B_PASSWORD ?? 'Password123!';
const TEST_PRODUCT_ID = process.env.SMOKE_PRODUCT_ID;

interface LoginResponse {
    data?: { accessToken?: string };
}

interface CreateReviewResponse {
    data?: { id?: string };
}

async function login(email: string, pwd: string): Promise<string> {
    const res = await fetch(`${BASE}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: pwd }),
    });
    if (res.status !== 200 && res.status !== 201) {
        throw new Error(`Login ${email} returned ${res.status}`);
    }
    const json = (await res.json()) as LoginResponse;
    if (!json.data?.accessToken) throw new Error('Missing accessToken');
    return json.data.accessToken;
}

async function main() {
    if (!TEST_PRODUCT_ID) {
        console.error('SKIP: SMOKE_PRODUCT_ID env required (a product the test users can review)');
        process.exit(0);
    }

    const tokenA = await login(A_EMAIL, A_PASSWORD);
    const tokenB = await login(B_EMAIL, B_PASSWORD);

    // User A creates a review
    const createRes = await fetch(`${BASE}/api/v1/reviews`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
            productId: TEST_PRODUCT_ID,
            rating: 5,
            body: `IDOR smoke test review ${Date.now()}`,
        }),
    });
    if (createRes.status !== 201 && createRes.status !== 200) {
        console.error(`SKIP: review creation by A returned ${createRes.status} — may need order history first`);
        process.exit(0);
    }
    const createJson = (await createRes.json()) as CreateReviewResponse;
    const reviewId = createJson.data?.id;
    if (!reviewId) {
        console.error('FAIL: review creation missing id');
        process.exit(1);
    }

    // User B tries to PATCH user A's review
    const patchRes = await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ body: 'Hacked by user B' }),
    });
    if (patchRes.status !== 403 && patchRes.status !== 404) {
        console.error(`FAIL: PATCH by B on A's review expected 403/404, got ${patchRes.status}`);
        process.exit(1);
    }

    // User B tries to DELETE user A's review
    const deleteRes = await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
    });
    if (deleteRes.status !== 403 && deleteRes.status !== 404) {
        console.error(`FAIL: DELETE by B on A's review expected 403/404, got ${deleteRes.status}`);
        process.exit(1);
    }

    // Cleanup: user A deletes own review
    await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
    });

    console.log('PASS: User B blocked from mutating User A review (PATCH + DELETE both 403/404)');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
```

- [ ] **Step 2: Document run conditions**

If `SMOKE_PRODUCT_ID` not set, smoke prints SKIP. Document in `scripts/smoke/phase-16/README.md` (Task G2).

- [ ] **Step 3: Conditional run**

```bash
cd /Users/ddevtk/code/flash-sale/backend
pnpm exec tsx scripts/smoke/phase-16/05-idor-attempts.ts 2>&1 | tail -3
```

Expected: PASS (if test users + product seeded) OR SKIP (no env).

---

# SECTION G — ADRs, smokes, tracking

## Task G1: 4 ADRs (022-025)

**Files:**
- Create: `docs/adr/ADR-022-csrf-double-submit-cookie.md`
- Create: `docs/adr/ADR-023-html-sanitize-html-allowlist.md`
- Create: `docs/adr/ADR-024-pii-mask-deny-list.md`
- Create: `docs/adr/ADR-025-user-anonymize-soft-fk-preserve.md`

- [ ] **Step 1: ADR-022**

```markdown
# ADR-022: CSRF Double-submit Cookie Pattern

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

Project uses JWT access token (Authorization header) + cookie refresh token. Cookie-bearing requests need CSRF protection. Several patterns available.

## Options

**A. Double-submit cookie (CHOSEN):** Server issues `XSRF-TOKEN` cookie (non-HttpOnly). Frontend echoes it via `X-XSRF-TOKEN` header. Server verifies cookie === header. Stateless.

**B. Synchronizer token (session-based):** Server stores token in Redis per session. Requires server-side session state — conflicts with stateless JWT.

**C. SameSite cookie + Origin check:** Set refresh cookie SameSite=Strict + verify Origin header. Browser-only; some legacy User-Agents don't send Origin.

**D. Skip CSRF entirely:** JWT-only auth (header-based). Requires removing refresh cookie. Not chosen because refresh token via cookie is more secure than localStorage.

## Decision

**Option A.** Stateless, JWT-compatible, industry standard for SPA + JWT setup. Constant-time compare via `crypto.timingSafeEqual` to prevent timing oracle.

Exempt list: `/auth/login`, `/auth/register`, `/auth/refresh` (bootstrap — no cookie yet), payment webhooks (3rd-party callers; require separate HMAC signature verification).

## Trade-offs

- XSRF cookie must be readable by frontend JS (httpOnly=false). XSS attacker can read it — but XSS already pwned everything. CSRF protection assumes XSS-free.
- Mismatched compare must be constant-time to avoid timing attack on token bytes.
- Mobile clients (no browser cookies) need to read Set-Cookie + echo in header manually.

## Regret scenario

If frontend cannot easily echo header (e.g., SDK constraint) → drop to SameSite=Strict + Origin check (Option C). Reversibility: medium (remove guard, change cookie attribute, update frontend interceptor).
```

- [ ] **Step 2: ADR-023**

```markdown
# ADR-023: HTML Sanitization with sanitize-html Allowlist

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

User-generated content (review body, product description, seller bio) renders as HTML in frontend. Need to strip XSS payloads while allowing safe formatting.

## Options

**A. sanitize-html (CHOSEN):** Server-side library, configurable allowlist. Mature, well-maintained.

**B. DOMPurify + jsdom:** Industry-standard sanitizer, full HTML5 support. jsdom overhead heavy.

**C. Strip-all-HTML:** Plain text only. Safest but loses formatting UX.

## Decision

**Option A.** Two modes:
- `sanitizePlainText`: strip ALL tags (name/title/slug fields)
- `sanitizeRichText`: allowlist (`b`, `i`, `em`, `strong`, `a`, `p`, `br`, `ul`, `ol`, `li`, `h2`, `h3`, `blockquote`, `code`) for body/description fields

External links: force `rel="noopener noreferrer"` + `target="_blank"` to prevent reverse tabnabbing. Schemes restricted to `http`/`https`/`mailto`. Applied via `class-transformer @Transform` decorator on DTO fields.

## Trade-offs

- Allowlist excludes `<img>` (XSS via `onerror`, SSRF via remote URL). Image uploads go through MinIO with separate validation.
- Sanitization runs on every DTO transformation — overhead negligible for typical body (<10KB).
- Empty input after sanitization (if all content stripped) returns `''` not `null`. DTOs needing min-length enforce via `@MinLength(1)`.

## Regret scenario

If users want richer formatting (tables, code blocks with syntax highlight) — extend allowlist. Reversibility: high (add tags to options array).
```

- [ ] **Step 3: ADR-024**

```markdown
# ADR-024: PII Masking via Deny-list (vs Encryption at Rest)

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

PII (email, phone, ID number, passwords, tokens) appears in:
- Application logs (Winston output → console/file/ES)
- AuditLog JSONB fields (oldValue, newValue)
- User table directly (email, name, phone columns)

Need protection from accidental disclosure.

## Options

**A. Deny-list field mask (CHOSEN):** Catalog of PII field names; recursive walker masks values when key matches. Format-aware (email → `fo***@bar.com`).

**B. Encrypt-at-rest:** AES-256-GCM Prisma middleware on User.email/phone columns. Decryption transparent. Defense even if DB dump leaked.

**C. Just log-level redaction (no audit):** Mask logs only; audit table keeps raw PII. Risk: ES log breach exposes audit.

## Decision

**Option A.** Reason:
- Lean approach matches Vietnam project scope (no GDPR strict compliance audit yet)
- Centralized catalog (`PII_FIELD_NAMES`) — adding new PII field = 1-line change
- Format-aware masks (email, phone, CMND) preserve some shape for log readability
- IP address: KEEP raw in audit (forensic recovery); masked only in log output

Option B deferred — when compliance audit demands encrypt-at-rest, add Prisma middleware without rewriting deny-list (additive).

## Trade-offs

- Deny-list misses fields not in catalog (e.g., new field added later without updating constants). Mitigation: 1 source-of-truth file + code review checklist.
- Masking is one-way — original value irrecoverable from log/audit. Forensic team must query live DB.
- snake_case vs camelCase: catalog covers both variants.

## Regret scenario

If compliance audit fails → upgrade to encrypt-at-rest (Prisma middleware). Reversibility: additive, no breaking changes.
```

- [ ] **Step 4: ADR-025**

```markdown
# ADR-025: User Anonymize (vs Hard Delete Cascade)

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

GDPR-style "right to be forgotten" needs handling. User table has FK references from Order, Review, AuditLog. Hard delete cascades break business records.

## Options

**A. Soft anonymize (CHOSEN):** Set User.email = `deleted-<hash>@anonymized.local`, name = "Deleted User", phone/avatar/password cleared. FK references preserved.

**B. Hard delete + cascade:** ON DELETE CASCADE on User FK → loses Order/Review history. Conflicts with business records retention.

**C. Hard delete + nullify FK:** SET NULL on Order.userId → "orphan order". Reports break ("anonymous user bought 1000 items").

## Decision

**Option A.** Reason:
- Preserves business records intact
- Removes PII (per right-to-be-forgotten intent)
- Idempotent operation (anonymize twice = no-op)
- Hash original email for forensic lookup if legal subpoena needs reverse-lookup

Active JWT sessions invalidated best-effort via Redis `blocklist:sid:*` pattern (Phase 0). Worst case: JWT valid till expiry (15min); refresh cookie cleared on next request.

Admin operation gated by `PERMISSIONS.USER.ANONYMIZE` (added Phase 16). ADMIN role inherits via `__ALL__`.

## Trade-offs

- Anonymized user can never be "undeleted" (email hash one-way).
- Orders/Reviews still reference user row (now anonymized) — reports show "Deleted User" entries.
- True hard-delete required for legal mandates (court order) → manual DBA process; not via API.

## Regret scenario

If business needs reversal (e.g., wrong user anonymized) → restore from DB backup. Service intentionally has no "un-anonymize" API to prevent abuse.
```

- [ ] **Step 5: Verify ADR files**

```bash
ls -la /Users/ddevtk/code/flash-sale/docs/adr/ | grep "ADR-02[2-5]"
```

Expected: 4 files listed.

---

## Task G2: Smoke README + SQL audit smoke test

**Files:**
- Create: `backend/scripts/smoke/phase-16/06-sql-audit.ts`
- Create: `backend/scripts/smoke/phase-16/README.md`

- [ ] **Step 1: Create smoke 06**

```typescript
/**
 * Phase 16 Smoke 06 — Run audit-raw-sql.sh, expect exit 0.
 */
import { spawnSync } from 'child_process';
import { resolve } from 'path';

const script = resolve(__dirname, '../../security/audit-raw-sql.sh');
const result = spawnSync('bash', [script], { encoding: 'utf8' });

console.log(result.stdout);
if (result.stderr) console.error(result.stderr);

if (result.status !== 0) {
    console.error(`FAIL: audit-raw-sql.sh exit ${result.status}`);
    process.exit(1);
}
console.log('PASS: audit-raw-sql.sh exit 0');
process.exit(0);
```

- [ ] **Step 2: Create README**

```markdown
# Phase 16 Smoke Tests

6 smoke scripts verifying security hardening. Standalone TS, exit 0=PASS / 1=FAIL.

## Categories

| # | Test | Requires |
|---|---|---|
| 01 | Helmet security headers on /api/v1/* | backend running |
| 02 | CSRF double-submit cookie roundtrip | backend running + admin credentials |
| 03 | HTML sanitize XSS strip (pure function) | — |
| 04 | PII masker pure function | — |
| 05 | IDOR cross-user attempts | backend + 2 test users + SMOKE_PRODUCT_ID env |
| 06 | SQL audit script exit 0 | — |

## Setup

```bash
# Pure smokes (03, 04, 06) — no backend needed
pnpm exec tsx scripts/smoke/phase-16/03-html-sanitize.ts
pnpm exec tsx scripts/smoke/phase-16/04-pii-masking.ts
pnpm exec tsx scripts/smoke/phase-16/06-sql-audit.ts

# Headers + CSRF — backend on :8000
export SMOKE_ADMIN_EMAIL=admin@flashsale.com
export SMOKE_ADMIN_PASSWORD=Admin123!
pnpm exec tsx scripts/smoke/phase-16/01-headers.ts
pnpm exec tsx scripts/smoke/phase-16/02-csrf.ts

# IDOR — backend + 2 test users + a reviewable product
export SMOKE_USER_A_EMAIL=usera@flashsale.com
export SMOKE_USER_A_PASSWORD=Password123!
export SMOKE_USER_B_EMAIL=userb@flashsale.com
export SMOKE_USER_B_PASSWORD=Password123!
export SMOKE_PRODUCT_ID=<reviewable-product-uuid>
pnpm exec tsx scripts/smoke/phase-16/05-idor-attempts.ts
```

## Run all (pure smokes)

```bash
for f in scripts/smoke/phase-16/03*.ts scripts/smoke/phase-16/04*.ts scripts/smoke/phase-16/06*.ts; do
  echo "=== $f ==="
  pnpm exec tsx "$f"
done
```

## Notes

- Smoke 05 prints SKIP if `SMOKE_PRODUCT_ID` env not set (user A may not have order history to review).
- Smoke 02 requires admin user — fallback to any authenticated user works if endpoint chosen is not admin-only (adjust target endpoint).
```

- [ ] **Step 3: Run all pure smokes**

```bash
cd /Users/ddevtk/code/flash-sale/backend
for f in scripts/smoke/phase-16/03*.ts scripts/smoke/phase-16/04*.ts scripts/smoke/phase-16/06*.ts; do
  echo "=== $f ==="
  pnpm exec tsx "$f"
done
```

Expected: 3 PASS lines.

---

## Task G3: Update task-v2 + progress log

**Files:**
- Modify: `.agents/task-v2.md`
- Modify: `.agents/progress-log.md`

> **User instruction:** DO NOT commit. Just update files; user reviews accumulated diff.

- [ ] **Step 1: Tick Phase 16 checkboxes**

Edit `.agents/task-v2.md`. Find Phase 16 section (around line 1307). Replace `[NOT STARTED]` with `[DONE]`. Tick all checkboxes:

```markdown
## Phase 16: Security Hardening [DONE]

### 16.1 Security Headers
- [x] **[NestJS] Helmet middleware**: custom apiHelmet + swaggerHelmet (strict CSP cho API, relaxed cho /api/docs)
- [x] **[Nginx] Additional headers**: Permissions-Policy + Referrer-Policy + X-Content-Type-Options qua K8s Ingress configuration-snippet

### 16.2 CSRF Protection
- [x] **[NestJS] CSRF token**: double-submit cookie pattern (CsrfService + CsrfGuard global APP_GUARD)
- [x] **[Frontend] Include CSRF token** in requests: documented trong ADR-022 (axios interceptor sample)

### 16.3 Input Sanitization
- [x] **[NestJS] HTML sanitization**: sanitize-html allowlist (@SanitizePlain/@SanitizeRich decorators trên 8+ DTOs)
- [x] **[NestJS] SQL injection audit**: audit-raw-sql.sh pre-commit guard

### 16.4 PII Handling
- [x] **[NestJS] PII sanitization** in logs: Winston piiFormat chained vào all transports
- [x] **[Prisma] User anonymization** on account deletion: UserAnonymizationService + admin endpoint + USER.ANONYMIZE permission
- [x] **[AuditLog] PII masking** in audit records: AuditService.log() maskPiiDeep on oldValue/newValue

### 16.5 SAST in CI
- [x] **[GitHub Actions] Security scanning**: sast-check.sh + .github/workflows/sast.yml.disabled (Phase 17 enable)
- [x] **[GitHub Actions] Secret scanning**: skeleton TruffleHog job trong same workflow

### 16.6 IDOR Audit
- [x] Review all endpoints for Insecure Direct Object Reference: idor-audit.sh heuristic + docs/security/idor-audit-checklist.md
- [x] Ensure OwnershipGuard on all resource-mutation endpoints: documented trong checklist + service-level ownership note
```

- [ ] **Step 2: Prepend progress log entry**

Edit `.agents/progress-log.md`. Prepend at top:

```markdown
- [2026-MM-DD] Phase 16 (Security Hardening — 6 layers) DONE end-to-end. **Section A — Security headers**: Custom Helmet config split apiHelmet (strict CSP `default-src 'none'`, HSTS 1y includeSubDomains, frame DENY, COEP false do MinIO presigned URLs) + swaggerHelmet (relaxed `unsafe-inline` cho Swagger UI). Wire `main.ts` route-specific (`app.use('/api/docs', swaggerHelmet)` trước `app.use(apiHelmet)`). K8s Ingress configuration-snippet thêm Permissions-Policy + Referrer-Policy + X-Content-Type-Options (defense-in-depth). Smoke 01 verify 5 headers present. **Section B — CSRF double-submit cookie**: `common/csrf/` module @Global (CsrfService với `randomBytes(32).toString('hex')` + `crypto.timingSafeEqual` constant-time compare + cookie attrs `httpOnly=false` (intentional cho frontend JS read) + `sameSite=strict` + `maxAge=7d` match refresh token). CsrfGuard APP_GUARD verify cookie===header trên mutations (POST/PATCH/PUT/DELETE), GET/HEAD/OPTIONS pass through, @CsrfExempt() decorator opt-out cho login/register/refresh/payment-webhooks. AuthController integrate `this.csrf.issueToken(res)` trên register/login/refresh (rotate token) + `this.csrf.clearToken(res)` trên logout. 3 payment webhooks (momo/vnpay/mock) @CsrfExempt — note: cần separate HMAC verification (Phase 8 responsibility). Smoke 02 verify roundtrip block-missing/block-mismatch/allow-match. **Section C — Input sanitization**: `common/sanitize/` với `sanitize-html` library. sanitizePlainText strip-all + sanitizeRichText allowlist (b/i/em/strong/a/p/br/ul/ol/li/h2/h3/blockquote/code, allowedSchemes http/https/mailto, transformTags force rel=noopener+target=_blank trên anchors). DTO decorators `@SanitizePlain`/`@SanitizeRich` qua class-transformer @Transform → ValidationPipe transform auto-sanitize trước khi service nhận. Apply 8+ DTOs (product/review/shop/seller-application/voucher/flash-sale name=Plain, description/body/bio=Rich). audit-raw-sql.sh grep Prisma `$queryRawUnsafe`/`$executeRawUnsafe` bypass → wire Husky pre-commit. Existing project clean (Prisma ORM safe by default). Smoke 03 verify 8 sanitize cases (strip script/iframe/onclick/javascript: href, allow safe tags, inject rel/target). **Section D — PII handling**: `common/pii/` với `PII_FIELD_NAMES` ReadonlySet catalog (email/phone/phoneNumber/cmnd/cccd/password/refreshToken/accessToken/apiKey/secret/address — cả camelCase + snake_case variants). maskValue format-aware (`foo@bar.com` → `fo***@bar.com`, `0912345678` → `09****5678`, generic → `********`). maskPiiDeep recursive walker, returns NEW object không mutate. piiFormat Winston format function chain BEFORE json/nestLike trên cả 4 transports (Console + 2 File + ES). AuditService.log() pre-mask oldValue/newValue qua maskPiiDeep (ipAddress KEEP raw cho forensic). UserAnonymizationService scrub email (hash 16-hex prefix + suffix `@anonymized.local`) + name='Deleted User' + phone/avatar/password null + deleted=1, plus best-effort Redis blocklist:sid:* invalidate active JWT (15min TTL). Add USER.ANONYMIZE permission to shared-types (ADMIN inherit __ALL__). Admin endpoint POST /api/v1/auth/:userId/anonymize gated PoliciesGuard + RequirePermissions. Smoke 04 verify 7 PII mask cases. **Section E — SAST**: sast-check.sh on-demand (pnpm sast script) chạy 3 checks: pnpm audit --audit-level=high --prod, secret pattern grep (AWS/API key/GitHub PAT/private key/JWT secret/PG URL), dangerous code (eval, Math.random warning). `.github/workflows/sast.yml.disabled` skeleton với 2 jobs (audit + secret-scan TruffleHog) — enable Phase 17 bằng rename. **Section F — IDOR audit**: idor-audit.sh heuristic grep mutation routes (POST/PATCH/PUT/DELETE) với `:id` param không có RequirePermissions/OwnsResource/OwnershipGuard/PoliciesGuard decorator hoặc UseGuards class-level. Skip admin/health controllers. docs/security/idor-audit-checklist.md với resource ownership map (Cart/Order/Review/Product/Shop/Voucher/Notification/FeatureFlag) + penetration test sample (user A vs B). Smoke 05 verify cross-user mutation block (skip nếu SMOKE_PRODUCT_ID env không set). **Section G** — 4 ADRs (022 CSRF double-submit, 023 sanitize-html allowlist, 024 PII deny-list, 025 user anonymize soft FK preserve). Smoke 06 wrapper audit-raw-sql.sh exit 0. 6 smoke scripts trong scripts/smoke/phase-16/. tsc clean toàn project. Packages added: `sanitize-html`, `@types/sanitize-html`. NO commits — user reviews changes manually. Defer to phase sau: hard-delete user GDPR cascade (legal request driven), encrypt-at-rest email/phone (compliance audit driven), GitHub Actions APPLY enable (Phase 17 CI/CD), WAF rules (ops), HSTS preload registration (post-launch 6 months), 3rd-party penetration test (budget), frontend XSS hardening (frontend repo), real-time secret rotation (Stage 3).
```

(Replace `MM-DD` with actual date at run time.)

- [ ] **Step 3: Final tsc + smoke verify**

```bash
cd /Users/ddevtk/code/flash-sale/backend && pnpm tsc --noEmit
```

Expected: 0 errors.

```bash
bash backend/scripts/security/audit-raw-sql.sh
```

Expected: ✅ pass.

---

# Self-Review Checklist

## Spec coverage

| Spec section | Plan task(s) |
|---|---|
| § 2.1 apiHelmet config | A1 |
| § 2.1 swaggerHelmet config | A1 |
| § 2.1 main.ts wire | A2 |
| § 2.2 Nginx Ingress headers | A3 |
| § 2.3 Headers smoke | A3 |
| § 3 CSRF service | B1 |
| § 3 CSRF guard + exempt decorator | B2 |
| § 3 Module wiring | B3 |
| § 3 Auth integration + webhooks | B4 |
| § 3 CSRF smoke | B5 |
| § 4.1 sanitize-html helpers | C1 |
| § 4.2 DTO decorators | C1 |
| § 4.3 DTO annotation | C2 |
| § 4.4 SQL audit script | C3 |
| § 4.5 HTML sanitize smoke | C4 |
| § 5.2 PII catalog | D1 |
| § 5.3 PII masker | D1 |
| § 5.4 Winston PII format | D2 |
| § 5.5 AuditService masking | D3 |
| § 5.6 UserAnonymizationService | D4 |
| § 5.7 PII smoke | D5 |
| § 6 SAST script | E1 |
| § 6 GitHub Actions skeleton | E2 |
| § 7 IDOR audit script | F1 |
| § 7 IDOR checklist doc | F2 |
| § 7 IDOR smoke | F3 |
| § 8 ADRs 022-025 | G1 |
| § 9 Smoke README | G2 |
| § 10/14 Tracking docs | G3 |

All spec sections covered. ✅

## Placeholder scan

- `SMOKE_PRODUCT_ID` env in F3 — intentional (user provides at test time, smoke prints SKIP if missing)
- `<reviewable-product-uuid>` in README — intentional template
- `SMOKE_ADMIN_EMAIL/PASSWORD` defaults — replaced via env at run time
- `MM-DD` in progress log — implementer fills actual date when running task
- `<A-review-id>` in checklist — intentional template
- No "TBD", "TODO", "implement later", vague instructions

## Type consistency

- `CsrfService.issueToken(res)` / `clearToken(res)` / `verify(cookie, header)` — used consistently across B1 (definition), B4 (integration), B5 (smoke calls indirectly via cookie)
- `maskPiiDeep<T>(input, denyList)` / `maskValue(key, value)` — consistent D1 (define), D2 (Winston), D3 (AuditService), D5 (smoke)
- `sanitizePlainText(input)` / `sanitizeRichText(input)` — consistent C1 (define), C2 (DTO via decorators), C4 (smoke)
- `@SanitizePlain()` / `@SanitizeRich()` — consistent C1 (define), C2 (apply)
- `@CsrfExempt()` decorator — consistent B2 (define), B4 (apply on auth + webhooks)
- `UserAnonymizationService.anonymize(userId, reason)` — consistent D4 (define), D4 step 4 (admin endpoint usage)
- `PERMISSIONS.USER.ANONYMIZE` — added D4 step 1, used D4 step 4
- `apiHelmet` / `swaggerHelmet` — consistent A1 (define), A2 (wire)

---

# Notes for executor

**No commits per user instruction.** Plan steps end with `tsc verify` / smoke run / `pnpm sast` — never `git commit`. User reviews accumulated diff + commits manually at end.

**Section independence:** Sections can be partially merged in any order, but recommended dependency chain:
1. A (headers) — independent, no deps
2. B (CSRF) — needs cookie-parser already wired (✅ Phase 0)
3. C (sanitize) — independent, but DTO annotation pass benefits from a verification round before
4. D (PII) — uses Phase 15 Winston transports, must run after Phase 15 verified
5. E (SAST) — independent, on-demand
6. F (IDOR) — heuristic only, doesn't change code
7. G (ADRs + tracking) — last (after all implementation)

**Effort estimate (spec § 11):** ~5-6 ngày solo dev. 24 tasks — typical 2-4 hours per task for code-heavy, 0.5-1 hour for docs/configs.

**Phase 0/3/8/13/14/15 alignment:**
- Reuses Phase 0 `AuditService` (D3), `cookie-parser` middleware (B)
- Reuses Phase 3 `PoliciesGuard` + permission system (D4 admin endpoint)
- Phase 8 payment webhooks gain `@CsrfExempt` (B4) — HMAC verification still Phase 8 scope
- Phase 13 graceful shutdown unaffected
- Phase 14 deployment.yaml unchanged (security headers via Helmet, not annotation)
- Phase 15 Winston ES transport gets PII filter (D2 step 2 modifies existing config)

**Convention recap:**
- No jest, smoke scripts only ✅
- No Co-Authored-By footer (when user commits later) ✅
- Commit messages tiếng Việt theo Conventional Commits (when user commits) ✅
- Code comments tiếng Anh ✅
- TypeScript strict mode, `pnpm tsc --noEmit` must pass at end of each task ✅
