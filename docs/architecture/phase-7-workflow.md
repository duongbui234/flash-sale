# Phase 7 Workflow — Order Processing, Outbox, Saga, Cron & BullMQ

> Mục tiêu tài liệu: mô tả luồng xử lý thực tế của Phase 7 từ frontend đến backend,
> database transaction, outbox/RabbitMQ, inbox consumer, saga state, cron job và
> BullMQ delayed job. Tài liệu này dùng để onboarding/debug, không thay thế code.

---

## 1. Phase 7 giải quyết vấn đề gì?

Phase 7 biến checkout/order từ một CRUD đơn giản thành một workflow production-grade:

- Checkout tạo order `PENDING` an toàn trong transaction.
- Idempotency-Key chống double-click/retry tạo trùng order.
- Stock reservation ghi ledger append-only.
- Outbox đảm bảo event được lưu cùng transaction DB.
- RabbitMQ publish event theo cơ chế at-least-once.
- Consumer dùng Inbox Pattern để chống xử lý trùng.
- Order state machine kiểm soát mọi thay đổi trạng thái.
- SagaState ghi nhớ hành trình dài hạn của order.
- Cron + BullMQ tự động cancel order quá hạn thanh toán.
- OpenTelemetry trace context đi qua HTTP → DB → AMQP → consumer.

Một câu ngắn gọn:

> Phase 7 là lớp xương sống cho order lifecycle và event-driven workflow.

---

## 1.5 Foundation: ID Strategy refactor

Phase 7 mở đầu bằng major refactor toàn project: UUID v4 lưu TEXT → enterprise-grade classification.

| Loại bảng | ID type | Ví dụ | Lý do |
|---|---|---|---|
| Public entity (FK target) | UUID v7 native `@db.Uuid` | User, Order, Cart, Product, Sku, Inventory | Time-ordered → no page split, native 50% smaller index, expose API safe |
| Hot append-only internal | `BigInt @default(autoincrement())` | OutboxEvent, InventoryLedger | Internal-only không expose API, sequential, tiết kiệm 50% storage so UUID |
| Lookup table cố định | `Int @default(autoincrement())` | Permission, RolePermission | JOIN-heavy, 4-byte inline trong execution plan |
| Junction (no single ID) | Composite PK | CategoryClosure, ProcessedEvent, IdempotencyKey | Không cần single-column ID |

Postgres 16 chưa có built-in `uuidv7()` (chờ PG 18 GA). Giải pháp: định nghĩa plpgsql function trong migration (RFC 9562 compliant, không cần extension):

```sql
CREATE FUNCTION public.uuid_generate_v7() RETURNS uuid AS $$
DECLARE uuid_bytes bytea;
BEGIN
  uuid_bytes = uuid_send(gen_random_uuid());
  uuid_bytes = overlay(uuid_bytes
    placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) FROM 3)
    from 1 for 6);
  uuid_bytes = set_byte(uuid_bytes, 6, ((get_byte(uuid_bytes, 6) & 15) | 112));
  uuid_bytes = set_byte(uuid_bytes, 8, ((get_byte(uuid_bytes, 8) & 63) | 128));
  RETURN encode(uuid_bytes, 'hex')::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE PARALLEL SAFE;
```

Khi nâng PG 18+: `DROP FUNCTION uuid_generate_v7()`, đổi DEFAULT về native `uuidv7()`.

---

## 2. Các khái niệm chính

| Thành phần | Vai trò |
|---|---|
| `IdempotencyInterceptor` | Chặn duplicate HTTP mutation theo `Idempotency-Key` |
| `CheckoutService` | Validate cart, reserve stock, tạo order, ghi outbox |
| `OrderService.transition()` | Cổng duy nhất thay đổi `Order.status` |
| `OrderStateMachine` | Luật trạng thái hợp lệ của order |
| `OutboxWriterService` | Ghi event vào DB trong cùng transaction business |
| `OutboxPublisherService` | Cron publish outbox event sang RabbitMQ |
| `BaseConsumer` | Template method cho consumer: trace + dedup + tx + ack/nack |
| `ProcessedEventService` | Inbox Pattern, chống duplicate RabbitMQ delivery |
| `StockReservationConsumer` | Nghe `order.cancelled`, release stock |
| `SagaModule` | Ghi nhớ và điều phối workflow dài hạn qua SagaState |
| `OrderExpiryService` | Cron scan DB, auto-cancel order quá hạn |
| `ReservationExpiryProcessor` | BullMQ delayed job cancel order đúng hạn hơn |

