# Phase 7: Order Processing & Saga — Hướng dẫn triển khai chi tiết

> **DEP:** Phase 5 (Product + Inventory — DONE), Phase 6 (Cart + Checkout — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Redis, RabbitMQ, BullMQ
> **Patterns:** State Machine, Outbox Pattern, Idempotency, Stock Reservation, Saga Choreography

---

## Tại sao Phase này quan trọng

Phase 7 là **xương sống của toàn bộ hệ thống e-commerce**. Tất cả các phase sau (Payment, Notification,
Seller Dashboard, Flash Sale) đều phụ thuộc vào các pattern được định nghĩa ở đây:

1. **State Machine** — Quy định chính xác vòng đời đơn hàng, ngăn chặn transition bất hợp lệ
2. **Outbox Pattern** — Giải quyết dual-write problem (DB + message queue), đảm bảo eventually consistent
3. **Idempotency** — Ngăn chặn duplicate order, duplicate payment trong môi trường distributed
4. **Stock Reservation** — Đảm bảo không bao giờ oversell, kể cả khi 10.000 người đặt cùng lúc

Nếu Phase 7 sai, mọi phase sau sẽ kế thừa lỗi kiến trúc. Đây là phase **không được phép nợ kỹ thuật**.

### Mối quan hệ với Phase khác

| Phase | Phụ thuộc Pattern nào từ Phase 7 |
|-------|----------------------------------|
| Phase 8 (Payment) | State Machine (PENDING → PAID), Outbox (payment.completed event), Idempotency (duplicate payment) |
| Phase 9 (Notification) | Outbox consumer (order.placed, order.shipped events) |
| Phase 10 (Seller Dashboard) | Shop Orders query, State Machine (PAID → PROCESSING → SHIPPED) |
| Phase 11 (Flash Sale) | Stock Reservation (flashSaleReserved), Outbox (flash-sale events), Idempotency (duplicate flash purchase) |
| Phase 12 (Analytics) | OrderStatusHistory timeline data, Outbox events cho event sourcing |

---

## Mục lục

1. [7.1 Order State Machine](#71-order-state-machine)
2. [7.2 OrderStatusHistory — Lịch sử chuyển trạng thái](#72-orderstatushistory--lịch-sử-chuyển-trạng-thái)
3. [7.3 Stock Reservation — Quản lý tồn kho](#73-stock-reservation--quản-lý-tồn-kho)
4. [7.4 Outbox Pattern — Giải quyết Dual-Write Problem](#74-outbox-pattern--giải-quyết-dual-write-problem)
5. [7.5 Idempotency — Chống duplicate request](#75-idempotency--chống-duplicate-request)
6. [7.6 Multi-seller Order Splitting](#76-multi-seller-order-splitting)
7. [7.7 Auto-cancel Expired Orders](#77-auto-cancel-expired-orders)
8. [7.8 RabbitMQ Infrastructure](#78-rabbitmq-infrastructure)
9. [7.9 Order Module — Controller, Service, DTOs](#79-order-module--controller-service-dtos)
10. [7.10 Testing Strategy](#710-testing-strategy)
11. [Danh sách file cần tạo/sửa](#danh-sách-file-cần-tạosửa)
12. [Thứ tự triển khai](#thứ-tự-triển-khai)
13. [Interview HOT Questions](#interview-hot-questions)

---

## 7.1 Order State Machine

### 7.1.1 Tại sao cần State Machine?

Trong e-commerce, đơn hàng không chỉ có 2 trạng thái "đang xử lý" / "hoàn thành". Nó đi qua nhiều
bước, mỗi bước có ràng buộc riêng:

- Không thể ship đơn chưa thanh toán
- Không thể refund đơn chưa giao
- Không thể cancel đơn đã ship
- Không thể chuyển ngược từ DELIVERED về PROCESSING

Nếu dùng `if/else` rải rác trong code, sẽ có:
- **Code spaghetti** — mỗi nơi kiểm tra khác nhau, bỏ sót case
- **Race condition** — 2 request đồng thời chuyển cùng đơn sang trạng thái khác nhau
- **Không audit được** — không biết ai chuyển trạng thái, lúc nào, vì sao

State Machine giải quyết tất cả bằng cách **tập trung logic transition vào 1 chỗ duy nhất**.

### 7.1.2 Sơ đồ trạng thái

```
                          ┌─────────────┐
                          │   PENDING   │ ← Checkout tạo đơn
                          └──────┬──────┘
                                 │
                    ┌────────────┼────────────┐
                    │                         │
                    ▼                         ▼
             ┌─────────┐              ┌──────────────┐
             │  PAID   │              │  CANCELLED   │ ← Hết hạn / Khách hủy
             └────┬────┘              └──────────────┘
                  │                         ▲
          ┌───────┼──────────┐              │
          │                  │              │
          ▼                  ▼              │
   ┌──────────────┐  ┌──────────────┐      │
   │  PROCESSING  │  │   REFUNDED   │      │
   └──────┬───────┘  └──────────────┘      │
          │                  ▲              │
          │                  │              │
          ▼                  │              │
    ┌───────────┐            │              │
    │  SHIPPED  │────────────┘──────────────┘
    └─────┬─────┘       (chỉ PAID/DELIVERED
          │              mới refund được)
          ▼
   ┌──────────────┐
   │  DELIVERED   │
   └──────┬───────┘
          │
          ├──────────────────┐
          │                  │
          ▼                  ▼
   ┌──────────────┐  ┌──────────────┐
   │  COMPLETED   │  │   REFUNDED   │
   └──────────────┘  └──────────────┘
      (terminal)        (terminal)
```

### 7.1.3 Bảng chuyển trạng thái (Transition Map)

| Từ trạng thái | Các trạng thái có thể chuyển đến | Ai được phép chuyển |
|---|---|---|
| PENDING | PAID, CANCELLED | System (payment callback), User (cancel) |
| PAID | PROCESSING, CANCELLED, REFUNDED | Seller (confirm), User (cancel trước khi seller confirm), Admin (refund) |
| PROCESSING | SHIPPED, CANCELLED | Seller (ship), Admin (force cancel) |
| SHIPPED | DELIVERED | System (carrier callback), Seller (manual confirm) |
| DELIVERED | COMPLETED, REFUNDED | System (auto-complete sau 7 ngày), User (request refund) |
| COMPLETED | — (terminal) | — |
| CANCELLED | — (terminal) | — |
| REFUNDED | — (terminal) | — |

### 7.1.4 Implementation — order-state-machine.ts

**File**: `backend/src/modules/order/order-state-machine.ts`

Thiết kế State Machine dưới dạng **pure function + static map**, không dùng class nặng nề:

```typescript
import { OrderStatus } from '@prisma/client';

/**
 * Defines valid state transitions for order lifecycle.
 * Key = current status, Value = array of valid next statuses.
 * Any transition NOT in this map is ILLEGAL.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING]: [OrderStatus.PAID, OrderStatus.CANCELLED],
  [OrderStatus.PAID]: [
    OrderStatus.PROCESSING,
    OrderStatus.CANCELLED,
    OrderStatus.REFUNDED,
  ],
  [OrderStatus.PROCESSING]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
  [OrderStatus.SHIPPED]: [OrderStatus.DELIVERED],
  [OrderStatus.DELIVERED]: [OrderStatus.REFUNDED],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.REFUNDED]: [],
};

/**
 * Terminal statuses — no further transitions allowed.
 */
export const TERMINAL_STATUSES: OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.REFUNDED,
];

/**
 * Statuses where stock should be released back to inventory.
 */
export const STOCK_RELEASE_STATUSES: OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.REFUNDED,
];

/**
 * Statuses where stock reservation should be confirmed as sold.
 */
export const STOCK_CONFIRM_STATUSES: OrderStatus[] = [
  // DELIVERED triggers confirm sold — stock permanently deducted
];

/**
 * Validate if a state transition is allowed.
 * Pure function — no side effects, no DB access.
 */
export function canTransition(
  from: OrderStatus,
  to: OrderStatus,
): boolean {
  const allowed = ORDER_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Get all valid next statuses from current status.
 */
export function getValidTransitions(current: OrderStatus): OrderStatus[] {
  return ORDER_TRANSITIONS[current] ?? [];
}

/**
 * Check if a status is terminal (no further transitions).
 */
export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/**
 * Determine which outbox event type to emit for a transition.
 * Returns null if no event should be emitted.
 */
export function getTransitionEventType(
  from: OrderStatus,
  to: OrderStatus,
): string | null {
  const EVENT_MAP: Record<string, string> = {
    [`${OrderStatus.PENDING}→${OrderStatus.PAID}`]: 'order.paid',
    [`${OrderStatus.PENDING}→${OrderStatus.CANCELLED}`]: 'order.cancelled',
    [`${OrderStatus.PAID}→${OrderStatus.PROCESSING}`]: 'order.confirmed',
    [`${OrderStatus.PAID}→${OrderStatus.CANCELLED}`]: 'order.cancelled',
    [`${OrderStatus.PAID}→${OrderStatus.REFUNDED}`]: 'order.refunded',
    [`${OrderStatus.PROCESSING}→${OrderStatus.SHIPPED}`]: 'order.shipped',
    [`${OrderStatus.PROCESSING}→${OrderStatus.CANCELLED}`]: 'order.cancelled',
    [`${OrderStatus.SHIPPED}→${OrderStatus.DELIVERED}`]: 'order.delivered',
    [`${OrderStatus.DELIVERED}→${OrderStatus.REFUNDED}`]: 'order.refunded',
  };

  return EVENT_MAP[`${from}→${to}`] ?? null;
}

/**
 * Determine if stock should be released for this transition.
 */
export function shouldReleaseStock(to: OrderStatus): boolean {
  return STOCK_RELEASE_STATUSES.includes(to);
}

/**
 * Determine if stock should be confirmed as sold for this transition.
 */
export function shouldConfirmSold(
  from: OrderStatus,
  to: OrderStatus,
): boolean {
  // Only confirm sold when transitioning from SHIPPED to DELIVERED
  return (
    from === OrderStatus.SHIPPED && to === OrderStatus.DELIVERED
  );
}
```

#### Tại sao thiết kế như vậy?

1. **Pure functions** — Dễ test, không phụ thuộc DB hay DI container. Unit test chỉ cần import function.
2. **Static map** — Compile-time verification. Nếu thêm status mới vào enum mà quên cập nhật map, TypeScript sẽ báo lỗi (khi dùng `Record<OrderStatus, ...>`).
3. **Single source of truth** — Mọi nơi trong codebase muốn kiểm tra transition đều gọi `canTransition()`.
4. **Event mapping tách riêng** — Mỗi transition tương ứng 1 event type cho Outbox Pattern. Không hardcode event type rải rác trong service.

### 7.1.5 OrderService.transition() — Atomic transition

Đây là method **quan trọng nhất** của toàn bộ Order module. Mọi thay đổi trạng thái đơn hàng đều
phải đi qua method này.

```typescript
import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { OrderStatus, Prisma } from '@prisma/client';
import {
  canTransition,
  getTransitionEventType,
  isTerminal,
} from './order-state-machine';

@Injectable()
export class OrderService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Atomic state transition: UPDATE order + INSERT history + INSERT outbox.
   * All three happen in a single DB transaction — either all succeed or all rollback.
   *
   * @param orderId - UUID of the order
   * @param toStatus - Target status to transition to
   * @param changedBy - User/system ID who initiated the change
   * @param reason - Optional reason for the transition
   * @param metadata - Optional JSON metadata (e.g., carrier info for SHIPPED)
   */
  async transition(
    orderId: string,
    toStatus: OrderStatus,
    changedBy: string,
    reason?: string,
    metadata?: Record<string, unknown>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Lock the row with SELECT ... FOR UPDATE to prevent concurrent transitions
      const order = await tx.$queryRaw<{ id: string; status: OrderStatus }[]>`
        SELECT id, status FROM orders WHERE id = ${orderId} FOR UPDATE
      `;

      if (!order.length) {
        throw new NotFoundException(`Order ${orderId} not found`);
      }

      const currentStatus = order[0].status as OrderStatus;

      // 2. Validate transition using state machine
      if (!canTransition(currentStatus, toStatus)) {
        throw new BadRequestException(
          `Cannot transition order from ${currentStatus} to ${toStatus}. ` +
          `Valid transitions: ${getValidTransitions(currentStatus).join(', ') || 'none (terminal state)'}`,
        );
      }

      // 3. Update order status
      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: { status: toStatus },
        include: { items: true },
      });

      // 4. Insert status history
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          fromStatus: currentStatus,
          toStatus,
          reason,
          changedBy,
          metadata: metadata ?? Prisma.DbNull,
        },
      });

      // 5. Insert outbox event for async processing
      const eventType = getTransitionEventType(currentStatus, toStatus);
      if (eventType) {
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'Order',
            aggregateId: orderId,
            eventType,
            payload: {
              orderId: updatedOrder.id,
              orderNumber: updatedOrder.orderNumber,
              userId: updatedOrder.userId,
              shopId: updatedOrder.shopId,
              groupId: updatedOrder.groupId,
              fromStatus: currentStatus,
              toStatus,
              totalPrice: updatedOrder.totalPrice.toString(),
              currencyCode: updatedOrder.currencyCode,
              items: updatedOrder.items.map((item) => ({
                skuId: item.skuId,
                quantity: item.quantity,
                price: item.price.toString(),
              })),
              reason,
              changedBy,
              timestamp: new Date().toISOString(),
            },
          },
        });
      }

      return updatedOrder;
    }, {
      // Serializable isolation to prevent phantom reads during concurrent transitions
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  }
}
```

#### Giải thích chi tiết từng bước

**Bước 1 — SELECT ... FOR UPDATE (Pessimistic Lock)**

Tại sao không dùng Optimistic Lock (version column)?

- Optimistic Lock retry nhiều lần khi contention cao → latency tăng
- Trong e-commerce, 1 đơn hàng chỉ có 1-2 người thao tác (buyer + seller), contention thấp
- Pessimistic Lock đơn giản hơn, không cần retry logic
- `FOR UPDATE` lock **chỉ row đó**, không lock cả bảng → performance tốt

**Bước 2 — Validate bằng State Machine**

Tách validation ra pure function `canTransition()` thay vì inline if/else:
- Unit test State Machine riêng, không cần mock DB
- Reusable: Controller có thể gọi `getValidTransitions()` để hiển thị available actions trên UI
- Type-safe: TypeScript đảm bảo mọi status đều được handle

**Bước 3+4+5 — Atomic Transaction**

Ba thao tác trong cùng 1 transaction:
1. UPDATE order — thay đổi trạng thái
2. INSERT history — ghi lại ai đổi, khi nào, vì sao
3. INSERT outbox — đảm bảo event sẽ được publish (xem [7.4 Outbox Pattern](#74-outbox-pattern--giải-quyết-dual-write-problem))

Nếu bất kỳ bước nào fail → **toàn bộ rollback**. Không bao giờ có tình trạng:
- Order đổi trạng thái nhưng không có history
- Order đổi trạng thái nhưng event không được publish

#### Isolation Level — Serializable

Dùng `Serializable` thay vì `ReadCommitted` (default) vì:
- Ngăn chặn **lost update**: 2 request đồng thời đọc PENDING, cả 2 chuyển sang PAID/CANCELLED
- `FOR UPDATE` đã lock row, nhưng Serializable thêm layer bảo vệ cho toàn bộ transaction
- Trade-off: Serializable có thể gây serialization failure → cần retry. Nhưng contention trên 1 order rất thấp

**Lưu ý quan trọng**: Nếu dùng Serializable mà gặp `P0001: could not serialize access`, có thể fallback về `RepeatableRead` + `FOR UPDATE` là đủ cho use case này.

---

## 7.2 OrderStatusHistory — Lịch sử chuyển trạng thái

### 7.2.1 Tại sao cần lưu lịch sử?

1. **Audit trail** — Khi có dispute (khiếu nại), cần biết chính xác ai đổi trạng thái, lúc nào
2. **Customer support** — CS agent nhìn timeline để hiểu tình trạng đơn hàng
3. **Analytics** — Phân tích thời gian trung bình từ PAID → SHIPPED, phát hiện seller chậm xử lý
4. **Legal compliance** — Một số ngành hàng yêu cầu lưu trữ lịch sử xử lý đơn hàng

### 7.2.2 Prisma Schema

**File**: `backend/prisma/models/order.prisma` — THÊM VÀO CUỐI FILE

```prisma
model OrderStatusHistory {
  id         String      @id @default(uuid())
  orderId    String      @map("order_id")
  fromStatus OrderStatus @map("from_status")
  toStatus   OrderStatus @map("to_status")
  reason     String?     // "Customer requested cancellation", "Payment timeout"
  changedBy  String      @map("changed_by") // userId hoặc "SYSTEM"
  metadata   Json?       // Dữ liệu bổ sung: { carrier: "GHN", trackingNumber: "GHN123" }
  createdAt  DateTime    @default(now()) @map("created_at")

  order      Order       @relation(fields: [orderId], references: [id])

  @@map("order_status_histories")
  @@index([orderId, createdAt]) // Timeline query: WHERE orderId = X ORDER BY createdAt
  @@index([changedBy])          // Admin audit: "User X đã thao tác gì?"
}
```

Đồng thời cần thêm relation vào model `Order`:

```prisma
model Order {
  // ... existing fields ...

  items            OrderItem[]
  statusHistories  OrderStatusHistory[]  // ← THÊM DÒNG NÀY

  // ... existing indexes ...
}
```

### 7.2.3 Tại sao dùng bảng riêng thay vì JSON array trong Order?

| Tiêu chí | JSON array trong Order | Bảng riêng OrderStatusHistory |
|---|---|---|
| Query | Phải parse JSON, không index được | SQL thuần, index tối ưu |
| Concurrent append | Lost update — 2 người append cùng lúc mất data | Row-level insert, không conflict |
| Size | Order row phình to theo thời gian | Order row luôn nhẹ |
| Analytics | Rất khó aggregate | SQL GROUP BY, COUNT dễ dàng |
| FK integrity | Không có | FK đến Order, cascade delete an toàn |

### 7.2.4 Timeline API

**Endpoint**: `GET /orders/:id/timeline`

```typescript
// order.service.ts

/**
 * Get order status timeline for customer/admin view.
 * Returns ordered list of status changes with timestamps.
 */
async getTimeline(orderId: string, userId: string) {
  // Verify user owns this order (or is admin)
  const order = await this.prisma.order.findUnique({
    where: { id: orderId },
    select: { userId: true },
  });

  if (!order) {
    throw new NotFoundException(`Order ${orderId} not found`);
  }

  if (order.userId !== userId) {
    // TODO: Check admin role via AuthZ module
    throw new ForbiddenException('You can only view your own orders');
  }

  return this.prisma.orderStatusHistory.findMany({
    where: { orderId },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      reason: true,
      changedBy: true,
      createdAt: true,
      // metadata excluded for customer view — only show to admin
    },
  });
}
```

#### Response format

```json
{
  "data": [
    {
      "id": "uuid-1",
      "fromStatus": "PENDING",
      "toStatus": "PAID",
      "reason": null,
      "changedBy": "SYSTEM",
      "createdAt": "2026-04-13T10:00:00Z"
    },
    {
      "id": "uuid-2",
      "fromStatus": "PAID",
      "toStatus": "PROCESSING",
      "reason": "Seller confirmed order",
      "changedBy": "seller-uuid",
      "createdAt": "2026-04-13T10:30:00Z"
    },
    {
      "id": "uuid-3",
      "fromStatus": "PROCESSING",
      "toStatus": "SHIPPED",
      "reason": null,
      "changedBy": "seller-uuid",
      "createdAt": "2026-04-13T14:00:00Z"
    }
  ]
}
```

---

## 7.3 Stock Reservation — Quản lý tồn kho

### 7.3.1 Vấn đề cốt lõi: Oversell

Oversell là khi:
- Kho còn 5 cái, nhưng 10 người đặt thành công → bán thiếu 5 cái
- Nguyên nhân: **race condition** — 2 request đồng thời đọc stock=5, cả 2 thấy đủ, cả 2 trừ → stock = -5

Đây là bài toán kinh điển trong e-commerce, đặc biệt nghiêm trọng trong Flash Sale khi hàng ngàn
request đến cùng lúc.

### 7.3.2 Giải pháp: Conditional UPDATE (Atomic Decrement)

Thay vì:
```sql
-- ❌ RACE CONDITION: Read-then-write
SELECT reserved_stock FROM inventories WHERE sku_id = 'X';
-- App: if (totalStock - reservedStock >= qty)
UPDATE inventories SET reserved_stock = reserved_stock + 5 WHERE sku_id = 'X';
```

Dùng:
```sql
-- ✅ ATOMIC: Condition trong WHERE clause
UPDATE inventories
SET reserved_stock = reserved_stock + 5
WHERE sku_id = 'X'
  AND (total_stock - reserved_stock) >= 5;
-- Nếu rows affected = 0 → không đủ stock → reject
```

PostgreSQL **đảm bảo** UPDATE là atomic ở row level. Hai UPDATE đồng thời trên cùng 1 row sẽ được
serialize bởi row-level lock. Request đầu tiên tăng `reserved_stock`, request thứ hai thấy stock
đã thay đổi → WHERE condition fail → rows affected = 0.

### 7.3.3 StockService — Implementation chi tiết

**File**: `backend/src/modules/stock/stock.service.ts`

```typescript
import {
  Injectable,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Reserve stock for an order.
   * Uses conditional UPDATE to prevent oversell.
   *
   * @param skuId - SKU to reserve stock for
   * @param quantity - Number of units to reserve
   * @param isFlashSale - Whether this is a flash sale reservation
   * @returns true if reservation succeeded
   * @throws BadRequestException if insufficient stock
   */
  async reserveStock(
    skuId: string,
    quantity: number,
    isFlashSale = false,
  ): Promise<boolean> {
    if (quantity <= 0) {
      throw new BadRequestException('Quantity must be positive');
    }

    let rowsAffected: number;

    if (isFlashSale) {
      // Flash sale uses separate stock pool
      const result = await this.prisma.$executeRaw`
        UPDATE inventories
        SET flash_sale_reserved = flash_sale_reserved + ${quantity},
            updated_at = NOW()
        WHERE sku_id = ${skuId}
          AND is_flash_sale = true
          AND (flash_sale_stock - flash_sale_reserved) >= ${quantity}
      `;
      rowsAffected = result;
    } else {
      // Normal stock reservation
      const result = await this.prisma.$executeRaw`
        UPDATE inventories
        SET reserved_stock = reserved_stock + ${quantity},
            updated_at = NOW()
        WHERE sku_id = ${skuId}
          AND (total_stock - reserved_stock) >= ${quantity}
      `;
      rowsAffected = result;
    }

    if (rowsAffected === 0) {
      this.logger.warn(
        `Stock reservation failed: skuId=${skuId}, qty=${quantity}, flash=${isFlashSale}`,
      );
      throw new BadRequestException(
        `Insufficient stock for SKU ${skuId}. Requested: ${quantity}`,
      );
    }

    this.logger.log(
      `Stock reserved: skuId=${skuId}, qty=${quantity}, flash=${isFlashSale}`,
    );
    return true;
  }

  /**
   * Release reserved stock back to available pool.
   * Called when order is cancelled or payment expired.
   */
  async releaseStock(
    skuId: string,
    quantity: number,
    isFlashSale = false,
  ): Promise<void> {
    if (quantity <= 0) return;

    if (isFlashSale) {
      await this.prisma.$executeRaw`
        UPDATE inventories
        SET flash_sale_reserved = GREATEST(flash_sale_reserved - ${quantity}, 0),
            updated_at = NOW()
        WHERE sku_id = ${skuId}
          AND is_flash_sale = true
      `;
    } else {
      await this.prisma.$executeRaw`
        UPDATE inventories
        SET reserved_stock = GREATEST(reserved_stock - ${quantity}, 0),
            updated_at = NOW()
        WHERE sku_id = ${skuId}
      `;
    }

    this.logger.log(
      `Stock released: skuId=${skuId}, qty=${quantity}, flash=${isFlashSale}`,
    );
  }

  /**
   * Confirm stock as sold — permanently deduct from total.
   * Called when order is delivered and completed.
   */
  async confirmSold(
    skuId: string,
    quantity: number,
    isFlashSale = false,
  ): Promise<void> {
    if (quantity <= 0) return;

    if (isFlashSale) {
      await this.prisma.$executeRaw`
        UPDATE inventories
        SET flash_sale_reserved = GREATEST(flash_sale_reserved - ${quantity}, 0),
            flash_sale_sold = flash_sale_sold + ${quantity},
            flash_sale_stock = GREATEST(flash_sale_stock - ${quantity}, 0),
            updated_at = NOW()
        WHERE sku_id = ${skuId}
          AND is_flash_sale = true
      `;
    } else {
      await this.prisma.$executeRaw`
        UPDATE inventories
        SET total_stock = GREATEST(total_stock - ${quantity}, 0),
            reserved_stock = GREATEST(reserved_stock - ${quantity}, 0),
            updated_at = NOW()
        WHERE sku_id = ${skuId}
      `;
    }

    this.logger.log(
      `Stock confirmed sold: skuId=${skuId}, qty=${quantity}, flash=${isFlashSale}`,
    );
  }

  /**
   * Reserve stock for multiple SKUs in a single transaction.
   * If any reservation fails, ALL are rolled back (all-or-nothing).
   *
   * This is critical for multi-item orders — don't want to reserve
   * half the items and fail on the rest.
   */
  async reserveMultiple(
    items: Array<{ skuId: string; quantity: number; isFlashSale?: boolean }>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        const isFlash = item.isFlashSale ?? false;
        let rowsAffected: number;

        if (isFlash) {
          rowsAffected = await tx.$executeRaw`
            UPDATE inventories
            SET flash_sale_reserved = flash_sale_reserved + ${item.quantity},
                updated_at = NOW()
            WHERE sku_id = ${item.skuId}
              AND is_flash_sale = true
              AND (flash_sale_stock - flash_sale_reserved) >= ${item.quantity}
          `;
        } else {
          rowsAffected = await tx.$executeRaw`
            UPDATE inventories
            SET reserved_stock = reserved_stock + ${item.quantity},
                updated_at = NOW()
            WHERE sku_id = ${item.skuId}
              AND (total_stock - reserved_stock) >= ${item.quantity}
          `;
        }

        if (rowsAffected === 0) {
          // This will cause the entire transaction to rollback
          throw new BadRequestException(
            `Insufficient stock for SKU ${item.skuId}. Requested: ${item.quantity}`,
          );
        }
      }
    });
  }

  /**
   * Release stock for multiple SKUs.
   * Used when cancelling an order with multiple items.
   */
  async releaseMultiple(
    items: Array<{ skuId: string; quantity: number; isFlashSale?: boolean }>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        const isFlash = item.isFlashSale ?? false;

        if (isFlash) {
          await tx.$executeRaw`
            UPDATE inventories
            SET flash_sale_reserved = GREATEST(flash_sale_reserved - ${item.quantity}, 0),
                updated_at = NOW()
            WHERE sku_id = ${item.skuId}
              AND is_flash_sale = true
          `;
        } else {
          await tx.$executeRaw`
            UPDATE inventories
            SET reserved_stock = GREATEST(reserved_stock - ${item.quantity}, 0),
                updated_at = NOW()
            WHERE sku_id = ${item.skuId}
          `;
        }
      }
    });
  }

  /**
   * Get available stock for a SKU (for display purposes).
   */
  async getAvailableStock(skuId: string): Promise<{
    available: number;
    flashSaleAvailable: number;
    isFlashSale: boolean;
  }> {
    const inventory = await this.prisma.inventory.findUnique({
      where: { skuId },
    });

    if (!inventory) {
      return { available: 0, flashSaleAvailable: 0, isFlashSale: false };
    }

    return {
      available: inventory.totalStock - inventory.reservedStock,
      flashSaleAvailable: inventory.isFlashSale
        ? inventory.flashSaleStock - inventory.flashSaleReserved
        : 0,
      isFlashSale: inventory.isFlashSale,
    };
  }
}
```

### 7.3.4 Tại sao dùng GREATEST() trong release/confirmSold?

```sql
SET reserved_stock = GREATEST(reserved_stock - 5, 0)
```

Thay vì:
```sql
SET reserved_stock = reserved_stock - 5
```

Lý do: **Defensive programming**. Nếu có bug ở nơi khác khiến `reserved_stock` bị sai (ví dụ:
double release do retry), `GREATEST(..., 0)` đảm bảo **không bao giờ âm**.

Trong production, stock âm là thảm họa:
- Hiển thị "-3 sản phẩm còn lại" trên UI → mất uy tín
- Logic `(totalStock - reservedStock) >= qty` bị sai → có thể cho phép đặt khi thực tế hết hàng

### 7.3.5 Stock Reservation Flow — Toàn cảnh

```
[Checkout]
    │
    ▼
reserveMultiple(items) ──── Transaction ────┐
    │                                       │
    ├─ UPDATE inventory SKU-1 reserve +2    │
    ├─ UPDATE inventory SKU-2 reserve +1    │
    └─ (nếu bất kỳ SKU nào fail → ROLLBACK)│
                                            │
    ▼ (success)                             │
INSERT Order (status=PENDING) ──────────────┘
INSERT OutboxEvent (order.placed)
    │
    ▼
[Outbox Publisher] ── poll DB ── publish to RabbitMQ
    │
    ▼
[Stock Reservation Consumer]
    │ (đã reserve ở checkout, consumer chỉ log/verify)
    │
    ▼
[Payment Gateway]
    │
    ├─ Success → transition(PENDING → PAID)
    │   └─ OutboxEvent: order.paid
    │
    └─ Fail/Timeout → transition(PENDING → CANCELLED)
        └─ OutboxEvent: order.cancelled
            │
            ▼
        [Cancel Consumer]
            └─ releaseMultiple(items) → stock trả lại
```

### 7.3.6 Flash Sale Stock — Tại sao cần stock pool riêng?

Trong Shopee/Lazada, Flash Sale có đặc điểm:
- Seller đem 100 cái từ kho 10.000 cái ra bán Flash Sale
- 100 cái này **tách riêng** khỏi stock bán thường → `flashSaleStock = 100`
- Nếu Flash Sale kết thúc mà chưa bán hết, stock trả về kho chính

Tại sao không dùng chung `totalStock`?

| Tiêu chí | Chung totalStock | Tách flashSaleStock |
|---|---|---|
| Hiển thị progress bar | Phải tính thủ công | `flashSaleSold / flashSaleStock * 100` → đơn giản |
| Seller undo Flash Sale | Phức tạp — phải biết bao nhiêu là Flash Sale | Chỉ cần `totalStock += flashSaleStock; reset flash fields` |
| Race condition | Flash Sale request + bán thường tranh nhau cùng 1 counter | Hai pool riêng, không conflict |
| Reporting | Không tách được revenue Flash Sale vs bán thường | Tách rõ ràng |

---

## 7.4 Outbox Pattern — Giải quyết Dual-Write Problem

### 7.4.1 Dual-Write Problem là gì?

Khi tạo Order, cần làm 2 việc:
1. **INSERT vào DB** (PostgreSQL)
2. **Publish event vào Message Queue** (RabbitMQ)

Vấn đề: đây là 2 hệ thống khác nhau, **không thể dùng chung transaction**.

```
// ❌ NGUY HIỂM: Dual write
async createOrder(data) {
  await this.prisma.order.create(data);  // ✅ DB thành công
  await this.rabbitMQ.publish('order.placed', data);  // ❌ RabbitMQ fail → event mất!
}
```

Các kịch bản lỗi:

| Kịch bản | DB | RabbitMQ | Hậu quả |
|---|---|---|---|
| Happy path | ✅ | ✅ | OK |
| RabbitMQ down | ✅ | ❌ | Order tạo nhưng stock không reserve, notification không gửi |
| DB fail | ❌ | — | OK — không có gì xảy ra |
| App crash giữa chừng | ✅ | ❌ | Giống case 2 |

**Tần suất xảy ra**: RabbitMQ down có thể xảy ra vài lần/năm. Nhưng trong Flash Sale với hàng
triệu request, xác suất fail tăng lên đáng kể. **Một lần fail = một đơn hàng bị stuck**.

### 7.4.2 Giải pháp: Outbox Pattern

Ý tưởng: **Không publish trực tiếp**. Thay vào đó, INSERT event vào bảng `outbox_events` **trong cùng
transaction** với business data. Một background job sẽ poll bảng này và publish lên RabbitMQ.

```
// ✅ AN TOÀN: Outbox Pattern
async createOrder(data) {
  await this.prisma.$transaction(async (tx) => {
    const order = await tx.order.create(data);     // 1. Business data
    await tx.outboxEvent.create({                   // 2. Event trong cùng TX
      eventType: 'order.placed',
      payload: { orderId: order.id, ... },
    });
  });
  // → Cả 2 đều commit hoặc cả 2 đều rollback
}

// Background job (mỗi 1 giây)
async publishPendingEvents() {
  const events = await this.prisma.outboxEvent.findMany({
    where: { status: 'PENDING' },
    take: 100,
  });
  for (const event of events) {
    await this.rabbitMQ.publish(event.eventType, event.payload);
    await this.prisma.outboxEvent.update({
      where: { id: event.id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
  }
}
```

### 7.4.3 Prisma Schema — OutboxEvent

**File**: `backend/prisma/models/outbox.prisma` — FILE MỚI

```prisma
model OutboxEvent {
  id            String       @id @default(uuid())
  aggregateType String       @map("aggregate_type")  // "Order", "Payment", "Inventory"
  aggregateId   String       @map("aggregate_id")    // Order ID, Payment ID
  eventType     String       @map("event_type")      // "order.placed", "order.cancelled"
  payload       Json                                  // Full event data as JSON
  status        OutboxStatus @default(PENDING)
  retryCount    Int          @default(0) @map("retry_count")
  maxRetries    Int          @default(5) @map("max_retries")
  lastError     String?      @map("last_error")
  publishedAt   DateTime?    @map("published_at")
  createdAt     DateTime     @default(now()) @map("created_at")

  @@map("outbox_events")
  @@index([status, createdAt])           // Poll query: WHERE status = PENDING ORDER BY createdAt
  @@index([aggregateType, aggregateId])  // Lookup: events for specific order
}

enum OutboxStatus {
  PENDING     // Waiting to be published
  PUBLISHED   // Successfully published to RabbitMQ
  FAILED      // Max retries exceeded — needs manual intervention
}
```

### 7.4.4 Tại sao index `[status, createdAt]`?

Outbox Publisher chạy mỗi 1 giây, query:
```sql
SELECT * FROM outbox_events
WHERE status = 'PENDING'
ORDER BY created_at ASC
LIMIT 100;
```

Composite index `[status, createdAt]` cho phép PostgreSQL:
1. Tìm tất cả rows có `status = PENDING` bằng B-Tree scan
2. Rows đã được sort sẵn theo `createdAt` → không cần sort thêm
3. LIMIT 100 → chỉ đọc 100 rows đầu tiên → cực nhanh

Nếu không có index này, PostgreSQL phải **full table scan** bảng `outbox_events`, sort toàn bộ, rồi
mới lấy 100 rows. Với bảng hàng triệu rows (tích lũy theo thời gian), query sẽ rất chậm.

### 7.4.5 OutboxPublisherService — BullMQ Repeatable Job

**File**: `backend/src/modules/outbox/outbox-publisher.service.ts`

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { OutboxStatus } from '@prisma/client';

@Injectable()
export class OutboxPublisherService implements OnModuleInit {
  private readonly logger = new Logger(OutboxPublisherService.name);
  private isProcessing = false;

  // Exponential backoff config
  private readonly BASE_DELAY_MS = 1000;
  private readonly MAX_DELAY_MS = 60000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly amqpConnection: AmqpConnection,
  ) {}

  onModuleInit() {
    // Start polling every 1 second
    this.startPolling();
  }

  private startPolling() {
    setInterval(() => this.processOutbox(), 1000);
  }

  /**
   * Poll outbox_events table and publish pending events to RabbitMQ.
   * Uses a lock flag to prevent overlapping runs.
   */
  async processOutbox(): Promise<void> {
    // Prevent concurrent processing
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      // Fetch batch of pending events
      const events = await this.prisma.outboxEvent.findMany({
        where: {
          status: OutboxStatus.PENDING,
          // Only retry events whose backoff period has elapsed
          OR: [
            { retryCount: 0 },
            {
              createdAt: {
                lte: new Date(Date.now() - this.BASE_DELAY_MS),
              },
            },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });

      if (events.length === 0) {
        return;
      }

      this.logger.debug(`Processing ${events.length} outbox events`);

      for (const event of events) {
        try {
          // Publish to RabbitMQ
          await this.amqpConnection.publish(
            'order.events', // exchange name
            event.eventType, // routing key
            {
              eventId: event.id,
              eventType: event.eventType,
              aggregateType: event.aggregateType,
              aggregateId: event.aggregateId,
              payload: event.payload,
              timestamp: event.createdAt.toISOString(),
            },
            {
              persistent: true, // Survive RabbitMQ restart
              messageId: event.id, // For deduplication
            },
          );

          // Mark as published
          await this.prisma.outboxEvent.update({
            where: { id: event.id },
            data: {
              status: OutboxStatus.PUBLISHED,
              publishedAt: new Date(),
            },
          });

          this.logger.debug(
            `Published outbox event: ${event.id} (${event.eventType})`,
          );
        } catch (error) {
          // Handle publish failure with retry
          await this.handlePublishError(event, error);
        }
      }
    } catch (error) {
      this.logger.error('Outbox processing error', error);
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Handle failed publish: increment retry count, apply exponential backoff.
   * If max retries exceeded, mark as FAILED for manual intervention.
   */
  private async handlePublishError(
    event: { id: string; retryCount: number; maxRetries: number },
    error: unknown,
  ): Promise<void> {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const newRetryCount = event.retryCount + 1;

    if (newRetryCount >= event.maxRetries) {
      // Max retries exceeded — mark as FAILED
      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxStatus.FAILED,
          retryCount: newRetryCount,
          lastError: errorMessage,
        },
      });

      this.logger.error(
        `Outbox event FAILED permanently: ${event.id}. Error: ${errorMessage}`,
      );
    } else {
      // Increment retry count — will be retried with backoff
      const backoffDelay = Math.min(
        this.BASE_DELAY_MS * Math.pow(2, newRetryCount),
        this.MAX_DELAY_MS,
      );

      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          retryCount: newRetryCount,
          lastError: errorMessage,
          // Push createdAt forward to implement backoff
          // (alternative: use a separate nextRetryAt field)
        },
      });

      this.logger.warn(
        `Outbox event retry ${newRetryCount}/${event.maxRetries}: ${event.id}. ` +
        `Next retry in ${backoffDelay}ms. Error: ${errorMessage}`,
      );
    }
  }
}
```

### 7.4.6 Cải tiến: Dùng nextRetryAt thay vì createdAt

Trong production, nên thêm field `nextRetryAt` vào OutboxEvent để xử lý backoff chính xác hơn:

```prisma
model OutboxEvent {
  // ... existing fields ...
  nextRetryAt   DateTime?    @map("next_retry_at") // When to retry next
  // ...

  @@index([status, nextRetryAt]) // Thay thế index [status, createdAt]
}
```

Query poll thay đổi:
```typescript
const events = await this.prisma.outboxEvent.findMany({
  where: {
    status: OutboxStatus.PENDING,
    OR: [
      { nextRetryAt: null }, // Never retried
      { nextRetryAt: { lte: new Date() } }, // Backoff elapsed
    ],
  },
  orderBy: { createdAt: 'asc' },
  take: 100,
});
```

Và khi retry:
```typescript
const backoffDelay = Math.min(
  this.BASE_DELAY_MS * Math.pow(2, newRetryCount),
  this.MAX_DELAY_MS,
);

await this.prisma.outboxEvent.update({
  where: { id: event.id },
  data: {
    retryCount: newRetryCount,
    lastError: errorMessage,
    nextRetryAt: new Date(Date.now() + backoffDelay),
  },
});
```

### 7.4.7 Outbox Cleanup — Dọn dẹp events đã publish

Bảng `outbox_events` sẽ phình to theo thời gian. Events đã PUBLISHED không còn cần thiết (trừ khi
muốn giữ cho audit — khi đó nên move sang bảng archive).

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';
import { OutboxStatus } from '@prisma/client';

@Injectable()
export class OutboxCleanupService {
  private readonly logger = new Logger(OutboxCleanupService.name);

  // Keep published events for 7 days, then delete
  private readonly RETENTION_DAYS = 7;

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupPublishedEvents(): Promise<void> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - this.RETENTION_DAYS);

    const { count } = await this.prisma.outboxEvent.deleteMany({
      where: {
        status: OutboxStatus.PUBLISHED,
        publishedAt: { lt: cutoff },
      },
    });

    this.logger.log(`Cleaned up ${count} published outbox events older than ${this.RETENTION_DAYS} days`);
  }
}
```

### 7.4.8 Outbox Pattern — So sánh với CDC (Change Data Capture)

| Tiêu chí | Outbox Pattern (polling) | CDC (Debezium + WAL) |
|---|---|---|
| **Độ phức tạp** | Thấp — chỉ cần 1 bảng + 1 cron job | Cao — cần Debezium, Kafka Connect, Kafka |
| **Latency** | ~1 giây (poll interval) | ~100ms (near real-time từ WAL) |
| **Infrastructure** | Không thêm gì — dùng DB sẵn có | Thêm Debezium + Kafka (3+ containers) |
| **Reliability** | At-least-once (cần idempotent consumer) | At-least-once (cần idempotent consumer) |
| **DB load** | Poll query mỗi 1 giây → minimal | Đọc WAL → zero extra DB load |
| **Phù hợp khi** | Team nhỏ, < 10K events/sec | Team lớn, > 10K events/sec, microservices |

**Quyết định cho Flash Sale project**: Dùng **Outbox Pattern (polling)** vì:
1. Team nhỏ, không muốn vận hành Debezium + Kafka
2. Latency 1 giây chấp nhận được cho order processing
3. Event volume < 10K/sec (kể cả Flash Sale peak)
4. Có thể upgrade lên CDC sau nếu cần

### 7.4.9 At-Least-Once Delivery — Tại sao consumer phải idempotent?

Outbox Pattern đảm bảo **at-least-once delivery**, không phải exactly-once. Có 2 kịch bản gây duplicate:

**Kịch bản 1: Publish thành công nhưng mark PUBLISHED fail**
```
1. Poll event #123 → status: PENDING
2. Publish to RabbitMQ → ✅ (message đã vào queue)
3. UPDATE outbox SET status = PUBLISHED → ❌ (DB timeout)
4. Lần poll tiếp theo → event #123 vẫn PENDING → publish LẦN 2
```

**Kịch bản 2: Consumer crash giữa chừng**
```
1. Consumer nhận event #123 từ RabbitMQ
2. Consumer xử lý 50% → crash
3. RabbitMQ không nhận ACK → re-deliver event #123
4. Consumer mới nhận event #123 LẦN 2
```

→ Consumer **PHẢI** idempotent: xử lý cùng event 2 lần cho kết quả giống xử lý 1 lần.

Cách làm: kiểm tra `eventId` trước khi xử lý:
```typescript
async handleEvent(event: OrderEvent) {
  // Idempotency check: skip if already processed
  const existing = await this.prisma.processedEvent.findUnique({
    where: { eventId: event.eventId },
  });
  if (existing) {
    this.logger.debug(`Event ${event.eventId} already processed, skipping`);
    return;
  }

  // Process event
  await this.processOrder(event);

  // Mark as processed
  await this.prisma.processedEvent.create({
    data: { eventId: event.eventId, processedAt: new Date() },
  });
}
```

---

## 7.5 Idempotency — Chống duplicate request

### 7.5.1 Tại sao cần Idempotency trong e-commerce?

Kịch bản thực tế:
1. Khách bấm "Thanh toán" → request gửi đi → mạng chậm, không thấy phản hồi
2. Khách bấm lại "Thanh toán" → request thứ 2 gửi đi
3. Request 1 xử lý xong → tạo đơn #1
4. Request 2 xử lý xong → tạo đơn #2 (DUPLICATE!)

Khách đặt 1 lần nhưng bị tạo 2 đơn, bị trừ tiền 2 lần → khiếu nại → mất uy tín.

**Idempotency** đảm bảo: gửi cùng 1 request N lần, kết quả giống gửi 1 lần.

### 7.5.2 Prisma Schema — IdempotencyKey

**File**: `backend/prisma/models/idempotency.prisma` — FILE MỚI

```prisma
model IdempotencyKey {
  key          String    @id                           // Client-generated UUID
  userId       String    @map("user_id")              // Bound to specific user
  endpoint     String                                  // "POST /checkout", "POST /orders/:id/cancel"
  method       String    @default("POST")              // HTTP method
  statusCode   Int?      @map("status_code")           // Cached response HTTP status
  responseBody Json?     @map("response_body")         // Cached response body
  requestHash  String?   @map("request_hash")          // SHA-256 of request body for verification
  lockedAt     DateTime? @map("locked_at")             // When processing started
  lockedBy     String?   @map("locked_by")             // Instance ID that acquired the lock
  completedAt  DateTime? @map("completed_at")          // When processing completed
  expiresAt    DateTime  @map("expires_at")            // Auto-cleanup threshold
  createdAt    DateTime  @default(now()) @map("created_at")

  @@map("idempotency_keys")
  @@index([userId])                                    // Find all keys for a user
  @@index([expiresAt])                                 // Cleanup cron query
}
```

### 7.5.3 Tại sao thiết kế như vậy?

**`key` là PK (Primary Key)**:
- Client tạo UUID trước khi gửi request, đặt vào header `Idempotency-Key`
- PK tự động có unique index → INSERT sẽ fail nếu key đã tồn tại → DB đảm bảo uniqueness

**`requestHash` — Verify request body consistency**:
- Nếu client gửi key giống nhưng body khác → đây là lỗi implementation, không phải retry
- Hash request body bằng SHA-256, compare với hash đã lưu
- Nếu khác → reject với 422 Unprocessable Entity

**`lockedAt` + `lockedBy` — Distributed lock**:
- Khi bắt đầu xử lý, set `lockedAt = now()`, `lockedBy = instanceId`
- Nếu request thứ 2 đến khi request 1 đang xử lý → thấy `lockedAt` → trả về 409 Conflict
- Lock timeout: nếu `lockedAt` quá 60 giây mà chưa `completedAt` → lock expired, cho phép retry

**`expiresAt` — Auto-cleanup**:
- Set `expiresAt = now() + 24h` khi tạo
- Cron job xóa expired keys → bảng không phình to

### 7.5.4 IdempotencyGuard — NestJS Guard

**File**: `backend/src/modules/idempotency/idempotency.guard.ts`

```typescript
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ConflictException,
  UnprocessableEntityException,
  Logger,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { Request, Response } from 'express';

const IDEMPOTENCY_HEADER = 'idempotency-key';
const LOCK_TIMEOUT_MS = 60_000; // 60 seconds
const KEY_TTL_HOURS = 24;

@Injectable()
export class IdempotencyGuard implements CanActivate {
  private readonly logger = new Logger(IdempotencyGuard.name);
  private readonly instanceId = `instance-${process.pid}-${Date.now()}`;

  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    // 1. Extract idempotency key from header
    const idempotencyKey = request.headers[IDEMPOTENCY_HEADER] as string;
    if (!idempotencyKey) {
      // No idempotency key — proceed normally (non-idempotent request)
      return true;
    }

    const userId = (request as any).user?.id;
    if (!userId) {
      return true; // Unauthenticated — skip idempotency
    }

    const endpoint = `${request.method} ${request.route?.path ?? request.path}`;
    const requestHash = this.hashBody(request.body);

    // 2. Try to find existing key
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { key: idempotencyKey },
    });

    if (existing) {
      return this.handleExistingKey(existing, userId, requestHash, response);
    }

    // 3. Create new key with lock
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          key: idempotencyKey,
          userId,
          endpoint,
          requestHash,
          lockedAt: new Date(),
          lockedBy: this.instanceId,
          expiresAt: new Date(Date.now() + KEY_TTL_HOURS * 60 * 60 * 1000),
        },
      });
    } catch (error: any) {
      // Unique constraint violation — another request created the key first
      if (error.code === 'P2002') {
        const existing = await this.prisma.idempotencyKey.findUnique({
          where: { key: idempotencyKey },
        });
        if (existing) {
          return this.handleExistingKey(existing, userId, requestHash, response);
        }
      }
      throw error;
    }

    // 4. Store key in request for response interceptor to use
    (request as any).__idempotencyKey = idempotencyKey;

    return true;
  }

  private async handleExistingKey(
    existing: any,
    userId: string,
    requestHash: string,
    response: Response,
  ): Promise<boolean> {
    // Security: key must belong to same user
    if (existing.userId !== userId) {
      throw new UnprocessableEntityException(
        'Idempotency key belongs to a different user',
      );
    }

    // Verify request body matches
    if (existing.requestHash && existing.requestHash !== requestHash) {
      throw new UnprocessableEntityException(
        'Idempotency key was used with a different request body',
      );
    }

    // If already completed — return cached response
    if (existing.completedAt && existing.responseBody) {
      this.logger.debug(
        `Returning cached response for idempotency key: ${existing.key}`,
      );
      response
        .status(existing.statusCode ?? 200)
        .json(existing.responseBody);
      return false; // Prevent controller execution
    }

    // If still processing — check lock timeout
    if (existing.lockedAt) {
      const lockAge = Date.now() - existing.lockedAt.getTime();
      if (lockAge < LOCK_TIMEOUT_MS) {
        throw new ConflictException(
          'Request is currently being processed. Please wait.',
        );
      }
      // Lock expired — allow retry by updating lock
      await this.prisma.idempotencyKey.update({
        where: { key: existing.key },
        data: {
          lockedAt: new Date(),
          lockedBy: this.instanceId,
        },
      });
      return true;
    }

    return true;
  }

  private hashBody(body: any): string {
    const json = JSON.stringify(body ?? {});
    return createHash('sha256').update(json).digest('hex');
  }
}
```

### 7.5.5 IdempotencyInterceptor — Cache response

Guard chặn request trùng, nhưng cần Interceptor để **lưu response** sau khi controller xử lý xong:

**File**: `backend/src/modules/idempotency/idempotency.interceptor.ts`

```typescript
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { Request, Response } from 'express';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const idempotencyKey = (request as any).__idempotencyKey;

    if (!idempotencyKey) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: async (responseBody) => {
          // Cache successful response
          try {
            await this.prisma.idempotencyKey.update({
              where: { key: idempotencyKey },
              data: {
                statusCode: response.statusCode,
                responseBody: responseBody ?? null,
                completedAt: new Date(),
              },
            });
          } catch (error) {
            this.logger.error(
              `Failed to cache idempotency response: ${idempotencyKey}`,
              error,
            );
          }
        },
        error: async (error) => {
          // Release lock on error — allow retry
          try {
            await this.prisma.idempotencyKey.update({
              where: { key: idempotencyKey },
              data: {
                lockedAt: null,
                lockedBy: null,
                lastError: error.message ?? 'Unknown error',
              },
            });
          } catch (updateError) {
            this.logger.error(
              `Failed to release idempotency lock: ${idempotencyKey}`,
              updateError,
            );
          }
        },
      }),
    );
  }
}
```

Lưu ý: Schema `IdempotencyKey` cần thêm field `lastError` nếu muốn track lỗi. Hoặc bỏ qua — không
bắt buộc.

### 7.5.6 Idempotency Cleanup Cron

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class IdempotencyCleanupService {
  private readonly logger = new Logger(IdempotencyCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredKeys(): Promise<void> {
    const { count } = await this.prisma.idempotencyKey.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
      },
    });

    if (count > 0) {
      this.logger.log(`Cleaned up ${count} expired idempotency keys`);
    }
  }
}
```

### 7.5.7 Áp dụng Idempotency cho endpoint nào?

| Endpoint | Cần Idempotency? | Lý do |
|---|---|---|
| `POST /checkout` | ✅ BẮT BUỘC | Tạo đơn hàng + reserve stock — duplicate = tạo 2 đơn |
| `POST /orders/:id/cancel` | ✅ BẮT BUỘC | Cancel + release stock — duplicate = release stock 2 lần |
| `POST /payments` | ✅ BẮT BUỘC | Tạo payment — duplicate = charge 2 lần |
| `GET /orders` | ❌ | Read-only — tự nhiên idempotent |
| `GET /orders/:id` | ❌ | Read-only |
| `PATCH /orders/:id/confirm` | ⚠️ Nên có | Transition idempotent (reject nếu đã transition) nhưng outbox event có thể duplicate |

### 7.5.8 Client-side Implementation

Frontend cần tạo idempotency key trước khi gửi request:

```typescript
// Frontend: utils/idempotency.ts
import { v4 as uuidv4 } from 'uuid';

/**
 * Generate a unique idempotency key for the request.
 * Store in sessionStorage so retry uses the same key.
 */
export function getIdempotencyKey(action: string): string {
  const storageKey = `idem_${action}`;
  let key = sessionStorage.getItem(storageKey);
  if (!key) {
    key = uuidv4();
    sessionStorage.setItem(storageKey, key);
  }
  return key;
}

/**
 * Clear the idempotency key after successful request.
 */
export function clearIdempotencyKey(action: string): void {
  sessionStorage.removeItem(`idem_${action}`);
}

// Usage:
const key = getIdempotencyKey('checkout');
await fetch('/api/checkout', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Idempotency-Key': key,
  },
  body: JSON.stringify(checkoutData),
});
clearIdempotencyKey('checkout');
```

---

## 7.6 Multi-seller Order Splitting

### 7.6.1 Vấn đề: 1 checkout, N sellers

Trong Shopee/Lazada, giỏ hàng có thể chứa sản phẩm từ nhiều shop:
- Áo từ Shop A
- Quần từ Shop B
- Giày từ Shop C

Khi checkout, **không thể tạo 1 Order chứa cả 3 shop** vì:
1. Mỗi shop xử lý đơn hàng riêng biệt (đóng gói, vận chuyển khác nhau)
2. Mỗi shop có shipping fee riêng
3. Seller chỉ thấy đơn hàng của shop mình — không thấy đơn hàng shop khác
4. Dispute/refund có thể xảy ra cho từng shop riêng

→ **Giải pháp**: Tạo N Order riêng biệt, liên kết bằng `groupId`.

### 7.6.2 groupId — Mối nối giữa N Orders và 1 Payment

```
Checkout request (3 shops) → groupId = "grp-uuid-1"
    │
    ├─ Order #1: shopId = "shop-A", groupId = "grp-uuid-1"
    ├─ Order #2: shopId = "shop-B", groupId = "grp-uuid-1"
    └─ Order #3: shopId = "shop-C", groupId = "grp-uuid-1"
    │
    ▼
Payment: groupId = "grp-uuid-1", amount = sum(Order#1 + #2 + #3)
    │
    ▼ (payment success)
    │
    ├─ Order #1: PENDING → PAID
    ├─ Order #2: PENDING → PAID
    └─ Order #3: PENDING → PAID
```

### 7.6.3 Implementation — Checkout tạo N Orders

```typescript
// checkout.service.ts (simplified — Phase 6 creates this, Phase 7 extends)

async checkout(userId: string, dto: CheckoutDto): Promise<CheckoutResult> {
  const groupId = uuidv4();

  return this.prisma.$transaction(async (tx) => {
    // 1. Get cart items grouped by shop
    const cartItems = await this.getSelectedCartItems(tx, userId);
    const itemsByShop = this.groupByShop(cartItems);

    const orders: Order[] = [];

    for (const [shopId, items] of Object.entries(itemsByShop)) {
      // 2. Calculate totals per shop
      const subTotal = items.reduce(
        (sum, item) => sum.add(item.price.mul(item.quantity)),
        new Decimal(0),
      );
      const shippingFee = await this.calculateShipping(shopId, items);
      const discount = await this.calculateDiscount(shopId, items, dto.couponCode);
      const totalPrice = subTotal.add(shippingFee).sub(discount);

      // 3. Create order for this shop
      const order = await tx.order.create({
        data: {
          orderNumber: this.generateOrderNumber(),
          groupId,
          userId,
          shopId,
          shopName: items[0].shopName,
          subTotal,
          shippingFee,
          discount,
          totalPrice,
          currencyCode: 'VND',
          status: 'PENDING',
          idempotencyKey: dto.idempotencyKey
            ? `${dto.idempotencyKey}_${shopId}`
            : null,
          items: {
            create: items.map((item) => ({
              skuId: item.skuId,
              skuInfo: item.skuInfo,
              productImg: item.productImg,
              price: item.price,
              quantity: item.quantity,
            })),
          },
        },
        include: { items: true },
      });

      orders.push(order);

      // 4. Reserve stock for all items in this order
      for (const item of items) {
        const inventory = await tx.inventory.findUnique({
          where: { skuId: item.skuId },
        });
        const isFlash = inventory?.isFlashSale ?? false;

        // Atomic conditional update
        const reserveResult = isFlash
          ? await tx.$executeRaw`
              UPDATE inventories
              SET flash_sale_reserved = flash_sale_reserved + ${item.quantity},
                  updated_at = NOW()
              WHERE sku_id = ${item.skuId}
                AND is_flash_sale = true
                AND (flash_sale_stock - flash_sale_reserved) >= ${item.quantity}
            `
          : await tx.$executeRaw`
              UPDATE inventories
              SET reserved_stock = reserved_stock + ${item.quantity},
                  updated_at = NOW()
              WHERE sku_id = ${item.skuId}
                AND (total_stock - reserved_stock) >= ${item.quantity}
            `;

        if (reserveResult === 0) {
          // Transaction will rollback — ALL orders for ALL shops cancelled
          throw new BadRequestException(
            `Sản phẩm "${item.skuInfo?.name ?? item.skuId}" đã hết hàng`,
          );
        }
      }

      // 5. Insert outbox event per order
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'order.placed',
          payload: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            groupId,
            userId,
            shopId,
            totalPrice: totalPrice.toString(),
            items: items.map((i) => ({
              skuId: i.skuId,
              quantity: i.quantity,
            })),
          },
        },
      });
    }

    // 6. Insert initial status history for each order
    for (const order of orders) {
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: 'PENDING',
          toStatus: 'PENDING',
          reason: 'Order created via checkout',
          changedBy: userId,
        },
      });
    }

    return {
      groupId,
      orders: orders.map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        shopName: o.shopName,
        totalPrice: o.totalPrice.toString(),
      })),
      totalAmount: orders
        .reduce((sum, o) => sum.add(o.totalPrice), new Decimal(0))
        .toString(),
    };
  }, {
    timeout: 15000, // 15s timeout for complex transaction
  });
}

