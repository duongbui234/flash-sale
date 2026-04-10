# Huong Dan Thuc Thi Du An v2 (Implementation Guide)

> **Muc dich:** Giai thich TAI SAO + CACH LAM + CODE PATTERN + PITFALL cho tung Phase.
> Doc file nay TRUOC khi bat dau moi Phase. Doc `task-v2.md` de track tien do.
>
> **Ky hieu:**
> - WHY — ly do ky thuat hoac business
> - PITFALL — loi pho bien can tranh
> - CORRECT — pattern dung
> - WRONG — pattern sai, anti-pattern
> - HOT — cau hoi interview hay gap nhat

---

# STAGE 1: MODULAR MONOLITH

---

# Phase 1.4: Database Architecture Upgrade

## 1.4.1 Bat lai FK Constraints

### Tai sao phai bat lai?

Hien tai project dung `relationMode = "prisma"` (soft-link). Quyet dinh nay duoc lam de "chuan bi cho microservices" nhung:

1. **Microservices la Phase 18** — con rat xa
2. **Khong co FK = khong co referential integrity o DB level**
3. **Orphan data CHAC CHAN se xuat hien** — xoa User nhung Orders van tro vao
4. **Application-level integrity luon co bugs** — human error, race conditions

> HOT: "Tai sao project cua ban dung soft-link?" -> "Day la sai lam ban dau. FK constraints can thiet trong monolith de dam bao data integrity. Chi bo FK khi thuc su tach service va co event-driven sync thay the."

### Cach lam

```prisma
// schema.prisma - XOA dong nay:
// relationMode = "prisma"  <-- XOA

// Prisma se mac dinh dung "foreignKeys" mode
// Tat ca @relation se tao REAL FK constraints trong PostgreSQL
```

**Truoc khi migrate, kiem tra orphan data:**

```sql
-- Tim orders tro vao user khong ton tai
SELECT o.id, o.user_id FROM orders o
LEFT JOIN users u ON o.user_id = u.id
WHERE u.id IS NULL;

-- Tim products tro vao shop khong ton tai
SELECT p.id, p.shop_id FROM products p
LEFT JOIN shops s ON p.shop_id = s.id
WHERE s.id IS NULL;

-- Fix: xoa orphan records hoac tao placeholder records
```

**Migration:**

```bash
npx prisma migrate dev --name enable_fk_constraints
```

### ON DELETE Rules

```prisma
// PITFALL: Khong specify onDelete -> Prisma mac dinh RESTRICT
// Phai explicit cho moi relation

// CASCADE: Xoa parent -> xoa children
model User {
  addresses UserAddress[] // onDelete: Cascade
  sessions  UserSession[] // onDelete: Cascade
}

// RESTRICT: Khong cho xoa parent neu con children
model Shop {
  products Product[] // onDelete: Restrict — khong xoa shop co products
}

// SET NULL: Xoa parent -> set FK = null
model Order {
  userId String?
  user   User? @relation(fields: [userId], references: [id], onDelete: SetNull)
  // Xoa user -> order van ton tai nhung userId = null
  // WHY: Order la business record, khong duoc mat
}
```

> PITFALL: Dung CASCADE cho Order -> OrderItem. Nhung KHONG CASCADE cho User -> Order (mat order = mat revenue data)

## 1.4.2 PostgreSQL Schemas

### Tai sao dung schemas?

```
TRUOC (public schema):
  public.users
  public.shops
  public.products
  public.orders
  ...tat ca lan lon trong 1 namespace

SAU (schema-per-context):
  iam.users
  iam.permissions
  catalog.shops
  catalog.products
  trading.orders
  trading.payments
  ...moi context co namespace rieng
```

**Loi ich:**
1. **Isolation**: Team catalog khong vo tinh truy cap trading tables
2. **Permissions**: `GRANT USAGE ON SCHEMA catalog TO catalog_reader`
3. **Migration path**: Khi tach microservice, moi schema = 1 database
4. **Clarity**: Nhin vao schema biet ngay bounded context

### Cach lam voi Prisma

```prisma
// schema.prisma
generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["multiSchema"]  // Bat preview feature
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
  schemas  = ["iam", "catalog", "trading", "marketing", "platform"]
}

// models/user.prisma
model User {
  id    String @id @default(uuid())
  email String @unique
  // ...

  @@schema("iam")  // Chi dinh schema
  @@map("users")
}

// models/product.prisma
model Product {
  id     String @id @default(uuid())
  shopId String
  // ...

  shop Shop @relation(fields: [shopId], references: [id])

  @@schema("catalog")
  @@map("products")
}

// models/order.prisma
model Order {
  id     String @id @default(uuid())
  userId String
  // ...

  @@schema("trading")
  @@map("orders")
}
```

**Migration tao schemas:**

```sql
-- Prisma migrate se tu dong tao schemas khi chay migration
-- Hoac tao manual truoc:
CREATE SCHEMA IF NOT EXISTS iam;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS trading;
CREATE SCHEMA IF NOT EXISTS marketing;
CREATE SCHEMA IF NOT EXISTS platform;
```