---

## 3. Big picture workflow

```mermaid
flowchart TD
    FE[Frontend checkout page] -->|POST /checkout + Idempotency-Key| API[Backend HTTP API]
    API --> IDEMP[IdempotencyInterceptor]
    IDEMP -->|claim firstTime| CHECKOUT[CheckoutService]

    CHECKOUT --> TX[(PostgreSQL transaction)]
    TX --> CART[Validate cart]
    TX --> STOCK[StockService.reserve]
    TX --> ORDER[Create Order PENDING + items]
    TX --> OUTBOX[Write OutboxEvent order.placed]
    TX --> CARTDEL[Delete selected cart items]
    TX --> COMMIT[Commit]

    COMMIT --> EVENTBUS[EventBus OrderPlacedEvent]
    COMMIT --> BULL[Enqueue BullMQ delayed expiry job]
    COMMIT --> HTTPRESP[HTTP response cached by Idempotency]

    EVENTBUS --> SAGA[OrderSagaOrchestrator]
    SAGA --> SAGADB[(saga_states)]

    OUTBOX --> PUB[OutboxPublisher cron]
    PUB --> MQ[(RabbitMQ orders.events)]
    MQ --> CONSUMER[BaseConsumer + StockReservationConsumer]
    CONSUMER --> INBOX[(processed_events)]
    CONSUMER --> RELEASE[StockService.release]

    CRON[OrderExpiryService cron] -->|scan DB PENDING timeout| TRANSITION[OrderService.transition CANCELLED]
    BULL -->|delayed job fires| TRANSITION
    TRANSITION --> HISTORY[(order_status_histories)]
    TRANSITION --> OUTBOX2[OutboxEvent order.cancelled]
```

---

## 4. Luồng trực tiếp từ frontend đến backend

### 4.1 Frontend gửi checkout request

Frontend gọi:

```http
POST /api/v1/checkout
Authorization: Bearer <access-token>
Idempotency-Key: <uuid>
Content-Type: application/json
```

Body ví dụ:

```json
{
  "shippingAddress": {
    "recipientName": "Test",
    "recipientPhone": "0901234567",
    "provinceCode": "01",
    "districtCode": "001",
    "wardCode": "00001",
    "addressLine": "15 Le Thanh Tong"
  }
}
```

### 4.2 Backend guard/interceptor chain

Request đi qua các lớp:

```text
HTTP request
  → CorrelationIdMiddleware
  → JwtAuthGuard
  → RateLimitGuard
  → LoggingInterceptor
  → IdempotencyInterceptor
  → CheckoutController
  → CheckoutService
```

Điểm quan trọng:

- Guard/interceptor global phải check `context.getType() === 'http'`.
- Nếu không, AMQP consumer context sẽ crash vì không có `request.headers`.

---

## 5. Idempotency-Key lifecycle

### 5.1 First request

```text
IdempotencyInterceptor
  → đọc Idempotency-Key
  → hash request body bằng SHA-256
  → claim(userId, endpoint, key, requestHash)
  → INSERT idempotency_keys status=IN_PROGRESS
  → cho controller chạy
```

Nếu controller success:

```text
complete()
  → status=COMPLETED
  → lưu statusCode
  → lưu responseBody
```

### 5.2 Client retry cùng key, cùng body

```text
claim()
  → INSERT conflict
  → SELECT existing row
  → compare request_hash
  → status=COMPLETED
  → trả cached response
```

Controller không chạy lại.

### 5.3 Client dùng lại key nhưng body khác

```text
request_hash mới != request_hash cũ
  → 422 IDEMPOTENCY_KEY_REUSE
```

### 5.4 Concurrent duplicate request

```text
Request A: claim success, IN_PROGRESS
Request B: thấy IN_PROGRESS lockAge < 30s
  → 409 IDEMPOTENCY_IN_FLIGHT
```

Nếu lock quá 30s:

```text
stale lock takeover
  → update lockedAt
  → cho request mới xử lý
```

### 5.5 Multi-layer idempotency

Phase 7 có 2 layer chống duplicate, scope khác nhau, không xung đột:

| Layer | Bảng | Scope | Khi active | Caller |
|---|---|---|---|---|
| **HTTP Idempotency-Key** | `platform.idempotency_keys` (Stripe spec) | Per `(user_id, endpoint, key)` | Header `Idempotency-Key` + decorator `@UseIdempotency()` | OrderController cancel/confirm/ship/dev-mark-paid |
| **Order.idempotencyKey** | `trading.orders.idempotency_key @unique` (Phase 6) | Per shop (suffix `${key}_${shopId}`) | Mọi checkout request | CheckoutController |

