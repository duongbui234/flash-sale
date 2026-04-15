# Phase 1.4 — Database Architecture Upgrade

## Context

Phase 1.1–1.3 đã xong (Docker, NestJS, Prisma multi-file schema, 9 migrations, seed). Phần còn thiếu duy nhất của Phase 1 là **1.4 Database Architecture Upgrade** — nền tảng mà mọi phase sau (5+) phụ thuộc vào.

**Vấn đề cần giải quyết:**
- `relationMode = "prisma"` → PostgreSQL **không có FK constraint thật**. Bất kỳ race condition / bug application nào cũng sẽ tạo orphan data.
- Không có `onDelete` rule rõ ràng → Prisma không biết xử lý cascade/restrict/set null khi xóa parent.
- Không có CHECK constraint → insert được `price = -1`, `quantity = 0`, `reserved_stock > total_stock`.
- Tất cả 11 bảng nằm chung `public` schema → mất namespace isolation, khó phân quyền, khó tách microservice sau này.
- `User` model thiếu reverse relations (`shops[]`, `orders[]`, `carts[]`, `sellerApplication?`) — bắt buộc phải có khi bật FK.
- `Order.userId` đang `String` (required) → không thể `SET NULL` khi xóa user.

**Quyết định user đã chốt:**
1. **Data strategy**: Reset DB + re-seed (không cần check orphan, dev env).
2. **Scope**: Full — FK + CHECK + PG Schemas, làm trong 3 migration riêng biệt.
3. **PG Schemas**: Chỉ áp `@@schema()` cho 11 model hiện có. Model tương lai tự thêm sau.

**Kết quả kỳ vọng**: DB có referential integrity thật, có CHECK constraint chặn data vô nghĩa, tổ chức theo bounded context (iam/catalog/trading/marketing/platform), sẵn sàng cho Phase 5+.

---

## Critical files

| File | Thay đổi |
|------|----------|
| [backend/prisma/schema.prisma](backend/prisma/schema.prisma) | Xóa `relationMode = "prisma"`, thêm `schemas = [...]` |
| [backend/prisma/models/user.prisma](backend/prisma/models/user.prisma) | Thêm 4 reverse relations, `@@schema("iam")` trên model + enum Role |
| [backend/prisma/models/shop.prisma](backend/prisma/models/shop.prisma) | Thêm `owner User` + `orders Order[]` relation, `onDelete: Restrict` cho User, `@@schema("catalog")` |
| [backend/prisma/models/product.prisma](backend/prisma/models/product.prisma) | `onDelete: Restrict` từ Shop, `Cascade` cho attributes/skus, `@@schema("catalog")` |
| [backend/prisma/models/order.prisma](backend/prisma/models/order.prisma) | `userId` → `String?`, thêm `user User?` + `shop Shop` relation với `SetNull`/`Restrict`, `Cascade` items, `@@schema("trading")` |
| [backend/prisma/models/cart.prisma](backend/prisma/models/cart.prisma) | Thêm `user User` relation với `Cascade`, `Cascade` items, `@@schema("trading")` |
| [backend/prisma/models/inventory.prisma](backend/prisma/models/inventory.prisma) | `onDelete: Cascade` từ SKU, `@@schema("catalog")` |
| [backend/prisma/models/discount.prisma](backend/prisma/models/discount.prisma) | `onDelete: Cascade` từ Campaign, `@@schema("marketing")` |
| [backend/prisma/models/permission.prisma](backend/prisma/models/permission.prisma) | `@@schema("iam")` (onDelete đã có sẵn) |
| [backend/prisma/models/file.prisma](backend/prisma/models/file.prisma) | `onDelete: Cascade` FileRef → FileObject, `@@schema("platform")` |
| [backend/prisma/models/audit.prisma](backend/prisma/models/audit.prisma) | `@@schema("platform")` |
| [backend/prisma/models/seller_application.prisma](backend/prisma/models/seller_application.prisma) | Thêm `user User` relation với `Cascade`, `@@schema("iam")` |
| `backend/prisma/migrations/<ts>_enable_fk_constraints/migration.sql` | Auto-generated từ `prisma migrate dev` |
| `backend/prisma/migrations/<ts>_add_check_constraints/migration.sql` | **Manual** — raw SQL cho CHECK + partial unique index |
| `backend/prisma/migrations/<ts>_add_pg_schemas/migration.sql` | Auto-generated (có thể cần review manual) |

