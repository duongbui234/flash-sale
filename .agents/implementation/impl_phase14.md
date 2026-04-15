# Phase 14: Feature Flags & Zero-downtime Deploy

> **DEP:** Phase 13 (Monitoring & Alerting — DONE)
> **Stack:** NestJS, Redis 7, PostgreSQL 16, Prisma, PM2, Nginx
> **Patterns:** Feature Toggle, Canary Release, Expand-Contract Migration, Blue-Green Deploy, Rolling Restart
> **Stage:** Stage 2 — Production Hardening

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [14.1 Feature Flags System](#141-feature-flags-system)
2. [14.2 Zero-downtime Deploy với PM2](#142-zero-downtime-deploy-với-pm2)
3. [14.3 Database Migration Strategy: Expand-Contract](#143-database-migration-strategy-expand-contract)
4. [14.4 Blue-Green Deploy (Tổng quan)](#144-blue-green-deploy-tổng-quan)
5. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
6. [Pitfalls & Gotchas](#pitfalls--gotchas)
7. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

### Tại sao Phase này quan trọng?

Trong production, deploy code mới là **rủi ro cao nhất**. Ba vấn đề cốt lõi:

1. **Deploy gây downtime**: User đang checkout bị mất request khi server restart → mất doanh thu.
2. **Feature có bug nhưng đã deploy**: Phải rollback toàn bộ → cần kill-switch từng feature.
3. **Schema migration phá vỡ backward compatibility**: Rolling deploy chạy old code + new code đồng thời.

### So sánh chiến lược triển khai feature

| Tiêu chí | Hardcode Config | Environment Variable | **Feature Flag (Redis)** |
|---|---|---|---|
| **Thay đổi cần deploy** | Có | Có (restart) | **Không — instant** |
| **Per-user control** | Không | Không | **Có** |
| **Rollout gradual** | Không | Không | **Có (% based)** |
| **Kill-switch speed** | Phút (deploy) | Phút (restart) | **Giây (Redis SET)** |

**Kết luận**: Env var phù hợp cho config tĩnh (DB_HOST, PORT). Feature flag phù hợp cho **runtime toggles** — bật/tắt feature mà không cần restart.

---

## 14.1 Feature Flags System

### 14.1.1 Tại sao cần Feature Flags?

**Kịch bản 1 — Kill Switch**: Flash sale đang chạy, phát hiện bug oversell. Không có kill switch → deploy code fix mất 5-10 phút. Có feature flag → `SET feature:flash_sale_kill_switch → {enabled: false}` → tắt trong 1 giây.

**Kịch bản 2 — Canary Release**: Search algorithm mới dùng Elasticsearch v2. Bật cho 10% user trước → monitor error rate → tăng dần lên 50% → 100%.

**Kịch bản 3 — Per-role Feature**: Loyalty Program chỉ cho SELLER role. Feature flag quản lý centrally, không cần `if (role === 'SELLER')` khắp nơi.

### 14.1.2 Lưu trữ trong Redis

```
Key:   feature:{flagName}
Value: JSON string
TTL:   Không set (persistent)
```

```typescript
interface FeatureFlagData {
  enabled: boolean;
  rolloutPercentage: number;       // 0-100
  allowedUserIds: string[];        // Explicit user allowlist
  allowedRoles: string[];          // Role allowlist
  description: string;
  lastModifiedBy: string;
  lastModifiedAt: string;          // ISO 8601
  createdAt: string;
}
```

Ví dụ data thực tế:

```
feature:flash_sale_kill_switch → {
  "enabled": true, "rolloutPercentage": 100,
  "allowedUserIds": [], "allowedRoles": [],
  "description": "Kill switch cho flash sale - tắt khi phát hiện oversell"
}

feature:new_search_algorithm → {
  "enabled": true, "rolloutPercentage": 10,
  "allowedUserIds": ["user-beta-001"],
  "allowedRoles": ["ADMIN"],
  "description": "Elasticsearch v2 - đang canary 10%"
}
```

#### Audit Log — lịch sử thay đổi

```
Key:   feature:{flagName}:audit
Type:  Redis List (LPUSH — newest first)
```

```typescript
interface FlagAuditEntry {
  action: 'created' | 'updated' | 'deleted';
  changes: Record<string, { from: unknown; to: unknown }>;
  performedBy: string;
  performedAt: string;
  reason?: string;
}
```

### 14.1.3 FeatureFlagService — Logic cốt lõi

#### File: `backend/src/core/feature-flags/feature-flags.service.ts`

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { InjectRedis } from '../redis/redis.decorator';
import { createHash } from 'crypto';

export interface FlagContext {
  userId?: string;
  role?: string;
}

const FLAG_KEY_PREFIX = 'feature:';
const AUDIT_SUFFIX = ':audit';
const MAX_AUDIT_ENTRIES = 100;

@Injectable()
export class FeatureFlagService implements OnModuleInit {
  private readonly logger = new Logger(FeatureFlagService.name);

  // In-memory cache — avoid hitting Redis on every request
  private cache = new Map<string, { data: FeatureFlagData | null; expiresAt: number }>();
  private readonly CACHE_TTL_MS = 5_000; // 5 seconds

  constructor(@InjectRedis() private readonly redis: Redis) {}

  async onModuleInit() {
    this.logger.log('FeatureFlagService initialized');
  }

  /**
   * Core method: check if a feature flag is enabled for given context.
   *
   * Evaluation order:
   * 1. Flag not found → false (default off)
   * 2. Flag disabled → false
   * 3. User in allowedUserIds → true
   * 4. Role in allowedRoles → true
   * 5. rolloutPercentage >= 100 → true
   * 6. rolloutPercentage > 0 + userId → deterministic hash check
   * 7. Otherwise → false
   */
  async isEnabled(flagName: string, context?: FlagContext): Promise<boolean> {
    const flag = await this.getFlag(flagName);
    if (!flag) return false;
    if (!flag.enabled) return false;

    // Explicit user allowlist
    if (context?.userId && flag.allowedUserIds?.includes(context.userId)) return true;

    // Role allowlist
    if (context?.role && flag.allowedRoles?.includes(context.role)) return true;

    // Full rollout
    if (flag.rolloutPercentage >= 100) return true;

    // Partial rollout — deterministic hash
    if (flag.rolloutPercentage > 0 && context?.userId) {
      const hash = this.hashUserId(context.userId, flagName);
      return hash < flag.rolloutPercentage;
    }

    return false;
  }

  async getFlag(flagName: string): Promise<FeatureFlagData | null> {
    const cached = this.cache.get(flagName);
    if (cached && cached.expiresAt > Date.now()) return cached.data;

    const raw = await this.redis.get(`${FLAG_KEY_PREFIX}${flagName}`);
    if (!raw) {
      this.cache.set(flagName, { data: null, expiresAt: Date.now() + this.CACHE_TTL_MS });
      return null;
    }

    try {
      const data = JSON.parse(raw) as FeatureFlagData;
      this.cache.set(flagName, { data, expiresAt: Date.now() + this.CACHE_TTL_MS });
      return data;
    } catch (err) {
      this.logger.error(`Failed to parse flag "${flagName}": ${err}`);
      return null;
    }
  }

  /** List all flags using SCAN (non-blocking, unlike KEYS) */
  async listFlags(): Promise<Array<{ name: string; data: FeatureFlagData }>> {
    const flags: Array<{ name: string; data: FeatureFlagData }> = [];
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${FLAG_KEY_PREFIX}*`, 'COUNT', 100);
      cursor = next;
      for (const key of keys) {
        if (key.endsWith(AUDIT_SUFFIX)) continue;
        const raw = await this.redis.get(key);
        if (raw) {
          try {
            flags.push({ name: key.replace(FLAG_KEY_PREFIX, ''), data: JSON.parse(raw) });
          } catch { /* skip corrupted */ }
        }
      }
    } while (cursor !== '0');
    return flags.sort((a, b) => a.name.localeCompare(b.name));
  }

  async createFlag(
    flagName: string,
    data: Omit<FeatureFlagData, 'lastModifiedAt' | 'lastModifiedBy' | 'createdAt'>,
    performedBy: string,
    reason?: string,
  ): Promise<FeatureFlagData> {
    const key = `${FLAG_KEY_PREFIX}${flagName}`;
    if (await this.redis.exists(key)) throw new Error(`Flag "${flagName}" already exists`);

    const now = new Date().toISOString();
    const flagData: FeatureFlagData = { ...data, lastModifiedBy: performedBy, lastModifiedAt: now, createdAt: now };
    await this.redis.set(key, JSON.stringify(flagData));
    await this.appendAudit(flagName, { action: 'created', changes: {}, performedBy, performedAt: now, reason });
    this.cache.delete(flagName);
    return flagData;
  }

  async updateFlag(
    flagName: string,
    updates: Partial<Pick<FeatureFlagData, 'enabled' | 'rolloutPercentage' | 'allowedUserIds' | 'allowedRoles' | 'description'>>,
    performedBy: string,
    reason?: string,
  ): Promise<FeatureFlagData> {
    const key = `${FLAG_KEY_PREFIX}${flagName}`;
    const raw = await this.redis.get(key);
    if (!raw) throw new Error(`Flag "${flagName}" not found`);

    const current = JSON.parse(raw) as FeatureFlagData;
    const now = new Date().toISOString();

    // Build diff for audit
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [field, newValue] of Object.entries(updates)) {
      const oldValue = current[field as keyof FeatureFlagData];
      if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
        changes[field] = { from: oldValue, to: newValue };
      }
    }
    if (Object.keys(changes).length === 0) return current;

    const updated = { ...current, ...updates, lastModifiedBy: performedBy, lastModifiedAt: now };
    await this.redis.set(key, JSON.stringify(updated));
    await this.appendAudit(flagName, { action: 'updated', changes, performedBy, performedAt: now, reason });
    this.cache.delete(flagName);
    return updated;
  }

  async deleteFlag(flagName: string, performedBy: string, reason?: string): Promise<void> {
    const key = `${FLAG_KEY_PREFIX}${flagName}`;
    if (!(await this.redis.exists(key))) throw new Error(`Flag "${flagName}" not found`);
    const now = new Date().toISOString();
    await this.appendAudit(flagName, { action: 'deleted', changes: {}, performedBy, performedAt: now, reason });
    await this.redis.del(key);
    this.cache.delete(flagName);
  }

  async getAuditLog(flagName: string, limit = 50): Promise<FlagAuditEntry[]> {
    const entries = await this.redis.lrange(`${FLAG_KEY_PREFIX}${flagName}${AUDIT_SUFFIX}`, 0, limit - 1);
    return entries.map(r => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
  }

  /**
   * Deterministic hash: same userId+flagName always → same number [0,100).
   * Ensures user always sees same variant — no flickering on refresh.
   */
  private hashUserId(userId: string, flagName: string): number {
    const hash = createHash('sha256').update(`${flagName}:${userId}`).digest('hex');
    return parseInt(hash.substring(0, 8), 16) % 100;
  }

  private async appendAudit(flagName: string, entry: FlagAuditEntry): Promise<void> {
    const key = `${FLAG_KEY_PREFIX}${flagName}${AUDIT_SUFFIX}`;
    await this.redis.pipeline().lpush(key, JSON.stringify(entry)).ltrim(key, 0, MAX_AUDIT_ENTRIES - 1).exec();
  }
}
```

### 14.1.4 Tại sao local cache 5 giây?

Flash sale 10.000 req/s, mỗi request kiểm tra 1-2 flags → 20.000 Redis GET/s chỉ cho flags. Cache 5 giây giảm xuống vài GET/s. Trade-off: admin tắt kill switch mất tối đa 5 giây để propagate — chấp nhận được so với 5-10 phút nếu deploy lại.

### 14.1.5 Decorator & Guard

#### File: `backend/src/core/feature-flags/feature-flag.decorator.ts`

```typescript
import { SetMetadata } from '@nestjs/common';

export const FEATURE_FLAG_KEY = 'feature_flag';

/**
 * Gate endpoint behind a feature flag.
 * Returns 404 (not 403) to avoid leaking feature existence.
 */
export const FeatureFlag = (flagName: string) =>
  SetMetadata(FEATURE_FLAG_KEY, flagName);
```

#### File: `backend/src/core/feature-flags/feature-flag.guard.ts`

```typescript
import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_FLAG_KEY } from './feature-flag.decorator';
import { FeatureFlagService, FlagContext } from './feature-flags.service';

@Injectable()
export class FeatureFlagGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly featureFlagService: FeatureFlagService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flagName = this.reflector.get<string>(FEATURE_FLAG_KEY, context.getHandler());
    if (!flagName) return true; // No decorator → allow

    const request = context.switchToHttp().getRequest();
    const flagContext: FlagContext = { userId: request.user?.id, role: request.user?.role };

    if (!(await this.featureFlagService.isEnabled(flagName, flagContext))) {
      throw new NotFoundException(); // 404, not 403 — information hiding
    }
    return true;
  }
}
```

### 14.1.6 Module & Global Guard

```typescript
// backend/src/core/feature-flags/feature-flags.module.ts
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { FeatureFlagService } from './feature-flags.service';
import { FeatureFlagGuard } from './feature-flag.guard';

@Global()
@Module({
  providers: [
    FeatureFlagService,
    { provide: APP_GUARD, useClass: FeatureFlagGuard },
  ],
  exports: [FeatureFlagService],
})
export class FeatureFlagModule {}
```

Guard đăng ký global nhưng chỉ kích hoạt khi endpoint có `@FeatureFlag()` decorator. Không ảnh hưởng endpoints bình thường.

### 14.1.7 Admin API

#### File: `backend/src/modules/admin/feature-flags-admin.controller.ts`

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../core/auth/jwt-auth.guard';
import { RolesGuard } from '../../core/auth/roles.guard';
import { Roles } from '../../core/auth/roles.decorator';
import { CurrentUser } from '../../core/auth/current-user.decorator';
import { FeatureFlagService } from '../../core/feature-flags/feature-flags.service';
import { CreateFlagDto, UpdateFlagDto, DeleteFlagDto } from './dto/feature-flag.dto';

@ApiTags('Admin - Feature Flags')
@ApiBearerAuth()
@Controller('api/v1/admin/feature-flags')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class FeatureFlagsAdminController {
  constructor(private readonly featureFlagService: FeatureFlagService) {}

  @Get()
  async listFlags() {
    const flags = await this.featureFlagService.listFlags();
    return { data: flags, total: flags.length };
  }

  @Get(':name')
  async getFlag(@Param('name') name: string) {
    const flag = await this.featureFlagService.getFlag(name);
    return { data: flag ? { name, ...flag } : null };
  }

  @Post()
  async createFlag(@Body() dto: CreateFlagDto, @CurrentUser() user: { id: string }) {
    const flag = await this.featureFlagService.createFlag(
      dto.name,
      { enabled: dto.enabled ?? false, rolloutPercentage: dto.rolloutPercentage ?? 0,
        allowedUserIds: dto.allowedUserIds ?? [], allowedRoles: dto.allowedRoles ?? [],
        description: dto.description ?? '' },
      user.id, dto.reason,
    );
    return { data: { name: dto.name, ...flag } };
  }

  @Patch(':name')
  async updateFlag(@Param('name') name: string, @Body() dto: UpdateFlagDto, @CurrentUser() user: { id: string }) {
    const flag = await this.featureFlagService.updateFlag(name, dto, user.id, dto.reason);
    return { data: { name, ...flag } };
  }

  @Delete(':name')
  async deleteFlag(@Param('name') name: string, @Body() dto: DeleteFlagDto, @CurrentUser() user: { id: string }) {
    await this.featureFlagService.deleteFlag(name, user.id, dto.reason);
    return { message: `Flag "${name}" deleted` };
  }

  @Get(':name/audit')
  async getAuditLog(@Param('name') name: string, @Query('limit') limit?: number) {
    const entries = await this.featureFlagService.getAuditLog(name, limit || 50);
    return { data: entries };
  }
}
```

#### DTOs: `backend/src/modules/admin/dto/feature-flag.dto.ts`

```typescript
import { IsString, IsBoolean, IsOptional, IsNumber, IsArray, Min, Max, Matches } from 'class-validator';

export class CreateFlagDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{2,63}$/, { message: 'Lowercase, start with letter, 3-64 chars, a-z 0-9 _ only' })
  name: string;

  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(100) rolloutPercentage?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) allowedUserIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) allowedRoles?: string[];
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() reason?: string;
}

export class UpdateFlagDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(100) rolloutPercentage?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) allowedUserIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) allowedRoles?: string[];
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() reason?: string;
}

