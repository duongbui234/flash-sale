# Phase 1: Foundation & Infrastructure — Phần còn lại

> **DEP:** Phase 0 (DONE)
> **Stack:** PostgreSQL 16, Prisma (multi-file schema), Docker Compose
> **Patterns:** Schema-per-Context, FK Constraints, Database CHECK constraints

---

## Tại sao Phase này quan trọng

Phase 1.1-1.3 đã hoàn thành (Docker, NestJS, Prisma). Phần còn lại duy nhất là **1.4 Database Architecture Upgrade** — chuyển từ soft-link sang FK constraints thật và tổ chức database theo bounded context schemas.

Đây là thay đổi nền tảng ảnh hưởng đến MỌI migration sau này. Phải làm TRƯỚC khi bắt đầu Phase 5+.

### Vấn đề hiện tại

Hiện tại project đang dùng `relationMode = "prisma"` trong `schema.prisma`. Điều này có nghĩa là:

1. **Không có FK constraint thật** trong PostgreSQL — chỉ là "giả" ở tầng application
2. **Tất cả bảng nằm chung** trong `public` schema — không có namespace isolation
3. **Không có CHECK constraints** — có thể insert dữ liệu vô nghĩa (giá âm, số lượng âm)

Hậu quả trực tiếp:
- Xóa User nhưng Order vẫn trỏ về user_id cũ → **orphan data**
- Tạo CartItem với sku_id không tồn tại → **dữ liệu hỏng**
- Insert product với price = -1 → **nghiệp vụ sai**
- 50+ bảng chung 1 schema → **khó quản lý, khó phân quyền**

---

## Trạng thái hiện tại

| Item | Status |
|------|--------|
| 1.1 Docker & Containers | DONE |
| 1.2 Backend NestJS | DONE |
| 1.3 ORM & Database | DONE |
| **1.4 Database Architecture Upgrade** | **NOT STARTED** |
| 1.5 Frontend Next.js | DONE (cơ bản) |
| 1.6 Monorepo & Shared Types | DONE (cơ bản) |

---

## 1.4: Database Architecture Upgrade

### 1.4.1 Bật lại FK Constraints

#### WHY

Hiện tại file `backend/prisma/schema.prisma` có dòng:

```prisma
relationMode = "prisma" // Vẫn giữ Soft-link như ta đã bàn
```

Điều này nghĩa là Prisma **KHÔNG** tạo FK constraints trong PostgreSQL. Tất cả relations chỉ tồn tại ở tầng TypeScript — PostgreSQL không biết gì về chúng.

**Tại sao cần FK constraints:**

1. **Referential integrity tại tầng database** — dữ liệu KHÔNG THỂ vi phạm quan hệ, bất kể application code có bug hay không
2. **Microservices là Phase 18** — rất xa. Hiện tại là monolith, FK là best practice cho monolith
3. **Không có FK = orphan data CHẮC CHẮN sẽ xuất hiện:**
   - Race condition: 2 request đồng thời, 1 xóa User, 1 tạo Order cho User đó
   - Bug trong code: quên cascade bằng tay nhưng miss 1 bảng
   - Manual DB operation: admin xóa trực tiếp trong database
4. **Application-level integrity luôn có lỗ hổng** — con người viết code, con người sai sót
5. **PostgreSQL FK constraint chỉ mất ~2-5% performance** cho write operations — cái giá chấp nhận được

