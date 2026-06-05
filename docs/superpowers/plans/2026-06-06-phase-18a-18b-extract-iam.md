# Phase 18 (18a+18b) — Extract IAM Service Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract identity & access management (users, permissions, role_permissions) out of the monolith into a standalone `iam-service` with its own `iam_db`, communicating with Main over gRPC, using RS256 asymmetric JWTs verified locally by Main.

**Architecture:** Strangler-Fig big-bang cutover on dev. IAM signs RS256 tokens (private key) and is internal-only (gRPC). Main is the HTTP edge: it verifies tokens locally with the public key, reads `role`+`permissions` from claims, proxies `/auth/*` to IAM over gRPC, and shares the Redis blocklist with IAM for revocation. Cross-context FKs to `iam.users` become soft FKs (ADR #13).

**Tech Stack:** NestJS 11, `@nestjs/microservices` + `@grpc/grpc-js` + `protobufjs` (already approved in `pnpm-workspace.yaml`), Prisma 7 (multi-datasource), Redis (ioredis, shared), pnpm workspaces.

**Verification policy:** This project does NOT use jest except Phase 17. Per spec §9, every task verifies via `tsc --noEmit` + targeted smoke scripts. NO `.spec.ts` files.

**Spec:** [docs/superpowers/specs/2026-06-06-phase-18a-18b-extract-iam-design.md](../specs/2026-06-06-phase-18a-18b-extract-iam-design.md)

---

## File Structure

**New workspace `iam-service/` (top-level, sibling of `backend/`):**
- `iam-service/package.json` — NestJS app, depends on `@flash-sale/shared-types`
- `iam-service/tsconfig.json`, `iam-service/nest-cli.json`
- `iam-service/src/main.ts` — pure gRPC microservice bootstrap
- `iam-service/src/app.module.ts`
- `iam-service/prisma/schema.prisma` — `iam_db`, schema `iam` only (User, Permission, RolePermission)
- `iam-service/prisma/seed.ts` — deterministic users + permission/role sync
- `iam-service/src/iam/iam.grpc.controller.ts` — implements `IamService` proto
- `iam-service/src/iam/auth.service.ts` — register/login/refresh/logout (moved from Main)
- `iam-service/src/iam/token.service.ts` — RS256 sign + permissions claim
- `iam-service/src/iam/authz.service.ts` — permission/role sync + perms cache (moved from Main)
- `iam-service/src/core/{prisma,redis,config}` — minimal infra copied from Main patterns

**Shared contract:**
- `proto/iam.proto` — gRPC service definition (root-level, consumed by both)
- `scripts/gen-jwt-keys.sh` — RSA keypair generator

**Main (`backend/`) changes:**
- `backend/src/core/jwt/jwt-config.module.ts` — RS256 verify-only (public key)
- `backend/src/common/guards/jwt-auth.guard.ts` — add `permissions` to `request.user`
- `backend/src/modules/authz/guards/policies.guard.ts` — read permissions from claims
- `backend/src/modules/auth/auth.controller.ts` — facade proxy to IAM gRPC
- `backend/src/modules/auth/auth.service.ts` — replaced by gRPC client calls
- `backend/src/core/grpc/iam-client.module.ts` — NEW gRPC client
- `backend/src/modules/seller-application/seller-application.service.ts` — `SetUserRole` gRPC, drop `tx.user.update`
- `backend/prisma/` — migration dropping `iam` schema + FK constraints; remove `User` model + relations
- enrichment sites using `include: { user }` → `GetUsersByIds`

---

## MILESTONE A — Scaffold, contract, keys

### Task 1: RSA keypair generator + env scaffolding

**Files:**
- Create: `scripts/gen-jwt-keys.sh`
- Modify: `backend/.env.example`, `backend/.env`
- Create: `iam-service/.env.example`

- [ ] **Step 1: Write the key generator script**

Create `scripts/gen-jwt-keys.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail
OUT_DIR="${1:-./keys}"
mkdir -p "$OUT_DIR"
# RS256 = RSASSA-PKCS1-v1_5 with SHA-256, 2048-bit
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$OUT_DIR/jwt-private.pem"
openssl rsa -pubout -in "$OUT_DIR/jwt-private.pem" -out "$OUT_DIR/jwt-public.pem"
echo "Wrote $OUT_DIR/jwt-private.pem (IAM only) and $OUT_DIR/jwt-public.pem (Main)."
echo "Set JWT_PRIVATE_KEY (iam) and JWT_PUBLIC_KEY (both) as single-line PEM (\\n-escaped) in env."
```

- [ ] **Step 2: Generate dev keys and gitignore them**

Run:
```bash
chmod +x scripts/gen-jwt-keys.sh && ./scripts/gen-jwt-keys.sh ./keys
printf '\nkeys/\n*.pem\n' >> backend/.gitignore
```
Expected: `keys/jwt-private.pem` and `keys/jwt-public.pem` exist.

- [ ] **Step 3: Add env vars**

In `backend/.env` and `backend/.env.example` REMOVE `JWT_SECRET`, ADD:
```
JWT_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
IAM_GRPC_URL="localhost:50051"
```
In `iam-service/.env.example` ADD:
```
DATABASE_URL="postgresql://flashsale:flashsale@localhost:5432/iam_db?schema=iam"
REDIS_HOST="localhost"
REDIS_PORT="6379"
REDIS_DB="0"
JWT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
JWT_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
JWT_ACCESS_EXP="15m"
BCRYPT_ROUNDS="12"
IAM_GRPC_PORT="50051"
FRONTEND_URL="http://localhost:3000"
```

> NOTE: PEM with literal `\n` must be un-escaped at load: `key.replace(/\\n/g, '\n')`. Used in Tasks 6 and 11.

- [ ] **Step 4: Commit**
```bash
git add scripts/gen-jwt-keys.sh backend/.gitignore backend/.env.example iam-service/.env.example
git commit -m "chore(phase-18): rsa keypair generator + env scaffolding for iam extraction"
```

---

### Task 2: gRPC proto contract

**Files:**
- Create: `proto/iam.proto`

- [ ] **Step 1: Write the proto**

Create `proto/iam.proto`:
```proto
syntax = "proto3";
package iam;

service IamService {
  rpc Register     (RegisterRequest) returns (AuthResult);
  rpc Login        (LoginRequest)    returns (AuthResult);
  rpc Refresh      (RefreshRequest)  returns (AuthResult);
  rpc Logout       (LogoutRequest)   returns (Empty);
  rpc GetUser      (GetUserRequest)  returns (UserReply);
  rpc GetUsersByIds(IdsRequest)      returns (UsersReply);
  rpc SetUserRole  (SetRoleRequest)  returns (Empty);
}

message RegisterRequest { string email = 1; string password = 2; string name = 3; }
message LoginRequest    { string email = 1; string password = 2; string ip = 3; }
message RefreshRequest  { string refresh_token = 1; }
message LogoutRequest   { string user_id = 1; string sid = 2; int64 exp = 3; }
message GetUserRequest  { string id = 1; }
message IdsRequest      { repeated string ids = 1; }
message SetRoleRequest  { string user_id = 1; string role = 2; }

message AuthResult {
  string access_token  = 1;
  string refresh_token = 2;
  repeated string permissions = 3;
  User user = 4;
}
message User {
  string id = 1; string email = 2; string name = 3;
  string phone = 4; string avatar = 5; string role = 6; int32 status = 7;
}
message UserReply  { User user = 1; }
message UsersReply { repeated User users = 1; }
message Empty {}
```

- [ ] **Step 2: Commit**
```bash
git add proto/iam.proto
git commit -m "feat(phase-18): iam grpc proto contract"
```

---

### Task 3: Scaffold `iam-service` workspace

**Files:**
- Modify: `pnpm-workspace.yaml`
- Create: `iam-service/package.json`, `iam-service/tsconfig.json`, `iam-service/nest-cli.json`, `iam-service/src/main.ts`, `iam-service/src/app.module.ts`

- [ ] **Step 1: Register workspace member**

In `pnpm-workspace.yaml` add to `packages:` list:
```yaml
  - 'iam-service'
```

- [ ] **Step 2: Create `iam-service/package.json`**
```json
{
  "name": "@flash-sale/iam-service",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "build": "nest build",
    "start:dev": "nest start --watch",
    "prisma:generate": "prisma generate",
    "prisma:migrate": "prisma migrate dev",
    "seed": "tsx prisma/seed.ts",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@flash-sale/shared-types": "workspace:*",
    "@grpc/grpc-js": "^1.12.0",
    "@grpc/proto-loader": "^0.7.13",
    "@nestjs/common": "^11.0.0",
    "@nestjs/config": "^4.0.0",
    "@nestjs/core": "^11.0.0",
    "@nestjs/jwt": "^11.0.0",
    "@nestjs/microservices": "^11.0.0",
    "@prisma/adapter-pg": "^7.0.0",
    "bcrypt": "^6.0.0",
    "ioredis": "^5.4.0",
    "joi": "^18.0.0",
    "reflect-metadata": "^0.2.2",
    "rxjs": "^7.8.1"
  },
  "devDependencies": {
    "@nestjs/cli": "^11.0.0",
    "@types/bcrypt": "^6.0.0",
    "prisma": "^7.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0"
  }
}
```
> Match exact versions to `backend/package.json` where they overlap (run `grep '"@nestjs/core"' backend/package.json` etc. and align to avoid duplicate installs).

- [ ] **Step 3: Create `iam-service/tsconfig.json`** (mirror `backend/tsconfig.json` compilerOptions; key fields)
```json
{
  "compilerOptions": {
    "module": "commonjs",
    "target": "ES2023",
    "moduleResolution": "node",
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "strict": true,
    "skipLibCheck": true,
    "outDir": "./dist",
    "baseUrl": "./",
    "esModuleInterop": true
  },
  "include": ["src/**/*", "prisma/**/*"]
}
```

- [ ] **Step 4: Create `iam-service/nest-cli.json`**
```json
{ "collection": "@nestjs/schematics", "sourceRoot": "src", "compilerOptions": { "deleteOutDir": true } }
```

- [ ] **Step 5: Create `iam-service/src/main.ts` (pure gRPC microservice)**
```typescript
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const port = process.env.IAM_GRPC_PORT ?? '50051';
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, {
    transport: Transport.GRPC,
    options: {
      package: 'iam',
      protoPath: join(__dirname, '../../proto/iam.proto'),
      url: `0.0.0.0:${port}`,
      loader: { keepCase: true }, // keep snake_case proto field names (no camelCase rewrite)
    },
  });
  await app.listen();
  new Logger('IAM').log(`IAM gRPC microservice listening on :${port}`);
}
void bootstrap();
```

- [ ] **Step 6: Create `iam-service/src/app.module.ts` (skeleton — modules added in later tasks)**
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
})
export class AppModule {}
```

- [ ] **Step 7: Install + typecheck**

Run:
```bash
pnpm install
pnpm --filter @flash-sale/iam-service typecheck
```
Expected: install succeeds, `tsc` exits 0 (no errors).

- [ ] **Step 8: Commit**
```bash
git add pnpm-workspace.yaml iam-service/ pnpm-lock.yaml
git commit -m "feat(phase-18): scaffold iam-service workspace + grpc bootstrap"
```

---

## MILESTONE B — IAM service core (data + auth + gRPC)

### Task 4: IAM Prisma schema + `iam_db`

**Files:**
- Create: `iam-service/prisma/schema.prisma`
- Create: `iam-service/prisma/migrations/` (via migrate)

- [ ] **Step 1: Write the schema** (single-schema `iam`, copied from `backend/prisma/models/iam/*`)

Create `iam-service/prisma/schema.prisma`:
```prisma
generator client {
  provider     = "prisma-client"
  output       = "../src/generated/prisma"
  moduleFormat = "cjs"
}
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
  schemas  = ["iam"]
}

model User {
  id        String   @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  email     String   @unique
  password  String
  name      String?
  phone     String?
  avatar    String?
  role      Role     @default(USER)
  status    Int      @default(1)
  deleted   Int      @default(0)
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  @@map("users")
  @@schema("iam")
}
enum Role { ADMIN SELLER USER @@schema("iam") }

model Permission {
  id          Int      @id @default(autoincrement())
  key         String   @unique
  description String?
  createdAt   DateTime @default(now()) @map("created_at")
  rolePermissions RolePermission[]
  @@map("permissions")
  @@schema("iam")
}
model RolePermission {
  id           Int        @id @default(autoincrement())
  role         Role
  permissionId Int        @map("permission_id")
  createdAt    DateTime   @default(now()) @map("created_at")
  permission   Permission @relation(fields: [permissionId], references: [id], onDelete: Cascade)
  @@unique([role, permissionId])
  @@index([permissionId])
  @@map("role_permissions")
  @@schema("iam")
}
```
> NOTE: `User` here drops all the reverse `@relation` fields (shops, orders, etc.) — those tables live in Main now. This is the boundary cut.

- [ ] **Step 2: Create the DB + extension + migrate**

Run:
```bash
createdb iam_db 2>/dev/null || true
psql iam_db -c 'CREATE EXTENSION IF NOT EXISTS "pg_uuidv7";' || psql iam_db -c 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";'
cd iam-service && pnpm prisma migrate dev --name init_iam && cd ..
```
Expected: migration created + applied; `iam.users / iam.permissions / iam.role_permissions` exist.
> If `uuid_generate_v7()` is unavailable, match whatever extension Main uses — check `backend/prisma/migrations/` for the existing `uuid_generate_v7` definition and replicate it.

- [ ] **Step 3: Generate client + typecheck**
```bash
cd iam-service && pnpm prisma:generate && pnpm typecheck && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add iam-service/prisma iam-service/src/generated
git commit -m "feat(phase-18): iam_db prisma schema + init migration"
```

---

### Task 5: IAM infra modules (Prisma + Redis + config) and deterministic seed

**Files:**
- Create: `iam-service/src/core/prisma.service.ts`, `iam-service/src/core/redis.service.ts`, `iam-service/src/core/config.ts`
- Create: `iam-service/prisma/seed.ts`

- [ ] **Step 1: PrismaService** (mirror `backend/src/core/database/prisma.service.ts` adapter pattern)

Create `iam-service/src/core/prisma.service.ts`:
```typescript
import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  }
  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}
```

- [ ] **Step 2: RedisService** (shared Redis, same keyspace as Main)

Create `iam-service/src/core/redis.service.ts`:
```typescript
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    db: Number(process.env.REDIS_DB ?? 0),
  });
  getClient(): Redis { return this.client; }
  async onModuleDestroy() { await this.client.quit(); }
}
```
> IMPORTANT: `REDIS_DB` must match Main's runtime DB (default 0) so the `blocklist:sid:*` / `refresh_token:*` / `user_sessions:*` / `perms:*` keys are shared.

- [ ] **Step 3: Write the seed** (deterministic UUIDs identical to existing Main data)
> Reuse the fixed IDs from `backend/prisma/seed-test.ts` AND copy any real named users from `backend/prisma/seed.ts`. The UUIDs MUST match existing Main rows so soft FKs resolve.

Create `iam-service/prisma/seed.ts`:
```typescript
import 'dotenv/config';
import { PrismaClient, Role } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';

const USERS = [
  { id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'buyer@flashsale.local',  name: 'Buyer',  role: Role.USER },
  { id: 'aaaaaaaa-0000-0000-0000-000000000002', email: 'seller@flashsale.local', name: 'Seller', role: Role.SELLER },
  { id: 'aaaaaaaa-0000-0000-0000-000000000003', email: 'admin@flashsale.local',  name: 'Admin',  role: Role.ADMIN },
];

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const pw = await bcrypt.hash('Password123!', 12);
  for (const u of USERS) {
    await prisma.user.upsert({ where: { id: u.id }, update: {}, create: { ...u, password: pw } });
  }
  console.log(`Seeded ${USERS.length} users into iam_db`);
  await prisma.$disconnect();
}
void main();
```
> ACTION: before finalizing, run `grep -n "email:" backend/prisma/seed.ts` and reconcile the real seed users/UUIDs so the demo data lines up exactly. Permissions/role_permissions are NOT seeded here — `AuthzService.onModuleInit` (Task 7) syncs them from `shared-types`.

- [ ] **Step 4: Seed + verify**
```bash
cd iam-service && pnpm seed && cd ..
psql iam_db -c 'SELECT id,email,role FROM iam.users;'
```
Expected: 3 rows with the fixed UUIDs.

- [ ] **Step 5: Commit**
```bash
git add iam-service/src/core iam-service/prisma/seed.ts
git commit -m "feat(phase-18): iam infra (prisma/redis) + deterministic user seed"
```

---

### Task 6: IAM token service (RS256 sign + permissions claim)

**Files:**
- Create: `iam-service/src/iam/token.service.ts`
- Create: `iam-service/src/iam/jwt.module.ts`

- [ ] **Step 1: RS256 JwtModule** (private key signs)

Create `iam-service/src/iam/jwt.module.ts`:
```typescript
import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

@Global()
@Module({
  imports: [
    JwtModule.register({
      privateKey: (process.env.JWT_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
      publicKey: (process.env.JWT_PUBLIC_KEY ?? '').replace(/\\n/g, '\n'),
      signOptions: { algorithm: 'RS256' },
      verifyOptions: { algorithms: ['RS256'] },
    }),
  ],
  exports: [JwtModule],
})
export class IamJwtModule {}
```

- [ ] **Step 2: TokenService** (embeds `permissions` into access token — the key change vs Main's old behaviour)

Create `iam-service/src/iam/token.service.ts`:
```typescript
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { RedisService } from '../core/redis.service';
import { AuthzService } from './authz.service';

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly authz: AuthzService,
  ) {}

  async generateTokens(userId: string, role: string, existingSid?: string) {
    const sid = existingSid ?? randomUUID();
    const permissions = await this.authz.getPermissionsForRole(role);
    const accessToken = this.jwt.sign({ sub: userId, role, sid, permissions }, { expiresIn: '15m' });
    const refreshToken = this.jwt.sign({ sub: userId, role, sid }, { expiresIn: '7d' });

    const r = this.redis.getClient();
    const sessionKey = `user_sessions:${userId}`;
    await r.zadd(sessionKey, Date.now(), sid);
    await r.set(`refresh_token:${sid}`, refreshToken, 'EX', 7 * 24 * 60 * 60);

    const maxSessions = 5;
    const count = await r.zcard(sessionKey);
    if (count > maxSessions) {
      const oldSids = await r.zrange(sessionKey, 0, count - maxSessions - 1);
      for (const old of oldSids) {
        await r.zrem(sessionKey, old);
        await r.del(`refresh_token:${old}`);
        await r.set(`blocklist:sid:${old}`, '1', 'EX', 15 * 60);
      }
    }
    return { accessToken, refreshToken, permissions };
  }
}
```
> This is `generateTokens` moved verbatim from `backend/src/modules/auth/auth.service.ts:167-196`, with `permissions` now ALSO put in the access-token payload.

- [ ] **Step 3: Typecheck** (will fail until AuthzService exists — that's Task 7; proceed)
```bash
cd iam-service && pnpm typecheck 2>&1 | head; cd ..
```
Expected: only "Cannot find module './authz.service'" — resolved in Task 7.

- [ ] **Step 4: Commit**
```bash
git add iam-service/src/iam/token.service.ts iam-service/src/iam/jwt.module.ts
git commit -m "feat(phase-18): iam rs256 token service with permissions claim"
```

---

### Task 7: IAM AuthzService (moved permission/role sync + perms cache)

**Files:**
- Create: `iam-service/src/iam/authz.service.ts`

- [ ] **Step 1: Move AuthzService**

Copy `backend/src/modules/authz/authz.service.ts` to `iam-service/src/iam/authz.service.ts` **verbatim**, changing only the import paths:
- `PrismaService` from `../core/prisma.service`
- `RedisService` from `../core/redis.service`
- `Role` from `../generated/prisma/client`
- `PERMISSION_DEFS, ROLE_PERMISSIONS, ROLE_HIERARCHY, AppPermission` from `@flash-sale/shared-types` (unchanged)

This keeps `onModuleInit` syncing `permissions` + `role_permissions` into `iam_db` and warming the `perms:{role}` Redis cache. `getPermissionsForRole` is what `TokenService` calls.

> NOTE: The `TODO: STAGE 2` distributed-lock comment in the source stays — out of scope here.

- [ ] **Step 2: Typecheck**
```bash
cd iam-service && pnpm prisma:generate && pnpm typecheck && cd ..
```
Expected: tsc exits 0 (TokenService now resolves AuthzService).

- [ ] **Step 3: Commit**
```bash
git add iam-service/src/iam/authz.service.ts
git commit -m "feat(phase-18): move authz permission/role sync into iam-service"
```

---

### Task 8: IAM auth logic (register/login/refresh/logout)

**Files:**
- Create: `iam-service/src/iam/auth.service.ts`

- [ ] **Step 1: Move auth logic**

Create `iam-service/src/iam/auth.service.ts` by moving `register`, `login`, `incrementLoginAttempts`, `logout`, `refreshTokens` from `backend/src/modules/auth/auth.service.ts:28-165`. Changes:
- Delegate token minting to `TokenService.generateTokens` (injected).
- Drop the `AuditService` dependency for now (audit lives in Main; IAM logs via Logger). Replace each `this.auditServ.log({...})` with `this.logger.log(...)` OR omit — keep it simple (YAGNI; audit re-integration is a 18c concern).
- `PrismaService`/`RedisService`/`JwtService` from IAM core.
- `register`/`login`/`refresh` return `{ accessToken, refreshToken, permissions, user }` (add the `user` object for the proto `AuthResult.user`).

Skeleton (login shown; register/refresh/logout follow the same move):
```typescript
import { ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../core/prisma.service';
import { RedisService } from '../core/redis.service';
import { TokenService } from './token.service';

const DUMMY_HASH = '$2b$12$invalidhashfortimingprotectionXXXXXXXXXXXXXXXXXX';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tokens: TokenService,
    private readonly config: ConfigService,
  ) {}

  async login(email: string, password: string, ip: string) {
    // ... moved verbatim from auth.service.ts:54-104, using this.prisma/this.redis ...
    // on success:
    const user = await this.prisma.user.findUnique({ where: { email } });
    // (brute-force + bcrypt timing logic unchanged)
    const t = await this.tokens.generateTokens(user!.id, user!.role);
    return { ...t, user };
  }
  // register(), refreshTokens(), logout() moved similarly
}
```
> Keep the brute-force counters (`login_attempts:email:*` / `:ip:*`) and the DUMMY_HASH timing-attack defence EXACTLY as in the source.

- [ ] **Step 2: Typecheck**
```bash
cd iam-service && pnpm typecheck && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 3: Commit**
```bash
git add iam-service/src/iam/auth.service.ts
git commit -m "feat(phase-18): move auth (register/login/refresh/logout) into iam-service"
```

---

### Task 9: IAM gRPC controller + module wiring

**Files:**
- Create: `iam-service/src/iam/iam.grpc.controller.ts`
- Create: `iam-service/src/iam/iam.module.ts`
- Modify: `iam-service/src/app.module.ts`

- [ ] **Step 1: gRPC controller** (maps proto RPCs → services)

Create `iam-service/src/iam/iam.grpc.controller.ts`:
```typescript
import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { AuthService } from './auth.service';
import { PrismaService } from '../core/prisma.service';

@Controller()
export class IamGrpcController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @GrpcMethod('IamService', 'Register')
  async register(d: { email: string; password: string; name: string }) {
    const r = await this.auth.register(d.email, d.password, d.name);
    return { access_token: r.accessToken, refresh_token: r.refreshToken, permissions: r.permissions, user: r.user };
  }

  @GrpcMethod('IamService', 'Login')
  async login(d: { email: string; password: string; ip: string }) {
    const r = await this.auth.login(d.email, d.password, d.ip);
    return { access_token: r.accessToken, refresh_token: r.refreshToken, permissions: r.permissions, user: r.user };
  }

  @GrpcMethod('IamService', 'Refresh')
  async refresh(d: { refresh_token: string }) {
    const r = await this.auth.refreshTokens(d.refresh_token);
    return { access_token: r.accessToken, refresh_token: r.refreshToken, permissions: r.permissions, user: r.user };
  }

  @GrpcMethod('IamService', 'Logout')
  async logout(d: { user_id: string; sid: string; exp: number }) {
    await this.auth.logout(d.user_id, d.sid, d.exp);
    return {};
  }

  @GrpcMethod('IamService', 'GetUser')
  async getUser(d: { id: string }) {
    const u = await this.prisma.user.findUnique({ where: { id: d.id } });
    return { user: u ? toProto(u) : undefined };
  }

  @GrpcMethod('IamService', 'GetUsersByIds')
  async getUsers(d: { ids: string[] }) {
    const users = await this.prisma.user.findMany({ where: { id: { in: d.ids } } });
    return { users: users.map(toProto) };
  }

  @GrpcMethod('IamService', 'SetUserRole')
  async setUserRole(d: { user_id: string; role: string }) {
    await this.prisma.user.update({ where: { id: d.user_id }, data: { role: d.role as any } });
    return {};
  }
}

function toProto(u: { id: string; email: string; name: string | null; phone: string | null; avatar: string | null; role: string; status: number }) {
  return { id: u.id, email: u.email, name: u.name ?? '', phone: u.phone ?? '', avatar: u.avatar ?? '', role: u.role, status: u.status };
}
```

- [ ] **Step 2: IamModule + register in AppModule**

Create `iam-service/src/iam/iam.module.ts`:
```typescript
import { Module } from '@nestjs/common';
import { IamJwtModule } from './jwt.module';
import { IamGrpcController } from './iam.grpc.controller';
import { AuthService } from './auth.service';
import { AuthzService } from './authz.service';
import { TokenService } from './token.service';
import { PrismaService } from '../core/prisma.service';
import { RedisService } from '../core/redis.service';

@Module({
  imports: [IamJwtModule],
  controllers: [IamGrpcController],
  providers: [AuthService, AuthzService, TokenService, PrismaService, RedisService],
})
export class IamModule {}
```
Update `iam-service/src/app.module.ts` to import `IamModule`.

- [ ] **Step 3: Boot smoke — IAM starts + AuthzService syncs**
```bash
cd iam-service && pnpm start:dev &  sleep 8
psql iam_db -c 'SELECT count(*) FROM iam.permissions;'   # > 0
psql iam_db -c 'SELECT count(*) FROM iam.role_permissions;' # > 0
kill %1; cd ..
```
Expected: log "IAM gRPC microservice listening on :50051" + permission counts > 0.

- [ ] **Step 4: Commit**
```bash
git add iam-service/src/iam/iam.grpc.controller.ts iam-service/src/iam/iam.module.ts iam-service/src/app.module.ts
git commit -m "feat(phase-18): iam grpc controller + module wiring (boot verified)"
```

---

## MILESTONE C — Main cutover (gRPC client + RS256 + delegation)

### Task 10: Main gRPC client module

**Files:**
- Create: `backend/src/core/grpc/iam-client.module.ts`
- Create: `backend/src/core/grpc/iam.types.ts`

- [ ] **Step 1: Client module**

Create `backend/src/core/grpc/iam-client.module.ts`:
```typescript
import { Global, Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { join } from 'path';

@Global()
@Module({
  imports: [
    ClientsModule.registerAsync([
      {
        name: 'IAM_PACKAGE',
        useFactory: () => ({
          transport: Transport.GRPC,
          options: {
            package: 'iam',
            protoPath: join(process.cwd(), '../proto/iam.proto'),
            url: process.env.IAM_GRPC_URL ?? 'localhost:50051',
            loader: { keepCase: true }, // MUST match the IAM server loader so snake_case fields align
          },
        }),
      },
    ]),
  ],
  exports: [ClientsModule],
})
export class IamClientModule {}
```
> Verify the `protoPath` resolves from backend's CWD; adjust the relative path if backend is started from repo root vs `backend/`.

- [ ] **Step 2: Typed client interface**

Create `backend/src/core/grpc/iam.types.ts`:
```typescript
import { Observable } from 'rxjs';

export interface IamUser { id: string; email: string; name: string; phone: string; avatar: string; role: string; status: number; }
export interface AuthResult { access_token: string; refresh_token: string; permissions: string[]; user: IamUser; }

export interface IamServiceClient {
  Register(d: { email: string; password: string; name: string }): Observable<AuthResult>;
  Login(d: { email: string; password: string; ip: string }): Observable<AuthResult>;
  Refresh(d: { refresh_token: string }): Observable<AuthResult>;
  Logout(d: { user_id: string; sid: string; exp: number }): Observable<Record<string, never>>;
  GetUser(d: { id: string }): Observable<{ user?: IamUser }>;
  GetUsersByIds(d: { ids: string[] }): Observable<{ users: IamUser[] }>;
  SetUserRole(d: { user_id: string; role: string }): Observable<Record<string, never>>;
}
```

- [ ] **Step 3: Register `IamClientModule` in `AppModule` + typecheck**

Add `IamClientModule` to `backend/src/app.module.ts` imports. Run:
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add backend/src/core/grpc backend/src/app.module.ts
git commit -m "feat(phase-18): main grpc client for iam-service"
```

---

### Task 11: Main JWT → RS256 verify-only

**Files:**
- Modify: `backend/src/core/jwt/jwt-config.module.ts`
- Modify: `backend/src/config/app.config.ts` (Joi: drop `JWT_SECRET`, add `JWT_PUBLIC_KEY`, `IAM_GRPC_URL`)

- [ ] **Step 1: Switch JwtModule to public-key verification**

Replace `backend/src/core/jwt/jwt-config.module.ts` body:
```typescript
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        publicKey: config.getOrThrow<string>('JWT_PUBLIC_KEY').replace(/\\n/g, '\n'),
        verifyOptions: { algorithms: ['RS256'] },
      }),
    }),
  ],
  exports: [JwtModule],
})
export class JwtConfigModule {}
```

- [ ] **Step 2: Update Joi validation**

In `backend/src/config/app.config.ts` remove the `JWT_SECRET` Joi rule, add:
```typescript
JWT_PUBLIC_KEY: Joi.string().required(),
IAM_GRPC_URL: Joi.string().default('localhost:50051'),
```
> Run `grep -n "JWT_SECRET\|JWT_ACCESS_EXP" backend/src/config/app.config.ts` first to locate the exact lines.

- [ ] **Step 3: Typecheck**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add backend/src/core/jwt/jwt-config.module.ts backend/src/config/app.config.ts
git commit -m "feat(phase-18): main verifies rs256 tokens with public key (drop shared secret)"
```

---

### Task 12: JwtAuthGuard — surface `permissions` from claims

**Files:**
- Modify: `backend/src/common/guards/jwt-auth.guard.ts`

- [ ] **Step 1: Add `permissions` to payload + request.user**

In `jwt-auth.guard.ts`, extend the `JwtPayload` interface with `permissions?: string[]` and the `request.user` mapping (around line 57):
```typescript
interface JwtPayload { sub: string; role: string; sid: string; exp: number; permissions?: string[]; }
// ...
request.user = {
  id: payload.sub,
  role: payload.role,
  sid: payload.sid,
  exp: payload.exp,
  permissions: payload.permissions ?? [],
};
```

- [ ] **Step 2: Extend the Express `Request.user` type**

Find the existing augmentation (run `grep -rn "interface User" backend/src/**/*.d.ts backend/src/types 2>/dev/null` or `grep -rn "declare global" backend/src`). Add `permissions?: string[]` to that `User` interface so `PoliciesGuard` can read `user.permissions` type-safely.

- [ ] **Step 3: Typecheck**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add backend/src/common/guards/jwt-auth.guard.ts backend/src
git commit -m "feat(phase-18): jwt guard surfaces permissions claim on request.user"
```