---

## Implementation — 3 migrations theo thứ tự

### Migration 1 — Enable FK Constraints + onDelete rules

**Bước 1: Sửa `schema.prisma`**

```prisma
datasource db {
  provider = "postgresql"
  // relationMode removed — using real FK constraints (ADR #13)
}
```

**Bước 2: Thêm reverse relations vào `User`** (bắt buộc cho Prisma khi có FK):

```prisma
model User {
    // ... fields giữ nguyên ...
    shops              Shop[]
    orders             Order[]
    carts              Cart[]
    sellerApplication  SellerApplication?
    @@map("users")
}
```

**Bước 3: Thêm `@relation` + `onDelete` cho từng model theo bảng tổng hợp:**

| Parent → Child | onDelete | Lý do |
|----------------|----------|-------|
| User → Shop (ownerId) | **Restrict** | Không cho xóa user còn sở hữu shop |
| User → Order (userId) | **SetNull** | Giữ order cho báo cáo doanh thu |
| User → Cart | **Cascade** | Xóa user → xóa cart |
| User → SellerApplication | **Cascade** | Xóa user → xóa đơn |
| Shop → Product | **Restrict** | Không cho xóa shop còn products |
| Shop → Order | **Restrict** | Không cho xóa shop còn orders |
| Product → ProductAttribute | **Cascade** | — |
| ProductAttribute → AttributeValue | **Cascade** | — |
| Product → ProductSku | **Cascade** | — |
| ProductSku → Inventory | **Cascade** | — |
| Cart → CartItem | **Cascade** | — |
| Order → OrderItem | **Cascade** | — |
| Campaign → Coupon | **Cascade** | — |
| FileObject → FileReference | **Cascade** | — |
| Permission → RolePermission | **Cascade** (đã có) | — |

**Lưu ý đặc biệt:**
- `Order.userId`: đổi `String` → `String?` trong model để hợp với `SetNull`.
- `CartItem.shopId`: vẫn để soft-link (không FK) vì CartItem là snapshot — shop có thể bị ban nhưng cart item vẫn giữ shopId để hiển thị lịch sử. Có thể thêm FK `Restrict` ở phase sau nếu muốn strict hơn.
- `OrderItem.skuId`: giữ soft-link — SKU có thể bị xóa nhưng order item đã snapshot `skuInfo` (JSON).
- `FileReference.entityId`: polymorphic (entityType 1=product, 2=avatar, 3=shop_logo, 4=campaign_banner) → KHÔNG thể FK, giữ soft-link.

**Bước 4: Chạy migration**
```bash
cd backend
npx prisma migrate reset --force       # reset DB (user đồng ý) — auto-runs seed sau migrations
# NOTE: migrate reset chạy LẠI TOÀN BỘ 9 migrations cũ + migrations mới. Cần đảm bảo
# model hiện đã khớp với migrations cũ. Do đó tạo migration dev mới trước khi reset:
npx prisma migrate dev --name enable_fk_constraints
# Nếu thành công → chạy reset để seed lại:
npx prisma migrate reset --force
```

### Migration 2 — CHECK Constraints + Partial Unique Index

Tạo empty migration rồi viết raw SQL:
```bash
npx prisma migrate dev --name add_check_constraints --create-only
```

**SQL nội dung** (dùng tên bảng không prefix schema — sẽ chạy trước Migration 3):

