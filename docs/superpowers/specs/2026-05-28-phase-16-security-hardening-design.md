# Phase 16 — Security Hardening (Design Spec)

> **Status:** Approved brainstorm (2026-05-28). Implementation plan tách riêng sau.
> **Stage:** 2 — Production Hardening
> **Dependencies:** Phase 0 (AuditService), Phase 3 (Authz module — PoliciesGuard/OwnershipGuard), Phase 8 (Payment webhooks), Phase 14 (Feature flags + K8s), Phase 15 (Observability — Winston logger)
> **Stack:** NestJS 11, Express helmet, class-transformer, sanitize-html, Husky, GitHub Actions (defer to Phase 17)
> **User instruction:** DO NOT commit spec or implementation files — user reviews accumulated diff and commits manually.

---

## 0. Mục tiêu

Cuối Phase 16 hệ thống có 6 layers security hardening:

1. **Security headers** — Helmet custom config + Nginx layer (defense-in-depth)
2. **CSRF protection** — Double-submit cookie pattern (stateless, JWT-compatible)
3. **Input sanitization** — `sanitize-html` qua DTO transformer + SQL injection audit script
4. **PII handling** — Winston log redact + AuditLog masking + UserAnonymizationService
5. **SAST in CI** — Local scripts + GitHub Actions skeleton (defer apply to Phase 17)
6. **IDOR audit** — Heuristic script + manual checklist + OwnershipGuard verification

**Out of scope** (defer):
- Hard-delete user với cascade Orders/Reviews (legal request driven)
- Encrypt-at-rest fields email/phone (compliance audit driven)
- WAF rules (operational, edge)
- HSTS preload list registration (post-launch 6 months)
- GitHub Actions APPLY enable (Phase 17 CI/CD)
- 3rd-party penetration test (pre-launch budget)
- Frontend XSS hardening (frontend repo separate)
- Real-time secret rotation (Stage 3)

---

## 1. Decisions chốt

| | Choice | Rationale |
|---|---|---|
| Scope | 1 spec đầy đủ (6 sub-sections) | Cohesion "security hardening" 1 package, tương tự Phase 14/15 |
| CSRF | Double-submit cookie pattern | Stateless, JWT-compatible, không cần Redis session storage |
| HTML sanitize | `sanitize-html` library với allowlist | Server-side robust, configurable; áp qua `class-transformer @Transform` decorator |
| PII | Lean: log mask + audit redact + anonymize on delete | Đủ cho Vietnam project; full GDPR over-engineered |
| CSP | Strict cho API + relaxed cho `/api/docs` | Defense-in-depth ngay cả khi API JSON-only; Swagger UI cần inline scripts |

---

## 2. Security Headers (Section 1)

### 2.1 Custom Helmet config

Replace `app.use(helmet())` mặc định bằng custom config:

**File:** `backend/src/common/middleware/security-headers.ts`

```typescript
import helmet from 'helmet';

/** Strict policy cho API endpoints — JSON only, no inline scripts/styles. */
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
        preload: false, // enable when HSTS preload registered (post-launch)
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hidePoweredBy: true,
    // COEP strict breaks MinIO presigned URLs — disable.
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
});

/** Relaxed policy cho Swagger UI (`/api/docs`) — requires inline scripts/styles. */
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

Wire `main.ts`:

```typescript
// Route-specific Helmet BEFORE general
app.use('/api/docs', swaggerHelmet);
app.use(apiHelmet);
app.use(cookieParser());
```

### 2.2 Nginx Ingress layer (K8s)

Edit `deploy/k8s/base/ingress.yaml` annotation:

```yaml
nginx.ingress.kubernetes.io/configuration-snippet: |
    more_set_headers "Permissions-Policy: geolocation=(), camera=(), microphone=(), payment=(self), interest-cohort=()";
    more_set_headers "X-Content-Type-Options: nosniff";
    more_set_headers "Referrer-Policy: strict-origin-when-cross-origin";
```

Defense-in-depth: same headers ở 2 lớp (app + edge). Permissions-Policy chặn browser API mà API không dùng.

### 2.3 Smoke test

`backend/scripts/smoke/phase-16/01-headers.ts` — assert presence của:
- `Content-Security-Policy: default-src 'none'; ...`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Content-Type-Options: nosniff`

---

## 3. CSRF Protection (Section 2)

### 3.1 Flow