---

### Task 13: PoliciesGuard reads claims; retire Main AuthzService DB path

**Files:**
- Modify: `backend/src/modules/authz/guards/policies.guard.ts`
- Modify: `backend/src/modules/authz/authz.module.ts`
- Delete: `backend/src/modules/authz/authz.service.ts` (+ its spec if present)

- [ ] **Step 1: Rewrite PoliciesGuard to check claims**

Replace the `canActivate` body of `policies.guard.ts`:
```typescript
async canActivate(context: ExecutionContext): Promise<boolean> {
  const required = this.reflector.getAllAndOverride<AppPermission[]>(REQUIRE_PERMISSIONS_KEY, [
    context.getHandler(), context.getClass(),
  ]);
  if (!required || required.length === 0) return true;

  const { user } = context.switchToHttp().getRequest<Request>();
  if (!user) throw new ForbiddenException('User not authenticated');

  const granted = new Set(user.permissions ?? []);
  for (const perm of required) {
    if (!granted.has(perm)) {
      throw new ForbiddenException(`Permission denied: ${user.role} lacks '${perm}'`);
    }
  }
  return true;
}
```
Remove the `AuthzService` constructor dependency.

- [ ] **Step 2: Remove AuthzService from the module**

In `authz.module.ts` drop `AuthzService` from providers/exports. Delete `authz.service.ts`. The `OwnershipGuard` + ownership strategies STAY (unchanged).
> Run `grep -rn "AuthzService" backend/src` — fix every remaining importer (likely only auth module, removed in Task 14).

