# Plan: Refactor Authorization — Semantic Key + Enterprise Multi-transport

## TL;DR
Hiện tại Casbin đang enforce theo URL path + HTTP method (transport-coupled).
Mục tiêu: migration toàn bộ sang semantic permission key (transport-agnostic),
sau đó bổ sung adapter cho GraphQL, gRPC, MQ từng bước không downtime.

---

## Hiện trạng (phân tích)

### Vấn đề cốt lõi
- `casbin-model.conf`: matcher dùng `keyMatch2(r.obj, p.obj)` → URL-based
- `authz.service.ts`: seed Casbin với `[role, '/api/v1/products', 'GET|POST']`
- `authz.service.ts`: expose `enforce(sub, obj, act)` — obj là URL, act là HTTP method
- `policies.guard.ts`: nhận `{ resource: string, action: string }` → truyền thẳng URL/method vào enforce
- `check-policies.decorator.ts`: `PolicyRule { resource, action }` — tên đặt theo REST, không phải semantic
- `permissions.ts`: `PermissionDef.policies[]` là REST binding → coupled vào transport
- `ROLE_PERMISSIONS`: seed từ `def.policies` nên kéo theo URL dependencies

### Files bị ảnh hưởng
| File | Vấn đề |
|---|---|
| `packages/shared-types/src/permissions.ts` | PermissionDef.policies chỉ có REST binding |
| `packages/shared-types/src/index.ts` | Cần export thêm kiểu mới |
| `backend/src/config/casbin-model.conf` | matcher URL-based |
| `backend/src/modules/authz/authz.service.ts` | enforce(sub, URL, method), seed = URL-based |
| `backend/src/modules/authz/guards/policies.guard.ts` | nhận PolicyRule{resource, action} REST |
| `backend/src/modules/authz/decorators/check-policies.decorator.ts` | kiểu PolicyRule REST-coupled |

---

## Steps

### Phase A — Chuẩn hóa shared-types (nền tảng, prereq cho tất cả)

**A1** — Đổi kiểu binding trong `PermissionDef` tại `packages/shared-types/src/permissions.ts`:
- Rename `policies: PolicyRule[]` → `bindings?: TransportBindings` (optional metadata, không dùng để enforce)
- Đổi `PolicyRule { resource, action }` → split thành `RestBinding { path, method }`, `GrpcBinding { service, method }`, `GraphQLBinding { operation, field }`, `MqBinding { exchange, routingKey }`
- `TransportBindings` gộp tất cả: `rest?: RestBinding[]`, `grpc?: GrpcBinding[]`, `graphql?: GraphQLBinding[]`, `mq?: MqBinding[]`
- `key: string` vẫn là field bắt buộc — Source of Truth

**A2** — Đổi granular business action keys (không chỉ CRUD) trong `PERMISSION_DEFS`:
- `PRODUCT.MANAGE_SUB.key` đổi từ `'product:create'` → `'product:manage-sub'` (tránh nhập nhằng lạm quyền)
- `ORDER` bổ sung: `CANCEL { key: 'order:cancel' }`, `REFUND { key: 'order:refund' }`, `SHIP { key: 'order:ship' }`
- Giữ `defineResource()` nhưng sửa để trả `bindings.rest` thay vì `policies`

**A3** — `ROLE_PERMISSIONS` chỉ tham chiếu `key` string, không còn import cả `PermissionDef` object:
- Before: `SELLER: [PERMISSION_DEFS.PRODUCT.READ, ...]`
- After: `SELLER: ['product:read', 'product:create', ...] as const satisfies AppPermission[]`
- Điều này phá vỡ dependency vào `def.policies` trong seed logic

**A4** — Cập nhật `packages/shared-types/src/index.ts` export thêm:
- `RestBinding`, `GrpcBinding`, `GraphQLBinding`, `MqBinding`, `TransportBindings`
- Xóa export kiểu `PolicyRule` (deprecated), hoặc đổi tên thành `LegacyPolicyRule` nếu cần backward compat