```
Login:
1. POST /auth/login → 200 OK
   Set-Cookie: refreshToken=<jwt>; HttpOnly; Secure; SameSite=Lax
   Set-Cookie: XSRF-TOKEN=<random-32-bytes-hex>; Secure; SameSite=Strict
   (XSRF-TOKEN NOT HttpOnly — frontend reads it)

Frontend (Axios):
1. Read XSRF-TOKEN cookie
2. On mutation (POST/PATCH/DELETE) → header X-XSRF-TOKEN: <value>

Backend CsrfGuard:
1. GET/HEAD/OPTIONS → skip
2. Mutations → compare cookie vs header (constant-time)
   - Match → allow
   - Mismatch/missing → 403 ForbiddenException
3. Exempt: /auth/login, /auth/register, /auth/refresh, webhooks
```

### 3.2 Files

```
backend/src/common/csrf/
├── csrf.module.ts                 # @Global module
├── csrf.service.ts                # generate token + cookie helpers
├── csrf.guard.ts                  # APP_GUARD verify
├── csrf-exempt.decorator.ts       # @CsrfExempt() opt-out
└── csrf.constants.ts              # COOKIE_NAME, HEADER_NAME, TOKEN_BYTES
```

### 3.3 `csrf.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import { Response } from 'express';

export const CSRF_COOKIE_NAME = 'XSRF-TOKEN';
export const CSRF_HEADER_NAME = 'x-xsrf-token';
export const CSRF_TOKEN_BYTES = 32;
export const CSRF_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7d

@Injectable()
export class CsrfService {
    issueToken(res: Response): string {
        const token = randomBytes(CSRF_TOKEN_BYTES).toString('hex');
        res.cookie(CSRF_COOKIE_NAME, token, {
            httpOnly: false, // intentional — frontend JS must read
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

    /** Constant-time compare — prevent timing oracle attack. */
    verify(cookieValue: string, headerValue: string): boolean {
        if (!cookieValue || !headerValue) return false;
        if (cookieValue.length !== headerValue.length) return false;
        try {
            return timingSafeEqual(Buffer.from(cookieValue), Buffer.from(headerValue));
        } catch {
            return false;
        }
    }
}
```

### 3.4 `csrf.guard.ts`

```typescript
import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import {
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    CsrfService,
} from './csrf.service';
import { CSRF_EXEMPT_KEY } from './csrf-exempt.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly csrf: CsrfService,
    ) {}

    canActivate(context: ExecutionContext): boolean {
        if (context.getType() !== 'http') return true;

        const req = context.switchToHttp().getRequest<Request>();
        if (SAFE_METHODS.has(req.method)) return true;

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

### 3.5 Exempt list

`@CsrfExempt()` decorator applied to:
- `POST /api/v1/auth/login` — no cookie yet
- `POST /api/v1/auth/register` — no cookie yet
- `POST /api/v1/auth/refresh` — refresh token signature check
- Payment webhooks: MoMo IPN, VNPay return — 3rd-party calls (note: separate HMAC signature verification required, defer to Phase 8 review)

### 3.6 Module wiring

```typescript
// csrf.module.ts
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

Register trong AppModule. Guard order: JwtAuthGuard → RateLimitGuard → FeatureFlagGuard → **CsrfGuard** → PoliciesGuard.

### 3.7 Issue token on auth success

Edit `auth.controller.ts`:

```typescript
@Post('login')
@Public()
@CsrfExempt()
async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto);
    this.csrf.issueToken(res);
    return result;
}
```

Same cho `register`, `refresh`. Inject `CsrfService` qua DI (Global module).

### 3.8 Smoke test

`backend/scripts/smoke/phase-16/02-csrf.ts`:
- POST `/api/v1/admin/feature-flags` without cookie → 403
- Login → grab XSRF-TOKEN → POST với header X-XSRF-TOKEN → 201
- Login → POST với mismatched header → 403

---

## 4. Input Sanitization (Section 3)

### 4.1 Sanitize helpers

**File:** `backend/src/common/sanitize/sanitize.ts`

```typescript
import sanitizeHtml, { IOptions } from 'sanitize-html';

/** Strip ALL HTML — use for short fields (name, title, slug). */
export function sanitizePlainText(input: string | null | undefined): string {
    if (input == null) return '';
    return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} }).trim();
}