- [ ] **Step 3: Typecheck**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0 (or only errors in `auth.service.ts`, replaced next task).

- [ ] **Step 4: Commit**
```bash
git add backend/src/modules/authz
git commit -m "refactor(phase-18): policies guard reads permissions from claims, retire main authz db sync"
```

---

### Task 14: Main `/auth/*` controller → gRPC facade

**Files:**
- Modify: `backend/src/modules/auth/auth.controller.ts`
- Modify: `backend/src/modules/auth/auth.module.ts`
- Delete: `backend/src/modules/auth/auth.service.ts` (+ spec)

- [ ] **Step 1: Inject the gRPC client + helper**

In `auth.module.ts`, remove `AuthService` provider; the controller now uses the injected `IAM_PACKAGE` client. Add an `OnModuleInit` to resolve the typed client:
```typescript
// in auth.controller.ts
import { Inject, OnModuleInit } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { IamServiceClient } from 'src/core/grpc/iam.types';

private iam!: IamServiceClient;
constructor(
  @Inject('IAM_PACKAGE') private readonly client: ClientGrpc,
  private readonly csrf: CsrfService,
  private readonly anonymizer: UserAnonymizationService,
) {}
onModuleInit() { this.iam = this.client.getService<IamServiceClient>('IamService'); }
```