```sql
-- Monetary fields must be positive
ALTER TABLE product_skus ADD CONSTRAINT chk_sku_price_positive CHECK (price > 0);
ALTER TABLE product_skus ADD CONSTRAINT chk_sku_original_price_positive CHECK (original_price > 0);

-- Inventory non-negative + reserved <= total
ALTER TABLE inventories ADD CONSTRAINT chk_inv_total_non_neg CHECK (total_stock >= 0);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_reserved_non_neg CHECK (reserved_stock >= 0);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_reserved_lte_total CHECK (reserved_stock <= total_stock);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_fs_stock_non_neg CHECK (flash_sale_stock >= 0);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_fs_reserved_non_neg CHECK (flash_sale_reserved >= 0);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_fs_sold_non_neg CHECK (flash_sale_sold >= 0);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_fs_reserved_lte_stock CHECK (flash_sale_reserved <= flash_sale_stock);
ALTER TABLE inventories ADD CONSTRAINT chk_inv_fs_sold_lte_stock CHECK (flash_sale_sold <= flash_sale_stock);

-- Order monetary fields
ALTER TABLE orders ADD CONSTRAINT chk_order_sub_total_non_neg CHECK (sub_total >= 0);
ALTER TABLE orders ADD CONSTRAINT chk_order_shipping_non_neg CHECK (shipping_fee >= 0);
ALTER TABLE orders ADD CONSTRAINT chk_order_discount_non_neg CHECK (discount >= 0);
ALTER TABLE orders ADD CONSTRAINT chk_order_total_non_neg CHECK (total_price >= 0);

-- Line items
ALTER TABLE order_items ADD CONSTRAINT chk_oi_price_positive CHECK (price > 0);
ALTER TABLE order_items ADD CONSTRAINT chk_oi_quantity_positive CHECK (quantity > 0);
ALTER TABLE cart_items ADD CONSTRAINT chk_ci_price_positive CHECK (price > 0);
ALTER TABLE cart_items ADD CONSTRAINT chk_ci_quantity_positive CHECK (quantity > 0);

-- Coupons
ALTER TABLE coupons ADD CONSTRAINT chk_coupon_discount_positive CHECK (discount_value > 0);
ALTER TABLE coupons ADD CONSTRAINT chk_coupon_usage_count_non_neg CHECK (usage_count >= 0);
ALTER TABLE coupons ADD CONSTRAINT chk_coupon_usage_limit_non_neg CHECK (usage_limit >= 0);
ALTER TABLE coupons ADD CONSTRAINT chk_coupon_min_order_positive CHECK (min_order_value IS NULL OR min_order_value > 0);
ALTER TABLE coupons ADD CONSTRAINT chk_coupon_max_discount_positive CHECK (max_discount IS NULL OR max_discount > 0);

-- File metadata
ALTER TABLE file_objects ADD CONSTRAINT chk_file_size_non_neg CHECK (size >= 0);
ALTER TABLE file_objects ADD CONSTRAINT chk_file_width_non_neg CHECK (width >= 0);
ALTER TABLE file_objects ADD CONSTRAINT chk_file_height_non_neg CHECK (height >= 0);
ALTER TABLE file_objects ADD CONSTRAINT chk_file_ref_count_non_neg CHECK (ref_count >= 0);

-- Partial unique indexes — business rules
CREATE UNIQUE INDEX uq_one_active_cart_per_user ON carts (user_id) WHERE status = 'ACTIVE';
-- NOTE: seller_applications đã có @unique trên userId → không cần partial index thêm
```

### Migration 3 — PostgreSQL Schemas

**Bước 1: Bật multiSchema** trong `schema.prisma`:
```prisma
datasource db {
  provider = "postgresql"
  schemas  = ["iam", "catalog", "trading", "marketing", "platform"]
}
```
(Prisma 7.5.0 đã stable — không cần `previewFeatures`.)

**Bước 2: Thêm `@@schema()` cho tất cả 11 models + enums:**

| Schema | Models | Enums |
|--------|--------|-------|
| `iam` | User, Permission, RolePermission, SellerApplication | Role, ApplicationStatus |
| `catalog` | Shop, Product, ProductAttribute, AttributeValue, ProductSku, Inventory | — |
| `trading` | Cart, CartItem, Order, OrderItem | CartStatus, OrderStatus |
| `marketing` | Campaign, Coupon | DiscountType |
| `platform` | AuditLog, FileObject, FileReference | FileStatus |

**Bước 3: Migration**
```bash
npx prisma migrate dev --name add_pg_schemas --create-only
# Review: đảm bảo có CREATE SCHEMA + ALTER TABLE ... SET SCHEMA
# Đảm bảo FK constraints (từ Migration 1) vẫn còn sau khi di chuyển bảng
npx prisma migrate dev
npx prisma generate
```

**Bước 4: Update CHECK migration** — do Migration 2 dùng tên bảng không prefix, Migration 3 di chuyển bảng sang schema mới, các CHECK constraint đi theo bảng tự động. Nhưng nếu muốn sạch, có thể rewrite Migration 2 với schema prefix (ví dụ `catalog.product_skus`) SAU khi Migration 3 xong. Vì user chọn **Reset DB + re-seed**, không cần lo backward compatibility.

