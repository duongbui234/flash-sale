# Phase 18 (18a + 18b) — Extract IAM Service (Design Spec)

> Status: Approved (brainstorm 2026-06-06) — ready for implementation plan
> Stage 3: Microservices Evolution · first extraction (Strangler Fig)
> Decomposition: 18a (Foundation) + 18b (Full delegation) merged into this spec.
> Deferred to later sub-phases: 18c (Kafka events + seller saga), 18d (Pact contract tests), Phase 19 (API Gateway).

## 1. Goal & Scope

**Goal:** Demonstrate microservices extraction patterns (RS256 asymmetric JWT, gRPC inter-service calls, Strangler-Fig cutover, bounded-context data ownership) on a dev/local setup. Big-bang cutover is acceptable — no production zero-downtime, no live data sync. `iam_db` is seeded fresh with **deterministic UUIDs matching existing Main data** so soft foreign keys keep resolving.

### In scope
- New `iam-service` (NestJS) owning `iam_db` with `users`, `permissions`, `role_permissions`.
- RS256: IAM signs tokens with a private key; Main verifies **locally** with the public key.
- gRPC interface between Main and IAM.
- Main proxies `/auth/*` to IAM (single browser origin preserved).
- Full delegation cutover: Main drops the `iam` Prisma schema; cross-context FK constraints become soft FKs (ADR #13).

### Out of scope (deferred)
- Kafka migration + event choreography (`seller.approved`, `user.banned`, `role.changed`) → **18c**.
- Seller-application approval **saga / compensation** → **18c**.
- Pact consumer-driven contract testing → **18d**.
- API Gateway / service discovery → **Phase 19**.

## 2. Runtime Topology

```
                  ┌─────────────────────────────────────┐
   Browser ──HTTP─▶│  MAIN (edge, monolith minus IAM)    │
   (1 origin)      │  • /auth/* = facade proxy ──gRPC──▶ │──┐
                   │  • verify JWT LOCAL (public key)    │  │
                   │  • PoliciesGuard reads claims       │  │ gRPC
                   │  • OwnershipGuard (STAYS in Main)   │  │ (iam.proto)
                   │  • GetUser/GetUsersByIds ──gRPC────▶│──┤
                   └──────────────┬──────────────────────┘  │
                       Main DB ───┘         ┌───────────────▼────────────┐
                  (catalog/trading/...      │  IAM-SERVICE               │
                   + seller_applications    │  • private key (RS256 sign)│
                   stays, soft FK)          │  • Register/Login/Refresh/ │
                                            │    Logout/GetUser/SetUserRole│
              shared Redis ◀── blocklist ──▶│  • iam_db (users/perms)    │
              (revocation, both read)       └────────────────────────────┘
```

**Key principle:** Main is the HTTP edge and verifies access tokens locally with the public key (stateless). IAM is internal-only (gRPC). The Redis blocklist is shared so revocation propagates without a per-request gRPC call.

## 3. Data Ownership & Migration

### Moves to `iam_db`
- `users` (+ `Role` enum)
- `permissions`
- `role_permissions`

### Stays in Main (this phase)
- `seller_applications` — reads `userId` as a **soft FK** (plain `@db.Uuid`, no `@relation`); reads applicant data via `GetUser` gRPC when needed. Its approval flow is handled via `SetUserRole` (see §7).
- Everything else (catalog, trading, marketing, platform, search).

### Soft-FK cutover (ADR #13)
- Drop FK constraints pointing at `iam.users` from: `shop.userId`/`ownerId`, `file`, `voucher_wallet`, `refund_request`, `order`, `cart`, `payment`, `seller_application`, `flash_sale_campaign` creator.
- Keep the `userId @db.Uuid` columns; remove the Prisma `@relation` + the `User` model from Main's schema.
- Migration order: (1) seed `iam_db`, (2) Main migration `DROP CONSTRAINT` the FKs, (3) `DROP` the `iam` tables/schema from Main DB.

### Lost cross-service JOINs
- Anywhere Main currently does `include: { user }` (order list, refund, review, etc.) must instead batch-enrich via `GetUsersByIds` gRPC. **N+1 is a hard no** — always batch.

### Seeding
- `iam_db` seed reuses **deterministic UUIDs** (same pattern as Phase 17 `seed-test.ts`) so existing Main rows referencing `userId` continue to resolve after cutover.

## 4. RS256 Key Management

- Generate an RSA keypair via `scripts/gen-jwt-keys.sh`.
- Private key → IAM only (`JWT_PRIVATE_KEY`). Public key → Main (`JWT_PUBLIC_KEY`).
- Keys are **gitignored**; `.example` placeholders are committed (matches Phase 14/16 secret hygiene).
- `JwtModule` uses `algorithm: 'RS256'`; the shared `JWT_SECRET` (HS256) is removed.
- Refresh token keeps its current mechanism (RS256 JWT + Redis), only the signing location moves to IAM.

## 5. gRPC Contract — `proto/iam.proto`

```proto
service IamService {
  rpc Register(RegisterRequest) returns (AuthResult);
  rpc Login(LoginRequest)       returns (AuthResult);     // → {access, refresh, user}
  rpc Refresh(RefreshRequest)   returns (AuthResult);
  rpc Logout(LogoutRequest)     returns (Empty);          // writes Redis blocklist
  rpc GetUser(GetUserRequest)   returns (UserReply);
  rpc GetUsersByIds(IdsRequest) returns (UsersReply);     // batch enrichment
  rpc SetUserRole(SetRoleRequest) returns (Empty);        // seller approval (non-atomic, see §7)
}
```

- IAM = gRPC server (NestJS microservice transport). Main = gRPC client.
- **Deliberately absent:** `ValidateToken` (Main verifies locally), `CheckPermission` (in claims), `CheckOwnership` (stays in Main). YAGNI.
- JWT claims at mint time: `{ sub, email, role, permissions[] }`. IAM resolves `role → permissions` from `role_permissions` when signing. Main's `PoliciesGuard` reads `permissions` from `req.user` instead of the DB.

## 6. Auth Flows

- **Login / Register / Refresh:** Browser → Main `/auth/*` (Main keeps the CSRF cookie + sets the refresh cookie at the edge) → Main calls IAM gRPC → IAM checks credentials + mints RS256 tokens → Main sets cookies + returns the access token.
- **Each protected request:** Main `JwtAuthGuard` verifies the access token locally with the public key + checks the Redis blocklist (`blocklist:sid:*`). No IAM call.
- **Logout / ban:** IAM writes the blocklist entry into the **shared Redis**; Main honours it on the next request. Short access-token TTL bounds role-change staleness.

## 7. Seller-Application Handling (non-atomic, this phase)

`seller_applications` stays in Main, but approval currently writes `user.role = 'SELLER'` (now owned by IAM) inside one Main transaction that also creates the Shop ([seller-application.service.ts:71–86](../../../backend/src/modules/seller-application/seller-application.service.ts#L71-L86)).

**Decision:** Keep the feature working via a single minimal gRPC call `SetUserRole(userId, role)` plus a local Shop create in Main. This is **explicitly non-atomic**: if the Shop create fails after the role flip, the role stays changed. The gap is documented and **closed in 18c** with a proper saga + compensation (the deferred work). No event bus is introduced now.

## 8. Main-Side Changes Summary

- `JwtAuthGuard`: RS256 local verify with public key (was HS256 shared secret) + blocklist check (unchanged).
- `PoliciesGuard`: read `permissions` from `req.user` claims (was DB lookup).
- `OwnershipGuard` + ownership strategies: **unchanged**, stay in Main.
- `/auth/*` controller: becomes a thin facade that proxies to IAM gRPC and manages cookies at the edge.
- Remove `User` Prisma model + the `iam` schema; replace `include: { user }` sites with `GetUsersByIds` batch enrichment.
- New gRPC client module wired to `iam.proto`.

## 9. Verification (project default — NO jest)

Per project preference (no jest `.spec.ts`; Phase 17 was the exception). Verify Phase 18 via **tsc clean on both services + smoke scripts** exercising end-to-end flows:

1. Boot IAM + Main; seed `iam_db`.
2. Smoke: register → login (via Main proxy) → call a protected route (local verify) → `SetUserRole` → logout (blocklist) → 401 on revoked token.
3. Smoke: order-list enrichment via `GetUsersByIds` returns correct user data (UUID resolves across DBs).
4. Smoke: IAM gRPC down → Main `/auth/login` returns a clean error, but an already-authenticated request to a protected route still succeeds (proves the hot path is independent of IAM uptime).

## 10. ADRs to Add (continue the ADR index)

1. RS256 local-verify + claims (vs gRPC introspect per request).
2. Main-as-auth-proxy facade (single origin; gateway deferred to Phase 19).
3. gRPC synchronous calls (auth ops + `GetUser`/`GetUsersByIds`) + elimination of cross-service JOINs.
4. Soft-FK cutover for IAM extraction (concretises ADR #13).
5. IAM data ownership boundary: `users`/`permissions`/`role_permissions` move; `seller_applications` stays this phase.

## 11. Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| `userId` mismatch between `iam_db` seed and existing Main data | Deterministic UUIDs; smoke step 3 verifies cross-DB resolution |
| N+1 on user enrichment after losing JOINs | Mandatory batch `GetUsersByIds`; no single-`GetUser`-in-loop |
| Stale `permissions` in token until refresh | Accepted (stateless design); short access-token TTL |
| Non-atomic seller approval (role flips, shop create fails) | Documented gap; full saga + compensation deferred to 18c |
| Shared `JWT_SECRET` removal breaks existing tokens | Big-bang dev cutover; all sessions re-issued (acceptable for demo) |

## 12. Deferred / Follow-up

- **18c:** RabbitMQ → Kafka; events `seller.approved` / `user.banned` / `role.changed`; seller-approval saga + compensation; move `seller_applications` to `iam_db`.
- **18d:** Pact consumer-driven contracts (Main = consumer, IAM = provider).
- **Phase 19:** API Gateway (route `/api/auth` → IAM directly), distributed tracing, K8s manifests for both services.