export class DeleteFlagDto {
  @IsOptional() @IsString() reason?: string;
}
```

### 14.1.8 Sử dụng trong business logic

```typescript
// Kill switch cho Flash Sale
async purchaseFlashSaleItem(userId: string, flashSaleId: string, quantity: number) {
  const isEnabled = await this.featureFlagService.isEnabled('flash_sale_kill_switch', { userId });
  if (!isEnabled) {
    throw new ServiceUnavailableException('Flash sale tạm thời không khả dụng.');
  }
  // ... normal logic
}

// Canary release cho search
async search(query: string, userId?: string) {
  const useV2 = await this.featureFlagService.isEnabled('new_search_algorithm', { userId });
  return useV2 ? this.elasticsearchV2.search(query) : this.elasticsearchV1.search(query);
}

// Endpoint-level gating
@Post(':reviewId/images')
@FeatureFlag('enable_review_images')
async uploadReviewImage(@Param('reviewId') id: string) { /* ... */ }
```

### 14.1.9 Danh sách flags trong project

| Flag Name | Mục đích | Default | Strategy |
|---|---|---|---|
| `flash_sale_kill_switch` | Tắt flash sale ngay khi oversell | enabled, 100% | Tắt = `enabled: false` |
| `new_search_algorithm` | Elasticsearch v2 canary | enabled, 10% | 10% → 30% → 50% → 100% |
| `loyalty_program` | Loyalty cho seller | enabled, roles=[SELLER] | Role-based |
| `enable_review_images` | Upload ảnh review | enabled, 50% | 50% → 100% |
| `new_checkout_flow` | A/B test checkout | enabled, 50% | 50/50 A/B |

---

## 14.2 Zero-downtime Deploy với PM2

### 14.2.1 Tại sao cần?

Flash sale diễn ra giờ cao điểm. Mỗi giây downtime = hàng nghìn đơn hàng mất. User đang thanh toán bị disconnect → có thể đã charge tiền nhưng order chưa ghi DB.

### 14.2.2 PM2 Ecosystem Config

#### File: `backend/ecosystem.config.js`

```javascript
module.exports = {
  apps: [{
    name: 'flash-sale-api',
    script: 'dist/main.js',
    exec_mode: 'cluster',               // Load balance across CPU cores
    instances: process.env.PM2_INSTANCES || 4,
    max_memory_restart: '1G',            // Auto restart if memory leak
    kill_timeout: 30000,                 // 30s graceful shutdown window
    wait_ready: true,                    // Wait for process.send('ready')
    listen_timeout: 10000,               // Max wait for ready signal

    env_production: {
      NODE_ENV: 'production',
      PORT: 3000,
    },

    error_file: '/var/log/flash-sale/error.log',
    out_file: '/var/log/flash-sale/out.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    autorestart: true,
    restart_delay: 1000,
    max_restarts: 10,
    min_uptime: '10s',
    watch: false,
    source_map_support: true,
  }],
};
```

### 14.2.3 Graceful Shutdown

Khi PM2 gửi SIGINT:
1. Ngừng nhận request mới (close listener)
2. Hoàn thành in-flight requests
3. Đóng connection pools (DB, Redis)
4. Exit

```typescript
// backend/src/main.ts — bổ sung
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks(); // NestJS graceful shutdown

  await app.listen(process.env.PORT || 3000);

  // Tell PM2 this instance is ready for traffic
  if (process.send) process.send('ready');
}
```

```typescript
// backend/src/core/lifecycle/graceful-shutdown.service.ts
@Injectable()
export class GracefulShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger(GracefulShutdownService.name);

  constructor(@InjectRedis() private readonly redis: Redis) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.warn(`Shutdown signal: ${signal}`);
    try {
      await this.redis.quit();
      this.logger.log('Redis connection closed');
    } catch (err) {
      this.logger.error(`Error closing Redis: ${err}`);
    }
    this.logger.log('Graceful shutdown complete');
  }
}
```

### 14.2.4 Rolling Restart — Cách hoạt động

```
Ban đầu (4 instances v1):     Instance 0-3 ✅ nhận traffic