private groupByShop(items: CartItem[]): Record<string, CartItem[]> {
  return items.reduce((acc, item) => {
    if (!acc[item.shopId]) acc[item.shopId] = [];
    acc[item.shopId].push(item);
    return acc;
  }, {} as Record<string, CartItem[]>);
}

private generateOrderNumber(): string {
  // Format: FS + date(YYMMDD) + random(6 digits)
  const date = new Date();
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const rand = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
  return `FS${yy}${mm}${dd}${rand}`;
}
```

### 7.6.4 Payment Success → Update tất cả Orders trong group

```typescript
// payment.consumer.ts (Phase 8 sẽ implement đầy đủ, đây là skeleton)

async handlePaymentCompleted(event: PaymentCompletedEvent) {
  const { groupId, paymentId } = event;

  // Find all orders in this payment group
  const orders = await this.prisma.order.findMany({
    where: { groupId, status: 'PENDING' },
    include: { items: true },
  });

  // Transition each order to PAID
  for (const order of orders) {
    await this.orderService.transition(
      order.id,
      OrderStatus.PAID,
      'SYSTEM',
      `Payment ${paymentId} completed`,
      { paymentId },
    );
  }
}
```

### 7.6.5 Idempotency Key cho Multi-seller Checkout

Vấn đề: Client gửi 1 idempotency key, nhưng tạo N orders. Nếu transaction fail giữa chừng
(Order #1 tạo xong, Order #2 fail), retry sẽ tạo lại cả 2 → Order #1 bị duplicate.

Giải pháp đã áp dụng trong code trên:
```typescript
idempotencyKey: dto.idempotencyKey
  ? `${dto.idempotencyKey}_${shopId}`
  : null,