- [ ] **Step 2: Rewrite each handler to proxy**

`register` / `login` / `refresh` call the gRPC client and keep the SAME cookie + CSRF behaviour (Main stays the edge):
```typescript
async login(@Body() dto: LoginDto, @Ip() ip: string, @Res({ passthrough: true }) res: Response) {
  const r = await firstValueFrom(this.iam.Login({ email: dto.email, password: dto.password, ip }));
  this.setRefreshTokenCookie(res, r.refresh_token);
  this.csrf.issueToken(res);
  return { accessToken: r.access_token, permissions: r.permissions };
}
```
`refresh` reads the `refreshToken` cookie and calls `this.iam.Refresh({ refresh_token })`. `logout` calls `this.iam.Logout({ user_id: user.id, sid: user.sid, exp: user.exp })` then clears cookies (unchanged). `anonymizeUser` stays (calls `UserAnonymizationService` — see note).
> gRPC errors: wrap `firstValueFrom` so a gRPC `UNAUTHENTICATED`/`ALREADY_EXISTS` maps to `UnauthorizedException`/`ConflictException`. Add a small `mapGrpcError(e)` helper.

- [ ] **Step 3: Handle `UserAnonymizationService`**

`UserAnonymizationService` writes to `iam.users` (now in IAM). For this phase, either (a) move anonymize behind a new gRPC call, or (b) keep it pointed at Main's DB until 18c. Decision: it touches `users` which no longer exists in Main → **stub the endpoint to 503 "moved to IAM (18c)"** OR add an `AnonymizeUser` RPC. Pick the 503 stub to stay in scope; document it.
> CONFIRM at review: 503-stub anonymize vs add RPC. Default: 503 stub.