---

## Edge cases & pitfalls

1. **Seed order phải tuân thủ FK**: `cleanup.ts` hiện đang xóa theo thứ tự nào? Sau khi bật FK, phải xóa child trước parent. Cần review [backend/prisma/seeds/cleanup.ts](backend/prisma/seeds/cleanup.ts).
2. **`CartItem.shopId`, `OrderItem.skuId`, `FileReference.entityId`**: cố tình giữ soft-link — đã note ở Migration 1.
3. **`Order.userId` nullable**: code application đang assume `userId: string`. Phải search tất cả chỗ đọc `order.userId` xem có handle `null` không — nếu không, Phase 7 sẽ refactor. Trong scope này chỉ đổi schema.
4. **Prisma Client regeneration**: sau mỗi migration phải `npx prisma generate` để TypeScript types cập nhật.
5. **Seed file reference model**: Prisma Client tự route schema → code TypeScript KHÔNG cần đổi (ví dụ `prisma.user.findMany()` vẫn chạy đúng).
6. **Cross-schema FK (trading.orders → iam.users)** hoàn toàn hợp lệ trong cùng 1 PG database.

---

## Verification

Sau khi hoàn thành 3 migrations:

### 1. Schema-level verification

```bash
cd backend
npx prisma migrate status    # tất cả migrations applied
npx prisma validate          # schema valid
```

### 2. FK constraint test (psql)

```bash
docker exec -it flashsale-postgres psql -U flashsale -d flashsale
```

```sql
-- Phải FAIL (FK violation):
INSERT INTO catalog.products (id, shop_id, name) VALUES ('test', 'non-existent-shop', 'x');
-- ERROR: violates foreign key constraint

-- Phải FAIL (RESTRICT):
DELETE FROM catalog.shops WHERE id = (SELECT shop_id FROM catalog.products LIMIT 1);
-- ERROR: violates foreign key constraint ... on delete restrict

-- Phải SUCCESS (CASCADE):
SELECT id FROM catalog.products LIMIT 1;  -- lấy product_id
DELETE FROM catalog.products WHERE id = '<product_id>';
-- Kiểm tra attributes/skus/inventory của product đó đã bị xóa
```

### 3. CHECK constraint test

```sql
-- Phải FAIL:
INSERT INTO catalog.product_skus (id, product_id, sku, price, original_price, attributes)
  VALUES ('t', (SELECT id FROM catalog.products LIMIT 1), 'TEST-SKU', -1, 100, '{}');
-- ERROR: violates check constraint chk_sku_price_positive

-- Phải FAIL:
UPDATE catalog.inventories SET reserved_stock = total_stock + 1 LIMIT 1;
-- ERROR: chk_inv_reserved_lte_total
```

### 4. Schema isolation test

```sql
-- Tất cả phải trả về rows:
SELECT COUNT(*) FROM iam.users;
SELECT COUNT(*) FROM catalog.products;
SELECT COUNT(*) FROM trading.orders;
SELECT COUNT(*) FROM marketing.coupons;
SELECT COUNT(*) FROM platform.audit_logs;

-- Cross-schema JOIN:
SELECT o.id, u.email
FROM trading.orders o
LEFT JOIN iam.users u ON o.user_id = u.id
LIMIT 5;
```

### 5. Application-level test

```bash
cd backend
npm run start:dev            # backend phải start không lỗi
# Test các endpoint cũ (login, product list, create product) — Prisma Client phải route schema đúng
```

Frontend [localhost:3000/products](http://localhost:3000/products): list products vẫn hoạt động bình thường sau khi seed xong.

### 6. Tick checklist trong task-v2.md & impl_phase1.md

- [ ] `relationMode = "prisma"` đã bị xóa
- [ ] Tất cả relations có `onDelete` rule
- [ ] User có reverse relations
- [ ] `Order.userId` là optional
- [ ] 3 migrations chạy thành công
- [ ] CHECK constraints trên tất cả monetary/quantity fields
- [ ] Partial unique index `uq_one_active_cart_per_user`
- [ ] 5 schemas tồn tại trong PG
- [ ] Tất cả 11 models + enums có `@@schema()`
- [ ] Seed data chạy lại thành công
- [ ] Backend start + frontend query product hoạt động