> PITFALL: Cross-schema relations (e.g., Order -> User) van hoat dong binh thuong trong PostgreSQL. Chi thanh van de khi tach thanh separate databases (Stage 3).

> PITFALL: Prisma multiSchema la preview feature. Kiem tra Prisma version compatibility. Neu gap loi, co the defer va lam sau.

---

# Phase 5.4: Category System (Closure Table)

## Tai sao Closure Table?

Co 4 cach luu tree structure trong relational DB:

```
1. Adjacency List (parentId only):
   + Don gian
   - Recursive CTE de query descendants -> cham
   - Thich hop cho tree nong (2-3 levels)

2. Nested Set (left/right values):
   + Query descendants cuc nhanh (BETWEEN)
   - INSERT/UPDATE ton kem (phai recalculate tat ca left/right)
   - Khong thich hop khi tree thay doi thuong xuyen

3. Materialized Path (path string: "/1/5/12/"):
   + Query descendants bang LIKE 'path%'
   - Path string co the dai khi tree sau
   - Update path khi move node -> update tat ca descendants

4. Closure Table (ancestor-descendant pairs):
   + Query descendants bang simple JOIN (nhanh nhat)
   + Insert/Move chi update pairs cua node do
   - Storage nhieu hon (N*depth records)
   - Thich hop cho tree vua (5-10 levels)
```

> HOT: "Tai sao chon Closure Table cho category?" -> "E-commerce categories co 3-5 levels, read-heavy (listing page), write infrequent (admin). Closure Table cho O(1) descendant query bang simple JOIN, khong can recursive CTE."

## Code Pattern

```typescript
// CategoryService

async createCategory(data: CreateCategoryDto): Promise<Category> {
  const category = await this.prisma.$transaction(async (tx) => {
    // 1. Create category
    const cat = await tx.category.create({
      data: { name: data.name, slug: data.slug, parentId: data.parentId }
    });

    // 2. Create closure records
    // Self-reference (depth = 0)
    const closures = [{ ancestorId: cat.id, descendantId: cat.id, depth: 0 }];

    // Copy parent's ancestors (depth + 1)
    if (data.parentId) {
      const parentClosures = await tx.categoryClosure.findMany({
        where: { descendantId: data.parentId }
      });
      for (const pc of parentClosures) {
        closures.push({
          ancestorId: pc.ancestorId,
          descendantId: cat.id,
          depth: pc.depth + 1
        });
      }
    }

    await tx.categoryClosure.createMany({ data: closures });
    return cat;
  });

  return category;
}

// Query: Tat ca descendants cua "Dien tu" (including sub-sub-categories)
async getDescendants(categoryId: string): Promise<Category[]> {
  const closures = await this.prisma.categoryClosure.findMany({
    where: { ancestorId: categoryId, depth: { gt: 0 } }, // gt 0 = exclude self
    include: { descendant: true },
    orderBy: { depth: 'asc' }
  });
  return closures.map(c => c.descendant);
}

// Query: Breadcrumb "Dien tu > Dien thoai > iPhone"
async getBreadcrumb(categoryId: string): Promise<Category[]> {
  const closures = await this.prisma.categoryClosure.findMany({
    where: { descendantId: categoryId },
    include: { ancestor: true },
    orderBy: { depth: 'desc' } // Root first
  });
  return closures.map(c => c.ancestor);
}

// Query: Products in "Dien tu" AND all subcategories
async getProductsInCategory(categoryId: string, pagination: CursorPaginationDto) {
  const descendantIds = await this.prisma.categoryClosure.findMany({
    where: { ancestorId: categoryId },
    select: { descendantId: true }
  });
  const categoryIds = descendantIds.map(d => d.descendantId);

  return this.prisma.productDetailView.findMany({
    where: {
      categoryId: { in: categoryIds },
      status: 1,
      deleted: 0
    },
    orderBy: { soldCount: 'desc' },
    take: pagination.limit,
    // cursor logic...
  });
}
```

> PITFALL: Khi move category (change parentId), phai DELETE old closure records va INSERT new ones. Phuc tap hon create nhung van O(depth) operations.

---

# Phase 5.6: CQRS Read Model

## Tai sao can ProductDetailView?

```
TRUOC (normalized query cho product listing):
  SELECT p.*, s.name as shopName,
    MIN(sku.price) as minPrice,
    MAX(sku.price) as maxPrice,
    SUM(inv.totalStock) as totalStock,
    AVG(r.rating) as avgRating,
    COUNT(r.id) as reviewCount
  FROM products p
  JOIN shops s ON s.id = p.shopId
  JOIN product_skus sku ON sku.productId = p.id
  JOIN inventories inv ON inv.skuId = sku.id
  LEFT JOIN product_reviews r ON r.productId = p.id
  WHERE p.deleted = 0 AND p.status = 1
  GROUP BY p.id, s.name
  ORDER BY soldCount DESC
  LIMIT 20;

  -> 5 tables JOIN + GROUP BY + aggregation
  -> ~50-200ms per query
  -> Khong scale voi 10k concurrent users

SAU (denormalized read model):
  SELECT * FROM product_detail_views
  WHERE status = 1 AND deleted = 0
  ORDER BY sold_count DESC
  LIMIT 20;

  -> 1 table, no JOIN, pre-aggregated
  -> ~1-5ms per query
  -> 100x faster
```