*Sequential*: A1 → A2 → A3 → A4

---

### Phase B — Casbin Model — đổi về pure RBAC semantic

**B1** — Sửa `backend/src/config/casbin-model.conf`:
- Đổi `p = sub, obj, act` → `p = sub, obj` (obj = permissionKey, act không còn nghĩa vì key đã encode action)
- Đổi `r = sub, obj, act` → `r = sub, obj`
- Đổi matcher: `keyMatch2(r.obj, p.obj) && regexMatch(r.act, p.act)` → `r.obj == p.obj`
- Giữ `g = _, _` cho role hierarchy
- Final matcher: `m = g(r.sub, p.sub) && r.obj == p.obj`

*Depends on*: A3

---

### Phase C — AuthzService — seed và enforce theo semantic key

**C1** — Đổi `seedDefaultPolicies()` trong `authz.service.ts`:
- Before: loop `ROLE_PERMISSIONS` → lấy `def.policies` → tạo `[role, url, method]`
- After: loop key strings từ `ROLE_PERMISSIONS` → tạo `[role, permissionKey]`
- ADMIN: seed `['ADMIN', '*']` thay vì `['ADMIN', '/api/*', '.*']`

**C2** — Đổi signature:
- Before: `enforce(sub, obj, act)` — 3 args (sub=role, obj=URL, act=method)
- After: `enforcePermission(subject: string, permissionKey: AppPermission | string): Promise<boolean>`
- Logic: nếu ADMIN có `'*'` → return true ngay, không cần gọi Casbin
- Gọi `this.enforcer.enforce(subject, permissionKey)` — 2 args

**C3** — Đổi `getPermissionsForRole(role)`:
- Xóa hoàn toàn `reverseLookupPermission()` — hàm này chỉ tồn tại vì phải reverse URL → key
- Policies từ Casbin giờ đã là key string: chỉ cần `getImplicitPermissionsForUser(role)` → lấy `[1]` (obj)
- Trả về `string[]` = list permission keys

**C4** — Tạo mới `backend/src/modules/authz/authz-policy.registry.ts`:
- `validateNoDuplicateKeys()`: fail nếu 2 PermissionDef dùng cùng key (hiện tại MANAGE_SUB và CREATE đang share `product:create` — đây là bug thực tế)
- `validateNoWildcardInBusinessRoles()`: fail startup nếu SELLER/USER có key `'*'`
- `validateRolePermissionsCoverage()`: mọi key trong ROLE_PERMISSIONS phải tồn tại trong PERMISSION_DEFS
- Gọi trong `onModuleInit` trước khi `seedDefaultPolicies()`

*Depends on*: A3 (key-based ROLE_PERMISSIONS), B1 (model conf)

---

### Phase D — Guard + Decorator — type-safe, semantic

**D1** — `check-policies.decorator.ts`:
- Đổi `CheckPolicies` → `RequirePermissions`
- Đổi: `...rules: PolicyRule[]` → `...permissions: AppPermission[]`
- Đổi metadata key: `CHECK_POLICIES_KEY` → `REQUIRE_PERMISSIONS_KEY`

**D2** — `policies.guard.ts`:
- Read metadata nhận `AppPermission[]` thay vì `PolicyRule[]`
- Gọi `authzService.enforcePermission(user.role, permissionKey)` cho mỗi key
- Error message: `Permission denied: ${user.role} lacks '${permissionKey}'` — không lộ URL/method trong response

**D3** — Migrate toàn bộ controllers:
- `grep -r "CheckPolicies" backend/src/modules/` để tìm hết
- Đổi sang `@RequirePermissions('product:create')` với key đúng theo PERMISSION_DEFS mới

*Depends on*: A1-A4 (type AppPermission), C2 (enforcePermission API)
*Có thể chạy song song với Phase C sau khi B1 xong*