pm2 reload bắt đầu:
  Step 1: Instance 0 (v1) → SIGINT → graceful shutdown
          Instance 0 (v2) ⏳ khởi động
          Instance 1-3 (v1) ✅ nhận traffic       ← KHÔNG downtime

  Step 2: Instance 0 (v2) gửi "ready" ✅
          Instance 1 (v1) → SIGINT → graceful shutdown
          Instance 0 (v2) + Instance 2-3 (v1) ✅   ← KHÔNG downtime

  ... lặp lại cho Instance 2, 3 ...

Kết quả: Instance 0-3 (v2) ✅  — luôn có ≥75% instances available
```

### 14.2.5 Deploy Script

```bash
#!/bin/bash
# scripts/deploy.sh
set -euo pipefail

echo "=== Flash Sale API — Zero-downtime Deploy ==="
git pull origin main
npm ci --production
npm run build
npx prisma migrate deploy
pm2 reload ecosystem.config.js --env production
echo "=== Deploy complete ==="
pm2 status
```

### 14.2.6 Nginx Upstream & Health Check

#### File: `nginx/nginx.conf`

```nginx
upstream flash_sale_backend {
    server 127.0.0.1:3000 max_fails=3 fail_timeout=30s;
    # Horizontal scaling:
    # server 10.0.1.10:3000 max_fails=3 fail_timeout=30s;
    # server 10.0.1.11:3000 max_fails=3 fail_timeout=30s;
    keepalive 32;
}