## Rebuild Strategy

```typescript
// ProductDetailViewService

async rebuild(productId: string): Promise<void> {
  const product = await this.prisma.product.findUnique({
    where: { id: productId },
    include: {
      shop: true,
      skus: { include: { inventory: true } },
    }
  });

  if (!product) {
    await this.prisma.productDetailView.delete({ where: { id: productId } }).catch(() => {});
    return;
  }

  // Aggregate data
  const prices = product.skus.map(s => s.price.toNumber());
  const totalStock = product.skus.reduce((sum, s) => sum + (s.inventory?.totalStock ?? 0), 0);
  const soldCount = product.skus.reduce((sum, s) => sum + (s.inventory?.soldCount ?? 0), 0);

  // Category breadcrumb
  const categoryPath = product.categoryId
    ? await this.getCategoryPath(product.categoryId)
    : null;

  // Review aggregation
  const reviewAgg = await this.prisma.productReview.aggregate({
    where: { productId, status: 'PUBLISHED' },
    _avg: { rating: true },
    _count: true
  });

  await this.prisma.productDetailView.upsert({
    where: { id: productId },
    create: {
      id: productId,
      shopId: product.shopId,
      shopName: product.shop.name,
      categoryId: product.categoryId,
      categoryPath,
      name: product.name,
      description: product.description,
      minPrice: Math.min(...prices),
      maxPrice: Math.max(...prices),
      totalStock,
      soldCount,
      avgRating: reviewAgg._avg.rating ?? 0,
      reviewCount: reviewAgg._count,
      thumbnailUrl: null, // TODO: first product image
      skuCount: product.skus.length,
      status: product.status,
      deleted: product.deleted,
      createdAt: product.createdAt,
    },
    update: {
      // ...same fields
    }
  });
}

// Event-driven rebuild
@OnEvent('product.updated')
async onProductUpdated(event: { productId: string }) {
  await this.rebuild(event.productId);
}

@OnEvent('inventory.changed')
async onInventoryChanged(event: { skuId: string }) {
  const sku = await this.prisma.productSku.findUnique({ where: { id: event.skuId } });
  if (sku) await this.rebuild(sku.productId);
}

@OnEvent('review.created')
async onReviewCreated(event: { productId: string }) {
  await this.rebuild(event.productId);
}
```

> PITFALL: Rebuild phai idempotent (upsert, khong insert duplicate). Nhieu events co the fire cung luc cho 1 product.

> PITFALL: Khong rebuild TRONG request cycle. Dung async event (fire-and-forget) de khong block response.

> HOT: "CQRS cua ban xu ly eventual consistency nhu nao?" -> "Read model co the stale vai giay. Acceptable cho product listing. Cho order placement, luon query normalized tables (source of truth) de check stock real-time."

---

# Phase 5.7: Cursor Pagination

## Tai sao khong dung Offset Pagination?

```
Offset:  SELECT * FROM products ORDER BY id LIMIT 20 OFFSET 10000;
         -> PostgreSQL phai SCAN 10020 rows, skip 10000, return 20
         -> O(offset) — cang sau cang cham

Cursor:  SELECT * FROM products WHERE id > 'last-seen-id' ORDER BY id LIMIT 20;
         -> PostgreSQL dung index, skip truc tiep den vi tri
         -> O(1) — consistent performance bat ke page nao
```

## Code Pattern

```typescript
// CursorPaginationDto
class CursorPaginationDto {
  @IsOptional()
  @IsString()
  cursor?: string; // Base64 encoded: { id, sortValue }

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsIn(['createdAt', 'price', 'soldCount', 'avgRating'])
  sortBy?: string = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: string = 'desc';
}

// CursorPaginationHelper
function decodeCursor(cursor: string): { id: string; sortValue: any } {
  return JSON.parse(Buffer.from(cursor, 'base64url').toString());
}

function encodeCursor(id: string, sortValue: any): string {
  return Buffer.from(JSON.stringify({ id, sortValue })).toString('base64url');
}

// Usage in service
async findProducts(dto: CursorPaginationDto) {
  const { cursor, limit, sortBy, sortOrder } = dto;

  let where: any = { deleted: 0, status: 1 };

  if (cursor) {
    const decoded = decodeCursor(cursor);
    // Compound cursor: sortBy + id for tie-breaking
    if (sortOrder === 'desc') {
      where.OR = [
        { [sortBy]: { lt: decoded.sortValue } },
        { [sortBy]: decoded.sortValue, id: { lt: decoded.id } }
      ];
    } else {
      where.OR = [
        { [sortBy]: { gt: decoded.sortValue } },
        { [sortBy]: decoded.sortValue, id: { gt: decoded.id } }
      ];
    }
  }

  const items = await this.prisma.productDetailView.findMany({
    where,
    orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
    take: limit + 1, // Fetch 1 extra to check hasMore
  });

  const hasMore = items.length > limit;
  if (hasMore) items.pop(); // Remove extra item

  const nextCursor = items.length > 0
    ? encodeCursor(items[items.length - 1].id, items[items.length - 1][sortBy])
    : null;

  return {
    items,
    nextCursor,
    hasMore,
  };
}
```