- [ ] **Step 4: Typecheck**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 5: Commit**
```bash
git add backend/src/modules/auth
git commit -m "feat(phase-18): main /auth/* proxies to iam over grpc (facade, cookies at edge)"
```

---

### Task 15: seller-application → `SetUserRole` gRPC (non-atomic)

**Files:**
- Modify: `backend/src/modules/seller-application/seller-application.service.ts`
- Modify: `backend/src/modules/seller-application/seller-application.module.ts`

- [ ] **Step 1: Replace `tx.user.update` with gRPC role flip**

In `seller-application.service.ts` approval (around lines 71-86), the transaction currently does: update application status, create Shop, `tx.user.update({ role: 'SELLER' })`. Change to:
- Keep application-status update + Shop create inside the Main `$transaction`.
- AFTER the transaction commits, call `await firstValueFrom(this.iam.SetUserRole({ user_id: app.userId, role: 'SELLER' }))`.
```typescript
// inject IAM client like Task 14 (OnModuleInit + getService)
const { newShop } = await this.prisma.$transaction(async (tx) => {
  await tx.sellerApplication.update({ where: { id: app.id }, data: { status: 'APPROVED', reviewedBy, reviewedAt: new Date() } });
  const newShop = await tx.shop.create({ data: { name: app.shopName, description: app.description, ownerId: app.userId } });
  return { newShop };
});
await firstValueFrom(this.iam.SetUserRole({ user_id: app.userId, role: 'SELLER' })); // NON-ATOMIC (saga → 18c)
return { newShop };
```