**Quyết định (ADR #13):** FK constraints ON trong monolith. Chỉ tắt khi THẬT SỰ tách service và có event-driven sync thay thế.

#### Cách làm

##### Step 1: Kiểm tra orphan data trước khi bật FK

**QUAN TRỌNG:** Nếu đã có data trong database, phải kiểm tra orphan records TRƯỚC. Nếu không, migration sẽ FAIL vì FK violation.

```sql
-- Tìm orders trỏ về user không tồn tại
SELECT o.id, o.user_id
FROM orders o
LEFT JOIN users u ON o.user_id = u.id
WHERE u.id IS NULL;

-- Tìm orders trỏ về shop không tồn tại
SELECT o.id, o.shop_id
FROM orders o
LEFT JOIN shops s ON o.shop_id = s.id
WHERE s.id IS NULL;

-- Tìm products trỏ về shop không tồn tại
SELECT p.id, p.shop_id
FROM products p
LEFT JOIN shops s ON p.shop_id = s.id
WHERE s.id IS NULL;

-- Tìm product_attributes trỏ về product không tồn tại
SELECT pa.id, pa.product_id
FROM product_attributes pa
LEFT JOIN products p ON pa.product_id = p.id
WHERE p.id IS NULL;

-- Tìm attribute_values trỏ về attribute không tồn tại
SELECT av.id, av.attribute_id
FROM attribute_values av
LEFT JOIN product_attributes pa ON av.attribute_id = pa.id
WHERE pa.id IS NULL;

-- Tìm product_skus trỏ về product không tồn tại
SELECT ps.id, ps.product_id
FROM product_skus ps
LEFT JOIN products p ON ps.product_id = p.id
WHERE p.id IS NULL;

-- Tìm inventories trỏ về sku không tồn tại
SELECT i.id, i.sku_id
FROM inventories i
LEFT JOIN product_skus ps ON i.sku_id = ps.id
WHERE ps.id IS NULL;

-- Tìm cart_items trỏ về cart không tồn tại
SELECT ci.id, ci.cart_id
FROM cart_items ci
LEFT JOIN carts c ON ci.cart_id = c.id
WHERE c.id IS NULL;

-- Tìm order_items trỏ về order không tồn tại
SELECT oi.id, oi.order_id
FROM order_items oi
LEFT JOIN orders o ON oi.order_id = o.id
WHERE o.id IS NULL;

-- Tìm coupons trỏ về campaign không tồn tại
SELECT c.id, c.campaign_id
FROM coupons c
LEFT JOIN campaigns ca ON c.campaign_id = ca.id
WHERE ca.id IS NULL;

-- Tìm file_references trỏ về file_object không tồn tại
SELECT fr.id, fr.file_id
FROM file_references fr
LEFT JOIN file_objects fo ON fr.file_id = fo.id
WHERE fo.id IS NULL;

-- Tìm shops trỏ về owner không tồn tại
SELECT s.id, s.owner_id
FROM shops s
LEFT JOIN users u ON s.owner_id = u.id
WHERE u.id IS NULL;

-- Tìm seller_applications trỏ về user không tồn tại
SELECT sa.id, sa.user_id
FROM seller_applications sa
LEFT JOIN users u ON sa.user_id = u.id
WHERE u.id IS NULL;
```

Nếu tìm thấy orphan records:
- Với dev/staging: XÓA orphan records hoặc fix dữ liệu
- Với production: XÓA KHÔNG ĐƯỢC — phải SET NULL hoặc tạo placeholder record

##### Step 2: Xóa `relationMode = "prisma"` trong schema.prisma

File: `backend/prisma/schema.prisma`

**TRƯỚC:**
```prisma
datasource db {
  provider     = "postgresql"
  relationMode = "prisma" // Vẫn giữ Soft-link như ta đã bàn
}
```

**SAU:**
```prisma
datasource db {
  provider = "postgresql"
  // relationMode removed — using real FK constraints (ADR #13)
}
```

Khi xóa dòng này, Prisma sẽ tự động tạo FK constraints cho tất cả `@relation()` khi chạy migration.

##### Step 3: Thêm ON DELETE rules cho tất cả relations

Mỗi relation CẦN PHẢI có `onDelete` rule rõ ràng. Không để Prisma tự quyết định (default là RESTRICT cho required, SetNull cho optional).

**Bảng tổng hợp ON DELETE rules:**

| Parent | Child | onDelete | Lý do |
|--------|-------|----------|-------|
| User | Shop (ownerId) | RESTRICT | Không cho xóa user còn đang sở hữu shop |
| User | Order (userId) | SET NULL | Giữ order để báo cáo doanh thu, chỉ mất liên kết user |
| User | Cart (userId) | CASCADE | Xóa user → xóa giỏ hàng (không có giá trị khi mất user) |
| User | AuditLog (userId) | SET NULL | Giữ audit log nhưng mất liên kết user |
| User | SellerApplication (userId) | CASCADE | Xóa user → xóa đơn đăng ký bán hàng |
| Shop | Product | RESTRICT | KHÔNG cho xóa shop còn có products (phải xóa/archive products trước) |
| Shop | Order (shopId) | RESTRICT | KHÔNG cho xóa shop còn có orders |
| Product | ProductAttribute | CASCADE | Xóa product → xóa tất cả attributes của nó |
| ProductAttribute | AttributeValue | CASCADE | Xóa attribute → xóa tất cả values |
| Product | ProductSku | CASCADE | Xóa product → xóa tất cả SKUs |
| ProductSku | Inventory | CASCADE | Xóa SKU → xóa inventory record tương ứng |
| Cart | CartItem | CASCADE | Xóa cart → xóa tất cả items trong cart |
| Order | OrderItem | CASCADE | Xóa order → xóa tất cả items (nhưng rất hiếm khi xóa order) |
| Campaign | Coupon | CASCADE | Xóa campaign → xóa tất cả coupons của nó |
| FileObject | FileReference | CASCADE | Xóa file gốc → xóa tất cả references |
| Permission | RolePermission | CASCADE | Đã có sẵn trong schema hiện tại |

**CẢNH BÁO QUAN TRỌNG:**
- **KHÔNG CASCADE** cho `User → Order`. Xóa user mà mất hết order = mất dữ liệu doanh thu. PHẢI là `SET NULL`.
- **KHÔNG CASCADE** cho `Shop → Product`. Xóa shop mà bay hết sản phẩm = thất thoát lớn. PHẢI là `RESTRICT`.
- **KHÔNG CASCADE** cho `Shop → Order`. Tương tự lý do trên.

**Ví dụ code Prisma sau khi sửa:**

File: `backend/prisma/models/shop.prisma`
```prisma
model Shop {
  id          String   @id @default(uuid())
  ownerId     String   @map("owner_id")
  name        String
  description String?
  logoUrl     String?  @map("logo_url")
  status      Int      @default(1)
  deleted     Int      @default(0)
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // FK to User — RESTRICT: cannot delete user who owns a shop
  owner    User      @relation(fields: [ownerId], references: [id], onDelete: Restrict)
  products Product[]
  orders   Order[]

  @@map("shops")
  @@index([ownerId])
}
```

File: `backend/prisma/models/product.prisma`
```prisma
model Product {
    id            String             @id @default(uuid())
    shopId        String             @map("shop_id")
    name          String
    description   String?
    status        Int                @default(1)
    deleted       Int                @default(0)
    createdAt     DateTime           @default(now()) @map("created_at")
    updatedAt     DateTime           @updatedAt @map("updated_at")
    deletedAt     DateTime?          @map("deleted_at")

    // FK to Shop — RESTRICT: cannot delete shop that has products
    shop          Shop               @relation(fields: [shopId], references: [id], onDelete: Restrict)
    // CASCADE: delete product → delete all its attributes
    attributes    ProductAttribute[]
    // CASCADE: delete product → delete all its SKUs
    skus          ProductSku[]

    @@map("products")
    @@index([shopId])
}

model ProductAttribute {
    id          String           @id @default(uuid())
    productId   String           @map("product_id")
    name        String
    position    Int              @default(0)

    // FK to Product — CASCADE: delete product → delete attributes
    product     Product          @relation(fields: [productId], references: [id], onDelete: Cascade)
    values      AttributeValue[]

    @@map("product_attributes")
    @@index([productId])
}

model AttributeValue {
    id          String           @id @default(uuid())
    attributeId String           @map("attribute_id")
    value       String
    position    Int              @default(0)

    // FK to ProductAttribute — CASCADE: delete attribute → delete values
    attribute   ProductAttribute @relation(fields: [attributeId], references: [id], onDelete: Cascade)

    @@map("attribute_values")
    @@index([attributeId])
}

model ProductSku {
    id             String      @id @default(uuid())
    productId      String      @map("product_id")
    sku            String      @unique
    price          Decimal     @db.Decimal(19, 4)
    originalPrice  Decimal     @db.Decimal(19, 4) @map("original_price")
    currencyCode   String      @default("VND") @map("currency_code")
    attributes     Json
    status         Int         @default(1)

    // FK to Product — CASCADE: delete product → delete SKUs
    product        Product     @relation(fields: [productId], references: [id], onDelete: Cascade)
    inventory      Inventory?

    @@map("product_skus")
    @@index([productId])
    @@index([productId, status])
}
```

File: `backend/prisma/models/order.prisma`
```prisma
model Order {
  id               String      @id @default(uuid())
  orderNumber      String      @unique @map("order_number")
  groupId          String?     @map("group_id")
  userId           String?     @map("user_id")   // Đổi thành optional cho SET NULL
  shopId           String      @map("shop_id")
  shopName         String      @map("shop_name")
  subTotal         Decimal     @map("sub_total") @db.Decimal(19, 4)
  shippingFee      Decimal     @default(0) @map("shipping_fee") @db.Decimal(19, 4)
  discount         Decimal     @default(0) @db.Decimal(19, 4)
  totalPrice       Decimal     @map("total_price") @db.Decimal(19, 4)
  currencyCode     String      @default("VND") @map("currency_code")
  status           OrderStatus @default(PENDING)
  appliedCoupon    String?     @map("applied_coupon")
  idempotencyKey   String?     @unique @map("idempotency_key")
  createdAt        DateTime    @default(now()) @map("created_at")
  updatedAt        DateTime    @updatedAt @map("updated_at")

  // FK to User — SET NULL: giữ order data khi user bị xóa
  user             User?       @relation(fields: [userId], references: [id], onDelete: SetNull)
  // FK to Shop — RESTRICT: không cho xóa shop còn có orders
  shop             Shop        @relation(fields: [shopId], references: [id], onDelete: Restrict)
  items            OrderItem[]

  @@map("orders")
  @@index([userId, createdAt])
  @@index([shopId])
  @@index([groupId])
}

model OrderItem {
  id          String  @id @default(uuid())
  orderId     String  @map("order_id")
  skuId       String  @map("sku_id")
  skuInfo     Json?   @map("sku_info")
  productImg  String? @map("product_img")
  price       Decimal @db.Decimal(19, 4)
  quantity    Int

  // FK to Order — CASCADE: xóa order → xóa tất cả items
  order       Order   @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@map("order_items")
  @@index([orderId])
}
```

File: `backend/prisma/models/cart.prisma`
```prisma
model Cart {
  id        String     @id @default(uuid())
  userId    String     @map("user_id")
  sessionId String?    @map("session_id")
  status    CartStatus @default(ACTIVE)
  createdAt DateTime   @default(now()) @map("created_at")
  updatedAt DateTime   @updatedAt @map("updated_at")

  // FK to User — CASCADE: xóa user → xóa giỏ hàng của họ
  user      User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  items     CartItem[]

  @@map("carts")
  @@index([userId, status])
}

model CartItem {
  id          String   @id @default(uuid())
  cartId      String   @map("cart_id")
  shopId      String   @map("shop_id")
  shopName    String?  @map("shop_name")
  skuId       String   @map("sku_id")
  skuInfo     Json?    @map("sku_info")
  productImg  String?  @map("product_img")
  price       Decimal  @db.Decimal(19, 4)
  quantity    Int
  isSelected  Boolean  @default(true) @map("is_selected")
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // FK to Cart — CASCADE: xóa cart → xóa tất cả cart items
  cart        Cart     @relation(fields: [cartId], references: [id], onDelete: Cascade)

  @@map("cart_items")
  @@index([cartId])
  @@index([shopId])
}
```

File: `backend/prisma/models/inventory.prisma`
```prisma
model Inventory {
  id              String   @id @default(uuid())
  skuId           String   @unique @map("sku_id")
  totalStock      Int      @default(0) @map("total_stock")
  reservedStock   Int      @default(0) @map("reserved_stock")
  isFlashSale     Boolean  @default(false) @map("is_flash_sale")
  flashSaleStock  Int      @default(0) @map("flash_sale_stock")
  flashSaleReserved Int    @default(0) @map("flash_sale_reserved")
  flashSaleSold   Int      @default(0) @map("flash_sale_sold")
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  // FK to ProductSku — CASCADE: xóa SKU → xóa inventory
  sku             ProductSku @relation(fields: [skuId], references: [id], onDelete: Cascade)

  @@map("inventories")
}
```

File: `backend/prisma/models/discount.prisma`
```prisma
model Coupon {
  id            String       @id @default(uuid())
  campaignId    String       @map("campaign_id")
  code          String       @unique
  type          DiscountType
  discountValue Decimal      @map("discount_value") @db.Decimal(19, 4)
  minOrderValue Decimal?     @map("min_order_value") @db.Decimal(19, 4)
  maxDiscount   Decimal?     @map("max_discount") @db.Decimal(19, 4)
  usageLimit    Int          @default(0) @map("usage_limit")
  usageCount    Int          @default(0) @map("usage_count")

  // FK to Campaign — CASCADE: xóa campaign → xóa tất cả coupons
  campaign      Campaign     @relation(fields: [campaignId], references: [id], onDelete: Cascade)

  @@map("coupons")
  @@index([campaignId])
}
```

File: `backend/prisma/models/file.prisma`
```prisma
model FileReference {
    id          String      @id @default(uuid())
    fileId      String      @map("file_id")
    entityType  Int         @map("entity_type")
    entityId    String      @map("entity_id")
    uploadedBy  String      @map("uploaded_by")
    deletedBy   String?     @map("deleted_by")
    deleted     Int         @default(0)
    createdAt   DateTime    @default(now()) @map("created_at")
    deletedAt   DateTime?   @map("deleted_at")

    // FK to FileObject — CASCADE: xóa file object → xóa references
    fileObject  FileObject  @relation(fields: [fileId], references: [id], onDelete: Cascade)

    @@map("file_references")
    @@index([fileId])
    @@index([entityType, entityId])
    @@index([uploadedBy])
    @@index([deleted, createdAt])
}
```

File: `backend/prisma/models/user.prisma` — thêm relations ngược:
```prisma
model User {
    id         String   @id @default(uuid())
    email      String   @unique
    password   String
    name       String?
    phone      String?
    avatar     String?
    role       Role     @default(USER)
    status     Int      @default(1)
    deleted    Int      @default(0)
    createdAt  DateTime @default(now()) @map("created_at")
    updatedAt  DateTime @updatedAt @map("updated_at")

    // Reverse relations (bắt buộc cho Prisma khi FK tồn tại)
    shops              Shop[]
    orders             Order[]
    carts              Cart[]
    sellerApplication  SellerApplication?

    @@map("users")
}
```

##### Step 4: Chạy migration

```bash
cd backend

# Tạo migration file (KHÔNG apply ngay)
npx prisma migrate dev --name add_fk_constraints --create-only

# Review file migration được tạo ra trong backend/prisma/migrations/
# Đảm bảo có ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY ...
# Đảm bảo có ON DELETE CASCADE/RESTRICT/SET NULL đúng

# Apply migration
npx prisma migrate dev
```

**Lưu ý:** Nếu đang có data và tìm thấy orphan records ở Step 1, phải fix data TRƯỚC khi chạy migration. Nếu không, migration sẽ fail với lỗi:
```
ERROR: insert or update on table "xxx" violates foreign key constraint "xxx_fkey"
```

#### Pitfalls

1. **SAI: CASCADE cho User → Order**
   - Xóa user → mất hết orders → mất dữ liệu doanh thu, báo cáo
   - ĐÚNG: `onDelete: SetNull` — giữ order, chỉ mất liên kết user

2. **SAI: Không kiểm tra orphan data trước khi bật FK**
   - Migration sẽ FAIL nếu có dữ liệu vi phạm FK constraint
   - ĐÚNG: Chạy tất cả query ở Step 1, fix data trước

3. **SAI: Bỏ FK "để chuẩn bị cho microservices"**
   - Microservices là Phase 18 — còn rất xa
   - Monolith KHÔNG có FK = dữ liệu CHẮC CHẮN hỏng
   - ĐÚNG: FK ON trong monolith, OFF khi thật sự tách service

4. **SAI: Dùng CASCADE cho Shop → Product**
   - Xóa shop → mất hết sản phẩm → thất thoát lớn
   - ĐÚNG: `onDelete: Restrict` — buộc xóa/archive products trước

5. **SAI: Không thêm reverse relations trên User model**
   - Prisma YÊU CẦU cả 2 phía của relation phải được khai báo
   - ĐÚNG: Thêm `shops Shop[]`, `orders Order[]`, v.v. trên User model

---

### 1.4.2 PostgreSQL Schemas (Schema-per-Context)

#### WHY

Hiện tại tất cả bảng nằm chung trong `public` schema. Khi dự án lớn dần (50+ bảng), việc này gây ra:

1. **Khó quản lý:** Tìm bảng `users` giữa 50 bảng khác
2. **Không có isolation:** Bất kỳ ai có quyền trên `public` schema đều thấy tất cả
3. **Khó tách microservice:** Không biết bảng nào thuộc context nào
4. **Migration lớn:** 1 migration file có thể ảnh hưởng nhiều context khác nhau

**Giải pháp: Schema-per-Context**

Mỗi bounded context có 1 PostgreSQL schema riêng:

| Schema | Mô tả | Models |
|--------|-------|--------|
| `iam` | Identity & Access Management | users, permissions, role_permissions, seller_applications |
| `catalog` | Sản phẩm và Cửa hàng | shops, products, product_attributes, attribute_values, product_skus, inventories |
| `trading` | Giao dịch và Đơn hàng | carts, cart_items, orders, order_items |
| `marketing` | Khuyến mãi | campaigns, coupons |
| `platform` | Hệ thống chung | audit_logs, file_objects, file_references |

**Lợi ích:**
- **Namespace isolation:** `iam.users` vs `catalog.products` — rõ ràng hơn `public.users`
- **Permission control:** Grant/Revoke trên từng schema riêng biệt
- **Migration path:** Khi tách microservice, chỉ cần chuyển 1 schema sang DB mới
- **Clarity:** Nhìn vào schema biết ngay model thuộc context nào

#### Cách làm

##### Step 1: Bật multiSchema preview feature trong Prisma

File: `backend/prisma/schema.prisma`

```prisma
generator client {
  provider        = "prisma-client"
  output          = "../src/generated/prisma"
  moduleFormat    = "cjs"
  previewFeatures = ["multiSchema"]
}

datasource db {
  provider = "postgresql"
  schemas  = ["iam", "catalog", "trading", "marketing", "platform"]
}
```

**Lưu ý:** `multiSchema` là preview feature của Prisma. Kiểm tra version compatibility:
- Prisma >= 4.2.0: có `multiSchema` preview
- Prisma >= 5.9.0: `multiSchema` đã stable (không cần `previewFeatures`)

Kiểm tra version hiện tại:
```bash
npx prisma --version
```

Nếu Prisma >= 5.9.0 thì KHÔNG cần dòng `previewFeatures = ["multiSchema"]`, chỉ cần `schemas` trong datasource là đủ.

##### Step 2: Thêm `@@schema()` cho mỗi model

**Schema `iam`:**

File: `backend/prisma/models/user.prisma`
```prisma
model User {
    // ... fields ...
    @@map("users")
    @@schema("iam")
}

enum Role {
    ADMIN
    SELLER
    USER

    @@schema("iam")
}
```

File: `backend/prisma/models/permission.prisma`
```prisma
model Permission {
    // ... fields ...
    @@map("permissions")
    @@schema("iam")
}

model RolePermission {
    // ... fields ...
    @@map("role_permissions")
    @@schema("iam")
}
```

File: `backend/prisma/models/seller_application.prisma`
```prisma
model SellerApplication {
    // ... fields ...
    @@map("seller_applications")
    @@schema("iam")
}

enum ApplicationStatus {
    PENDING
    APPROVED
    REJECTED

    @@schema("iam")
}
```

**Schema `catalog`:**

File: `backend/prisma/models/shop.prisma`
```prisma
model Shop {
    // ... fields ...
    @@map("shops")
    @@schema("catalog")
}
```

File: `backend/prisma/models/product.prisma`
```prisma
model Product {
    // ... fields ...
    @@map("products")
    @@schema("catalog")
}

model ProductAttribute {
    // ... fields ...
    @@map("product_attributes")
    @@schema("catalog")
}

model AttributeValue {
    // ... fields ...
    @@map("attribute_values")
    @@schema("catalog")
}

model ProductSku {
    // ... fields ...
    @@map("product_skus")
    @@schema("catalog")
}
```

File: `backend/prisma/models/inventory.prisma`
```prisma
model Inventory {
    // ... fields ...
    @@map("inventories")
    @@schema("catalog")
}
```

**Schema `trading`:**

File: `backend/prisma/models/cart.prisma`
```prisma
model Cart {
    // ... fields ...
    @@map("carts")
    @@schema("trading")
}

model CartItem {
    // ... fields ...
    @@map("cart_items")
    @@schema("trading")
}

enum CartStatus {
    ACTIVE
    CONVERTED
    CHECKOUT
    ABANDONED

    @@schema("trading")
}
```

File: `backend/prisma/models/order.prisma`
```prisma
model Order {
    // ... fields ...
    @@map("orders")
    @@schema("trading")
}

model OrderItem {
    // ... fields ...
    @@map("order_items")
    @@schema("trading")
}

enum OrderStatus {
    PENDING
    PAID
    PROCESSING
    SHIPPED
    DELIVERED
    CANCELLED
    REFUNDED

    @@schema("trading")
}
```

**Schema `marketing`:**

File: `backend/prisma/models/discount.prisma`
```prisma
model Campaign {
    // ... fields ...
    @@map("campaigns")
    @@schema("marketing")
}

model Coupon {
    // ... fields ...
    @@map("coupons")
    @@schema("marketing")
}

enum DiscountType {
    PERCENTAGE
    FIXED_AMOUNT

    @@schema("marketing")
}
```

**Schema `platform`:**

File: `backend/prisma/models/audit.prisma`
```prisma
model AuditLog {
    // ... fields ...
    @@map("audit_logs")
    @@schema("platform")
}
```

File: `backend/prisma/models/file.prisma`
```prisma
model FileObject {
    // ... fields ...
    @@map("file_objects")
    @@schema("platform")
}

model FileReference {
    // ... fields ...
    @@map("file_references")
    @@schema("platform")
}

enum FileStatus {
    PENDING
    COMPLETED
    FAILED

    @@schema("platform")
}
```

##### Step 3: Tạo schemas trong PostgreSQL

Prisma migration sẽ tự động tạo schemas nếu dùng `prisma migrate dev`. Nhưng nếu muốn tạo thủ công trước:

```sql
-- Chạy trong PostgreSQL
CREATE SCHEMA IF NOT EXISTS iam;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS trading;
CREATE SCHEMA IF NOT EXISTS marketing;
CREATE SCHEMA IF NOT EXISTS platform;

-- Cấp quyền cho application user
GRANT USAGE ON SCHEMA iam TO flashsale_app;
GRANT USAGE ON SCHEMA catalog TO flashsale_app;
GRANT USAGE ON SCHEMA trading TO flashsale_app;
GRANT USAGE ON SCHEMA marketing TO flashsale_app;
GRANT USAGE ON SCHEMA platform TO flashsale_app;

-- Cấp toàn quyền trên tất cả bảng trong mỗi schema
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA iam TO flashsale_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA catalog TO flashsale_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA trading TO flashsale_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA marketing TO flashsale_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA platform TO flashsale_app;

-- Đặt default privileges cho các bảng tạo trong tương lai
ALTER DEFAULT PRIVILEGES IN SCHEMA iam GRANT ALL ON TABLES TO flashsale_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog GRANT ALL ON TABLES TO flashsale_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA trading GRANT ALL ON TABLES TO flashsale_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA marketing GRANT ALL ON TABLES TO flashsale_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA platform GRANT ALL ON TABLES TO flashsale_app;
```

##### Step 4: Chạy migration

```bash
cd backend

# Tạo migration (KHÔNG apply ngay)
npx prisma migrate dev --name add_pg_schemas --create-only

# Review migration file
# Đảm bảo có:
# - CREATE SCHEMA IF NOT EXISTS ...
# - ALTER TABLE ... SET SCHEMA ...
# - FK constraints vẫn đúng sau khi chuyển schema

# Apply
npx prisma migrate dev

# Regenerate Prisma Client
npx prisma generate
```

#### Pitfalls

1. **Cross-schema relations (Order → User) vẫn hoạt động bình thường trong PostgreSQL**
   - PostgreSQL hỗ trợ FK giữa các schema trong CÙNG 1 database
   - Chỉ thành vấn đề khi tách thành SEPARATE databases (Phase 18+)
   - Ví dụ: `trading.orders.user_id` REFERENCES `iam.users.id` — hoạt động tốt

2. **Prisma multiSchema là preview feature**
   - Kiểm tra version compatibility trước khi dùng
   - Nếu gặp lỗi, có thể defer và làm sau — KHÔNG block các phase khác
   - Prisma >= 5.9.0 đã chuyển multiSchema thành stable

3. **Enum phải có @@schema()**
   - Prisma yêu cầu ENUM cũng phải khai báo schema
   - Quên khai báo → lỗi khi generate client

4. **Seed data cần cập nhật**
   - Nếu seed file reference bảng cũ (VD: `public.users`), cần cập nhật sang schema mới
   - Prisma Client tự động handle schema routing, nên code TypeScript KHÔNG cần thay đổi

5. **pgAdmin và các DB tools**
   - Sau khi chuyển schema, phải navigate vào đúng schema trong pgAdmin để thấy bảng
   - Default schema path vẫn là `public` — set `search_path` nếu cần:
     ```sql
     SET search_path TO iam, catalog, trading, marketing, platform, public;
     ```

---

### 1.4.3 Database CHECK Constraints

#### WHY

FK constraints đảm bảo **quan hệ giữa các bảng** là đúng. CHECK constraints đảm bảo **dữ liệu trong từng dòng** là đúng.

Ví dụ vấn đề KHÔNG có CHECK constraints:
- Insert product với `price = -1` → Hiển thị giá âm cho khách hàng
- Insert inventory với `totalStock = -100` → Logic tính toán sai
- Insert coupon với `discountValue = -50` → Tiền giảm giá âm (khách phải trả THÊM?)
- Insert order với `quantity = 0` → Đơn hàng 0 sản phẩm

CHECK constraints ngăn chặn những trường hợp này TẠI TẦNG DATABASE, bất kể application code có bug hay không.

#### Cách làm

Prisma KHÔNG hỗ trợ CHECK constraints trực tiếp trong schema file. Phải dùng raw SQL migration.

##### Step 1: Tạo migration file thủ công

```bash
cd backend
npx prisma migrate dev --name add_check_constraints --create-only
```

##### Step 2: Viết SQL trong migration file

Mở file migration vừa tạo và thêm:

```sql
-- ================================================
-- CHECK CONSTRAINTS — Data integrity at DB level
-- ================================================

-- Product SKU: giá phải dương
ALTER TABLE product_skus
  ADD CONSTRAINT chk_sku_price_positive
  CHECK (price > 0);

ALTER TABLE product_skus
  ADD CONSTRAINT chk_sku_original_price_positive
  CHECK (original_price > 0);

-- Inventory: số lượng tồn kho phải không âm
ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_total_stock_non_negative
  CHECK (total_stock >= 0);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_reserved_stock_non_negative
  CHECK (reserved_stock >= 0);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_reserved_lte_total
  CHECK (reserved_stock <= total_stock);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_flash_sale_stock_non_negative
  CHECK (flash_sale_stock >= 0);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_flash_sale_reserved_non_negative
  CHECK (flash_sale_reserved >= 0);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_flash_sale_sold_non_negative
  CHECK (flash_sale_sold >= 0);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_flash_sale_reserved_lte_stock
  CHECK (flash_sale_reserved <= flash_sale_stock);

ALTER TABLE inventories
  ADD CONSTRAINT chk_inventory_flash_sale_sold_lte_stock
  CHECK (flash_sale_sold <= flash_sale_stock);

-- Order: giá trị tiền tệ phải không âm
ALTER TABLE orders
  ADD CONSTRAINT chk_order_sub_total_non_negative
  CHECK (sub_total >= 0);

ALTER TABLE orders
  ADD CONSTRAINT chk_order_shipping_fee_non_negative
  CHECK (shipping_fee >= 0);

ALTER TABLE orders
  ADD CONSTRAINT chk_order_discount_non_negative
  CHECK (discount >= 0);

ALTER TABLE orders
  ADD CONSTRAINT chk_order_total_price_non_negative
  CHECK (total_price >= 0);

-- Order Item: giá và số lượng phải dương
ALTER TABLE order_items
  ADD CONSTRAINT chk_order_item_price_positive
  CHECK (price > 0);

ALTER TABLE order_items
  ADD CONSTRAINT chk_order_item_quantity_positive
  CHECK (quantity > 0);

-- Cart Item: giá và số lượng phải dương
ALTER TABLE cart_items
  ADD CONSTRAINT chk_cart_item_price_positive
  CHECK (price > 0);

ALTER TABLE cart_items
  ADD CONSTRAINT chk_cart_item_quantity_positive
  CHECK (quantity > 0);

-- Coupon: giá trị giảm giá phải dương
ALTER TABLE coupons
  ADD CONSTRAINT chk_coupon_discount_value_positive
  CHECK (discount_value > 0);

ALTER TABLE coupons
  ADD CONSTRAINT chk_coupon_usage_count_non_negative
  CHECK (usage_count >= 0);

ALTER TABLE coupons
  ADD CONSTRAINT chk_coupon_usage_limit_non_negative
  CHECK (usage_limit >= 0);

ALTER TABLE coupons
  ADD CONSTRAINT chk_coupon_min_order_value_positive
  CHECK (min_order_value IS NULL OR min_order_value > 0);

ALTER TABLE coupons
  ADD CONSTRAINT chk_coupon_max_discount_positive
  CHECK (max_discount IS NULL OR max_discount > 0);

-- File Object: kích thước và chiều phải không âm
ALTER TABLE file_objects
  ADD CONSTRAINT chk_file_size_non_negative
  CHECK (size >= 0);

ALTER TABLE file_objects
  ADD CONSTRAINT chk_file_width_non_negative
  CHECK (width >= 0);

ALTER TABLE file_objects
  ADD CONSTRAINT chk_file_height_non_negative
  CHECK (height >= 0);

-- File Object: ref_count phải không âm
ALTER TABLE file_objects
  ADD CONSTRAINT chk_file_ref_count_non_negative
  CHECK (ref_count >= 0);

-- ================================================
-- PARTIAL UNIQUE INDEX — Business rules tại tầng DB
-- ================================================

-- Chỉ 1 giỏ hàng ACTIVE mỗi user (cho phép nhiều giỏ ABANDONED/CONVERTED)
CREATE UNIQUE INDEX uq_one_active_cart_per_user
  ON carts (user_id)
  WHERE status = 'ACTIVE';

-- Chỉ 1 đơn đăng ký PENDING mỗi user
CREATE UNIQUE INDEX uq_one_pending_application_per_user
  ON seller_applications (user_id)
  WHERE status = 'PENDING';
```

**Lưu ý về schema prefix:** Nếu đã áp dụng PostgreSQL schemas ở bước 1.4.2, cần thêm schema prefix:
```sql
ALTER TABLE catalog.product_skus ADD CONSTRAINT ...
ALTER TABLE catalog.inventories ADD CONSTRAINT ...
ALTER TABLE trading.orders ADD CONSTRAINT ...
-- v.v.
```

##### Step 3: Apply migration

```bash
npx prisma migrate dev
```

#### Pitfalls

1. **CHECK constraint làm fail INSERT/UPDATE**
   - Application code cần handle lỗi từ database (catch exception)
   - NestJS: dùng exception filter để chuyển DB error thành HTTP 400

2. **Partial unique index không hiển thị trong Prisma schema**
   - Prisma KHÔNG biết về partial unique index
   - Vẫn hoạt động bình thường ở tầng DB
   - Code application cần handle unique violation error

3. **Kiểm tra dữ liệu hiện tại trước khi thêm CHECK**
   - Nếu đã có dữ liệu vi phạm constraint, migration sẽ FAIL
   - Query kiểm tra:
     ```sql
     SELECT * FROM product_skus WHERE price <= 0;
     SELECT * FROM inventories WHERE total_stock < 0;
     SELECT * FROM inventories WHERE reserved_stock > total_stock;
     ```

---

### 1.4.4 Thứ tự thực hiện (Recommended Order)

Nên thực hiện theo thứ tự này để giảm rủi ro:

1. **Step 1: Bật FK Constraints (1.4.1)**
   - Kiểm tra orphan data
   - Fix data nếu cần
   - Xóa `relationMode = "prisma"`
   - Thêm onDelete rules
   - Thêm reverse relations trên User model
   - Chạy migration

2. **Step 2: Thêm CHECK Constraints (1.4.3)**
   - Kiểm tra dữ liệu vi phạm
   - Tạo raw SQL migration
   - Apply

3. **Step 3: PostgreSQL Schemas (1.4.2)**
   - Bật multiSchema
   - Thêm @@schema() cho tất cả models và enums
   - Chạy migration
   - Verify cross-schema queries

**Tại sao thứ tự này?**
- FK constraints là quan trọng nhất và ít rủi ro nhất
- CHECK constraints đơn giản, chỉ ảnh hưởng data validation
- Schema migration là phức tạp nhất (di chuyển bảng giữa schemas) nên làm cuối cùng
- Nếu schema migration gặp vấn đề, có thể defer mà không ảnh hưởng FK và CHECK

### 1.4.5 File paths cần sửa

| File | Thay đổi |
|------|----------|
| `backend/prisma/schema.prisma` | Xóa relationMode, thêm multiSchema, thêm schemas list |
| `backend/prisma/models/user.prisma` | Thêm reverse relations, @@schema("iam") |
| `backend/prisma/models/shop.prisma` | Thêm FK to User, onDelete: Restrict, @@schema("catalog") |
| `backend/prisma/models/product.prisma` | Thêm onDelete cho tất cả relations, @@schema("catalog") |
| `backend/prisma/models/order.prisma` | userId optional, FK to User/Shop, onDelete rules, @@schema("trading") |
| `backend/prisma/models/cart.prisma` | FK to User, onDelete rules, @@schema("trading") |
| `backend/prisma/models/inventory.prisma` | onDelete: Cascade, @@schema("catalog") |
| `backend/prisma/models/discount.prisma` | onDelete: Cascade, @@schema("marketing") |
| `backend/prisma/models/permission.prisma` | @@schema("iam") (onDelete đã có sẵn) |
| `backend/prisma/models/file.prisma` | onDelete: Cascade, @@schema("platform") |
| `backend/prisma/models/audit.prisma` | @@schema("platform") |
| `backend/prisma/models/seller_application.prisma` | FK to User, onDelete: Cascade, @@schema("iam") |
| Migration files mới | 3 files: FK, CHECK, Schemas |

---

## Test Scenarios

### FK Constraint Tests

| # | Hành động | Kết quả mong đợi |
|---|-----------|------------------|
| 1 | Tạo product với `shopId` không tồn tại | ERROR: FK violation |
| 2 | Xóa shop đang có products | ERROR: RESTRICT violation |
| 3 | Xóa shop đang có orders | ERROR: RESTRICT violation |
| 4 | Xóa user đang sở hữu shop | ERROR: RESTRICT violation |
| 5 | Xóa user có orders | SUCCESS: `orders.user_id` = NULL (SET NULL) |
| 6 | Xóa user có carts | SUCCESS: carts và cart_items bị xóa (CASCADE) |
| 7 | Xóa product | SUCCESS: attributes, skus, inventory bị xóa (CASCADE) |
| 8 | Xóa order | SUCCESS: order_items bị xóa (CASCADE) |
| 9 | Xóa campaign | SUCCESS: coupons bị xóa (CASCADE) |
| 10 | Xóa file_object | SUCCESS: file_references bị xóa (CASCADE) |

### CHECK Constraint Tests

| # | Hành động | Kết quả mong đợi |
|---|-----------|------------------|
| 11 | Insert product_sku với `price = -1` | ERROR: CHECK violation |
| 12 | Insert product_sku với `price = 0` | ERROR: CHECK violation (price > 0) |
| 13 | Update inventory `reserved_stock = total_stock + 1` | ERROR: CHECK violation |
| 14 | Insert order với `total_price = -100` | ERROR: CHECK violation |
| 15 | Insert cart_item với `quantity = 0` | ERROR: CHECK violation |
| 16 | Insert coupon với `discount_value = -10` | ERROR: CHECK violation |

### Schema Tests

| # | Hành động | Kết quả mong đợi |
|---|-----------|------------------|
| 17 | Query `SELECT * FROM iam.users` | SUCCESS: trả về users |
| 18 | Query `SELECT * FROM catalog.products` | SUCCESS: trả về products |
| 19 | Cross-schema JOIN: orders JOIN users | SUCCESS: hoạt động bình thường |
| 20 | Prisma Client query: `prisma.user.findMany()` | SUCCESS: tự động route đúng schema |

---

## Verification Checklist

- [ ] `relationMode = "prisma"` đã bị xóa khỏi `schema.prisma`
- [ ] Tất cả relations có `onDelete` rule rõ ràng (không để default)
- [ ] User model có tất cả reverse relations cần thiết
- [ ] `Order.userId` đã chuyển thành optional (`String?`) cho SET NULL
- [ ] Migration FK chạy thành công
- [ ] Không có orphan data trước migration
- [ ] CHECK constraints đã được thêm cho tất cả monetary và quantity fields
- [ ] Partial unique index cho active cart per user
- [ ] multiSchema feature đã bật (hoặc đang dùng Prisma >= 5.9.0)
- [ ] Tất cả models có `@@schema()` đúng context
- [ ] Tất cả enums có `@@schema()` đúng context
- [ ] `schemas` list trong datasource bao gồm tất cả 5 schemas
- [ ] Cross-schema queries hoạt động bình thường
- [ ] Prisma Client được regenerate sau migration
- [ ] Seed data vẫn chạy được sau thay đổi
- [ ] Tất cả existing tests pass

---

## Rollback Plan

Nếu migration gặp lỗi và không thể fix:

### Rollback FK Constraints
```bash
# Revert migration
npx prisma migrate resolve --rolled-back <migration_name>

# Thêm lại relationMode = "prisma" vào schema.prisma
# Xóa các onDelete rules đã thêm
# Chạy migrate dev lại
```

### Rollback CHECK Constraints
```sql
-- Xóa từng constraint
ALTER TABLE product_skus DROP CONSTRAINT IF EXISTS chk_sku_price_positive;
ALTER TABLE inventories DROP CONSTRAINT IF EXISTS chk_inventory_total_stock_non_negative;
-- ... tương tự cho các constraint khác

-- Xóa partial unique indexes
DROP INDEX IF EXISTS uq_one_active_cart_per_user;
DROP INDEX IF EXISTS uq_one_pending_application_per_user;
```

### Rollback Schema Migration
```sql
-- Di chuyển bảng về public schema
ALTER TABLE iam.users SET SCHEMA public;
ALTER TABLE catalog.products SET SCHEMA public;
-- ... tương tự cho tất cả bảng

-- Xóa schemas
DROP SCHEMA IF EXISTS iam;
DROP SCHEMA IF EXISTS catalog;
DROP SCHEMA IF EXISTS trading;
DROP SCHEMA IF EXISTS marketing;
DROP SCHEMA IF EXISTS platform;
```

---

## Interview HOT Questions

**Q: Tại sao project của bạn dùng soft-link (relationMode = "prisma")?**

A: Đây là sai lầm ban đầu — chọn soft-link với lý do "chuẩn bị cho microservices" trong khi microservices còn ở Phase 18. FK constraints cần thiết trong monolith để đảm bảo data integrity. Chỉ bỏ FK khi thật sự tách service và có event-driven sync thay thế. Bài học: không over-engineer cho nhu cầu tương lai quá xa.

**Q: Schema-per-context mang lại lợi ích gì?**

A: Namespace isolation (rõ ràng `iam.users` vs `catalog.products`), permission control per schema (DBA có thể restrict access từng context), migration path to separate DBs khi tách microservice (chỉ cần dump 1 schema), và clarity cho developer (nhìn schema biết ngay model thuộc bounded context nào).

**Q: Tại sao không CASCADE cho User → Order?**

A: Order chứa dữ liệu doanh thu — mất order là mất báo cáo tài chính. Khi xóa user (ví dụ: GDPR request), giữ lại order nhưng set `user_id = NULL`. Nếu cần trace ngược, dùng `audit_logs` để tìm thông tin user cũ. Đây là pattern phổ biến trong e-commerce: **data retention for business intelligence**.

**Q: CHECK constraint vs Application validation — chọn cái nào?**

A: Cả hai. Application validation (NestJS DTO + class-validator) cho UX tốt — trả lời ngay cho client với message rõ ràng. CHECK constraint cho data integrity — phòng trường hợp bug trong code, race condition, hoặc truy cập database trực tiếp. Defense in depth: validate ở NHIỀU TẦNG.

**Q: Cross-schema FK có vấn đề gì không?**

A: Trong cùng 1 PostgreSQL database: KHÔNG có vấn đề gì. PostgreSQL hỗ trợ FK giữa các schema bình thường. Chỉ thành vấn đề khi tách thành separate databases (mỗi service 1 DB riêng) — lúc đó phải dùng event-driven sync thay cho FK.

**Q: Làm sao để rollback nếu migration fail giữa chừng?**

A: Prisma `migrate dev` chạy trong transaction — nếu fail thì tự động rollback toàn bộ. Đối với production, dùng `prisma migrate deploy` và có backup trước khi chạy. Worst case: restore từ backup, fix schema, chạy lại migration.