> PITFALL: Sort by non-unique column (e.g., price) can compound cursor (price + id) de handle duplicates. Neu chi dung price, 2 products cung gia se bi skip.

---

# Phase 6: Cart & Checkout

## Cart Design Decisions

### Guest vs Authenticated Cart

```
Guest (sessionId):
  - Browser generate UUID, store in cookie
  - Cart linked to sessionId (not userId)
  - WHY: Cho phep add to cart truoc khi login (tang conversion)

Authenticated (userId):
  - Cart linked to userId
  - 1 ACTIVE cart per user (partial unique index)

Merge on Login:
  - Guest cart items -> merge into user cart
  - Conflict resolution: keep higher quantity
  - WHY: Don't lose items user added before login
```

### Price Snapshot

```typescript
// CORRECT: Snapshot price at add-to-cart time
async addItem(userId: string, skuId: string, quantity: number) {
  const sku = await this.prisma.productSku.findUnique({
    where: { id: skuId },
    include: { product: { include: { shop: true } }, inventory: true }
  });

  // Validate
  if (!sku || sku.status !== 1) throw new NotFoundException('SKU not found');
  if (sku.product.deleted) throw new BadRequestException('Product unavailable');
  if (sku.inventory.totalStock - sku.inventory.reservedStock < quantity) {
    throw new BadRequestException('Insufficient stock');
  }

  // Snapshot current data — price may change later, cart keeps original
  await this.prisma.cartItem.create({
    data: {
      cartId: cart.id,
      shopId: sku.product.shopId,
      shopName: sku.product.shop.name,
      skuId: sku.id,
      skuInfo: {
        productName: sku.product.name,
        skuCode: sku.sku,
        attributes: sku.attributes,
      },
      productImg: null, // TODO: product thumbnail
      price: sku.price, // SNAPSHOT at add time
      quantity,
    }
  });
}
```

> PITFALL: Khi checkout, RE-VALIDATE price. Neu price da thay doi, hien thi warning cho user: "Gia san pham da thay doi tu X -> Y. Ban co muon tiep tuc?"

### Checkout — Multi-seller Split

```typescript
async checkout(userId: string, addressId: string, couponCode?: string) {
  // 1. Get cart with selected items
  const cart = await this.getCartWithItems(userId);
  const selectedItems = cart.items.filter(i => i.isSelected);
  if (selectedItems.length === 0) throw new BadRequestException('No items selected');

  // 2. Validate all items
  const validation = await this.cartValidation.validate(selectedItems);
  if (!validation.valid) throw new BadRequestException({ changes: validation.changes });

  // 3. Get shipping address
  const address = await this.prisma.userAddress.findFirst({
    where: { id: addressId, userId }
  });
  if (!address) throw new NotFoundException('Address not found');

  // 4. Group items by shopId
  const shopGroups = new Map<string, CartItem[]>();
  for (const item of selectedItems) {
    const group = shopGroups.get(item.shopId) || [];
    group.push(item);
    shopGroups.set(item.shopId, group);
  }

  // 5. Generate groupId for batch payment
  const groupId = randomUUID();

  // 6. Calculate totals per shop
  let totalPaymentAmount = new Decimal(0);
  const orderDataList = [];

  for (const [shopId, items] of shopGroups) {
    const subTotal = items.reduce(
      (sum, item) => sum.add(item.price.mul(item.quantity)),
      new Decimal(0)
    );
    const shippingFee = await this.calculateShipping(shopId, address);
    const discount = new Decimal(0); // TODO: coupon logic
    const totalPrice = subTotal.add(shippingFee).sub(discount);

    orderDataList.push({
      shopId,
      shopName: items[0].shopName,
      subTotal,
      shippingFee,
      discount,
      totalPrice,
      items,
    });
    totalPaymentAmount = totalPaymentAmount.add(totalPrice);
  }

  // 7. Atomic transaction
  const result = await this.prisma.$transaction(async (tx) => {
    const orders = [];

    for (const data of orderDataList) {
      const order = await tx.order.create({
        data: {
          orderNumber: generateOrderNumber(), // e.g., "FS-20260410-XXXX"
          groupId,
          userId,
          shopId: data.shopId,
          shopName: data.shopName,
          subTotal: data.subTotal,
          shippingFee: data.shippingFee,
          discount: data.discount,
          totalPrice: data.totalPrice,
          status: 'PENDING',
          items: {
            create: data.items.map(item => ({
              skuId: item.skuId,
              skuInfo: item.skuInfo,
              productImg: item.productImg,
              price: item.price,
              quantity: item.quantity,
            }))
          }
        }
      });
      orders.push(order);

      // Outbox event per order
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'order.placed',
          payload: { orderId: order.id, items: data.items, userId },
        }
      });
    }

    // Create payment
    const payment = await tx.payment.create({
      data: {
        groupId,
        userId,
        amount: totalPaymentAmount,
        provider: 'VNPAY', // TODO: user selects
        status: 'PENDING',
        expiredAt: new Date(Date.now() + 15 * 60 * 1000), // 15 min
      }
    });

    // Update cart
    await tx.cart.update({
      where: { id: cart.id },
      data: { status: 'CHECKOUT' }
    });

    return { orders, payment };
  });

  return result;
}
```