- [ ] **Step 2: Add a code comment marking the consistency gap**
```typescript
// PHASE 18: non-atomic. If SetUserRole fails after the shop is created, role stays USER.
// Compensation/saga deferred to 18c (event-driven). Acceptable for the dev demo.
```

- [ ] **Step 3: Typecheck**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add backend/src/modules/seller-application
git commit -m "feat(phase-18): seller approval flips role via iam SetUserRole grpc (non-atomic, saga deferred to 18c)"
```

---

### Task 16: Replace cross-service `include: { user }` with `GetUsersByIds`

**Files:**
- Modify: each site found by the grep below (e.g. order list, refund, review services)

- [ ] **Step 1: Find every cross-service user JOIN**
```bash
cd backend && grep -rn "include:\s*{[^}]*user" src/modules --include=*.ts | grep -iv "rolePermission\|permission" ; cd ..
```
Expected: a list of sites that `include: { user: ... }` against `iam.users`.

- [ ] **Step 2: For each site, remove the `include` and batch-enrich**

Pattern (apply per site — example for an order list returning `items`):
```typescript
// BEFORE: const orders = await this.prisma.order.findMany({ include: { user: true } });
const orders = await this.prisma.order.findMany({ /* no user include */ });
const ids = [...new Set(orders.map(o => o.userId))];
const { users } = await firstValueFrom(this.iam.GetUsersByIds({ ids }));
const byId = new Map(users.map(u => [u.id, u]));
const result = orders.map(o => ({ ...o, user: byId.get(o.userId) ?? null }));
```
> RULE: always batch via `GetUsersByIds` — never call `GetUser` inside a loop (N+1). Inject the IAM client into each service (OnModuleInit pattern from Task 14).

- [ ] **Step 3: Typecheck after each site**
```bash
cd backend && npx tsc --noEmit && cd ..
```
Expected: tsc exits 0.

- [ ] **Step 4: Commit**
```bash
git add backend/src/modules
git commit -m "refactor(phase-18): enrich user data via GetUsersByIds grpc (no cross-service join)"
```

---

### Task 17: Drop `iam` schema + FK constraints from Main (soft FK cutover)

**Files:**
- Modify: `backend/prisma/schema.prisma` (remove `iam` from `schemas`)
- Delete: `backend/prisma/models/iam/*.prisma`
- Modify: every model with a `@relation` to `User` (soft-FK conversion)
- Create: migration

- [ ] **Step 1: Convert relations to soft FKs**

For each file from earlier (`catalog/shop.prisma`, `platform/file.prisma`, `marketing/voucher_wallet.prisma`, `trading/refund-request.prisma`, `trading/order.prisma`, `trading/cart.prisma`, `trading/payment.prisma`, `marketing/flash_sale.prisma`, `iam/seller_application.prisma`):
- Remove the `user User @relation(...)` field.
- Keep the scalar `userId String @db.Uuid` (or `ownerId`, `reviewedBy`, etc.) column.
- Add a comment: `// soft FK → iam_db.iam.users (ADR #13, Phase 18)`.

Then delete `backend/prisma/models/iam/user.prisma` and `permission.prisma` (and `seller_application.prisma`'s `user` relation — but the table STAYS, just as soft FK). Remove `"iam"` from `datasource.schemas` ONLY after seller_applications is moved out of the `iam` schema — see Step 2.

- [ ] **Step 2: Relocate `seller_applications` out of schema `iam`**

`seller_applications` stays in Main but currently lives in PG schema `iam`. Move it to an existing Main schema (recommend `trading` or a new `platform` placement) by changing its `@@schema("iam")` → `@@schema("platform")`. This lets Main drop the entire `iam` schema.
> Keep `users`/`permissions`/`role_permissions` removed from Main's Prisma — they live only in `iam_db` now.

- [ ] **Step 3: Create the migration (create-only, review SQL)**
```bash
cd backend && pnpm prisma migrate dev --create-only --name extract_iam_soft_fk && cd ..
```
- [ ] **Step 4: Inspect + harden the generated SQL**

Open the new migration. Ensure it: `ALTER TABLE ... DROP CONSTRAINT <fk_to_users>` for every cross-context FK, moves `seller_applications` to the new schema, and DROPs `iam.users` / `iam.permissions` / `iam.role_permissions`. Run the project audit:
```bash
cd backend && bash scripts/migration/check-safe-migration.sh && cd ..
```
> Per AGENTS.md migration safety: DROPs of `iam.*` are intended here (big-bang dev). Confirm no unintended table drops.

- [ ] **Step 5: Apply + regenerate client**
```bash
cd backend && pnpm prisma migrate dev && npx tsc --noEmit && cd ..
```
Expected: migration applies; tsc exits 0 (no references to the removed `User` model remain — fix any stragglers via `grep -rn "\.user\." src` for Prisma calls on the removed model).

- [ ] **Step 6: Commit**
```bash
git add backend/prisma backend/src
git commit -m "feat(phase-18): drop iam schema + cross-context fk constraints in main (soft fk, ADR #13)"
```

---

## MILESTONE D — End-to-end verification + docs

### Task 18: Smoke scripts (end-to-end, no jest)

**Files:**
- Create: `scripts/smoke/phase-18/01-auth-flow.sh`
- Create: `scripts/smoke/phase-18/02-enrichment.sh`
- Create: `scripts/smoke/phase-18/03-iam-down-hotpath.sh`
- Create: `scripts/smoke/phase-18/README.md`

> Follow the existing smoke convention in `scripts/smoke/phase-16/` and `phase-15/` (bash + curl + `psql`/`redis-cli` assertions, colored PASS/FAIL).

- [ ] **Step 1: 01-auth-flow.sh** — boot both services (or assume running), then:
```bash
# register → expect 201 + accessToken
# login    → expect 200 + accessToken + permissions[]
# GET a protected route with Bearer token → expect 200 (Main verified locally, no IAM call)
# decode JWT header → assert "alg":"RS256"
# logout   → expect 200; reuse old token on protected route → expect 401 (blocklist via shared Redis)
```
Assert RS256:
```bash
echo "$ACCESS" | cut -d. -f1 | base64 -d 2>/dev/null | grep -q RS256 && echo PASS || echo FAIL
```

- [ ] **Step 2: 02-enrichment.sh** — create an order as the seeded buyer, GET the order list, assert the response includes the buyer's `name`/`email` (proves `GetUsersByIds` resolves the cross-DB UUID).

- [ ] **Step 3: 03-iam-down-hotpath.sh** — with a VALID access token already obtained, `kill` the IAM process, then:
```bash
# GET protected route with existing token → expect 200 (hot path independent of IAM)
# POST /auth/login → expect 5xx/clean error (IAM unreachable)
```

- [ ] **Step 4: Run all smokes (both services up + Redis + Postgres)**
```bash
# terminal A: cd iam-service && pnpm start:dev
# terminal B: cd backend && pnpm start:dev
bash scripts/smoke/phase-18/01-auth-flow.sh
bash scripts/smoke/phase-18/02-enrichment.sh
bash scripts/smoke/phase-18/03-iam-down-hotpath.sh
```
Expected: all PASS.

- [ ] **Step 5: Commit**
```bash
git add scripts/smoke/phase-18
git commit -m "test(phase-18): end-to-end smoke scripts (auth flow, enrichment, iam-down hot path)"
```

---

### Task 19: ADRs + tracking docs

**Files:**
- Create: `docs/adr/ADR-031-rs256-local-verify-claims.md`
- Create: `docs/adr/ADR-032-main-auth-proxy-facade.md`
- Create: `docs/adr/ADR-033-grpc-sync-no-cross-service-join.md`
- Create: `docs/adr/ADR-034-soft-fk-iam-cutover.md`
- Create: `docs/adr/ADR-035-iam-data-ownership-boundary.md`
- Modify: `.agents/task-v2.md` (mark Phase 18.1-18.3 partial, note 18c/18d deferred)
- Modify: `.agents/progress-log.md` (prepend Phase 18a+18b entry)

- [ ] **Step 1: Write the 5 ADRs** — follow the format of `docs/adr/ADR-030-*.md` (Context / Decision / Consequences). Content = the five decisions in spec §10.

- [ ] **Step 2: Update task-v2.md** — under Phase 18, check off 18.1 (service setup), 18.2 (RS256), 18.3 (gRPC — partial: GetUser/auth ops, not full ValidateToken/CheckOwnership), and annotate 18.4/18.5 + seller saga as deferred to 18c/18d.

- [ ] **Step 3: Append progress-log.md entry** — one dated entry summarizing milestones A–D, what shipped, what deferred (mirror the Phase 17 entry style).

- [ ] **Step 4: Commit**
```bash
git add docs/adr .agents/task-v2.md .agents/progress-log.md
git commit -m "docs(phase-18): ADRs 031-035 + task/progress tracking for iam extraction"
```

---

## Self-Review Checklist (run before execution)

- [ ] **Spec coverage:** §3 data ownership → Tasks 4,5,17. §4 RS256 → Tasks 1,6,11. §5 gRPC → Tasks 2,9,10. §6 auth flows → Tasks 8,14. §7 seller `SetUserRole` → Task 15. §8 Main changes → Tasks 11-16. §9 verify → Task 18. §10 ADRs → Task 19. ✅
- [ ] **No silent feature breakage:** `UserAnonymizationService` (Task 14 Step 3) + seller saga (Task 15) are explicit, documented deferrals — not silent.
- [ ] **Type consistency:** proto field names use `snake_case` over the wire; TS interfaces (`iam.types.ts`) match; `permissions` claim added consistently in Token (T6) → JwtAuthGuard (T12) → PoliciesGuard (T13).
- [ ] **Open confirmations for executor:** (a) Task 5 — reconcile seed UUIDs with real `backend/prisma/seed.ts`; (b) Task 14 — anonymize 503-stub vs RPC; (c) Task 17 Step 2 — target schema for relocated `seller_applications`.