```

Mỗi Order có idempotency key riêng = `clientKey_shopId`. Kết hợp với `@unique` constraint trên
`idempotencyKey` trong schema Order → **DB reject duplicate** ngay cả khi transaction retry.

Nhưng quan trọng hơn: toàn bộ checkout nằm trong **1 transaction**, nên nếu bất kỳ Order nào fail
→ **toàn bộ rollback** → không có partial state.

---

## 7.7 Auto-cancel Expired Orders

### 7.7.1 Tại sao cần auto-cancel?

Khi khách tạo đơn (PENDING), stock đã bị reserve. Nếu khách không thanh toán:
- Stock bị khóa vĩnh viễn → seller mất cơ hội bán cho người khác
- Trong Flash Sale, 100 suất bị 50 người "xí chỗ" rồi không mua → chỉ bán được 50

→ Cần timeout: nếu PENDING quá 30 phút (hoặc thời gian payment expire) → tự động cancel + release stock.

### 7.7.2 Implementation — Cron Job

**File**: `backend/src/modules/order/order-expiry.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';
import { OrderStatus } from '@prisma/client';
import { OrderService } from './order.service';
import { StockService } from '../stock/stock.service';

@Injectable()
export class OrderExpiryService {
  private readonly logger = new Logger(OrderExpiryService.name);