> HOT: "Tai sao tach 1 checkout thanh N orders?" -> "Marketplace model: moi shop xu ly fulfillment doc lap. 1 order = 1 shop de seller chi thay don cua minh. groupId lien ket cac orders lai cho 1 lan thanh toan."

> PITFALL: Transaction phai bao gom CA order creation + outbox event. Neu tach ra, co the order duoc tao nhung event khong publish -> data inconsistency.

---

# Phase 7: Order Processing & Saga

## Order State Machine Pattern

```typescript
// order-state-machine.ts
// Define valid transitions as a map

const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING:    ['PAID', 'CANCELLED'],
  PAID:       ['PROCESSING', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED:    ['DELIVERED'],
  DELIVERED:  ['COMPLETED', 'REFUNDED'],
  COMPLETED:  [],  // Terminal state
  CANCELLED:  [],  // Terminal state
  REFUNDED:   [],  // Terminal state
};

function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

// OrderService
async transition(
  orderId: string,
  toStatus: OrderStatus,
  changedBy: string,
  reason?: string,
  metadata?: Record<string, any>
) {
  const order = await this.prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new NotFoundException();

  if (!canTransition(order.status, toStatus)) {
    throw new BadRequestException(
      `Cannot transition from ${order.status} to ${toStatus}`
    );
  }

  await this.prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id: orderId },
      data: { status: toStatus }
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId,
        fromStatus: order.status,
        toStatus,
        reason,
        changedBy,
        metadata: metadata ?? undefined,
      }
    });

    await tx.outboxEvent.create({
      data: {
        aggregateType: 'Order',
        aggregateId: orderId,
        eventType: `order.${toStatus.toLowerCase()}`,
        payload: { orderId, fromStatus: order.status, toStatus, reason },
      }
    });
  });
}
```

## Outbox Pattern Implementation

```typescript
// OutboxPublisherService
@Injectable()
export class OutboxPublisherService implements OnModuleInit {
  private readonly logger = new Logger(OutboxPublisherService.name);

  constructor(
    private prisma: PrismaService,
    private rabbitMQ: RabbitMQService,
  ) {}

  onModuleInit() {
    // Poll every 1 second
    this.startPolling();
  }

  private async startPolling() {
    setInterval(async () => {
      try {
        await this.publishPendingEvents();
      } catch (err) {
        this.logger.error('Outbox poll failed', err);
      }
    }, 1000);
  }

  async publishPendingEvents() {
    const events = await this.prisma.outboxEvent.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });

    for (const event of events) {
      try {
        await this.rabbitMQ.publish(
          `${event.aggregateType.toLowerCase()}.events`, // exchange
          event.eventType, // routing key
          event.payload
        );

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: 'PUBLISHED', publishedAt: new Date() }
        });
      } catch (err) {
        const newRetryCount = event.retryCount + 1;
        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            retryCount: newRetryCount,
            lastError: err.message,
            status: newRetryCount >= event.maxRetries ? 'FAILED' : 'PENDING',
          }
        });

        if (newRetryCount >= event.maxRetries) {
          this.logger.error(`Outbox event ${event.id} failed permanently`, err);
          // TODO: Alert ops team
        }
      }
    }
  }
}
```

> PITFALL: Outbox poller co the publish DUPLICATE events (crash giua publish va update). Consumers PHAI idempotent — check neu event da xu ly truoc do (dung eventId hoac orderId + eventType).

> HOT: "Tai sao dung Outbox Pattern thay vi publish truc tiep?" -> "Dual write problem: neu INSERT Order thanh cong nhung RabbitMQ publish fail, data inconsistent. Outbox dam bao atomic: business data + event trong CUNG 1 DB transaction."

---

# Phase 8: Payment Integration

## Payment Provider Abstraction

```typescript
// IPaymentProvider interface
interface IPaymentProvider {
  createPayment(data: CreatePaymentData): Promise<PaymentResult>;
  verifyWebhook(headers: Record<string, string>, body: any): Promise<boolean>;
  refund(txnId: string, amount: number): Promise<RefundResult>;
  getStatus(txnId: string): Promise<PaymentStatusResult>;
}

// VNPayProvider
@Injectable()
class VNPayProvider implements IPaymentProvider {
  async createPayment(data: CreatePaymentData): Promise<PaymentResult> {
    const params = new URLSearchParams();
    params.set('vnp_Amount', (data.amount * 100).toString()); // VNPay dung don vi dong nho nhat
    params.set('vnp_TxnRef', data.paymentId);
    params.set('vnp_OrderInfo', `Thanh toan don hang ${data.groupId}`);
    params.set('vnp_ReturnUrl', `${this.frontendUrl}/payment/result`);
    params.set('vnp_IpnUrl', `${this.backendUrl}/webhooks/vnpay`);
    // ...sign with HMAC-SHA512

    return {
      redirectUrl: `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?${params}`,
      providerTxnId: data.paymentId,
    };
  }

  async verifyWebhook(headers: Record<string, string>, body: any): Promise<boolean> {
    const secureHash = body.vnp_SecureHash;
    delete body.vnp_SecureHash;
    delete body.vnp_SecureHashType;

    // Sort params, compute HMAC-SHA512, compare
    const sorted = Object.keys(body).sort().map(k => `${k}=${body[k]}`).join('&');
    const computed = crypto
      .createHmac('sha512', this.secretKey)
      .update(sorted)
      .digest('hex');

    return computed === secureHash;
  }

  async refund(txnId: string, amount: number): Promise<RefundResult> {
    // Call VNPay refund API
    // ...
  }
}
```