---

### Phase E — Policy Linting + Negative Tests (CI gate)

> Chạy song song với C/D — không có dependency implementation

**E1** — Tạo `packages/shared-types/src/validate-permissions.ts`:
- Hàm `validatePermissions()` — chạy được ở cả Node và test environment
- Check: không duplicate key, không key rỗng, ROLE_PERMISSIONS chỉ chứa key đã khai báo trong PERMISSION_DEFS
- Import và gọi trong `authz-policy.registry.ts`

**E2** — Tạo `packages/shared-types/src/__tests__/permissions.spec.ts`:
- Test: key format đúng pattern `^[a-z]+:[a-z-]+$`
- Test: mọi key trong ROLE_PERMISSIONS tồn tại trong PERMISSION_DEFS
- Test: không có duplicate key trong toàn bộ PERMISSION_DEFS

**E3** — Tạo `backend/src/modules/authz/__tests__/policies.guard.spec.ts`:
- Test: role không có key → throw `ForbiddenException`, message chứa permission key
- Test: role có key → `canActivate` return true
- Test: user chưa auth → throw `ForbiddenException('User not authenticated')`
- Test: multiple keys, 1 fail → deny cả request

*E1/E2 parallel với C/D. E3 depends D2.*

---

### Phase F — GraphQL Adapter

**F1** — Tạo `backend/src/modules/authz/guards/gql-policies.guard.ts`:
- `implements CanActivate`
- Dùng `GqlExecutionContext.create(context)` từ `@nestjs/graphql`
- Đọc `@RequirePermissions` metadata qua Reflector (dùng chung decorator với REST)
- Extract `user` từ GraphQL context
- Gọi `authzService.enforcePermission(user.role, permissionKey)` cho mỗi key

**F2** — Pattern dùng trong resolver:
```typescript
@Mutation()
@UseGuards(JwtAuthGuard, GqlPoliciesGuard)
@RequirePermissions('order:cancel')   // ← cùng decorator với REST
async cancelOrder() { ... }
```

**F3** — Đăng ký trong `authz.module.ts`:
- Export `GqlPoliciesGuard`

*Depends on*: D1 (`RequirePermissions` decorator), C2 (`enforcePermission`)

---

### Phase G — gRPC Interceptor

**G1** — Tạo `backend/src/modules/authz/interceptors/grpc-auth.interceptor.ts`:
- Implement `NestInterceptor`
- Extract JWT từ gRPC metadata: `metadata.get('authorization')[0]`
- Verify token → lấy `role/subject`
- Đọc `@RequirePermissions` metadata từ Reflector (dùng chung decorator)
- Gọi `authzService.enforcePermission(subject, permissionKey)`
- Throw `RpcException` thay vì `ForbiddenException`

**G2** — Pattern dùng trong gRPC service:
```typescript
@GrpcMethod('OrderService')
@UseInterceptors(GrpcAuthInterceptor)
@RequirePermissions('order:cancel')   // ← cùng decorator với REST, GraphQL
async cancelOrder() { ... }
```

*Depends on*: D1

---

### Phase H — MQ Consumer Guard

**H1** — Tạo `backend/src/modules/authz/guards/mq-policies.guard.ts`:
- Nhận `MessageEnvelope` từ consumer handler context
- Extract `envelope.metadata.userId` / `envelope.metadata.role`
- Đọc `@MqRequirePermissions` metadata từ Reflector
- Gọi `authzService.enforcePermission(subject, permissionKey)`
- Nack message nếu unauthorized (không retry — security violation)

**H2** — Tạo `@MqRequirePermissions(...keys: AppPermission[])` decorator riêng:
- Tách khỏi `@RequirePermissions` REST/gRPC vì context xử lý khác nhau
- Nhưng cùng gọi `enforcePermission` core

*Depends on*: C2, A1 (TransportBindings.mq type)