  // Orders pending for more than 30 minutes are expired
  private readonly EXPIRY_MINUTES = 30;

  // Process in batches to avoid long-running transactions
  private readonly BATCH_SIZE = 50;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderService: OrderService,
    private readonly stockService: StockService,
  ) {}

  /**
   * Run every minute: find expired PENDING orders and cancel them.
   * Uses cursor-based pagination to handle large numbers of expired orders.
   */
  @Cron('*/1 * * * *') // Every 1 minute
  async cancelExpiredOrders(): Promise<void> {
    const expiryThreshold = new Date(
      Date.now() - this.EXPIRY_MINUTES * 60 * 1000,
    );

    let totalCancelled = 0;
    let hasMore = true;
    let cursor: string | undefined;

    while (hasMore) {
      // Find batch of expired orders
      const expiredOrders = await this.prisma.order.findMany({
        where: {
          status: OrderStatus.PENDING,
          createdAt: { lt: expiryThreshold },
        },
        include: {
          items: true,
        },
        take: this.BATCH_SIZE,
        ...(cursor
          ? { cursor: { id: cursor }, skip: 1 }
          : {}),
        orderBy: { createdAt: 'asc' },
      });

      if (expiredOrders.length === 0) {
        hasMore = false;
        break;
      }

      cursor = expiredOrders[expiredOrders.length - 1].id;

      for (const order of expiredOrders) {
        try {
          // 1. Transition order to CANCELLED
          await this.orderService.transition(
            order.id,
            OrderStatus.CANCELLED,
            'SYSTEM',
            `Payment timeout: order pending for over ${this.EXPIRY_MINUTES} minutes`,
          );

          // 2. Release reserved stock
          const releaseItems = order.items.map((item) => ({
            skuId: item.skuId,
            quantity: item.quantity,
            // TODO: determine if flash sale from inventory lookup
          }));
          await this.stockService.releaseMultiple(releaseItems);

          totalCancelled++;
        } catch (error) {
          // Log and continue — don't let one failed order block the batch
          this.logger.error(
            `Failed to cancel expired order ${order.id}: ${error.message}`,
          );
        }
      }

      if (expiredOrders.length < this.BATCH_SIZE) {
        hasMore = false;
      }
    }

    if (totalCancelled > 0) {
      this.logger.log(`Auto-cancelled ${totalCancelled} expired orders`);
    }
  }
}
```

### 7.7.3 Tại sao dùng Cron thay vì BullMQ Delayed Job?

| Tiêu chí | Cron (poll mỗi phút) | BullMQ Delayed Job |
|---|---|---|
| **Triển khai** | Đơn giản — 1 decorator `@Cron` | Phức tạp — cần enqueue job khi tạo order |
| **Chính xác** | Sai lệch tối đa 1 phút | Chính xác đến giây |
| **Khôi phục sau crash** | Tự động — cron chạy lại, pick up expired orders | Cần Redis persistence — nếu Redis mất data, job mất |
| **Scale** | Cần distributed lock nếu chạy nhiều instance | BullMQ tự handle (1 worker pick up) |
| **Phù hợp** | Khi delay tolerance 1 phút OK | Khi cần chính xác giây |

**Quyết định**: Dùng Cron vì:
- Sai lệch 1 phút không ảnh hưởng (đơn hàng expiry 30 phút, 31 phút cũng OK)
- Đơn giản hơn nhiều — không cần quản lý job queue riêng cho expiry
- Tự phục hồi sau crash — không phụ thuộc Redis state

### 7.7.4 Vấn đề: Cron chạy trên nhiều instance

Nếu deploy 3 instance NestJS, cron chạy trên cả 3 → 3 instance cùng cancel 1 order.

**Giải pháp 1: Distributed Lock (Redis)**

```typescript
@Cron('*/1 * * * *')
async cancelExpiredOrders(): Promise<void> {
  // Acquire distributed lock
  const lock = await this.redis.set(
    'lock:order-expiry',
    this.instanceId,
    'EX', 55, // Lock expires in 55 seconds (before next cron tick)
    'NX', // Only set if not exists
  );

  if (!lock) {
    // Another instance is handling this
    return;
  }

  try {
    // ... cancel logic ...
  } finally {
    // Release lock (only if we own it)
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    await this.redis.eval(script, 1, 'lock:order-expiry', this.instanceId);
  }
}
```

**Giải pháp 2: PostgreSQL Advisory Lock**

```typescript
@Cron('*/1 * * * *')
async cancelExpiredOrders(): Promise<void> {
  // Try to acquire advisory lock (non-blocking)
  const [{ acquired }] = await this.prisma.$queryRaw<[{ acquired: boolean }]>`
    SELECT pg_try_advisory_lock(hashtext('order-expiry-cron')) as acquired
  `;

  if (!acquired) return;

  try {
    // ... cancel logic ...
  } finally {
    await this.prisma.$queryRaw`
      SELECT pg_advisory_unlock(hashtext('order-expiry-cron'))
    `;
  }
}
```

**Khuyến nghị**: Dùng Redis distributed lock vì project đã có Redis. Advisory lock cũng tốt nhưng
cần cẩn thận quản lý connection (advisory lock gắn với session).

### 7.7.5 Alternative: BullMQ Delayed Job (nếu cần chính xác)

```typescript
// Khi tạo order → enqueue delayed job
async createOrder(...) {
  const order = await this.prisma.order.create(...);

  // Schedule cancellation after 30 minutes
  await this.expiryQueue.add(
    'cancel-expired-order',
    { orderId: order.id },
    {
      delay: 30 * 60 * 1000, // 30 minutes
      removeOnComplete: true,
      removeOnFail: false,
      jobId: `expire-${order.id}`, // Prevent duplicate jobs
    },
  );
}