server {
    listen 443 ssl http2;
    server_name api.flashsale.vn;

    ssl_certificate /etc/letsencrypt/live/api.flashsale.vn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.flashsale.vn/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    add_header X-Frame-Options DENY;
    add_header X-Content-Type-Options nosniff;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 10m;
    proxy_connect_timeout 10s;
    proxy_read_timeout 30s;

    location /health {
        access_log off;
        proxy_pass http://flash_sale_backend;
    }

    location /api/ {
        proxy_pass http://flash_sale_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/v1/flash-sales/ {
        limit_req zone=flash_sale burst=20 nodelay;
        proxy_pass http://flash_sale_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}

limit_req_zone $binary_remote_addr zone=flash_sale:10m rate=10r/s;
```

`max_fails=3 fail_timeout=30s`: Nếu server trả lỗi 3 lần liên tiếp → Nginx loại khỏi rotation 30 giây → tự động remove unhealthy instance trong rolling restart.

---

## 14.3 Database Migration Strategy: Expand-Contract

### 14.3.1 Vấn đề

Rolling deploy = old code + new code chạy đồng thời:

```
T0: Tất cả instances chạy v1 (đọc column "fullname")
T1: Migration RENAME fullname → display_name
T2: Instance 0 restart v2 (đọc "display_name") ✅
    Instance 1-3 vẫn v1 (đọc "fullname") ❌ CRASH!
```

### 14.3.2 Bốn giai đoạn

```
Phase 1: EXPAND — ADD COLUMN display_name (nullable)
  → Old code không bị ảnh hưởng (column mới nullable, không phải required)

Phase 2: MIGRATE DATA — App v2 writes cả 2 column + backfill old rows
  → Old code vẫn đọc fullname ✅, new code đọc display_name ✅

Phase 3: SWITCH — App v3 chỉ đọc display_name, vẫn write cả 2
  → Verify: SELECT COUNT(*) FROM users WHERE display_name IS NULL = 0

Phase 4: CONTRACT — DROP COLUMN fullname, SET NOT NULL
  → Chỉ khi 100% instances chạy v3+
```

### 14.3.3 Ví dụ: Rename `users.fullname` → `users.display_name`

#### Migration 1 — EXPAND

```sql
-- Add new column, MUST be nullable (old code doesn't know about it)
ALTER TABLE users ADD COLUMN display_name VARCHAR(255);
UPDATE users SET display_name = fullname WHERE display_name IS NULL;
```

#### App v2 — Dual write

```typescript
async createUser(data: CreateUserDto) {
  return this.prisma.user.create({
    data: {
      fullname: data.displayName,     // Old column (backward compat)
      display_name: data.displayName, // New column
    },
  });
}

async getUser(id: string) {
  const user = await this.prisma.user.findUnique({ where: { id } });
  return { displayName: user.display_name ?? user.fullname };
}
```

#### Migration 2 — Backfill (bảng lớn dùng batched update)

```sql
DO $$
DECLARE batch_size INT := 1000; affected INT;
BEGIN
  LOOP
    UPDATE users SET display_name = fullname
    WHERE id IN (
      SELECT id FROM users WHERE display_name IS NULL
      LIMIT batch_size FOR UPDATE SKIP LOCKED
    );
    GET DIAGNOSTICS affected = ROW_COUNT;
    EXIT WHEN affected = 0;
    PERFORM pg_sleep(0.1); -- Giảm lock contention
  END LOOP;
END $$;
```

Batched update + `SKIP LOCKED` tránh lock toàn bảng — critical với bảng 1M+ rows.

#### Migration 3 — CONTRACT (chỉ chạy khi 100% instances dùng v3)

```sql
ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
ALTER TABLE users DROP COLUMN fullname;
```

### 14.3.4 Những thao tác KHÔNG BAO GIỜ làm trong single migration

| Nguy hiểm | Tại sao | Giải pháp |
|---|---|---|
| `RENAME COLUMN` | = DROP + ADD, old code crash | Expand-Contract 4 phases |
| `SET NOT NULL` khi chưa backfill | Old code INSERT không có column mới → fail | Backfill trước, verify, rồi SET NOT NULL |
| `DROP COLUMN` khi old code chạy | SELECT column → crash | Chỉ DROP khi 100% instances dùng code mới |
| `CREATE INDEX` (không CONCURRENTLY) | Lock toàn bảng | `CREATE INDEX CONCURRENTLY` |

### 14.3.5 Timeline thực tế

```
Ngày 1 (Deploy 1): Migration 1 (EXPAND) + App v2 (dual write) + Migration 2 (backfill)
  → Verify display_name IS NULL count = 0

Ngày 2 (Deploy 2): App v3 (read/write chỉ display_name)
  → Monitor 24h

Ngày 3 (Deploy 3): Migration 3 (CONTRACT — DROP fullname)
  → Done
```

Tại sao 3 ngày? Cần thời gian monitor. Nếu Phase 3 có bug → rollback về Phase 2 mà không mất data.

---

## 14.4 Blue-Green Deploy (Tổng quan)

### 14.4.1 Khái niệm

Duy trì 2 môi trường production song song:

```
         NGINX / Load Balancer
              │
    ┌─────────┴─────────┐
    │                   │
┌───▼───┐          ┌───▼───┐
│ BLUE  │          │ GREEN │
│ (v1)  │          │ (v2)  │
│ ✅LIVE│          │ ⏳IDLE│
└───────┘          └───────┘

Switch: BLUE→IDLE, GREEN→LIVE (atomic, < 1 giây)
Rollback: GREEN→IDLE, BLUE→LIVE (< 1 giây)
```

### 14.4.2 Quy trình

1. **Blue** phục vụ traffic (version hiện tại)
2. Deploy code mới lên **Green** (không nhận traffic)
3. Smoke test Green: `curl -f http://green-internal:3000/health`
4. Switch Nginx upstream Blue → Green
5. Monitor 15-30 phút
6. Bug → switch back sang Blue (rollback tức thì)
7. Ổn → tắt Blue hoặc giữ cho lần deploy sau

### 14.4.3 So sánh Rolling vs Blue-Green

| Tiêu chí | Rolling (PM2) | Blue-Green |
|---|---|---|
| **Infrastructure** | 1x | **2x** |
| **Mixed versions** | Có (vài phút) | **Không** — atomic |
| **Rollback speed** | Phút (restart lại) | **< 1 giây** (switch Nginx) |
| **Database compat** | Cần Expand-Contract | Vẫn cần (chung DB) |
| **Cost** | Thấp | Cao (2x servers) |

**Khuyến nghị**: Bắt đầu với Rolling Deploy (PM2) — đủ an toàn, chi phí thấp. Chuyển Blue-Green khi revenue justify 2x infra.

---

## Danh sách file & Thứ tự triển khai

### File mới

| # | File | Mục đích |
|---|---|---|
| 1 | `backend/src/core/feature-flags/feature-flags.module.ts` | Module declaration |
| 2 | `backend/src/core/feature-flags/feature-flags.service.ts` | Core logic |
| 3 | `backend/src/core/feature-flags/feature-flag.decorator.ts` | @FeatureFlag() |
| 4 | `backend/src/core/feature-flags/feature-flag.guard.ts` | Guard |
| 5 | `backend/src/core/feature-flags/__tests__/feature-flags.service.spec.ts` | Unit tests |
| 6 | `backend/src/modules/admin/feature-flags-admin.controller.ts` | Admin API |
| 7 | `backend/src/modules/admin/dto/feature-flag.dto.ts` | DTOs |
| 8 | `backend/src/core/lifecycle/graceful-shutdown.service.ts` | Shutdown logic |
| 9 | `backend/ecosystem.config.js` | PM2 config |
| 10 | `nginx/nginx.conf` | Reverse proxy |
| 11 | `scripts/deploy.sh` | Deploy script |

### File sửa

| # | File | Thay đổi |
|---|---|---|
| 1 | `backend/src/app.module.ts` | Import FeatureFlagModule |
| 2 | `backend/src/main.ts` | enableShutdownHooks + process.send('ready') |
| 3 | `backend/src/modules/flash-sale/flash-sale.service.ts` | Check kill switch |

### Thứ tự

```
Bước 1: Feature Flags (files 1-7) → Module + Service + Decorator + Guard + Admin API + Tests
Bước 2: Kill Switch (sửa file #3) → Inject FeatureFlagService vào FlashSaleService
Bước 3: Graceful Shutdown + PM2 (files 8-9, sửa #2) → Shutdown service + ecosystem config
Bước 4: Nginx (files 10-11) → Reverse proxy + deploy script
```

---

## Pitfalls & Gotchas

### 1. Hardcode feature flag trong code

```typescript
// ❌ SAI — phải deploy mỗi lần muốn đổi
const USE_NEW_SEARCH = process.env.USE_NEW_SEARCH === 'true';

// ✅ ĐÚNG — đổi runtime qua Redis
const useNew = await this.featureFlagService.isEnabled('new_search_algorithm', { userId });
```

### 2. Drop column trong single migration

```sql
-- ❌ SAI — old code crash ngay
ALTER TABLE users RENAME COLUMN fullname TO display_name;

-- ✅ ĐÚNG — Expand-Contract 4 phases (xem 14.3)
```

### 3. PM2 không có kill_timeout

```javascript
// ❌ SAI — SIGKILL ngay, mất in-flight requests
{ script: 'dist/main.js' }

// ✅ ĐÚNG — 30 giây graceful shutdown
{ script: 'dist/main.js', kill_timeout: 30000, wait_ready: true }
```

### 4. Feature flag không deterministic

```typescript
// ❌ SAI — Math.random → user thấy lúc có lúc không (flickering)
return Math.random() * 100 < flag.rolloutPercentage;

// ✅ ĐÚNG — hash(userId + flagName) → luôn cùng kết quả
const hash = createHash('sha256').update(`${flagName}:${userId}`).digest('hex');
return parseInt(hash.substring(0, 8), 16) % 100 < flag.rolloutPercentage;
```

### 5. CREATE INDEX không CONCURRENTLY

```sql
-- ❌ SAI — lock toàn bảng
CREATE INDEX idx_users_display_name ON users(display_name);

-- ✅ ĐÚNG — non-blocking
CREATE INDEX CONCURRENTLY idx_users_display_name ON users(display_name);
```

Lưu ý: `CONCURRENTLY` không chạy trong transaction. Prisma migration mặc định wrap transaction → cần exclude.

### 6. Không smoke test trước Blue-Green switch

```bash
# ❌ SAI — switch mù
nginx -s reload

# ✅ ĐÚNG
curl -f http://green:3000/health || { echo "Green unhealthy!"; exit 1; }
nginx -s reload
```

### 7. Feature flag debt

Flag cũ không xóa → tích tụ → code đầy `if (isEnabled(...))`. Quy tắc: feature rollout 100% + ổn định > 2 tuần → xóa flag + remove check code.

---

## Interview HOT Questions

### Feature Flag khác gì Configuration?

- **Configuration**: hạ tầng (DB_HOST, PORT), thay đổi hiếm, cần restart/deploy, global
- **Feature Flag**: business decision, thay đổi thường xuyên, instant effect, per-user/per-role
- Flag phải có lifecycle — xóa sau khi feature stable (tránh "flag debt")

### Expand-Contract giải quyết vấn đề gì?

Backward compatibility trong rolling deploy. Old code + new code chạy đồng thời trên cùng database. Nếu migration phá schema → old instances crash. Expand-Contract chia thành 4 bước backward-compatible: ADD → BACKFILL → SWITCH → DROP.

### Blue-Green vs Rolling Deployment?

- **Rolling**: không cần thêm infra, mixed versions vài phút, rollback chậm (phút)
- **Blue-Green**: cần 2x infra, atomic switch (không mixed), rollback < 1 giây
- Cả 2 đều cần Expand-Contract cho DB migration (chung database)

### Kill Switch implementation?

1. Redis key: `feature:flash_sale_kill_switch → {enabled: true}`
2. Mỗi request check `isEnabled()` → local cache 5s → Redis GET O(1)
3. Admin PATCH `enabled: false` → tất cả instances biết trong 5 giây
4. Tại sao Redis? O(1) latency, không thêm load vào PostgreSQL, persistent

### Deterministic rollout hoạt động thế nào?

`SHA256(flagName + ":" + userId) % 100 < rolloutPercentage`. Cùng user luôn cùng kết quả (không flickering). Hash cả flagName để cùng user không luôn ở cùng bucket cho mọi flag. Tăng rolloutPercentage không thay đổi hash value → user đã thấy feature tiếp tục thấy.

### PM2 Cluster Mode hoạt động thế nào?

PM2 dùng Node.js cluster module: fork N workers listen cùng port, OS round-robin distribute connections. Tận dụng multi-core CPU (Node.js single-threaded chỉ dùng 1 core). `pm2 reload` = restart từng worker → luôn có workers sẵn sàng → zero downtime.
