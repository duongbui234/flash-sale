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

## Automated check

Run: `pnpm idor:audit` (or `bash backend/scripts/security/idor-audit.sh`).
Phase 16 baseline: passes — all mutation endpoints with `:id` param have visible authz guard/decorator.