> PITFALL: VNPay amount dung don vi DONG NHO NHAT (100 = 1 VND). Neu khong nhan 100, thanh toan se sai so tien.

> PITFALL: Webhook co the goi NHIEU LAN. Phai idempotent: check providerTxnId da xu ly chua truoc khi update.

> PITFALL: KHONG tin webhook 100%. Sau khi nhan webhook, VERIFY lai voi payment gateway API (getStatus) de confirm.

---

# Phase 9: Flash Sale

## Redis Lua Script cho Atomic Operations

```lua
-- flash_purchase.lua
-- Dam bao stock decrement + user limit check la ATOMIC
-- Khong co race condition giua 2 operations

-- KEYS[1] = flash:stock:{campaignId}:{skuId}
-- KEYS[2] = flash:user_limit:{campaignId}:{userId}:{skuId}
-- ARGV[1] = quantity (so luong mua)
-- ARGV[2] = maxUserPerSku (gioi han per user)

-- Returns:
--  1 = success
-- -1 = out of stock
-- -2 = user limit exceeded

-- Step 1: Check user limit TRUOC
local currentLimit = tonumber(redis.call('GET', KEYS[2]) or '0')
if currentLimit + tonumber(ARGV[1]) > tonumber(ARGV[2]) then
  return -2  -- User da mua qua gioi han
end

-- Step 2: Decrement stock
local remaining = redis.call('DECRBY', KEYS[1], tonumber(ARGV[1]))
if remaining < 0 then
  -- Rollback: stock khong du
  redis.call('INCRBY', KEYS[1], tonumber(ARGV[1]))
  return -1  -- Het hang
end

-- Step 3: Increment user limit
redis.call('INCRBY', KEYS[2], tonumber(ARGV[1]))

return 1  -- Thanh cong
```

### Tai sao phai dung Lua Script?

```
WRONG: Tach thanh nhieu Redis commands
  1. GET user_limit    -> 0  (OK)
  2. DECRBY stock      -> 0  (OK, last item!)
  -- GIUA 2 commands, user khac cung DECRBY -> stock = -1 !!!
  3. INCR user_limit   -> 1

  -> Race condition: 2 users cung mua item cuoi cung
  -> Stock = -1 (oversell!)

CORRECT: Lua Script chay ATOMIC tren Redis server
  - Toan bo logic chay trong 1 command
  - Redis single-threaded -> khong co race condition
  - Neu stock < 0 -> rollback INCRBY ngay lap tuc
```

> HOT: "Lam sao xu ly 10k concurrent purchases ma khong oversell?" -> "Redis DECRBY la atomic operation. Lua script ket hop stock check + user limit check trong 1 atomic block. Redis single-threaded nen khong co race condition. Neu DECRBY result < 0, rollback ngay. Target: <1ms per operation, Redis xu ly 100k ops/s."

## Virtual Queue Pattern

```typescript
// FlashSaleQueueService

async joinQueue(campaignId: string, userId: string): Promise<QueuePosition> {
  const campaign = await this.getCampaignFromRedis(campaignId);
  if (campaign.status !== 'ACTIVE') {
    throw new BadRequestException('Campaign not active');
  }

  const queueKey = `flash:queue:${campaignId}`;
  const timestamp = Date.now();

  // ZADD NX: chi add neu chua co (1 position per user)
  const added = await this.redis.zadd(queueKey, 'NX', timestamp, userId);

  // Get position
  const position = await this.redis.zrank(queueKey, userId);
  const queueSize = await this.redis.zcard(queueKey);

  // Estimate wait time
  const batchesAhead = Math.floor(position / campaign.queueBatchSize);
  const estimatedWaitMs = batchesAhead * campaign.queueIntervalMs;

  return {
    position: position + 1, // 1-indexed for display
    totalInQueue: queueSize,
    estimatedWaitSeconds: Math.ceil(estimatedWaitMs / 1000),
    isNew: added === 1,
  };
}

// Queue processor — runs on interval
async processQueueBatch(campaignId: string) {
  const queueKey = `flash:queue:${campaignId}`;
  const batchSize = campaign.queueBatchSize; // e.g., 50

  // ZPOPMIN: pop N users voi lowest score (earliest join time)
  const batch = await this.redis.zpopmin(queueKey, batchSize);
  // batch = [userId1, score1, userId2, score2, ...]

  for (let i = 0; i < batch.length; i += 2) {
    const userId = batch[i];

    // Issue checkout token (5 min TTL)
    const tokenKey = `flash:checkout:${campaignId}:${userId}`;
    await this.redis.set(tokenKey, '1', 'EX', 300);

    // Push notification via Socket.IO
    this.socketGateway.server
      .to(`user:${userId}`)
      .emit('flash_sale:checkout_ready', {
        campaignId,
        expiresIn: 300,
        message: 'Den luot ban! Ban co 5 phut de thanh toan.',
      });
  }
}
```