→ Multi-shop checkout: 1 HTTP key sinh ra N order với N idempotencyKey (key_shopA, key_shopB, ...). Layer 1 cache full HTTP response, layer 2 enforce DB unique constraint cho từng order row.

---

## 6. Checkout transaction chi tiết

Trong `CheckoutService`, business chính chạy trong Prisma transaction:

```text
BEGIN
  1. Load cart + selected items
  2. Validate cart ownership/status/stock/price
  3. Group cart items by shop
  4. Generate groupId (UUID v4 random) — shared cho mọi order trong checkout này
  5. Per shop: pre-generate orderId (UUID v7) → reserve stock theo SKU đã sort ASC
  6. Create Order PENDING per shop (id = pre-generated)
  7. Create OrderItem rows (nested via Prisma createMany)
  8. Write OutboxEvent order.placed (capture trace_context vào JSONB)
  9. Delete selected cart items
COMMIT
```

Tại sao phải cùng transaction?

Nếu một bước fail, toàn bộ rollback:

- Không có order nửa vời.
- Không có stock reserve mồ côi.
- Không có outbox event cho order không tồn tại.
- Cart không bị xoá sai.

---

## 7. Stock reservation và InventoryLedger

Khi checkout reserve stock:

```text
StockService.reserve()
  → kiểm tra available stock
  → tăng reservedStock
  → ghi InventoryLedger RESERVE
```

Ledger là append-only audit trail:

| change_type | delta | reason |
|---|---:|---|
| `RESERVE` | `-qty` | `checkout` |
| `RELEASE` | `+qty` | `order.cancelled` |
| `COMMIT` | `-qty final` | `order.completed` |

Lý do dùng ledger:

- Debug stock discrepancy.
- Audit flash-sale high concurrency.
- Reconcile khi consumer retry hoặc event duplicate.

### 7.1 Append-only enforce ở DB level

Migration Phase 7 có dòng:

```sql
REVOKE UPDATE, DELETE ON catalog.inventory_ledger FROM PUBLIC;
```

Defense-in-depth: nếu app code gọi `prisma.inventoryLedger.update()` do bug, Postgres reject trực tiếp với `permission denied`. Compliance/audit không cần trust app code — invariant enforced ở DB level.

### 7.2 Sorted-SKU lock chống deadlock

Cart 2-shop scenario:

```text
User A: reserve [SKU-X, SKU-Y]
User B: reserve [SKU-Y, SKU-X]
```

Không sort → user A lock X, user B lock Y → deadlock → Postgres detect + rollback 1. Storm rollback ở scale flash-sale là costly.

Pattern: caller bắt buộc sort skuIds ASC trước reserve loop:

```typescript
const sortedItems = [...items].sort((a, b) => a.skuId.localeCompare(b.skuId));
for (const item of sortedItems) {
    await stockService.reserveStock(tx, {...});
}
```

CheckoutService + OrderService.transition (CANCELLED side effect) đều áp pattern này.

---

## 8. Outbox write trong transaction

Khi tạo order hoặc transition order, code không publish RabbitMQ trực tiếp.

Nó ghi row vào `platform.outbox_events`:

```text
aggregateType = Order
aggregateId   = orderId
eventType     = order.placed / order.cancelled / order.paid / ...
payload       = JSON business data
traceContext  = W3C traceparent/baggage
status        = PENDING
```

Tại sao?

Nếu publish RabbitMQ trực tiếp trong business transaction sẽ có hai lỗi:

| Tình huống | Hậu quả |
|---|---|
| DB commit rồi RabbitMQ publish fail | Order đã đổi nhưng không ai biết |
| RabbitMQ publish success rồi DB rollback | Consumer xử lý event không có thật |

Outbox giải quyết bằng cách:

```text
Business DB changes + Outbox row nằm trong cùng transaction.
Publisher publish sau commit.
```

---

## 9. Outbox publisher → RabbitMQ

`OutboxPublisherService` chạy định kỳ bằng `@nestjs/schedule`.

Workflow:

```text
Every tick
  → nếu RabbitMQ disconnected: skip, không await publish vô hạn
  → SELECT outbox_events status=PENDING
     FOR UPDATE SKIP LOCKED
     LIMIT N
  → publish từng event sang RabbitMQ
  → nếu success: mark PUBLISHED
  → nếu fail: tăng retry count / giữ PENDING
```

