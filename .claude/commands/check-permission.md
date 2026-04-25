---
description: Verify 1 permission key (vd cart:read) đã có trong shared-types + DB + role mappings
argument-hint: <permission-key, vd: cart:read | order:create>
allowed-tools: Bash, Read, Grep, mcp__postgres__query
---

Mục tiêu: trace 1 permission key xuyên 3 layer: shared-types → DB permissions table → role grants → đảm bảo đồng bộ.

Bước 1: Validate input.
- `$ARGUMENTS` format `<resource>:<action>`, vd `cart:read`, `order:create`.
- Nếu rỗng hoặc sai format → DỪNG, hướng dẫn syntax đúng.

Bước 2: Layer 1 — `packages/shared-types/src/permissions.ts`.
- Grep `'$ARGUMENTS'` trong file. Tìm trong block `PERMISSION_DEFS` hoặc derived từ `defineResource()`.
- Nếu KHÔNG có → 🔴 báo "Permission chưa được khai báo ở shared-types. Cần thêm vào `PERMISSION_DEFS.<RESOURCE>` qua `defineResource()` hoặc explicit key."
- Nếu CÓ → ✅ hiển thị dòng + line number.

Bước 3: Layer 2 — DB `iam.permissions` table.
- Query qua Postgres MCP:
  ```sql
  SELECT id, key, description, created_at FROM iam.permissions WHERE key = '$ARGUMENTS'
  ```
- Nếu KHÔNG có row → 🟡 báo "Permission có ở shared-types nhưng chưa sync vào DB. Restart backend để AuthzService.syncPermissionsToDb() chạy."
- Nếu CÓ → ✅ hiển thị `id`, `created_at`.

Bước 4: Layer 3 — `iam.role_permissions` (role → permission grants).
- Query:
  ```sql
  SELECT rp.role::text AS role, p.key AS permission
  FROM iam.role_permissions rp
  JOIN iam.permissions p ON p.id = rp.permission_id
  WHERE p.key = '$ARGUMENTS'
  ORDER BY rp.role
  ```
- Hiển thị danh sách role có permission này. Vd:
  ```
  ✅ Granted to: ADMIN, USER
  ```
- Nếu KHÔNG có role nào → 🟡 "Permission tồn tại nhưng chưa cấp cho role nào. Cần update `ROLE_PERMISSIONS.<ROLE>` trong shared-types."
- Compare với `ROLE_PERMISSIONS` trong shared-types — nếu lệch (vd shared-types có `USER` nhưng DB chưa) → 🟡 sync mismatch.

Bước 5: Layer 4 (bonus) — search code để xem có endpoint nào dùng.
- `grep -rn "$ARGUMENTS" backend/src/modules/ --include='*.ts'` — tìm `@RequirePermissions('$ARGUMENTS')`.
- Hiển thị file + line. Nếu KHÔNG có → 🟢 "Permission chưa được sử dụng ở controller nào (declared nhưng chưa enforce)."

Bước 6: Tóm tắt cuối:

```
Permission: $ARGUMENTS

Layer 1 (shared-types):  ✅ packages/shared-types/src/permissions.ts:42
Layer 2 (DB iam.permissions):  ✅ id=abc-123, created 2026-04-19
Layer 3 (role grants):  ✅ ADMIN, USER
Layer 4 (controllers):  ✅ backend/src/modules/cart/cart.controller.ts:50

Status: 🟢 Synchronized across all layers
```

Lưu ý:
- Nếu Postgres MCP không available → fallback skip Layer 2/3, chỉ check Layer 1 và 4 (báo user).
- Tiếng Việt có dấu.
- KHÔNG tự sửa file — chỉ report.