> PITFALL: ZPOPMIN la destructive — users bi pop ra khoi queue. Neu checkout token expire (user khong thanh toan trong 5 phut), stock khong bi giu. User phai join lai queue.

---

# Phase 10: Notifications

## Multi-channel Dispatch Pattern

```typescript
// NotificationDispatcher — Strategy pattern per channel

interface INotificationChannel {
  send(notification: NotificationPayload): Promise<void>;
}

@Injectable()
class InAppChannel implements INotificationChannel {
  async send(payload: NotificationPayload) {
    await this.prisma.notification.create({
      data: {
        userId: payload.userId,
        type: payload.type,
        channel: 'IN_APP',
        title: payload.title,
        body: payload.body,
        metadata: payload.metadata,
      }
    });
  }
}

@Injectable()
class SocketChannel implements INotificationChannel {
  async send(payload: NotificationPayload) {
    this.socketGateway.server
      .to(`user:${payload.userId}`)
      .emit('notification', {
        type: payload.type,
        title: payload.title,
        body: payload.body,
        metadata: payload.metadata,
      });
  }
}

@Injectable()
class EmailChannel implements INotificationChannel {
  async send(payload: NotificationPayload) {
    // Publish to RabbitMQ queue (async, non-blocking)
    await this.rabbitMQ.publish('notification.events', 'email.send', {
      to: payload.email,
      subject: payload.title,
      body: payload.body,
      template: payload.template,
    });
  }
}

// NotificationService — orchestrates channels
@Injectable()
class NotificationService {
  private channels: Map<string, INotificationChannel>;

  async notify(userId: string, type: string, data: NotificationData) {
    const template = this.getTemplate(type);
    const title = template.renderTitle(data);
    const body = template.renderBody(data);

    // Always send in-app
    await this.channels.get('IN_APP').send({ userId, type, title, body, metadata: data });

    // Send via socket for real-time
    await this.channels.get('SOCKET').send({ userId, type, title, body, metadata: data });

    // Email for important events only
    if (template.sendEmail) {
      const user = await this.getUser(userId);
      await this.channels.get('EMAIL').send({
        userId, type, title, body, email: user.email, template: template.emailTemplate
      });
    }
  }
}
```

---

# Phase 13: Resilience Patterns

## Circuit Breaker

```typescript
// CircuitBreakerService
// Bao ve he thong khi external service (payment gateway, shipping API) gap su co

enum CircuitState {
  CLOSED,    // Normal — requests go through
  OPEN,      // Broken — requests fail immediately (fast fail)
  HALF_OPEN, // Testing — allow 1 request to test recovery
}

class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failureCount = 0;
  private lastFailureTime: number;

  constructor(
    private readonly failureThreshold: number = 5,
    private readonly resetTimeoutMs: number = 30000,
  ) {}

  async execute<T>(fn: () => Promise<T>, fallback?: () => T): Promise<T> {
    if (this.state === CircuitState.OPEN) {
      if (Date.now() - this.lastFailureTime > this.resetTimeoutMs) {
        this.state = CircuitState.HALF_OPEN;
      } else {
        if (fallback) return fallback();
        throw new ServiceUnavailableException('Circuit breaker OPEN');
      }
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      if (fallback) return fallback();
      throw err;
    }
  }

  private onSuccess() {
    this.failureCount = 0;
    this.state = CircuitState.CLOSED;
  }

  private onFailure() {
    this.failureCount++;
    this.lastFailureTime = Date.now();
    if (this.failureCount >= this.failureThreshold) {
      this.state = CircuitState.OPEN;
    }
  }
}

// Usage
const paymentCircuit = new CircuitBreaker(5, 30000);
const result = await paymentCircuit.execute(
  () => vnpayProvider.createPayment(data),
  () => ({ status: 'QUEUED', message: 'Payment gateway busy, order queued' })
);
```

> HOT: "Circuit breaker giai quyet van de gi?" -> "Khi external service (VNPay) down, khong muon 10k requests cung goi va timeout (cascade failure). Circuit breaker 'cat mach' sau 5 failures, fail fast cho user, cho service phuc hoi. Sau 30s, thu lai 1 request (half-open). Neu OK -> dong mach lai."

---

# Phase 17: Testing Strategy

## Test Pyramid

```
         /\
        /  \       E2E Tests (k6, Supertest)
       /    \      ~10% — critical user flows
      /------\
     /        \    Integration Tests (Supertest + real DB)
    /          \   ~30% — API endpoints, DB operations
   /------------\
  /              \  Unit Tests (Jest)
 /                \ ~60% — services, value objects, guards
/------------------\
```

## Unit Test Pattern