### 9.1 Vì sao cần `SKIP LOCKED`?

Multi-pod scenario:

```text
Pod A locks events 1-50
Pod B locks events 51-100
```

Không overlap, không double publish cùng tick.

### 9.2 Vì sao check `amqp.connected`?

`amqp-connection-manager` có thể auto-buffer khi broker down.

Nếu gọi `publish()` lúc disconnected:

```text
Promise có thể không resolve
→ transaction giữ lock rất lâu
→ tick sau SKIP LOCKED bỏ qua rows bị lock
```

Fix Phase 7:

```text
if (!amqp.connected) return false
```

---

## 10. RabbitMQ topology

Phase 7 dùng topic exchange:

```text
orders.events
```

Routing key dạng dotted:

```text
order.placed
order.cancelled
order.paid
order.completed
```

Queue ví dụ:

```text
stock-reservation.q
```

DLX:

```text
orders.dlx
```

Flow:

```text
OutboxPublisher
  → exchange orders.events
  → routing key order.cancelled
  → queue stock-reservation.q
  → StockReservationConsumer
```

Nếu message xử lý lỗi quá số lần retry:

```text
consumer nack(false)
  → RabbitMQ đưa message sang orders.dlx
```

---

## 11. Consumer workflow: Inbox Pattern

RabbitMQ là at-least-once delivery.

Nghĩa là message có thể bị deliver lại.

Ví dụ:

```text
Consumer xử lý release stock thành công
Consumer ack bị network drop
RabbitMQ redeliver message
Nếu không dedup → release stock lần 2
```

BaseConsumer xử lý bằng Inbox Pattern:

```text
1. Extract traceparent từ AMQP headers
2. Resume OpenTelemetry context qua context.with() (instrumentation-amqplib auto tạo consumer span)
3. BEGIN DB transaction
4. INSERT processed_events(eventId, consumer)
   ON CONFLICT DO NOTHING
5. Nếu insert conflict → duplicate → skip + ack
6. Nếu first time → chạy business handler
7. Commit transaction
8. Ack message
```

Điểm cực kỳ quan trọng:

> Dedup row và business side effect phải nằm cùng transaction.

Nếu handler fail:

```text
transaction rollback
processed_events rollback
RabbitMQ redeliver sau đó vẫn xử lý lại được
```

---

## 12. Stock release consumer

Khi order bị cancel:

```text
OrderService.transition(PENDING → CANCELLED)
  → write OutboxEvent order.cancelled
  → OutboxPublisher publish RabbitMQ
  → StockReservationConsumer nhận event
  → StockService.release()
  → InventoryLedger RELEASE
```

Nếu event duplicate:

```text
ProcessedEvent composite key đã tồn tại
  → skip
  → không release lần 2
```

---

## 13. Order state machine

Order status hợp lệ:

```text
PENDING → PAID | CANCELLED
PAID → PROCESSING | CANCELLED | REFUNDED
PROCESSING → SHIPPED | CANCELLED
SHIPPED → DELIVERED
DELIVERED → COMPLETED | REFUNDED
CANCELLED → terminal
COMPLETED → terminal
REFUNDED → terminal
```

`OrderService.transition()` luôn gọi:

```text
assertTransition(fromStatus, toStatus)
```

Nếu invalid:

```text
INVALID_ORDER_TRANSITION
```

Ví dụ bị chặn:

```text
PENDING → SHIPPED
CANCELLED → PAID
COMPLETED → PROCESSING
```

---

## 14. OrderService.transition() atomic workflow

Mọi thay đổi `Order.status` phải đi qua:

```ts
OrderService.transition()
```

Workflow:

```text
BEGIN transaction
  1. Read order current status + version
  2. Validate state machine
  3. UPDATE order
     WHERE id = orderId AND version = oldVersion
     SET status = toStatus, version = version + 1
  4. Nếu update count = 0 → ORDER_VERSION_MISMATCH
  5. Insert order_status_histories
  6. Nếu toStatus=COMPLETED → StockService.confirmSold inline
  7. Write OutboxEvent order.<status>
  8. Publish in-process OrderTransitionedEvent
COMMIT
```

### 14.1 Vì sao optimistic locking?

Hai actor có thể race:

```text
Payment webhook: PENDING → PAID
Cron expiry:     PENDING → CANCELLED
```

Cả hai đọc `version=3`.