---

## Danh sách files

| File | Action | Phase |
|---|---|---|
| `packages/shared-types/src/permissions.ts` | Sửa — toàn bộ type + binding redesign | A1-A4 |
| `packages/shared-types/src/index.ts` | Sửa — update exports | A4 |
| `packages/shared-types/src/validate-permissions.ts` | Tạo mới | E1 |
| `packages/shared-types/src/__tests__/permissions.spec.ts` | Tạo mới | E2 |
| `backend/src/config/casbin-model.conf` | Sửa — đổi matcher | B1 |
| `backend/src/modules/authz/authz.service.ts` | Sửa — refactor enforce + seed | C1-C4 |
| `backend/src/modules/authz/authz-policy.registry.ts` | Tạo mới | C4 |
| `backend/src/modules/authz/authz.module.ts` | Sửa — export guards mới | F3, G |
| `backend/src/modules/authz/decorators/check-policies.decorator.ts` | Sửa — rename + retype | D1 |
| `backend/src/modules/authz/guards/policies.guard.ts` | Sửa — refactor | D2 |
| `backend/src/modules/authz/guards/gql-policies.guard.ts` | Tạo mới | F1 |
| `backend/src/modules/authz/interceptors/grpc-auth.interceptor.ts` | Tạo mới | G1 |
| `backend/src/modules/authz/guards/mq-policies.guard.ts` | Tạo mới | H1 |
| `backend/src/modules/authz/__tests__/policies.guard.spec.ts` | Tạo mới | E3 |

---

## Verification checklist

- [ ] `cd packages/shared-types && npm run build` — 0 TypeScript error (sau A)
- [ ] `cd backend && npm run build` — 0 error (sau B-D)
- [ ] `npx jest --testPathPattern=permissions.spec` — pass (sau E2)
- [ ] `npx jest --testPathPattern=policies.guard` — negative tests pass (sau E3)
- [ ] Manual: REST endpoint với role thiếu quyền → 403, body chứa permission key, KHÔNG lộ URL/method
- [ ] Manual: REST endpoint với đúng role → 200
- [ ] `grep -r "CheckPolicies" backend/src` → 0 kết quả (sau D3)
- [ ] `grep -r "keyMatch2" backend/src/config` → 0 kết quả (sau B1)
- [ ] `grep -r "reverseLookupPermission" backend/src` → 0 kết quả (sau C3)

---

## Architecture decisions

| Decision | Lý do |
|---|---|
| Casbin `p = sub, obj` 2-field | `act` không còn nghĩa khi key đã encode action. ABAC sau này sẽ dùng conditions riêng, không trộn vào RBAC core |
| `MANAGE_SUB.key` → `'product:manage-sub'` | `'product:create'` dùng chung với CREATE là over-permission bug — cần tách ngay |
| ADMIN dùng token `'*'` thay vì wildcard URL | URL wildcard phụ thuộc transport. Token `'*'` transport-agnostic, xử lý ở `enforcePermission` trước khi gọi Casbin |
| Transport bindings là metadata optional | Documentation và auto-mapping reference, không phải enforcer. Decorator explicit luôn ưu tiên — dễ audit hơn |
| Ownership/scope guard tách riêng | RBAC quyết định "ai được làm gì". Scope guard quyết định "trên dữ liệu nào". Trộn 2 concern = phức tạp không cần thiết |
| MQ guard nack không retry khi unauthorized | Security violation không nên retry — tránh noisy neighbor attack qua message queue |

---

## Dependency graph

```
A1 → A2 → A3 → A4
               ↓
              B1
               ↓
    ┌──────────┴──────────┐
    ↓                     ↓
C1→C2→C3→C4          E1→E2 (parallel)
    ↓                     ↓
D1→D2→D3             E3 (depends D2)
    ↓
F1→F2→F3
    ↓
   G1→G2
    ↓
   H1→H2
```