// Job processor
@Processor('order-expiry')
export class OrderExpiryProcessor {
  @Process('cancel-expired-order')
  async handleExpiry(job: Job<{ orderId: string }>) {
    const order = await this.prisma.order.findUnique({
      where: { id: job.data.orderId },
    });

    // Check if still PENDING (might have been paid in the meantime)
    if (order?.status !== 'PENDING') {
      return; // Already transitioned — skip
    }

    await this.orderService.transition(
      order.id,
      OrderStatus.CANCELLED,
      'SYSTEM',
      'Payment timeout',
    );

    // Release stock...
  }
}

// Khi payment success → remove scheduled cancellation
async handlePaymentSuccess(orderId: string) {
  await this.expiryQueue.remove(`expire-${orderId}`);
}
```

---

## 7.8 RabbitMQ Infrastructure

### 7.8.1 Tại sao RabbitMQ thay vì Kafka?

| Tiêu chí | RabbitMQ | Kafka |
|---|---|---|
| **Use case chính** | Message queue — routing, work queue, RPC | Event streaming — log, replay, analytics |
| **Delivery** | At-least-once, at-most-once | At-least-once (có exactly-once cho Kafka Streams) |
| **Message ordering** | Per-queue FIFO | Per-partition ordering |
| **Consumer model** | Push (RabbitMQ push đến consumer) | Pull (consumer pull từ partition) |
| **Message replay** | Không — message bị xóa sau ACK | Có — message lưu trên disk, replay bất cứ lúc nào |
| **Complexity** | Đơn giản — 1 container, quản lý qua UI | Phức tạp — ZooKeeper/KRaft, partition rebalancing |
| **Latency** | ~1ms | ~5-10ms |
| **Throughput** | ~50K msg/sec (đủ cho Flash Sale) | ~1M msg/sec |

**Quyết định**: RabbitMQ vì:
1. Order processing cần **routing** (order events → stock queue, notification queue, seller queue)
2. Không cần replay — outbox table đã lưu event history
3. Đơn giản vận hành — 1 container Docker, Web UI quản lý
4. Throughput 50K msg/sec đủ cho project scale hiện tại

### 7.8.2 Exchange + Queue Topology

```
                    ┌─────────────────────────────┐
                    │  order.events (topic exchange)│
                    └──────┬──────────┬───────────┘
                           │          │           │
              routing key: │          │           │
              order.*      │    order.cancelled    │  order.shipped
                           │    order.refunded     │  order.delivered
                           ▼                       ▼
               ┌────────────────────┐  ┌──────────────────────┐
               │ stock-reservation  │  │ seller-notification  │
               │      queue         │  │       queue          │
               └────────┬───────────┘  └──────────┬───────────┘
                        │                         │
                        ▼                         ▼
              StockReservation            SellerNotification
                Consumer                     Consumer
                           │
                           │  order.placed
                           │  order.paid
                           ▼
               ┌────────────────────┐
               │ order-confirmation │
               │       queue        │
               └────────┬───────────┘
                        │
                        ▼
               OrderConfirmation
                  Consumer
```

### 7.8.3 RabbitMQ Module Setup

**File**: `backend/src/modules/rabbitmq/rabbitmq.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Module({
  imports: [
    RabbitMQModule.forRootAsync(RabbitMQModule, {
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        exchanges: [
          {
            name: 'order.events',
            type: 'topic',
            options: { durable: true },
          },
          {
            name: 'payment.events',
            type: 'topic',
            options: { durable: true },
          },
          {
            // Dead letter exchange for failed messages
            name: 'dlx.order.events',
            type: 'topic',
            options: { durable: true },
          },
        ],
        uri: config.get<string>('RABBITMQ_URI', 'amqp://guest:guest@localhost:5672'),
        connectionInitOptions: { wait: true, timeout: 10000 },
        enableControllerDiscovery: true,
        channels: {
          'channel-publisher': {
            prefetchCount: 1,
            default: true,
          },
          'channel-consumer': {
            prefetchCount: 10, // Process 10 messages concurrently
          },
        },
      }),
    }),
  ],
  exports: [RabbitMQModule],
})
export class RabbitMqModule {}
```

### 7.8.4 Queue Bindings và Dead Letter Exchange

```typescript
// Queue definitions with DLX (Dead Letter Exchange)

const QUEUE_DEFINITIONS = {
  stockReservation: {
    name: 'stock-reservation',
    exchange: 'order.events',
    routingKey: 'order.#', // Receive all order events
    options: {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': 'dlx.order.events',
        'x-dead-letter-routing-key': 'dlx.stock-reservation',
        'x-message-ttl': 300000, // 5 minutes TTL
      },
    },
  },
  sellerNotification: {
    name: 'seller-notification',
    exchange: 'order.events',
    routingKey: 'order.placed,order.cancelled', // Selective routing
    options: {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': 'dlx.order.events',
        'x-dead-letter-routing-key': 'dlx.seller-notification',
      },
    },
  },
  orderConfirmation: {
    name: 'order-confirmation',
    exchange: 'order.events',
    routingKey: 'order.paid',
    options: {
      durable: true,
    },
  },
};
```

### 7.8.5 Dead Letter Exchange (DLX) — Tại sao cần?

Khi consumer xử lý message fail (ví dụ: bug trong code, DB down), có 3 lựa chọn:
1. **Retry vô hạn** → queue bị stuck, message mới không được xử lý
2. **Discard** → mất event, data inconsistent
3. **Move to DLX** → message chuyển sang dead letter queue, xử lý riêng (manual/alert)

DLX là lựa chọn tốt nhất cho production:
- Message không mất
- Queue chính không bị stuck
- Ops team nhận alert, kiểm tra dead letter queue, fix bug, replay message

### 7.8.6 Consumers

**File**: `backend/src/modules/order/consumers/stock-reservation.consumer.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { RabbitSubscribe, Nack } from '@golevelup/nestjs-rabbitmq';
import { StockService } from '../../stock/stock.service';
import { PrismaService } from '@/prisma/prisma.service';

interface OrderEvent {
  eventId: string;
  eventType: string;
  aggregateId: string;
  payload: {
    orderId: string;
    items: Array<{ skuId: string; quantity: number }>;
    [key: string]: any;
  };
}

@Injectable()
export class StockReservationConsumer {
  private readonly logger = new Logger(StockReservationConsumer.name);

  constructor(
    private readonly stockService: StockService,
    private readonly prisma: PrismaService,
  ) {}

  @RabbitSubscribe({
    exchange: 'order.events',
    routingKey: 'order.cancelled',
    queue: 'stock-reservation',
    queueOptions: {
      durable: true,
      channel: 'channel-consumer',
    },
  })
  async handleOrderCancelled(event: OrderEvent): Promise<void | Nack> {
    this.logger.log(
      `Handling order.cancelled: orderId=${event.payload.orderId}`,
    );

    try {
      // Idempotency: check if already processed
      const processed = await this.isEventProcessed(event.eventId);
      if (processed) {
        this.logger.debug(`Event ${event.eventId} already processed, skipping`);
        return; // ACK — don't reprocess
      }

      // Release stock for all items
      await this.stockService.releaseMultiple(
        event.payload.items.map((item) => ({
          skuId: item.skuId,
          quantity: item.quantity,
        })),
      );

      // Mark event as processed
      await this.markEventProcessed(event.eventId);

      this.logger.log(
        `Stock released for cancelled order: ${event.payload.orderId}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to handle order.cancelled: ${error.message}`,
        error.stack,
      );
      // Return Nack to requeue the message for retry
      return new Nack(true); // requeue = true
    }
  }

  @RabbitSubscribe({
    exchange: 'order.events',
    routingKey: 'order.refunded',
    queue: 'stock-reservation',
    queueOptions: {
      durable: true,
      channel: 'channel-consumer',
    },
  })
  async handleOrderRefunded(event: OrderEvent): Promise<void | Nack> {
    this.logger.log(
      `Handling order.refunded: orderId=${event.payload.orderId}`,
    );

    try {
      const processed = await this.isEventProcessed(event.eventId);
      if (processed) return;

      // Release stock for refunded items
      await this.stockService.releaseMultiple(
        event.payload.items.map((item) => ({
          skuId: item.skuId,
          quantity: item.quantity,
        })),
      );

      await this.markEventProcessed(event.eventId);
    } catch (error) {
      this.logger.error(
        `Failed to handle order.refunded: ${error.message}`,
      );
      return new Nack(true);
    }
  }

  // Idempotency helpers — use a processed_events table
  private async isEventProcessed(eventId: string): Promise<boolean> {
    // Use raw query for simple check — no need for full Prisma model
    const result = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) as count FROM processed_events WHERE event_id = ${eventId}
    `;
    return Number(result[0]?.count) > 0;
  }

  private async markEventProcessed(eventId: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO processed_events (event_id, processed_at)
      VALUES (${eventId}, NOW())
      ON CONFLICT (event_id) DO NOTHING
    `;
  }
}
```

**File**: `backend/src/modules/order/consumers/seller-notification.consumer.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { RabbitSubscribe, Nack } from '@golevelup/nestjs-rabbitmq';

interface OrderEvent {
  eventId: string;
  eventType: string;
  payload: {
    orderId: string;
    orderNumber: string;
    shopId: string;
    totalPrice: string;
    [key: string]: any;
  };
}

@Injectable()
export class SellerNotificationConsumer {
  private readonly logger = new Logger(SellerNotificationConsumer.name);