```typescript
// OrderStateMachine.spec.ts
describe('OrderStateMachine', () => {
  it('should allow PENDING -> PAID', () => {
    expect(canTransition('PENDING', 'PAID')).toBe(true);
  });

  it('should NOT allow PENDING -> SHIPPED', () => {
    expect(canTransition('PENDING', 'SHIPPED')).toBe(false);
  });

  it('should NOT allow transitions from terminal states', () => {
    expect(canTransition('COMPLETED', 'CANCELLED')).toBe(false);
    expect(canTransition('CANCELLED', 'PAID')).toBe(false);
    expect(canTransition('REFUNDED', 'DELIVERED')).toBe(false);
  });
});

// Money.spec.ts
describe('Money', () => {
  it('should add same currency', () => {
    const a = Money.of(10000, CurrencyCode.VND);
    const b = Money.of(5000, CurrencyCode.VND);
    expect(a.add(b).amount).toBe(15000);
  });

  it('should throw on currency mismatch', () => {
    const vnd = Money.of(10000, CurrencyCode.VND);
    const usd = Money.of(100, CurrencyCode.USD);
    expect(() => vnd.add(usd)).toThrow();
  });

  it('should apply discount correctly', () => {
    const price = Money.of(100000, CurrencyCode.VND);
    const discounted = price.applyDiscount(20); // 20% off
    expect(discounted.amount).toBe(80000);
  });
});
```

## Load Test (k6)

```javascript
// flash-sale-load-test.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    flash_sale: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 1000 },  // Ramp up
        { duration: '30s', target: 10000 }, // Peak flash sale
        { duration: '10s', target: 0 },    // Ramp down
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<200', 'p(99)<500'], // P95 < 200ms, P99 < 500ms
    http_req_failed: ['rate<0.01'],                  // Error rate < 1%
  },
};

export default function () {
  // 1. Join queue
  const joinRes = http.post(
    `${BASE_URL}/flash-sale/${CAMPAIGN_ID}/join`,
    null,
    { headers: { Authorization: `Bearer ${TOKEN}` } }
  );
  check(joinRes, { 'join queue OK': (r) => r.status === 200 || r.status === 409 });

  sleep(Math.random() * 5); // Simulate user wait

  // 2. Attempt checkout
  const orderRes = http.post(
    `${BASE_URL}/orders`,
    JSON.stringify({
      campaignId: CAMPAIGN_ID,
      skuId: SKU_ID,
      quantity: 1,
    }),
    {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${__VU}-${__ITER}`,
      },
    }
  );
  check(orderRes, {
    'order success or sold out': (r) => [200, 201, 409].includes(r.status),
  });
}
```

---

# Interview Preparation — Key Questions per Phase

| Phase | Question | Key Points |
|-------|----------|-----------|
| 0 | Tai sao khong dung Float cho tien? | IEEE 754, 0.1+0.2 != 0.3, integer cents |
| 0 | Audit log design nhu nao? | Append-only, no UPDATE/DELETE, PII masking |
| 0 | Correlation ID dung de lam gi? | Trace request across services, debug production |
| 1 | FK constraints vs soft-link? | FK trong monolith, bo khi tach service |
| 1 | PostgreSQL schemas dung de lam gi? | Namespace isolation, permission, migration path |
| 3 | RBAC vs ABAC? | RBAC cho permission matrix, ABAC cho dynamic rules |
| 3 | Ownership guard pattern? | Strategy pattern, ADMIN bypass, per-resource |
| 5 | Closure Table vs Adjacency List? | O(1) descendant query vs recursive CTE |
| 5 | CQRS trade-off? | Fast reads, eventual consistency, rebuild cost |
| 5 | Cursor vs Offset pagination? | O(1) vs O(n), consistent performance |
| 6 | Guest cart merge strategy? | Cookie sessionId, merge on login, conflict resolution |
| 6 | Multi-seller checkout? | Group by shopId, groupId, N orders + 1 payment |
| 7 | Saga vs 2PC? | No coordinator SPOF, eventual consistency, compensation |
| 7 | Outbox Pattern vs Dual Write? | Atomic with business data, no split-brain |
| 7 | Idempotency key design? | Client UUID, 24h TTL, cache response |
| 8 | Payment webhook idempotency? | providerTxnId uniqueness, verify with gateway |
| 9 | Flash sale: lam sao xu ly 10k users? | Virtual Queue + DECRBY atomic + Lua script |
| 9 | Tai sao dung Redis thay vi DB lock? | Sub-ms latency, 100k ops/s, DB can't handle |
| 9 | Stock reconciliation? | Post-sale job: Redis vs DB, correct discrepancy |
| 13 | Circuit breaker giai quyet gi? | Cascade failure prevention, fast fail, recovery |
| 13 | Graceful shutdown? | Drain connections, finish jobs, zero request drop |
| 14 | Feature flags pattern? | Runtime toggle, canary %, kill-switch |
| 17 | Load test flash sale? | k6, 10k VUs, P95 < 200ms, error < 1% |
| 18 | JWT HS256 vs RS256? | Symmetric vs asymmetric, microservice verification |
| 18 | Strangler Fig pattern? | Gradual extraction, proxy old -> new service |