Ai update trước thành công:

```text
WHERE version=3 → success, version=4
```

Thằng còn lại:

```text
WHERE version=3 → count=0
→ 409 ORDER_VERSION_MISMATCH
```

Không có chuyện order vừa `PAID` vừa `CANCELLED`.

---

## 15. Saga module workflow

### 15.1 Saga giải quyết gì?

Order workflow là long-running process:

```text
order_placed
payment_charged
stock_confirmed
seller_processing
shipped
delivered
completed
```

Không thể giữ một DB transaction xuyên suốt nhiều phút/ngày.

SagaState lưu:

```text
sagaType
aggregateId = orderId
status
currentStep
completedSteps[]
compensations[]
payload
lastError
```

### 15.2 OrderPlacedEvent → SagaState

Sau checkout transaction commit:

```text
CheckoutService
  → eventBus.publish(OrderPlacedEvent)
```

`OrderSagaOrchestrator` nghe bằng NestJS CQRS:

```text
@Saga()
events$.pipe(
  ofType(OrderPlacedEvent),
  mergeMap(event => from(handleOrderPlaced(event)).pipe(
    catchError(err => of(null))   // swallow handler error — saga subscription survive
  )),
  mergeMap(cmd => cmd === null ? EMPTY : of(cmd))   // filter no-op (Phase 7 chưa dispatch command)
)
```

Handler:

```text
findByAggregate(OrderPlaced, orderId)
  → nếu đã có: skip
  → nếu chưa: sagaRepo.start()
```

DB result:

| sagaType | aggregateId | status | currentStep |
|---|---|---|---|
| `OrderPlaced` | `orderId` | `RUNNING` | `order_placed` |

### 15.3 EventBus vs Outbox

| Cơ chế | Dùng cho | Reliability |
|---|---|---|
| NestJS EventBus | In-process saga/reactive logic | Best-effort |
| Outbox + RabbitMQ | Cross-process persistent event | Reliable at-least-once |

EventBus emit sau commit để tránh subscriber thấy event mà DB rollback.

---

## 16. NestJS CQRS trong Phase 7

Phase 7 dùng CQRS chủ yếu ở phần:

- `EventBus.publish(event)`.
- `@Saga()` subscribe event stream.

Khái niệm:

| CQRS concept | Ý nghĩa | Ví dụ |
|---|---|---|
| Event | Chuyện đã xảy ra | `OrderPlacedEvent` |
| Command | Yêu cầu làm việc tiếp theo | `ConfirmPaymentCommand` future |
| EventBus | Loa nội bộ phát event | `eventBus.publish(...)` |
| Saga | Nghe event rồi điều phối command/state | `OrderSagaOrchestrator` |

Phase 7 saga hiện chưa dispatch command thật.

Nó mới record SagaState:

```text
OrderPlacedEvent → SagaState RUNNING/order_placed
```

Phase 8 có thể mở rộng:

```text
OrderTransitionedEvent(PAID)
  → advance payment_charged
  → dispatch next command
```

---

## 17. Cron auto-cancel workflow

`OrderExpiryService` chạy mỗi phút:

```text
@Cron(EVERY_MINUTE)
```

Workflow:

```text
1. cutoff = now - 15min30s
2. BEGIN transaction
3. SELECT id FROM trading.orders
   WHERE status='PENDING'
     AND created_at < cutoff
   ORDER BY created_at
   FOR UPDATE SKIP LOCKED
   LIMIT 100
4. For each expired order:
   orderService.transition(CANCELLED, tx)
5. COMMIT
```

### 17.1 Vì sao có grace period 30s?

Race kinh điển:

```text
T=14:59.800 Payment webhook begin
T=15:00.000 Cron fires
T=15:00.100 Cron cancel order
T=15:00.300 Payment confirm order
```

Grace period làm cron chỉ xử lý:

```text
created_at < now - 15min30s
```

Cho payment webhook thêm 30s cushion.

Trade-off:

| Ưu | Nhược |
|---|---|
| Giảm race với payment sát hạn | Cancel chậm 30s |

### 17.2 Cron concurrency pattern cheatsheet

Phase 7 có 4 cron jobs với 2 pattern multi-pod safety khác nhau:

| Cron | Multi-pod safety | Lý do |
|---|---|---|
| `OrderExpiryService` | `FOR UPDATE SKIP LOCKED` | Pods shard rows naturally → max throughput 100 orders/pod/tick |
| `OutboxPublisherService` | `FOR UPDATE SKIP LOCKED` | Pods shard events → parallel publish 100 events/pod/tick |
| `OutboxCleanupService` | `pg_try_advisory_xact_lock` | DELETE bulk không cần shard; 1 pod đủ → tiết kiệm DB IO |
| `IdempotencyCleanupService` | `pg_try_advisory_xact_lock` | Cùng lý do cleanup, 1 pod chạy mỗi giờ |

Rule chung:
- Cần xử lý **nhiều rows/tick** + **idempotent per row** → `SKIP LOCKED` (sharding)
- Cần **bulk DELETE/maintenance** + **không cần shard** → `pg_try_advisory_xact_lock` (single executor)

---

## 18. BullMQ delayed job workflow

Sau checkout commit:

```text
CheckoutService
  → expiryQueue.add('expire', { orderId }, {
      delay: 15 phút + 30s grace (= cùng cutoff với Cron Step 15),
      jobId: 'expire:<orderId>',  // dedup natural — re-enqueue cùng orderId bị reject
      attempts: 3,                 // queue-level default
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 100, age: 24*3600 },
      removeOnFail: { count: 50, age: 7*24*3600 },  // keep failed 7 ngày để debug
    })
```

Redis lưu delayed job (ZADD score = enqueue_time + delay).

Đến hạn:

```text
ReservationExpiryProcessor.process(job)
  → getOrder(orderId)
  → nếu not found: skip
  → nếu status != PENDING: skip
  → nếu PENDING: transition(CANCELLED)
```

### 18.1 BullMQ vs Cron

| Tiêu chí | BullMQ delayed job | Cron Step 15 |
|---|---|---|
| Trigger | Job riêng cho từng order | Scan DB mỗi phút |
| Storage | Redis | PostgreSQL |
| Latency | Gần đúng expiry time | 0-60s drift |
| Redis crash | Có thể mất job | Không ảnh hưởng |
| Vai trò | Time-precise timer | Fail-safe safety net |

Dùng cả hai là belt-and-suspenders:

```text
BullMQ nhanh và chính xác.
Cron bền và không sót.
```

---

## 19. Auto-cancel race matrix

| Tình huống | Kết quả mong muốn | Cơ chế bảo vệ |
|---|---|---|
| BullMQ chạy trước cron | BullMQ cancel, cron không thấy PENDING | status filter |
| Cron chạy trước BullMQ | Cron cancel, BullMQ skip | processor precheck |
| Payment webhook thắng | Order PAID, expiry skip/fail version | status/version |
| Expiry thắng | Order CANCELLED, payment confirm nhận conflict | optimistic locking |
| Buyer manual cancel cùng lúc | Một transition thắng, transition còn lại 409 | optimistic locking |
| Redis mất job | Cron scan DB cancel eventually | DB-based cron |

---

## 20. OpenTelemetry trace propagation

Trace đi qua các boundary:

```text
HTTP request
  → RequestContext / OTel context
  → OutboxWriter stores trace_context JSONB
  → OutboxPublisher inject traceparent into AMQP headers
  → BaseConsumer extracts traceparent
  → Consumer span continues same trace tree
```

Mục tiêu:

```text
Một checkout request có thể trace được đến:
- DB transaction
- outbox write
- RabbitMQ publish
- consumer release stock
```

---

## 21. Failure scenarios và expected behavior

### 21.1 Client retry checkout vì timeout

```text
IdempotencyKey COMPLETED
  → replay cached response
  → không tạo order lần 2
```

### 21.2 RabbitMQ offline

```text
Outbox row vẫn PENDING
Publisher thấy amqp disconnected → skip
Broker hồi phục → publish lại
```

### 21.3 Consumer xử lý xong nhưng ack mất

```text
RabbitMQ redeliver
ProcessedEvent đã tồn tại
Consumer skip + ack
```

### 21.4 Cron crash giữa batch

```text
Transaction rollback
Không có half-cancelled batch
Tick sau retry
```

### 21.5 BullMQ job fail unexpected

```text
BullMQ retry attempts=3 exponential backoff
Sau đó failed job retained để debug
Cron vẫn là backup
```

### 21.6 Payment webhook sát hạn

```text
Grace 30s giảm race
Nếu vẫn race, Order.version quyết định winner
Loser nhận 409/conflict và phải reconcile
```

---

## 22. Các lệnh verify chính

### 22.1 Build

```bash
npm run build
```

### 22.2 Check order auto-cancel