  @RabbitSubscribe({
    exchange: 'order.events',
    routingKey: 'order.placed',
    queue: 'seller-notification',
    queueOptions: {
      durable: true,
      channel: 'channel-consumer',
    },
  })
  async handleOrderPlaced(event: OrderEvent): Promise<void | Nack> {
    this.logger.log(
      `New order for shop ${event.payload.shopId}: #${event.payload.orderNumber}`,
    );

    try {
      // TODO (Phase 9): Send real notification to seller
      // For now, just log — Phase 9 will implement notification service
      this.logger.log(
        `[STUB] Notify seller of shop ${event.payload.shopId}: ` +
        `New order #${event.payload.orderNumber}, total: ${event.payload.totalPrice} VND`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to notify seller: ${error.message}`,
      );
      return new Nack(true);
    }
  }
}
```

### 7.8.7 ProcessedEvents — Bảng phụ cho consumer idempotency

Thêm vào `backend/prisma/models/outbox.prisma`:

```prisma
model ProcessedEvent {
  eventId     String   @id @map("event_id")
  processedAt DateTime @default(now()) @map("processed_at")

  @@map("processed_events")
}
```

Bảng này rất đơn giản — chỉ lưu eventId đã xử lý. Consumer kiểm tra trước khi xử lý để đảm bảo
idempotency.

**Cleanup**: Giống OutboxEvent, nên có cron job dọn dẹp ProcessedEvent cũ (giữ 30 ngày).

---

## 7.9 Order Module — Controller, Service, DTOs

### 7.9.1 Module Structure

```
backend/src/modules/order/
├── order.module.ts
├── order.controller.ts
├── order.service.ts
├── order-state-machine.ts
├── order-expiry.service.ts
├── dto/
│   ├── get-orders.dto.ts
│   ├── cancel-order.dto.ts
│   ├── confirm-order.dto.ts
│   └── ship-order.dto.ts
└── consumers/
    ├── stock-reservation.consumer.ts
    └── seller-notification.consumer.ts
```

### 7.9.2 DTOs

**File**: `backend/src/modules/order/dto/get-orders.dto.ts`

```typescript
import { IsOptional, IsEnum, IsString, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderStatus } from '@prisma/client';

export class GetOrdersDto {
  @IsOptional()
  @IsString()
  cursor?: string; // Last order ID for cursor-based pagination

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  @Type(() => Number)
  limit?: number = 20;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

export class GetShopOrdersDto extends GetOrdersDto {
  // shopId comes from authenticated seller's shop
  // Additional filter for seller view
  @IsOptional()
  @IsString()
  orderNumber?: string; // Search by order number
}
```

**File**: `backend/src/modules/order/dto/cancel-order.dto.ts`

```typescript
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CancelOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
```

**File**: `backend/src/modules/order/dto/confirm-order.dto.ts`

```typescript
import { IsOptional, IsString } from 'class-validator';

export class ConfirmOrderDto {
  @IsOptional()
  @IsString()
  note?: string; // Seller note when confirming order
}
```

**File**: `backend/src/modules/order/dto/ship-order.dto.ts`

```typescript
import { IsString, IsNotEmpty, IsOptional } from 'class-validator';

export class ShipOrderDto {
  @IsString()
  @IsNotEmpty()
  carrier: string; // "GHN", "GHTK", "J&T"

  @IsString()
  @IsNotEmpty()
  trackingNumber: string;

  @IsOptional()
  @IsString()
  note?: string;
}
```

### 7.9.3 OrderService — Đầy đủ

**File**: `backend/src/modules/order/order.service.ts`

```typescript
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { OrderStatus, Prisma } from '@prisma/client';
import {
  canTransition,
  getTransitionEventType,
  getValidTransitions,
} from './order-state-machine';
import { GetOrdersDto, GetShopOrdersDto } from './dto/get-orders.dto';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Atomic state transition — see section 7.1.5 for detailed explanation.
   */
  async transition(
    orderId: string,
    toStatus: OrderStatus,
    changedBy: string,
    reason?: string,
    metadata?: Record<string, unknown>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Lock row to prevent concurrent transitions
      const order = await tx.$queryRaw<
        { id: string; status: string; user_id: string; shop_id: string }[]
      >`
        SELECT id, status, user_id, shop_id
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `;

      if (!order.length) {
        throw new NotFoundException(`Order ${orderId} not found`);
      }

      const currentStatus = order[0].status as OrderStatus;

      if (!canTransition(currentStatus, toStatus)) {
        throw new BadRequestException(
          `Cannot transition order from ${currentStatus} to ${toStatus}. ` +
          `Valid transitions: ${getValidTransitions(currentStatus).join(', ') || 'none (terminal)'}`,
        );
      }

      // Update order
      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: { status: toStatus },
        include: { items: true },
      });

      // Insert history
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          fromStatus: currentStatus,
          toStatus,
          reason,
          changedBy,
          metadata: metadata ?? Prisma.DbNull,
        },
      });

      // Insert outbox event
      const eventType = getTransitionEventType(currentStatus, toStatus);
      if (eventType) {
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'Order',
            aggregateId: orderId,
            eventType,
            payload: {
              orderId: updatedOrder.id,
              orderNumber: updatedOrder.orderNumber,
              userId: updatedOrder.userId,
              shopId: updatedOrder.shopId,
              groupId: updatedOrder.groupId,
              fromStatus: currentStatus,
              toStatus,
              totalPrice: updatedOrder.totalPrice.toString(),
              currencyCode: updatedOrder.currencyCode,
              items: updatedOrder.items.map((item) => ({
                skuId: item.skuId,
                quantity: item.quantity,
                price: item.price.toString(),
              })),
              reason,
              changedBy,
              timestamp: new Date().toISOString(),
            },
          },
        });
      }

      return updatedOrder;
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  }

  /**
   * Get single order with items and status history.
   * Buyer can only see their own orders.
   */
  async getOrder(orderId: string, userId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        statusHistories: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            reason: true,
            createdAt: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    if (order.userId !== userId) {
      throw new ForbiddenException('You can only view your own orders');
    }

    return {
      ...order,
      totalPrice: order.totalPrice.toString(),
      subTotal: order.subTotal.toString(),
      shippingFee: order.shippingFee.toString(),
      discount: order.discount.toString(),
      items: order.items.map((item) => ({
        ...item,
        price: item.price.toString(),
      })),
    };
  }

  /**
   * Get orders for a buyer — cursor-based pagination.
   */
  async getOrders(userId: string, dto: GetOrdersDto) {
    const { cursor, limit = 20, status } = dto;

    const where: Prisma.OrderWhereInput = {
      userId,
      ...(status && { status }),
    };

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        items: {
          select: {
            id: true,
            skuId: true,
            skuInfo: true,
            productImg: true,
            price: true,
            quantity: true,
          },
        },
      },
      take: limit + 1, // Fetch one extra to determine hasMore
      ...(cursor
        ? { cursor: { id: cursor }, skip: 1 }
        : {}),
      orderBy: { createdAt: 'desc' },
    });

    const hasMore = orders.length > limit;
    const items = hasMore ? orders.slice(0, limit) : orders;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      data: items.map((order) => ({
        ...order,
        totalPrice: order.totalPrice.toString(),
        subTotal: order.subTotal.toString(),
        shippingFee: order.shippingFee.toString(),
        discount: order.discount.toString(),
        items: order.items.map((item) => ({
          ...item,
          price: item.price.toString(),
        })),
      })),
      pagination: {
        hasMore,
        nextCursor,
      },
    };
  }

  /**
   * Get orders for a seller's shop — cursor-based pagination.
   * Seller can filter by status and search by order number.
   */
  async getShopOrders(shopId: string, dto: GetShopOrdersDto) {
    const { cursor, limit = 20, status, orderNumber } = dto;

    const where: Prisma.OrderWhereInput = {
      shopId,
      ...(status && { status }),
      ...(orderNumber && {
        orderNumber: { contains: orderNumber, mode: 'insensitive' },
      }),
    };

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        items: {
          select: {
            id: true,
            skuId: true,
            skuInfo: true,
            productImg: true,
            price: true,
            quantity: true,
          },
        },
      },
      take: limit + 1,
      ...(cursor
        ? { cursor: { id: cursor }, skip: 1 }
        : {}),
      orderBy: { createdAt: 'desc' },
    });

    const hasMore = orders.length > limit;
    const items = hasMore ? orders.slice(0, limit) : orders;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      data: items.map((order) => ({
        ...order,
        totalPrice: order.totalPrice.toString(),
        subTotal: order.subTotal.toString(),
        shippingFee: order.shippingFee.toString(),
        discount: order.discount.toString(),
        items: order.items.map((item) => ({
          ...item,
          price: item.price.toString(),
        })),
      })),
      pagination: {
        hasMore,
        nextCursor,
      },
    };
  }

  /**
   * Get status timeline for an order.
   */
  async getTimeline(orderId: string, userId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    if (order.userId !== userId) {
      throw new ForbiddenException('You can only view your own orders');
    }

    return this.prisma.orderStatusHistory.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        reason: true,
        changedBy: true,
        createdAt: true,
      },
    });
  }

  /**
   * Get all orders in a group (for payment page display).
   */
  async getGroupOrders(groupId: string, userId: string) {
    const orders = await this.prisma.order.findMany({
      where: { groupId, userId },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });

    return orders.map((order) => ({
      ...order,
      totalPrice: order.totalPrice.toString(),
      subTotal: order.subTotal.toString(),
      shippingFee: order.shippingFee.toString(),
      discount: order.discount.toString(),
    }));
  }
}
```

### 7.9.4 OrderController

**File**: `backend/src/modules/order/order.controller.ts`

```typescript
import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Query,
  Body,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { OrderService } from './order.service';
import { StockService } from '../stock/stock.service';
import { GetOrdersDto, GetShopOrdersDto } from './dto/get-orders.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { ConfirmOrderDto } from './dto/confirm-order.dto';
import { ShipOrderDto } from './dto/ship-order.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { IdempotencyGuard } from '../idempotency/idempotency.guard';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OrderStatus } from '@prisma/client';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrderController {
  constructor(
    private readonly orderService: OrderService,
    private readonly stockService: StockService,
  ) {}

  /**
   * GET /orders — Buyer's order list (cursor-based pagination)
   */
  @Get()
  async getOrders(
    @CurrentUser('id') userId: string,
    @Query() dto: GetOrdersDto,
  ) {
    return this.orderService.getOrders(userId, dto);
  }

  /**
   * GET /orders/:id — Single order detail with items + timeline
   */
  @Get(':id')
  async getOrder(
    @Param('id', ParseUUIDPipe) orderId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.orderService.getOrder(orderId, userId);
  }

  /**
   * GET /orders/:id/timeline — Order status change history
   */
  @Get(':id/timeline')
  async getTimeline(
    @Param('id', ParseUUIDPipe) orderId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.orderService.getTimeline(orderId, userId);
  }

  /**
   * POST /orders/:id/cancel — Cancel an order (buyer or admin)
   * Idempotent — same cancel request returns same result.
   */
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(IdempotencyGuard)
  @UseInterceptors(IdempotencyInterceptor)
  async cancelOrder(
    @Param('id', ParseUUIDPipe) orderId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CancelOrderDto,
  ) {
    // Verify ownership
    const order = await this.orderService.getOrder(orderId, userId);

    // Transition to CANCELLED
    const updatedOrder = await this.orderService.transition(
      orderId,
      OrderStatus.CANCELLED,
      userId,
      dto.reason ?? 'Cancelled by buyer',
    );

    // Release stock immediately (don't wait for consumer)
    await this.stockService.releaseMultiple(
      order.items.map((item) => ({
        skuId: item.skuId,
        quantity: item.quantity,
      })),
    );

    return {
      message: 'Order cancelled successfully',
      order: updatedOrder,
    };
  }

  /**
   * PATCH /orders/:id/confirm — Seller confirms order (PAID → PROCESSING)
   */
  @Patch(':id/confirm')
  async confirmOrder(
    @Param('id', ParseUUIDPipe) orderId: string,
    @CurrentUser('id') sellerId: string,
    @Body() dto: ConfirmOrderDto,
  ) {
    // TODO: Verify seller owns the shop that this order belongs to
    // This requires looking up seller's shopId from the shop module
    return this.orderService.transition(
      orderId,
      OrderStatus.PROCESSING,
      sellerId,
      dto.note ?? 'Order confirmed by seller',
    );
  }

  /**
   * PATCH /orders/:id/ship — Seller marks order as shipped
   */
  @Patch(':id/ship')
  async shipOrder(
    @Param('id', ParseUUIDPipe) orderId: string,
    @CurrentUser('id') sellerId: string,
    @Body() dto: ShipOrderDto,
  ) {
    return this.orderService.transition(
      orderId,
      OrderStatus.SHIPPED,
      sellerId,
      `Shipped via ${dto.carrier}`,
      {
        carrier: dto.carrier,
        trackingNumber: dto.trackingNumber,
        note: dto.note,
      },
    );
  }

  /**
   * GET /orders/group/:groupId — All orders in a checkout group
   */
  @Get('group/:groupId')
  async getGroupOrders(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.orderService.getGroupOrders(groupId, userId);
  }

  // === Seller endpoints (mounted under different prefix in production) ===

  /**
   * GET /shop-orders — Seller's order management view
   */
  @Get('/shop/:shopId')
  async getShopOrders(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @CurrentUser('id') sellerId: string,
    @Query() dto: GetShopOrdersDto,
  ) {
    // TODO: Verify sellerId owns this shopId
    return this.orderService.getShopOrders(shopId, dto);
  }
}
```

### 7.9.5 OrderModule

**File**: `backend/src/modules/order/order.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { OrderExpiryService } from './order-expiry.service';
import { StockModule } from '../stock/stock.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { StockReservationConsumer } from './consumers/stock-reservation.consumer';
import { SellerNotificationConsumer } from './consumers/seller-notification.consumer';
import { PrismaModule } from '@/prisma/prisma.module';

@Module({
  imports: [
    PrismaModule,
    StockModule,
    IdempotencyModule,
    ScheduleModule.forRoot(),
  ],
  controllers: [OrderController],
  providers: [
    OrderService,
    OrderExpiryService,
    StockReservationConsumer,
    SellerNotificationConsumer,
  ],
  exports: [OrderService],
})
export class OrderModule {}
```

### 7.9.6 StockModule

**File**: `backend/src/modules/stock/stock.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { StockService } from './stock.service';
import { PrismaModule } from '@/prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [StockService],
  exports: [StockService],
})
export class StockModule {}
```

### 7.9.7 OutboxModule

**File**: `backend/src/modules/outbox/outbox.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { OutboxPublisherService } from './outbox-publisher.service';
import { OutboxCleanupService } from './outbox-cleanup.service';
import { PrismaModule } from '@/prisma/prisma.module';
import { RabbitMqModule } from '../rabbitmq/rabbitmq.module';

@Module({
  imports: [
    PrismaModule,
    RabbitMqModule,
    ScheduleModule.forRoot(),
  ],
  providers: [
    OutboxPublisherService,
    OutboxCleanupService,
  ],
  exports: [OutboxPublisherService],
})
export class OutboxModule {}
```

### 7.9.8 IdempotencyModule

**File**: `backend/src/modules/idempotency/idempotency.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { IdempotencyGuard } from './idempotency.guard';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyCleanupService } from './idempotency-cleanup.service';
import { PrismaModule } from '@/prisma/prisma.module';

@Module({
  imports: [
    PrismaModule,
    ScheduleModule.forRoot(),
  ],
  providers: [
    IdempotencyGuard,
    IdempotencyInterceptor,
    IdempotencyCleanupService,
  ],
  exports: [IdempotencyGuard, IdempotencyInterceptor],
})
export class IdempotencyModule {}
```

---

## 7.10 Testing Strategy

### 7.10.1 Unit Tests — State Machine

State Machine là pure function → unit test không cần mock:

```typescript
// order-state-machine.spec.ts

import {
  canTransition,
  getValidTransitions,
  isTerminal,
  getTransitionEventType,
  shouldReleaseStock,
} from './order-state-machine';
import { OrderStatus } from '@prisma/client';

describe('OrderStateMachine', () => {
  describe('canTransition', () => {
    it('should allow PENDING → PAID', () => {
      expect(canTransition(OrderStatus.PENDING, OrderStatus.PAID)).toBe(true);
    });

    it('should allow PENDING → CANCELLED', () => {
      expect(canTransition(OrderStatus.PENDING, OrderStatus.CANCELLED)).toBe(true);
    });

    it('should NOT allow PENDING → SHIPPED', () => {
      expect(canTransition(OrderStatus.PENDING, OrderStatus.SHIPPED)).toBe(false);
    });

    it('should NOT allow CANCELLED → anything', () => {
      Object.values(OrderStatus).forEach((status) => {
        expect(canTransition(OrderStatus.CANCELLED, status)).toBe(false);
      });
    });

    it('should NOT allow REFUNDED → anything', () => {
      Object.values(OrderStatus).forEach((status) => {
        expect(canTransition(OrderStatus.REFUNDED, status)).toBe(false);
      });
    });

    it('should allow PAID → PROCESSING', () => {
      expect(canTransition(OrderStatus.PAID, OrderStatus.PROCESSING)).toBe(true);
    });

    it('should allow PAID → CANCELLED', () => {
      expect(canTransition(OrderStatus.PAID, OrderStatus.CANCELLED)).toBe(true);
    });

    it('should allow PAID → REFUNDED', () => {
      expect(canTransition(OrderStatus.PAID, OrderStatus.REFUNDED)).toBe(true);
    });

    it('should allow PROCESSING → SHIPPED', () => {
      expect(canTransition(OrderStatus.PROCESSING, OrderStatus.SHIPPED)).toBe(true);
    });

    it('should allow SHIPPED → DELIVERED', () => {
      expect(canTransition(OrderStatus.SHIPPED, OrderStatus.DELIVERED)).toBe(true);
    });

    it('should NOT allow SHIPPED → PAID (backward)', () => {
      expect(canTransition(OrderStatus.SHIPPED, OrderStatus.PAID)).toBe(false);
    });

    it('should allow DELIVERED → REFUNDED', () => {
      expect(canTransition(OrderStatus.DELIVERED, OrderStatus.REFUNDED)).toBe(true);
    });
  });

  describe('getValidTransitions', () => {
    it('should return [PAID, CANCELLED] for PENDING', () => {
      const valid = getValidTransitions(OrderStatus.PENDING);
      expect(valid).toEqual(
        expect.arrayContaining([OrderStatus.PAID, OrderStatus.CANCELLED]),
      );
      expect(valid).toHaveLength(2);
    });

    it('should return empty array for terminal states', () => {
      expect(getValidTransitions(OrderStatus.CANCELLED)).toEqual([]);
      expect(getValidTransitions(OrderStatus.REFUNDED)).toEqual([]);
    });
  });

  describe('isTerminal', () => {
    it('should return true for CANCELLED', () => {
      expect(isTerminal(OrderStatus.CANCELLED)).toBe(true);
    });

    it('should return true for REFUNDED', () => {
      expect(isTerminal(OrderStatus.REFUNDED)).toBe(true);
    });

    it('should return false for PENDING', () => {
      expect(isTerminal(OrderStatus.PENDING)).toBe(false);
    });
  });

  describe('getTransitionEventType', () => {
    it('should return order.paid for PENDING → PAID', () => {
      expect(
        getTransitionEventType(OrderStatus.PENDING, OrderStatus.PAID),
      ).toBe('order.paid');
    });

    it('should return order.cancelled for any → CANCELLED', () => {
      expect(
        getTransitionEventType(OrderStatus.PENDING, OrderStatus.CANCELLED),
      ).toBe('order.cancelled');
    });

    it('should return order.shipped for PROCESSING → SHIPPED', () => {
      expect(
        getTransitionEventType(OrderStatus.PROCESSING, OrderStatus.SHIPPED),
      ).toBe('order.shipped');
    });
  });

  describe('shouldReleaseStock', () => {
    it('should return true for CANCELLED', () => {
      expect(shouldReleaseStock(OrderStatus.CANCELLED)).toBe(true);
    });

    it('should return true for REFUNDED', () => {
      expect(shouldReleaseStock(OrderStatus.REFUNDED)).toBe(true);
    });

    it('should return false for PAID', () => {
      expect(shouldReleaseStock(OrderStatus.PAID)).toBe(false);
    });
  });
});
```

### 7.10.2 Integration Tests — Stock Reservation

```typescript
// stock.service.integration.spec.ts

describe('StockService (Integration)', () => {
  let prisma: PrismaService;
  let stockService: StockService;

  beforeEach(async () => {
    // Setup test module with real DB connection (test database)
    // Create test inventory: totalStock=10, reservedStock=0
    await prisma.inventory.create({
      data: {
        skuId: 'test-sku-1',
        totalStock: 10,
        reservedStock: 0,
      },
    });
  });

  it('should reserve stock successfully', async () => {
    await stockService.reserveStock('test-sku-1', 3);

    const inventory = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    expect(inventory?.reservedStock).toBe(3);
  });

  it('should reject reservation when insufficient stock', async () => {
    await expect(
      stockService.reserveStock('test-sku-1', 11),
    ).rejects.toThrow(BadRequestException);

    // Stock should remain unchanged
    const inventory = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    expect(inventory?.reservedStock).toBe(0);
  });

  it('should handle concurrent reservations correctly (no oversell)', async () => {
    // Simulate 5 concurrent requests, each reserving 3 units
    // Only 3 should succeed (10 / 3 = 3, remainder 1)
    const results = await Promise.allSettled(
      Array(5).fill(null).map(() =>
        stockService.reserveStock('test-sku-1', 3),
      ),
    );

    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;

    expect(succeeded).toBe(3); // 3 × 3 = 9, fits in 10
    expect(failed).toBe(2);   // 4th would need 12 total > 10

    const inventory = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    expect(inventory?.reservedStock).toBe(9); // 3 × 3
  });

  it('should release stock correctly', async () => {
    // First reserve
    await stockService.reserveStock('test-sku-1', 5);
    // Then release
    await stockService.releaseStock('test-sku-1', 5);

    const inventory = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    expect(inventory?.reservedStock).toBe(0);
  });

  it('should never go below zero on release', async () => {
    // Release without reserve (edge case / bug scenario)
    await stockService.releaseStock('test-sku-1', 100);

    const inventory = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    expect(inventory?.reservedStock).toBe(0); // GREATEST(..., 0)
  });

  it('should rollback all reservations in batch if one fails', async () => {
    // Create second SKU with only 1 stock
    await prisma.inventory.create({
      data: {
        skuId: 'test-sku-2',
        totalStock: 1,
        reservedStock: 0,
      },
    });

    await expect(
      stockService.reserveMultiple([
        { skuId: 'test-sku-1', quantity: 3 },  // Would succeed alone
        { skuId: 'test-sku-2', quantity: 5 },  // Will fail (1 < 5)
      ]),
    ).rejects.toThrow(BadRequestException);

    // BOTH should be unchanged (transaction rollback)
    const inv1 = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-1' },
    });
    const inv2 = await prisma.inventory.findUnique({
      where: { skuId: 'test-sku-2' },
    });
    expect(inv1?.reservedStock).toBe(0);
    expect(inv2?.reservedStock).toBe(0);
  });
});
```

### 7.10.3 Integration Tests — Order Transition

```typescript
// order.service.integration.spec.ts

describe('OrderService.transition (Integration)', () => {
  it('should transition PENDING → PAID and create history + outbox event', async () => {
    // Create test order
    const order = await createTestOrder({ status: 'PENDING' });

    await orderService.transition(order.id, OrderStatus.PAID, 'SYSTEM');

    // Verify order status
    const updated = await prisma.order.findUnique({ where: { id: order.id } });
    expect(updated?.status).toBe('PAID');

    // Verify history created
    const history = await prisma.orderStatusHistory.findMany({
      where: { orderId: order.id },
    });
    expect(history).toHaveLength(1);
    expect(history[0].fromStatus).toBe('PENDING');
    expect(history[0].toStatus).toBe('PAID');

    // Verify outbox event created
    const outbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: order.id, eventType: 'order.paid' },
    });
    expect(outbox).toHaveLength(1);
  });

  it('should reject invalid transition PENDING → SHIPPED', async () => {
    const order = await createTestOrder({ status: 'PENDING' });

    await expect(
      orderService.transition(order.id, OrderStatus.SHIPPED, 'SYSTEM'),
    ).rejects.toThrow(BadRequestException);

    // Order should remain PENDING
    const unchanged = await prisma.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe('PENDING');
  });

  it('should handle concurrent transitions correctly', async () => {
    const order = await createTestOrder({ status: 'PENDING' });

    // Two concurrent transitions: PAID and CANCELLED
    const results = await Promise.allSettled([
      orderService.transition(order.id, OrderStatus.PAID, 'SYSTEM'),
      orderService.transition(order.id, OrderStatus.CANCELLED, 'USER'),
    ]);

    // Exactly one should succeed
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    // Order should be in one of the two target states
    const final = await prisma.order.findUnique({ where: { id: order.id } });
    expect(['PAID', 'CANCELLED']).toContain(final?.status);
  });
});
```

### 7.10.4 Testing Outbox Pattern

```typescript
// outbox-publisher.integration.spec.ts

describe('OutboxPublisherService (Integration)', () => {
  it('should publish pending events and mark as PUBLISHED', async () => {
    // Create test outbox event
    await prisma.outboxEvent.create({
      data: {
        aggregateType: 'Order',
        aggregateId: 'test-order-1',
        eventType: 'order.placed',
        payload: { orderId: 'test-order-1' },
      },
    });

    // Trigger processing
    await outboxPublisher.processOutbox();

    // Verify event marked as published
    const event = await prisma.outboxEvent.findFirst({
      where: { aggregateId: 'test-order-1' },
    });
    expect(event?.status).toBe('PUBLISHED');
    expect(event?.publishedAt).toBeTruthy();

    // Verify message was published to RabbitMQ
    // (use test RabbitMQ consumer or mock)
  });

  it('should retry failed events with exponential backoff', async () => {
    // Mock RabbitMQ publish to fail
    jest.spyOn(amqpConnection, 'publish').mockRejectedValue(
      new Error('Connection refused'),
    );

    await prisma.outboxEvent.create({
      data: {
        aggregateType: 'Order',
        aggregateId: 'test-order-2',
        eventType: 'order.placed',
        payload: {},
      },
    });

    await outboxPublisher.processOutbox();

    const event = await prisma.outboxEvent.findFirst({
      where: { aggregateId: 'test-order-2' },
    });
    expect(event?.status).toBe('PENDING'); // Still pending
    expect(event?.retryCount).toBe(1);
    expect(event?.lastError).toContain('Connection refused');
  });
});
```

---

## Danh sách file cần tạo/sửa

### Files MỚI

| File | Mô tả |
|---|---|
| `backend/prisma/models/outbox.prisma` | OutboxEvent + ProcessedEvent models |
| `backend/prisma/models/idempotency.prisma` | IdempotencyKey model |
| `backend/src/modules/order/order.module.ts` | Order NestJS module |
| `backend/src/modules/order/order.controller.ts` | REST endpoints cho Order |
| `backend/src/modules/order/order.service.ts` | Business logic: transition, getOrder, getOrders |
| `backend/src/modules/order/order-state-machine.ts` | Pure functions: canTransition, getValidTransitions |
| `backend/src/modules/order/order-expiry.service.ts` | Cron job auto-cancel expired orders |
| `backend/src/modules/order/dto/get-orders.dto.ts` | Pagination + filter DTOs |
| `backend/src/modules/order/dto/cancel-order.dto.ts` | Cancel reason DTO |
| `backend/src/modules/order/dto/confirm-order.dto.ts` | Seller confirm DTO |
| `backend/src/modules/order/dto/ship-order.dto.ts` | Carrier + tracking DTO |
| `backend/src/modules/order/consumers/stock-reservation.consumer.ts` | RabbitMQ consumer: release/confirm stock |
| `backend/src/modules/order/consumers/seller-notification.consumer.ts` | RabbitMQ consumer: notify seller |
| `backend/src/modules/stock/stock.module.ts` | Stock NestJS module |
| `backend/src/modules/stock/stock.service.ts` | Reserve/release/confirm stock logic |
| `backend/src/modules/outbox/outbox.module.ts` | Outbox NestJS module |
| `backend/src/modules/outbox/outbox-publisher.service.ts` | Poll + publish outbox events |
| `backend/src/modules/outbox/outbox-cleanup.service.ts` | Cleanup old published events |
| `backend/src/modules/idempotency/idempotency.module.ts` | Idempotency NestJS module |
| `backend/src/modules/idempotency/idempotency.guard.ts` | NestJS Guard: check/create idempotency key |
| `backend/src/modules/idempotency/idempotency.interceptor.ts` | NestJS Interceptor: cache response |
| `backend/src/modules/idempotency/idempotency-cleanup.service.ts` | Cleanup expired keys |
| `backend/src/modules/rabbitmq/rabbitmq.module.ts` | RabbitMQ connection + exchange setup |

### Files SỬA

| File | Thay đổi |
|---|---|
| `backend/prisma/models/order.prisma` | Thêm OrderStatusHistory model + relation trên Order |
| `backend/src/app.module.ts` | Import OrderModule, StockModule, OutboxModule, IdempotencyModule, RabbitMqModule |
| `docker-compose.yml` | Thêm RabbitMQ service (nếu chưa có) |
| `.env` / `.env.example` | Thêm RABBITMQ_URI |

---

## Thứ tự triển khai

Phải làm đúng thứ tự vì có dependency chain:

### Bước 1: Prisma Schema (không dependency)
1. Tạo `outbox.prisma` — OutboxEvent + ProcessedEvent
2. Tạo `idempotency.prisma` — IdempotencyKey
3. Sửa `order.prisma` — thêm OrderStatusHistory + relation
4. Chạy `npx prisma generate` để verify schema
5. Chạy `npx prisma migrate dev --name add-outbox-history-idempotency`

### Bước 2: Infrastructure (dependency: Prisma)
6. Tạo RabbitMQ service trong `docker-compose.yml`
7. Tạo `rabbitmq.module.ts` — kết nối + exchanges
8. Tạo `outbox.module.ts` + `outbox-publisher.service.ts` + `outbox-cleanup.service.ts`
9. Tạo `idempotency.module.ts` + guard + interceptor + cleanup

### Bước 3: Business Logic (dependency: Infrastructure)
10. Tạo `order-state-machine.ts` — pure functions
11. Tạo `stock.module.ts` + `stock.service.ts`
12. Tạo `order.service.ts` — transition, getOrder, getOrders
13. Tạo `order-expiry.service.ts` — cron job

### Bước 4: API Layer (dependency: Business Logic)
14. Tạo DTOs
15. Tạo `order.controller.ts`
16. Tạo `order.module.ts` — wire everything

### Bước 5: Event Consumers (dependency: RabbitMQ + Business Logic)
17. Tạo `stock-reservation.consumer.ts`
18. Tạo `seller-notification.consumer.ts`

### Bước 6: Wire vào App
19. Import tất cả modules vào `app.module.ts`
20. Test E2E: create order → outbox → publish → consume → stock update

### Bước 7: Testing
21. Unit tests: State Machine
22. Integration tests: Stock reservation, Order transition
23. Integration tests: Outbox publish, Idempotency guard
24. E2E test: Full flow từ checkout → payment → delivery

---

## Interview HOT Questions

### Q1: Tại sao dùng Outbox Pattern thay vì publish trực tiếp lên RabbitMQ?

**Trả lời mẫu:**

Publish trực tiếp gây ra **dual-write problem**: ghi DB và ghi message queue là 2 operations trên 2
hệ thống khác nhau, không thể đảm bảo atomicity.

Ví dụ cụ thể: Tạo Order INSERT vào PostgreSQL thành công, nhưng publish `order.placed` lên RabbitMQ
fail (network timeout, RabbitMQ down). Lúc này Order tồn tại trong DB nhưng stock không được reserve,
notification không gửi cho seller → data inconsistent.

Outbox Pattern giải quyết bằng cách **ghi event vào DB trong cùng transaction** với business data.
Một background job poll bảng outbox và publish lên RabbitMQ. Worst case: event publish chậm 1 giây
(poll interval). Nhưng **không bao giờ mất event** vì event đã được persist trong DB.

Trade-off:
- Latency tăng ~1 giây (so với publish trực tiếp ~0ms)
- Cần background job + cleanup
- At-least-once delivery → consumer phải idempotent

Alternative: Change Data Capture (Debezium) đọc PostgreSQL WAL, latency ~100ms, nhưng phức tạp
hơn nhiều (thêm Debezium + Kafka). Cho project hiện tại, Outbox Pattern đủ tốt.

---

### Q2: Saga Choreography vs Orchestration — khác nhau thế nào?

**Trả lời mẫu:**

**Choreography (Event-driven)**:
- Mỗi service lắng nghe event từ service khác và tự quyết định hành động tiếp theo
- Không có "người điều khiển" trung tâm
- Ví dụ: OrderService emit `order.placed` → StockService nghe, reserve stock, emit `stock.reserved` → PaymentService nghe, charge tiền
- **Ưu điểm**: Loose coupling, dễ thêm service mới (chỉ cần subscribe event)
- **Nhược điểm**: Khó theo dõi flow, debug phức tạp khi nhiều service

**Orchestration (Command-driven)**:
- Có 1 **Saga Orchestrator** trung tâm điều phối toàn bộ flow
- Orchestrator gửi command đến từng service, nhận response, quyết định bước tiếp
- Ví dụ: OrderSaga → gửi `ReserveStock` command → nhận response → gửi `ChargePayment` command → nhận response → gửi `ConfirmOrder` command
- **Ưu điểm**: Flow rõ ràng, dễ debug, compensating transaction dễ implement
- **Nhược điểm**: Orchestrator là single point of complexity, tight coupling

**Trong Flash Sale project**, ta dùng **Choreography** vì:
1. Monolith modular — tất cả nằm trong 1 codebase, dùng Outbox + RabbitMQ
2. Flow đơn giản: Order → Stock → Payment → Notification
3. Không cần orchestrator phức tạp
4. Nếu sau này tách microservices, có thể chuyển sang Orchestration

---

### Q3: Idempotency trong e-commerce xử lý thế nào?

**Trả lời mẫu:**

Idempotency đảm bảo: gửi cùng 1 request N lần cho kết quả giống gửi 1 lần. Cực kỳ quan trọng trong
e-commerce vì:
- Network timeout → client retry → tạo 2 đơn hàng
- Double click nút "Thanh toán" → charge 2 lần

**Implementation 3 lớp:**

1. **Client layer**: Tạo UUID trước khi gửi request, đặt vào header `Idempotency-Key`. Lưu key trong
   sessionStorage để retry dùng cùng key.

2. **Guard layer (NestJS Guard)**: Trước khi controller xử lý:
   - Tìm key trong DB → nếu đã completed → trả cached response (không chạy controller)
   - Nếu đang processing (locked) → trả 409 Conflict
   - Nếu chưa có → tạo key + lock → cho phép controller chạy

3. **Interceptor layer**: Sau khi controller xử lý xong:
   - Lưu HTTP status + response body vào DB → lần gọi sau trả lại y hệt
   - Nếu controller error → release lock → cho phép retry

**Edge case quan trọng:**
- `requestHash` — verify request body giống nhau. Nếu client dùng cùng key nhưng body khác → 422 reject
- Lock timeout — nếu server crash giữa chừng → lock expire sau 60 giây → client retry thành công
- Cleanup — cron job xóa expired keys (24h TTL) để bảng không phình to

---

### Q4: Stock reservation race condition giải quyết bằng cách nào?

**Trả lời mẫu:**

Race condition xảy ra khi **read-then-write** không atomic:
```sql
-- Thread 1: SELECT stock=10 → 10-5=5 ✓ → UPDATE stock=5
-- Thread 2: SELECT stock=10 → 10-8=2 ✓ → UPDATE stock=2
-- Thực tế: 5+8=13 > 10 → OVERSELL!
```

**Giải pháp: Conditional UPDATE (Atomic Decrement)**:
```sql
UPDATE inventories
SET reserved_stock = reserved_stock + 5
WHERE sku_id = 'X'
  AND (total_stock - reserved_stock) >= 5;
```

PostgreSQL đảm bảo UPDATE trên cùng 1 row là **serialized** (row-level lock). Thread 1 UPDATE trước,
tăng reserved_stock. Thread 2 phải đợi lock release, đọc lại giá trị mới → WHERE condition fail →
rows_affected = 0 → reject.

**Tại sao không dùng SELECT ... FOR UPDATE?**

SELECT FOR UPDATE cũng hoạt động, nhưng:
1. Cần 2 statements (SELECT + UPDATE) → application code phức tạp hơn
2. Lock hold time dài hơn (giữ lock trong khi app tính toán)
3. Conditional UPDATE là 1 statement → ngắn gọn, lock hold time minimal

**Tại sao không dùng Redis DECR?**

Redis DECR là atomic, nhanh hơn PostgreSQL. Nhưng:
1. **Dual-write problem** — phải sync Redis với DB. Nếu Redis decrement nhưng DB insert order fail → stock bị giảm sai
2. **Data loss risk** — Redis mất data khi crash (nếu không persistent) → stock count sai
3. **Phù hợp cho Flash Sale** — dùng Redis DECR cho pre-check (nhanh), rồi confirm bằng DB conditional UPDATE (đúng). Phase 11 sẽ implement pattern này.

**Multi-item order**: Dùng `$transaction` để reserve tất cả SKUs. Nếu bất kỳ SKU nào fail → toàn bộ
rollback → không có partial reservation.

---

### Q5: Tại sao cần Order State Machine thay vì if/else?

**Trả lời mẫu:**

Nếu dùng if/else rải rác:

```typescript
// ❌ Mỗi endpoint tự kiểm tra
async cancelOrder(orderId) {
  const order = await this.getOrder(orderId);
  if (order.status === 'PENDING' || order.status === 'PAID') {
    await this.update(orderId, { status: 'CANCELLED' });
  }
}

async shipOrder(orderId) {
  const order = await this.getOrder(orderId);
  if (order.status === 'PROCESSING') {
    await this.update(orderId, { status: 'SHIPPED' });
  }
}
// 10 endpoint khác, mỗi cái tự kiểm tra...
```

Vấn đề:
1. **Scattered logic** — transition rules rải rác 10+ files, dễ bỏ sót
2. **Inconsistent** — developer A cho phép cancel PROCESSING, developer B không
3. **No audit** — không có history, không biết ai đổi trạng thái
4. **No events** — quên publish event cho downstream services
5. **Race condition** — read status → check → update không atomic

State Machine giải quyết tất cả:
1. **Single source of truth** — `ORDER_TRANSITIONS` map chứa TẤT CẢ rules
2. **Centralized method** — `transition()` là điểm duy nhất thay đổi status
3. **Atomic** — SELECT FOR UPDATE + UPDATE + INSERT history + INSERT outbox trong 1 transaction
4. **Auditable** — mỗi transition tạo OrderStatusHistory record
5. **Event-driven** — mỗi transition tự động tạo outbox event
6. **Testable** — State Machine là pure function, test 100% coverage dễ dàng

---

### Q6: Outbox table sẽ phình to theo thời gian, xử lý thế nào?

**Trả lời mẫu:**

3 chiến lược:

1. **Cleanup cron** (đã implement): Xóa events có `status=PUBLISHED` sau 7 ngày.
   - Đơn giản, hiệu quả
   - Mất event history → không replay được

2. **Partitioning**: PostgreSQL table partitioning theo tháng:
   ```sql
   CREATE TABLE outbox_events (
     ...
   ) PARTITION BY RANGE (created_at);
   CREATE TABLE outbox_events_2026_04 PARTITION OF outbox_events
     FOR VALUES FROM ('2026-04-01') TO ('2026-05-01');
   ```
   - Xóa cả partition cũ = DROP TABLE → instant, không vacuum
   - Query performance tốt hơn vì chỉ scan partition hiện tại

3. **Archive + delete**: Move PUBLISHED events sang bảng archive (append-only, compressed),
   xóa khỏi outbox chính.
   - Giữ event history cho audit/replay
   - Outbox chính luôn nhỏ

Cho Flash Sale project: **Cleanup cron** + **monitor bảng size**. Nếu bảng > 1M rows, upgrade lên
partitioning.

---

### Q7: Nếu Outbox Publisher crash giữa chừng — event có bị publish 2 lần không?

**Trả lời mẫu:**

Có thể. Kịch bản:
1. Publisher poll event #123 (PENDING)
2. Publish thành công lên RabbitMQ
3. Publisher crash TRƯỚC KHI update `status=PUBLISHED`
4. Publisher restart → poll event #123 (vẫn PENDING) → publish LẦN 2

Đây là lý do **Outbox Pattern là at-least-once**, không phải exactly-once. Consumer phải idempotent.

Cách consumer xử lý: dùng bảng `processed_events` lưu `eventId`. Trước khi xử lý, check:
```typescript
const processed = await this.isEventProcessed(event.eventId);
if (processed) return; // Skip duplicate
```

Sau khi xử lý xong, insert `eventId` vào `processed_events`. Nếu cùng event đến lần 2, check thấy
đã processed → skip.

**Tại sao không dùng RabbitMQ deduplication plugin?**

- Plugin `rabbitmq-deduplication` tồn tại nhưng không phải standard → thêm dependency
- Dedup window có giới hạn (TTL) → event cũ có thể vượt qua
- Application-level idempotency an toàn hơn vì ta kiểm soát hoàn toàn

---

### Q8: Khi nào nên dùng Optimistic Lock vs Pessimistic Lock cho Order?

**Trả lời mẫu:**

| Tiêu chí | Optimistic Lock | Pessimistic Lock |
|---|---|---|
| Cơ chế | Version column, check version khi UPDATE | SELECT FOR UPDATE, lock row |
| Khi conflict | UPDATE fail → retry | Request 2 chờ lock release |
| Phù hợp | Contention thấp, nhiều reader ít writer | Contention cao, critical section ngắn |
| Latency | Thấp (no lock overhead) khi không conflict | Cao hơn (lock + wait) |
| Throughput | Cao khi conflict thấp | Bị giới hạn bởi lock hold time |

**Cho Order transition: dùng Pessimistic Lock** vì:
1. Contention trên 1 order rất thấp (1-2 người: buyer + seller)
2. Critical section ngắn (UPDATE + INSERT history + INSERT outbox ~ 5ms)
3. Không muốn retry logic phức tạp
4. Serializable isolation đã cover, FOR UPDATE thêm tầng bảo vệ

**Cho Stock reservation: dùng Conditional UPDATE** (không cần lock riêng) vì:
1. Contention có thể rất cao (Flash Sale: 10.000 người reserve cùng lúc)
2. Conditional UPDATE = atomic read + write trong 1 statement
3. Không cần application-level retry — DB tự serialize
4. Performance tốt nhất vì lock hold time = 1 statement execution time

---

### Q9: Multi-seller order splitting — tại sao tách thành N orders?

**Trả lời mẫu:**

Trong marketplace (Shopee, Lazada, Tiki), 1 checkout có thể chứa sản phẩm từ 3 shop. Tại sao
không tạo 1 order chứa tất cả?

1. **Vận chuyển**: Mỗi shop ở địa điểm khác nhau → ship riêng → shipping fee riêng → tracking riêng
2. **Xử lý đơn hàng**: Shop A confirm nhanh, Shop B chậm → trạng thái khác nhau cùng lúc
3. **Khiếu nại/Refund**: Khách refund sản phẩm Shop B nhưng giữ Shop A → không thể refund 1 order
4. **Seller isolation**: Shop A không được thấy Shop B bán gì, giá bao nhiêu
5. **Commission**: Platform thu phí khác nhau cho từng shop

**groupId** liên kết N orders lại:
- Payment: 1 lần thanh toán cho toàn bộ groupId
- UI: khách thấy 1 trang thanh toán, nhưng backend tạo N orders
- Status: khi payment success → update TẤT CẢ orders trong group thành PAID

**Order number format**: `FS260413123456` — khách thấy 3 đơn hàng riêng biệt, mỗi đơn có tracking riêng.

---

### Q10: Nếu stock reserve thành công nhưng tạo Order fail, xử lý thế nào?

**Trả lời mẫu:**

Đây chính là lý do cần **đặt cả reserve + create order trong cùng 1 DB transaction**:

```typescript
await this.prisma.$transaction(async (tx) => {
  // 1. Reserve stock (conditional UPDATE)
  const reserved = await tx.$executeRaw`...UPDATE inventories...`;
  if (reserved === 0) throw new Error('Out of stock');

  // 2. Create order
  const order = await tx.order.create(data);

  // 3. Create outbox event
  await tx.outboxEvent.create(data);
});
```

Nếu bước 2 fail → **toàn bộ rollback** → stock reserve cũng rollback → trạng thái nhất quán.

Nhưng nếu stock nằm ở **service khác** (microservices)?

→ Cần **Saga compensation**:
1. Reserve stock (Service A) ✅
2. Create order (Service B) ❌
3. **Compensate**: Release stock (Service A) → rollback thủ công

Trong monolith modular (Flash Sale project), dùng chung DB → chung transaction → không cần compensation.
Đây là ưu điểm lớn của monolith: **ACID transaction bao trùm toàn bộ business operation**.

---

## Phụ lục: Docker Compose RabbitMQ

Thêm vào `docker-compose.yml`:

```yaml
services:
  # ... existing services ...

  rabbitmq:
    image: rabbitmq:3.13-management-alpine
    container_name: flash-sale-rabbitmq
    ports:
      - "5672:5672"   # AMQP protocol
      - "15672:15672" # Management UI
    environment:
      RABBITMQ_DEFAULT_USER: flash_sale
      RABBITMQ_DEFAULT_PASS: flash_sale_secret
      RABBITMQ_DEFAULT_VHOST: /flash_sale
    volumes:
      - rabbitmq_data:/var/lib/rabbitmq
    healthcheck:
      test: ["CMD", "rabbitmq-diagnostics", "check_port_connectivity"]
      interval: 10s
      timeout: 5s
      retries: 5

volumes:
  rabbitmq_data:
```

**Environment variables** (`.env`):
```
RABBITMQ_URI=amqp://flash_sale:flash_sale_secret@localhost:5672/flash_sale
```

---

## Phụ lục: Tổng hợp Prisma Schema thay đổi

### File: `backend/prisma/models/order.prisma` — SAU KHI SỬA

```prisma
model Order {
  id               String      @id @default(uuid())
  orderNumber      String      @unique @map("order_number")

  groupId          String?     @map("group_id")

  userId           String      @map("user_id")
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

  items            OrderItem[]
  statusHistories  OrderStatusHistory[]

  @@map("orders")
  @@index([userId, createdAt])
  @@index([shopId])
  @@index([groupId])
}

model OrderItem {
  id          String @id @default(uuid())
  orderId     String @map("order_id")
  skuId       String @map("sku_id")
  skuInfo     Json?  @map("sku_info")
  productImg  String? @map("product_img")
  price       Decimal  @db.Decimal(19, 4)
  quantity    Int

  order       Order  @relation(fields: [orderId], references: [id])

  @@map("order_items")
  @@index([orderId])
}

model OrderStatusHistory {
  id         String      @id @default(uuid())
  orderId    String      @map("order_id")
  fromStatus OrderStatus @map("from_status")
  toStatus   OrderStatus @map("to_status")
  reason     String?
  changedBy  String      @map("changed_by")
  metadata   Json?
  createdAt  DateTime    @default(now()) @map("created_at")

  order      Order       @relation(fields: [orderId], references: [id])

  @@map("order_status_histories")
  @@index([orderId, createdAt])
  @@index([changedBy])
}

enum OrderStatus {
  PENDING
  PAID
  PROCESSING
  SHIPPED
  DELIVERED
  CANCELLED
  REFUNDED
}
```

### File: `backend/prisma/models/outbox.prisma` — MỚI

```prisma
model OutboxEvent {
  id            String       @id @default(uuid())
  aggregateType String       @map("aggregate_type")
  aggregateId   String       @map("aggregate_id")
  eventType     String       @map("event_type")
  payload       Json
  status        OutboxStatus @default(PENDING)
  retryCount    Int          @default(0) @map("retry_count")
  maxRetries    Int          @default(5) @map("max_retries")
  lastError     String?      @map("last_error")
  nextRetryAt   DateTime?    @map("next_retry_at")
  publishedAt   DateTime?    @map("published_at")
  createdAt     DateTime     @default(now()) @map("created_at")

  @@map("outbox_events")
  @@index([status, nextRetryAt])
  @@index([status, createdAt])
  @@index([aggregateType, aggregateId])
}

enum OutboxStatus {
  PENDING
  PUBLISHED
  FAILED
}

model ProcessedEvent {
  eventId     String   @id @map("event_id")
  processedAt DateTime @default(now()) @map("processed_at")

  @@map("processed_events")
}
```

### File: `backend/prisma/models/idempotency.prisma` — MỚI

```prisma
model IdempotencyKey {
  key          String    @id
  userId       String    @map("user_id")
  endpoint     String
  method       String    @default("POST")
  statusCode   Int?      @map("status_code")
  responseBody Json?     @map("response_body")
  requestHash  String?   @map("request_hash")
  lockedAt     DateTime? @map("locked_at")
  lockedBy     String?   @map("locked_by")
  completedAt  DateTime? @map("completed_at")
  expiresAt    DateTime  @map("expires_at")
  createdAt    DateTime  @default(now()) @map("created_at")

  @@map("idempotency_keys")
  @@index([userId])
  @@index([expiresAt])
}
```

---

## Phụ lục: Monitoring & Observability

### Metrics cần theo dõi

| Metric | Mô tả | Alert threshold |
|---|---|---|
| `outbox_pending_count` | Số events PENDING trong outbox | > 1000 → RabbitMQ có thể down |
| `outbox_failed_count` | Số events FAILED | > 0 → cần manual intervention |
| `outbox_publish_latency` | Thời gian từ create → publish | > 5s → performance issue |
| `stock_reservation_failures` | Số lần reserve fail (out of stock) | Spike → Flash Sale stock sắp hết |
| `order_transition_errors` | Số lần transition fail (invalid) | > 0 → possible bug |
| `idempotency_cache_hits` | Số lần trả cached response | High → client retry nhiều |
| `expired_orders_cancelled` | Số đơn auto-cancel per minute | Spike → UX issue (khách không thanh toán) |

### Logging format

Mọi log liên quan đến Order phải có structured fields:

```typescript
this.logger.log({
  message: 'Order transition completed',
  orderId: 'uuid',
  orderNumber: 'FS260413123456',
  fromStatus: 'PENDING',
  toStatus: 'PAID',
  changedBy: 'SYSTEM',
  duration: 15, // ms
});
```

Đảm bảo filter log theo `orderId` cho debugging khi có incident.