/** Allow safe formatting — use for body/description fields. */
const RICH_TEXT_OPTIONS: IOptions = {
    allowedTags: [
        'b', 'i', 'em', 'strong', 'a', 'p', 'br',
        'ul', 'ol', 'li', 'h2', 'h3', 'blockquote', 'code',
    ],
    allowedAttributes: {
        a: ['href', 'title', 'rel'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href'],
    transformTags: {
        // Reverse tabnabbing prevention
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

### 4.2 DTO decorators

**File:** `backend/src/common/sanitize/sanitize.decorators.ts`

```typescript
import { Transform } from 'class-transformer';
import { sanitizePlainText, sanitizeRichText } from './sanitize';

export const SanitizePlain = () =>
    Transform(({ value }) =>
        typeof value === 'string' ? sanitizePlainText(value) : value,
    );

export const SanitizeRich = () =>
    Transform(({ value }) =>
        typeof value === 'string' ? sanitizeRichText(value) : value,
    );
```

### 4.3 Apply to existing DTOs

Audit + annotate target DTOs:

| File | Fields | Decorator |
|---|---|---|
| `modules/product/dto/create-product.dto.ts` | `name`, `slug` | `@SanitizePlain` |
| `modules/product/dto/create-product.dto.ts` | `description` | `@SanitizeRich` |
| `modules/review/dto/create-review.dto.ts` | `body` | `@SanitizeRich` |
| `modules/shop/dto/update-shop.dto.ts` | `name` | `@SanitizePlain` |
| `modules/shop/dto/update-shop.dto.ts` | `description`, `bio` | `@SanitizeRich` |
| `modules/seller-application/dto/*.ts` | `bio`, `aboutShop` | `@SanitizeRich` |
| `modules/voucher/dto/*.ts` | `name` (Plain), `description` (Rich) | mixed |
| `modules/flash-sale/dto/create-campaign.dto.ts` | `name` (Plain), `description` (Rich) | mixed |

Implementer reads each file + adds decorator preserving existing class-validator chain.

### 4.4 SQL injection audit

**File:** `backend/scripts/security/audit-raw-sql.sh`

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
echo "Raw query call sites:"
grep -rEn '\$(query|execute)Raw(Unsafe)?\(' "$SRC_DIR" --include='*.ts' | grep -v '\.spec\.ts' || echo "  (none found)"
echo ""

unsafe_matches=$(grep -rEn '\$(query|execute)RawUnsafe\(' "$SRC_DIR" --include='*.ts' || true)
if [[ -n "$unsafe_matches" ]]; then
    printf "${RED}❌ DANGEROUS:${NC} \$queryRawUnsafe bypass parameterization\n"
    echo "$unsafe_matches" | sed 's/^/   /'
    EXIT=1
fi

if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SQL injection audit passed.${NC}\n"
fi
exit $EXIT
```

Wire vào `.husky/pre-commit`:

```bash
# Phase 16 — Raw SQL audit
bash backend/scripts/security/audit-raw-sql.sh || {
    echo "SQL audit failed. Use \$queryRaw\`...\${var}...\` tagged template; avoid \$queryRawUnsafe."
    exit 1
}
```

### 4.5 Smoke test

`backend/scripts/smoke/phase-16/03-html-sanitize.ts`:
- Create review với `<script>alert(1)</script><p>Real</p>` → DB stored chỉ `<p>Real</p>`
- Create review với `<a href="javascript:alert(1)">click</a>` → href stripped
- Create review với `<a href="https://x.com">link</a>` → `rel="noopener noreferrer" target="_blank"` injected

---

## 5. PII Handling (Section 4)

### 5.1 Three layers

| Layer | What | When |
|---|---|---|
| **Log redaction** | Mask PII trong Winston output (console/file/ES) | Mỗi log call |
| **AuditLog masking** | Strip PII keys khỏi `oldValue`/`newValue` JSONB | Khi `AuditService.log()` |
| **User anonymization** | Soft-delete với hash email, scrub name/phone | Admin operation hoặc compliance request |

### 5.2 PII fields catalog

**File:** `backend/src/common/pii/pii.constants.ts`

```typescript
export const PII_FIELD_NAMES: ReadonlySet<string> = new Set([
    // Identifiers
    'email',
    'phone',
    'phoneNumber',
    'phone_number',
    'idNumber',
    'cmnd',
    'cccd',
    // Secrets
    'password',
    'passwordHash',
    'refreshToken',
    'accessToken',
    'token',
    'jwt',
    'apiKey',
    'secret',
    // Personal data
    'address',
    'streetAddress',
]);

// IP kept raw in audit (forensic), masked only in log output
export const PII_LOG_ONLY_MASK: ReadonlySet<string> = new Set(['ipAddress', 'ip']);
```

### 5.3 PII masker

**File:** `backend/src/common/pii/pii.masker.ts`

```typescript
import { PII_FIELD_NAMES } from './pii.constants';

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

export function maskPiiDeep<T>(input: T, denyList: ReadonlySet<string> = PII_FIELD_NAMES): T {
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

### 5.4 Winston PII format

**File:** `backend/src/common/pii/winston-pii.format.ts`

```typescript
import { format } from 'winston';
import { maskPiiDeep } from './pii.masker';

export const piiFormat = format((info) => {
    const cleaned = maskPiiDeep(info);
    return cleaned as typeof info;
});
```

Update `winston.config.ts` — chain `piiFormat()` BEFORE other formats trên cả 3 transports (Console + File + ES).

### 5.5 AuditService masking

Edit `audit.service.ts`:

```typescript
import { maskPiiDeep } from 'src/common/pii/pii.masker';

log(entry: AuditEntry): void {
    const correlationId = RequestContext.getCorrelationId();
    const ipAddress = RequestContext.getIp();
    const userAgent = RequestContext.getUserAgent();

    const cleanedOld = entry.oldValue !== undefined
        ? maskPiiDeep(entry.oldValue)
        : undefined;
    const cleanedNew = entry.newValue !== undefined
        ? maskPiiDeep(entry.newValue)
        : undefined;

    this.prisma.auditLog
        .create({
            data: {
                userId: entry.userId,
                action: entry.action,
                entityType: entry.entityType,
                entityId: entry.entityId,
                oldValue: cleanedOld,
                newValue: cleanedNew,
                correlationId,
                ipAddress, // keep raw — audit forensic
                userAgent,
            },
        })
        .catch((err: Error) => {
            this.logger.error(`AuditLog write failed: ${err.message}`, err.stack);
        });
}
```

### 5.6 User anonymization service

**File:** `backend/src/modules/auth/services/user-anonymization.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class UserAnonymizationService {
    constructor(private readonly prisma: PrismaService) {}

    async anonymize(userId: string, reason: string): Promise<void> {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) throw new Error(`User ${userId} not found`);
        if (user.deleted === 1) return; // idempotent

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
                password: '__anonymized__',
                deleted: 1,
                status: 0,
            },
        });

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
    }
}
```

Add `USER.ANONYMIZE` permission to `packages/shared-types/src/permissions.ts`. ADMIN inherit `__ALL__`.

Admin endpoint (in AuthController or new admin sub-route):

```typescript
@Post(':userId/anonymize')
@RequirePermissions(PERMISSIONS.USER.ANONYMIZE)
async anonymizeUser(@Param('userId') id: string, @Body() dto: { reason: string }) {
    await this.userAnonymizationService.anonymize(id, dto.reason);
    return { message: 'User anonymized' };
}
```

> **Active session invalidation**: anonymize() should also push `blocklist:sid:*` for active JWT sessions (Phase 0 pattern). Spec note for implementer.

### 5.7 Smoke test

`backend/scripts/smoke/phase-16/04-pii-masking.ts`:
- Trigger log với `{ email: 'foo@bar.com', password: 'secret' }` → console output có `fo***@bar.com` + `********`
- Trigger AuditService.log với newValue containing email → query DB → assert masked
- Run anonymize → SELECT users WHERE id=... → assert scrubbed

---

## 6. SAST in CI (Section 5)

### 6.1 Scope adjustment

CI/CD pipeline defer Phase 17. Phase 16 ship **local-runnable scripts + GitHub Actions skeleton** (file extension `.yml.disabled`, enable Phase 17).

### 6.2 Local SAST script

**File:** `backend/scripts/security/sast-check.sh`

```bash
#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
EXIT=0
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo "=== Phase 16 SAST scan ==="

# 1. pnpm audit
echo ""
echo "▶ pnpm audit (high+ severity)"
cd "$ROOT/backend"
audit_output=$(pnpm audit --audit-level=high --prod 2>&1 || true)
if echo "$audit_output" | grep -qE "(high|critical)"; then
    printf "${RED}❌ High/critical vulnerabilities${NC}\n"
    echo "$audit_output" | tail -20
    EXIT=1
else
    printf "${GREEN}✅ No high/critical CVE${NC}\n"
fi

# 2. Secret pattern scan
echo ""
echo "▶ Secret pattern scan"
cd "$ROOT"
secret_patterns=(
    'AKIA[0-9A-Z]{16}'
    'api[_-]?key["'\'']?\s*[:=]\s*["'\''][a-zA-Z0-9]{32,}'
    'ghp_[a-zA-Z0-9]{36}'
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
        printf "${YELLOW}⚠ Possible secret: %s${NC}\n" "$pattern"
        echo "$matches" | head -5 | sed 's/^/   /'
        secret_found=1
    fi
done
if [[ $secret_found -eq 1 ]]; then EXIT=1; fi

# 3. Dangerous code patterns
echo ""
echo "▶ Dangerous code patterns"
cd "$ROOT/backend/src"

if grep -rEn '\beval\s*\(' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' | head -5 > /tmp/sast-eval.txt && [[ -s /tmp/sast-eval.txt ]]; then
    printf "${RED}❌ eval() usage${NC}\n"
    cat /tmp/sast-eval.txt | sed 's/^/   /'
    EXIT=1
fi
if grep -rEn 'Math\.random\(\)' --include='*.ts' . 2>/dev/null | grep -v '\.spec\.ts' > /tmp/sast-random.txt && [[ -s /tmp/sast-random.txt ]]; then
    printf "${YELLOW}⚠ Math.random() — verify NOT in security contexts${NC}\n"
fi

echo ""
if [[ $EXIT -eq 0 ]]; then
    printf "${GREEN}✅ SAST scan passed${NC}\n"
else
    printf "${RED}❌ SAST scan FAILED${NC}\n"
fi
exit $EXIT
```

### 6.3 GitHub Actions skeleton

**File:** `.github/workflows/sast.yml.disabled`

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
      - run: cd backend && pnpm audit --audit-level=high --prod
      - run: bash backend/scripts/security/sast-check.sh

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

---

## 7. IDOR Audit (Section 6)

### 7.1 Audit script

**File:** `backend/scripts/security/idor-audit.sh`

Heuristic grep — flag mutation routes (POST/PATCH/PUT/DELETE) with `:id` param without OwnershipGuard/PoliciesGuard.

```bash
#!/usr/bin/env bash
set -euo pipefail
SRC="${1:-backend/src/modules}"
EXIT=0

echo "=== Phase 16 IDOR audit ==="
echo ""

controllers=$(find "$SRC" -name '*.controller.ts' -not -path '*/node_modules/*')
unsafe_endpoints=()

for ctrl in $controllers; do
    if [[ "$ctrl" == *admin* ]] || [[ "$ctrl" == *health* ]]; then continue; fi

    class_guards=$(awk '/@Controller/,/export class/' "$ctrl" 2>/dev/null | grep -oE 'UseGuards\([^)]+\)' || echo "")

    methods=$(grep -nE "@(Post|Patch|Put|Delete)\(['\"][^'\"]*:\\w+Id?['\"]" "$ctrl" || true)
    if [[ -z "$methods" ]]; then continue; fi

    while IFS=':' read -r line_no rest; do
        if [[ -z "$line_no" ]]; then continue; fi
        context=$(sed -n "${line_no},$((line_no + 5))p" "$ctrl")
        if echo "$context" | grep -qE "(RequirePermissions|OwnsResource|OwnershipGuard|PoliciesGuard)"; then continue; fi
        if echo "$class_guards" | grep -qE "(PoliciesGuard|OwnershipGuard)"; then continue; fi
        unsafe_endpoints+=("$ctrl:$line_no — $rest")
    done <<< "$methods"
done

if [[ ${#unsafe_endpoints[@]} -gt 0 ]]; then
    echo "❌ Potentially unsafe (mutation :id param, no authz):"
    printf '   %s\n' "${unsafe_endpoints[@]}"
    EXIT=1
else
    echo "✅ All mutation :id endpoints appear protected"
fi
exit $EXIT
```

### 7.2 Manual audit checklist

**File:** `docs/security/idor-audit-checklist.md`

Verify per endpoint:
- JwtAuthGuard active (global default ✅)
- One of: `@RequirePermissions` + PoliciesGuard / `@OwnsResource` + OwnershipGuard / service-level ownership check
- Mass-assignment prevented: ValidationPipe `forbidNonWhitelisted=true` (already enforced)
- User cannot change own `role` field, foreign keys

Resource ownership map:

| Resource | Owner field | Mutations | Protection |
|---|---|---|---|
| Cart | `userId` | PATCH/DELETE /cart | JwtAuth + service ownership |
| Order | `userId` | (admin only) | Admin role |
| Review | `userId` | PATCH/DELETE /reviews/:id | OwnershipGuard |
| Product | `sellerId` via shop | PATCH/DELETE /products/:id | OwnsResource + seller role |
| Shop | `sellerId` | PATCH /shops/:id | OwnershipGuard |
| Voucher (shop) | `shopId` → sellerId | PATCH /seller-vouchers/:id | OwnershipGuard |
| Notification | `userId` | PATCH /notifications/:id/read | service ownership |
| FeatureFlag | admin | All admin | RequirePermissions FEATURE_FLAG.MANAGE |

Penetration test sample:
- 2 users A, B
- A creates review; B tries PATCH/DELETE → expect 403/404
- A tries update own review's `userId` → ValidationPipe strips (forbidNonWhitelisted)

### 7.3 Wire scripts

`package.json` scripts:

```json
"sast": "bash backend/scripts/security/sast-check.sh",
"idor:audit": "bash backend/scripts/security/idor-audit.sh"
```

Run on-demand (not pre-commit — slow). Document in README: weekly + pre-release.

### 7.4 Smoke test

`backend/scripts/smoke/phase-16/05-idor-attempts.ts`:
- Login user A → create review
- Login user B → PATCH user A's review-id → expect 403/404
- Login user B → DELETE user A's review-id → expect 403/404

---

## 8. ADRs

```
docs/adr/
├── ADR-022-csrf-double-submit-cookie.md       # Why double-submit (vs synchronizer / SameSite-only)
├── ADR-023-html-sanitize-html-allowlist.md    # Why sanitize-html + allowlist policy
├── ADR-024-pii-mask-deny-list.md              # Why deny-list (vs encrypt-at-rest)
└── ADR-025-user-anonymize-soft-fk-preserve.md # Why anonymize + soft delete (vs hard cascade)
```

Format Context → Options → Trade-offs → Decision → Regret (project convention).

---

## 9. Testing strategy

Theo convention (no jest, smoke scripts only):

```
backend/scripts/smoke/phase-16/
├── 01-headers.ts                # Helmet + Nginx layer
├── 02-csrf.ts                   # Double-submit cookie roundtrip
├── 03-html-sanitize.ts          # Review/product XSS strip
├── 04-pii-masking.ts            # Log + AuditLog + anonymize
├── 05-idor-attempts.ts          # User B cannot mutate User A
├── 06-sql-audit.ts              # audit-raw-sql.sh exit 0
└── README.md
```

Plus operational scripts (on-demand):
- `backend/scripts/security/sast-check.sh`
- `backend/scripts/security/audit-raw-sql.sh` (pre-commit guard)
- `backend/scripts/security/idor-audit.sh`

---

## 10. Integration với phases khác

| Phase | Integration |
|---|---|
| **0** (Audit, DONE) | AuditService.log() — add PII masking (Section 5.5) |
| **3** (Authz, DONE) | OwnershipGuard/PoliciesGuard — verify coverage in IDOR audit (Section 7) |
| **5/9/10/12** (User-content modules, DONE) | Annotate DTOs với @SanitizePlain/@SanitizeRich (Section 4.3) |
| **8** (Payment, DONE) | Webhook routes → @CsrfExempt(). PII masking cho raw payload (audit-only permission đã có) |
| **14** (Feature Flags, DONE) | Admin endpoints inherit CsrfGuard global. Verify smoke. |
| **15** (Observability, DONE) | Winston PII format chain — verify ES logs masked. Smoke verify Kibana không leak. |
| **17** (Testing + CI, NEXT) | Enable `.github/workflows/sast.yml`, integrate IDOR audit vào CI gate |

---

## 11. Effort estimate

| Section | Effort |
|---|---|
| Section 2 (custom Helmet + Nginx headers + smoke) | 0.5 ngày |
| Section 3 (CSRF service + guard + exempt + login/payment integration) | 0.8 ngày |
| Section 4 (sanitize-html + DTO annotation + SQL audit) | 1 ngày |
| Section 5 (Winston PII format + AuditService mask + UserAnonymizationService + permission) | 1.5 ngày |
| Section 6 (SAST script + GHA skeleton) | 0.3 ngày |
| Section 7 (IDOR audit script + checklist) | 1 ngày |
| Section 8 (ADRs) + Section 9 (smokes) + tracking docs | 0.5 ngày |
| **Total** | **~5-6 ngày solo dev** |

Tương đương Phase 14/15 scale.

---

## 12. Open questions cho implementation plan

- **OwnsResource decorator** — implementer verify tồn tại trong Phase 3 authz module trước khi reference trong IDOR checklist. Nếu không có → fallback service-level ownership check.
- **Payment webhook signatures** — Phase 8 MoMo/VNPay đã có HMAC signature verify chưa? `@CsrfExempt()` chỉ 1 lớp; signature check riêng (defer to Phase 8 hardening review nếu chưa có).
- **Permission `USER.ANONYMIZE`** — thêm vào `shared-types/permissions.ts`. ADMIN role `__ALL__` inherit. SELLER không có quyền này.
- **AuditService backward compatibility** — `maskPiiDeep()` runs synchronously trên fire-and-forget log. Performance O(n) trên object size — benchmark trong Phase 17 load test khi 10K events/min flash sale.

---

## 13. Pitfalls đã tính trước

1. **CSRF với multipart/form-data** — file upload routes vẫn cần CSRF header. Spec default — chỉ exempt webhooks. Verify upload routes get header.
2. **Sanitize biến đổi data — DB column type** — `description` lưu string. Sau sanitize có thể empty string thay vì NULL. DTO transformer chạy TRƯỚC IsString → empty string pass IsString. Nếu cấm empty → thêm `@MinLength(1)`.
3. **PII masker keys camelCase vs snake_case** — `phoneNumber` vs `phone_number`. Catalog include cả 2 (xem Section 5.2).
4. **AuditLog masking double-mask?** — Winston format chỉ apply on `logger.log()`. AuditService write trực tiếp Prisma không qua winston. 2 lớp độc lập, không double.
5. **anonymize() racing với active session** — JWT vẫn valid tới expiry. Cần invalidate qua Redis `blocklist:sid:*` (Phase 0 pattern). Implementer thêm.
6. **sanitize-html performance** — mỗi DTO transformation gọi sanitize. Body lớn (1MB description) tốn ms. Hot path flash sale không có user input → không impact. Document.
7. **IPv6 trong audit `ipAddress`** — masker không touch IP (intentional, keep raw cho forensic). Verify column STRING không truncate.
8. **`crossOriginEmbedderPolicy: false`** — MinIO presigned URL compat. Document trade-off (giảm nhẹ isolation benefit).
9. **Swagger UI inline scripts** — relaxed CSP cho `/api/docs` mở rộng XSS surface. Mitigate: K8s Ingress IP allowlist (Phase 14) cho internal admin access only.

---

## 14. File structure summary

**Create:**

```
backend/src/common/csrf/
├── csrf.module.ts
├── csrf.service.ts
├── csrf.guard.ts
├── csrf-exempt.decorator.ts
└── csrf.constants.ts

backend/src/common/sanitize/
├── sanitize.ts
└── sanitize.decorators.ts

backend/src/common/pii/
├── pii.constants.ts
├── pii.masker.ts
└── winston-pii.format.ts

backend/src/common/middleware/security-headers.ts

backend/src/modules/auth/services/user-anonymization.service.ts

backend/scripts/security/
├── audit-raw-sql.sh
├── sast-check.sh
└── idor-audit.sh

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

**Modify:**

```
backend/src/main.ts                                     # Swap helmet() with apiHelmet + swaggerHelmet
backend/src/app.module.ts                               # Import CsrfModule
backend/src/core/audit/audit.service.ts                 # Apply maskPiiDeep
backend/src/core/logger/winston.config.ts               # Chain piiFormat
backend/src/modules/auth/auth.controller.ts             # Issue CSRF on login/register/refresh + @CsrfExempt
backend/src/modules/auth/auth.module.ts                 # Provide UserAnonymizationService
backend/src/modules/payment/payment.controller.ts       # @CsrfExempt on webhooks
backend/src/modules/{product,review,shop,seller-application,voucher,flash-sale}/dto/*.ts  # @SanitizePlain/Rich
packages/shared-types/src/permissions.ts                # Add USER.ANONYMIZE
deploy/k8s/base/ingress.yaml                            # configuration-snippet headers
.husky/pre-commit                                       # Wire audit-raw-sql.sh
backend/package.json                                    # sast/idor:audit scripts
```