```sql
SELECT id, status, created_at
FROM trading.orders
WHERE status = 'PENDING'
ORDER BY created_at ASC
LIMIT 10;
```

### 22.3 Check order history

```sql
SELECT order_id, from_status, to_status, changed_by, reason, metadata, created_at
FROM trading.order_status_histories
WHERE order_id = '<order-id>'::uuid
ORDER BY created_at;
```

### 22.4 Check outbox

```sql
SELECT id, event_type, status, published_at, payload->>'orderId' AS order_id
FROM platform.outbox_events
WHERE payload->>'orderId' = '<order-id>'
ORDER BY created_at DESC;
```

### 22.5 Check processed events

```sql
SELECT event_id, consumer, processed_at
FROM platform.processed_events
ORDER BY processed_at DESC
LIMIT 20;
```

### 22.6 Check inventory ledger

```sql
SELECT sku_id, order_id, change_type, delta, balance_after, reason, created_at
FROM catalog.inventory_ledger
WHERE order_id = '<order-id>'::uuid
ORDER BY created_at;
```

### 22.7 Check saga state

```sql
SELECT id, saga_type, aggregate_id, status, current_step, completed_steps, compensations, last_error
FROM trading.saga_states
WHERE aggregate_id = '<order-id>'::uuid
ORDER BY started_at DESC;
```

---

## 23. Debug checklist theo triệu chứng

### 23.1 Checkout tạo order nhưng stock không release khi cancel

Check theo thứ tự:

```text
1. order_status_histories có CANCELLED chưa?
2. platform.outbox_events có order.cancelled chưa?
3. outbox event status PUBLISHED chưa?
4. RabbitMQ queue có message stuck không?
5. processed_events có eventId + consumer chưa?
6. inventory_ledger có RELEASE chưa?
7. DLX có poison message không?
```

### 23.2 Outbox không publish

Check:

```text
1. RabbitMQ container healthy?
2. amqp.connected log?
3. outbox publisher cron có chạy không?
4. status PENDING có retryCount tăng không?
5. Có row bị lock lâu không?
```

### 23.3 BullMQ job không chạy

Check:

```text
1. Redis env: REDIS_HOST/REDIS_PORT đúng chưa?
2. JobsModule đã import AppModule chưa?
3. JobsModule đã import CheckoutModule chưa?
4. Processor boot log có không?
5. Queue name có đúng reservation-expiry không?
6. Job delay có đang là 15min30s không?
```

### 23.4 SagaState không được tạo

Check:

```text
1. CheckoutService có publish OrderPlacedEvent sau commit không?
2. SagaModule đã import AppModule chưa?
3. OrderSagaOrchestrator provider có boot không?
4. @Saga handler có catch error log không?
5. saga_states có unique/race issue không?
```

---

## 24. Những nguyên tắc không được phá

1. Không update `Order.status` trực tiếp bằng Prisma ở module khác.
   - Luôn dùng `OrderService.transition()`.

2. Không publish RabbitMQ trực tiếp trong business transaction.
   - Luôn ghi OutboxEvent trước.

3. Consumer side effect phải đi cùng Inbox dedup trong cùng transaction.
   - Dedup riêng, business riêng là sai.

4. Mutation endpoint quan trọng phải có Idempotency-Key.
   - Checkout/cancel/refund/payment callback cần idempotent.

5. Money không dùng float.
   - Decimal/string/integer cents theo policy từng field.

6. Không log PII/raw token/raw email.
   - Mask nếu cần log.

7. Cron/BullMQ processor phải idempotent.
   - Luôn check status/current state trước khi transition.

---

## 25. Roadmap liên quan sau Phase 7

| Phase | Mở rộng |
|---|---|
| Phase 8 | Payment integration, payment webhook idempotency, payment saga advance |
| Phase 9 | Flash sale campaign, Redis stock, queue token, reconcile DB |
| Phase 10 | Notification consumers từ order/payment events |
| Phase 14 | Saga compensation, alerting, DLX dashboard, stuck saga recovery |
| Phase 15 | Prometheus/Grafana metrics cho outbox lag, queue depth, saga failure |

---

## 26. Critical fixes đã encounter trong Phase 7

Bài học máu đã trả khi xây Phase 7 — ghi lại để future debugger không phải đào lại từ đầu:

| Issue | Symptom | Root cause | Fix |
|---|---|---|---|
| App crash boot khi RabbitMQ offline | `Failed to connect to broker within 10000ms` → process exit | `connectionInitOptions: { wait: true, reject: true }` block boot | `wait: false` → background reconnect, app boot resilient |
| Outbox publisher "không chạy" | retry_count không tăng dù broker offline, cron tick có log | `amqp-connection-manager.publish()` auto-buffer khi disconnect → Promise NEVER RESOLVES → `publishOne()` await forever → tx hold infinity → tick sau SKIP LOCKED skip locked rows | Check `if (!this.amqp.connected) return false` trước khi gọi `publish()` |
| Global guards crash AMQP context | `Cannot read properties of undefined (reading 'authorization')` khi consumer nhận message | JwtAuthGuard / RateLimitGuard / LoggingInterceptor truy cập `request.headers` trong RabbitMQ context (`request` = undefined) | `if (context.getType() !== 'http') return true / next.handle()` ở 3 file |
| Ctrl+C không tắt cron | App hang sau Ctrl+C đầu, cần Ctrl+C lần 2 (force kill) | Thiếu `app.enableShutdownHooks()` trong main.ts → NestJS không bắt SIGINT/SIGTERM → ScheduleRegistry không stop crons | 1-line edit `app.enableShutdownHooks()` ngay trước `app.listen()` |
| Cron `INTERVAL '$1 minutes'` 42P18 error | OrderExpiry batch fail tx abort, retry_count không tăng | Postgres không bind parameter trong INTERVAL literal — `INTERVAL '$1 minutes $2 seconds'` không parse được | Compute `Date` ở app side, pass qua `${cutoff}` bind: Prisma cast TIMESTAMP đúng |
| OTel `Resource` v2.x type-only | TS error `'Resource' only refers to a type, but is being used as a value` | OTel SDK Resources v2.7 refactor — `Resource` chỉ là type, instance hóa qua factory | `import { resourceFromAttributes }` thay `new Resource(...)` |
| DTO `@IsUUID('4')` reject UUID v7 | Cart add fail "skuId phải là UUID v4" sau ID strategy refactor | DTO validator hardcode version 4, không accept UUID v7 từ seed mới | `@IsUUID('all')` accept mọi version. Đã schedule audit agent 2026-05-04 (`trig_012W5Hbptsc4aXH6iumXet1f`) cleanup các DTO khác |
| ConsoleSpanExporter quá noisy dev | Log dev ngập JSON span dump mỗi giây, không đọc được business log | OTel SDK init mặc định bật ConsoleSpanExporter | Gate sau env `OTEL_DEV_TRACES=1` — mặc định OFF, propagator vẫn work để bridge trace context |
| `permission denied` khi connect Redis BullMQ | BullMQ worker không start | Redis container có password nhưng `.env` không set `REDIS_PASSWORD` | Set ConfigService.get<string>('REDIS_PASSWORD') hoặc Redis container bỏ auth dev |

---

## 27. Mental model cuối cùng

Hãy hình dung hệ thống như một sân bay:

- `IdempotencyInterceptor` là nhân viên kiểm tra "vé này đã quẹt lần nào chưa?" trước cổng.
- `CheckoutService` là quầy check-in tạo vé.
- `StockService` + `InventoryLedger` là kho hàng + sổ kế toán nhập-xuất từng kiện.
- `OrderService.transition()` là cổng kiểm soát trạng thái hành khách (chỉ 1 cổng duy nhất, không cho ai bypass).
- `OrderStateMachine` là bảng quy định transit hợp lệ — nhân viên cổng tra bảng trước khi cho qua.
- `Outbox` là bảng thông báo chính thức không mất dữ liệu (đóng dấu trước, phát loa sau).
- `RabbitMQ` là hệ thống loa phát thông báo đến các bộ phận.
- `BaseConsumer` là nhân viên nghe loa nhưng kiểm tra vé đã xử lý chưa (dedup).
- `SagaState` là hồ sơ hành trình của hành khách (long-running journey log).
- `Cron OrderExpiry` là quản lý đi kiểm tra định kỳ (60s tick).
- `BullMQ ReservationExpiry` là đồng hồ báo thức riêng cho từng hành khách (precise timer).
- `OpenTelemetry` là camera giám sát ghi lại toàn bộ hành trình từ check-in đến boarding.

Khi tất cả phối hợp đúng, hệ thống đạt mục tiêu:

```text
Không tạo order trùng.
Không release stock trùng.
Không mất event quan trọng.
Không để order PENDING treo mãi.
Không chuyển trạng thái sai vòng đời.
Có audit trail để debug/reconcile.
```
