# Phase 9 — Flash Sale: Hồi ký kỹ thuật

> Tài liệu này là bản viết lại sau khi đã ship Slice 1 (BE) + Slice 2 (FE). Khác với một plan thông thường, nó bám theo **luồng chạy thực tế** của hệ thống — từ lúc buyer click "Mua ngay" trên trình duyệt cho tới khi DB ghi nhận order — và **giải thích lý do** đằng sau từng quyết định kỹ thuật.
>
> Người đọc mục tiêu: bản thân tương lai (anh) đọc lại để hiểu _tại sao_ code lại như vậy, đặc biệt với những công nghệ mới (Socket.IO, BullMQ delayed/repeatable jobs, Redis Lua atomic, virtual queue).
>
> Quy ước: mọi mục lớn đều cố gắng đi theo thứ tự **Why → Options → Trade-off → Decision** trước khi vào **How**. Nếu thấy chỉ có "How" mà không có "Why" — đó là chỗ tôi viết lười, anh nên ping em sửa.

---

## Phần 1 — Vì sao Flash Sale khó

### 1.1 Bốn bài toán cốt lõi

Một campaign Flash Sale điển hình của Shopee/Lazada nhìn bên ngoài thì đơn giản: "đến giờ X, mở bán Y sản phẩm với giá Z, ai nhanh tay thì được". Nhưng dưới capot có **bốn vấn đề kỹ thuật** mà nếu giải quyết sai một cái thôi là sập:

| #   | Vấn đề                                                                                    | Hậu quả nếu giải sai                                                | Phase 9 giải bằng                         |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------- |
| 1   | **Concurrency**: 10.000 user cùng nhấn "Mua" chung 1 giây                                 | Oversell — bán quá số lượng có thật, phải refund hàng loạt          | Redis + Lua atomic decrement              |
| 2   | **DB bottleneck**: PostgreSQL chỉ cõng được vài trăm INSERT/giây                          | Connection pool cạn, timeout cascade, full crash                    | Virtual queue + BullMQ release theo batch |
| 3   | **Cold start**: 10k request đồng thời đập vào DB ngay phút đầu                            | Thundering herd — DB bị quá tải ngay từ giây 0                      | Pre-warming Redis trước T-5min            |
| 4   | **UX real-time**: user cần biết "đang đứng số mấy", "đến lượt chưa", "còn bao nhiêu hàng" | Polling mỗi 1s = 10k req/s vô nghĩa, hoặc UX cùn (refresh thủ công) | Socket.IO push events                     |

Mỗi vấn đề ở trên là một câu hỏi phỏng vấn riêng. Phần lớn document này là để giải thích **vì sao** mình chọn từng giải pháp ở cột phải, chứ không phải "công thức nấu ăn".

### 1.2 Hiện trạng hạ tầng (đã verify trước khi viết code)

Phase 1–8 đã ship xuống `master` rất nhiều thứ có thể tái sử dụng. **Quy tắc bất thành văn của em**: trước khi viết bất cứ module mới nào, phải khảo sát xem cái gì đã có. Tránh "không biết tự mọc lại".

| Component sẵn có                                                                                               | Đường dẫn                                                                                                                                               | Phase 9 dùng vào việc gì                                                             |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Inventory` model với 4 cột flash sale (`flashSaleStock`, `flashSaleReserved`, `flashSaleSold`, `isFlashSale`) | [catalog/inventory.prisma](backend/prisma/models/catalog/inventory.prisma)                                                                              | Pre-allocate kho riêng cho campaign — _không_ đụng `totalStock` tới khi reconcile    |
| `Order` có `groupId`, `idempotencyKey`, `version`                                                              | [trading/order.prisma](backend/prisma/models/trading/order.prisma)                                                                                      | Flash sale order tái dùng schema này, sau khi tạo PENDING thì đi qua flow Payment cũ |
| `OutboxEvent` + Outbox publisher (BullMQ → RabbitMQ) + W3C trace context                                       | [platform/outbox.prisma](backend/prisma/models/platform/outbox.prisma), [outbox-writer.service.ts](backend/src/modules/outbox/outbox-writer.service.ts) | Phát event `flash-sale.order.placed` để Phase 10 (Notifications) lắng nghe sau này   |
| `RedisService.getClient()` (ioredis)                                                                           | [redis.service.ts](backend/src/core/cache/redis.service.ts)                                                                                             | Toàn bộ stock/queue/checkout token đều ở Redis                                       |
| `RateLimitGuard` + `@RateLimit({ max, windowMs })`                                                             | [rate-limit.guard.ts](backend/src/common/guards/rate-limit.guard.ts)                                                                                    | Chống bot trên endpoint /flash-sale/\*                                               |
| `IdempotencyInterceptor` + `@UseIdempotency()` (Stripe-spec)                                                   | [idempotency.interceptor.ts](backend/src/modules/idempotency/idempotency.interceptor.ts)                                                                | Chống user double-click → 2 đơn                                                      |
| `BullMQ` + `ioredis` (đã cài, đã wire ở `JobsModule`)                                                          | [jobs.module.ts](backend/src/modules/jobs/jobs.module.ts)                                                                                               | Pre-warm/activate/end + repeatable queue worker                                      |
| `OrderStateMachine` pure function (mẫu thiết kế)                                                               | [order-state-machine.ts](backend/src/modules/order/order-state-machine.ts)                                                                              | Em copy pattern này y hệt cho `FlashSaleCampaign`                                    |
| `Money` value object (integer cents)                                                                           | [money.ts](backend/src/shared/value-objects/money.ts)                                                                                                   | Giá flash phải dùng — float JS = sai số chết người                                   |

Còn **lỗ hổng** (Phase 9 phải bù):

- ❌ Model `FlashSaleCampaign` / `FlashSaleItem` (chưa tồn tại)
- ❌ Permission `flash-sale:*`
- ❌ Socket.IO (chưa cài deps, chưa có gateway)
- ❌ Toàn bộ UI (admin lẫn buyer)

### 1.3 Tại sao plan này lệch khỏi `impl_phase9.md` cũ

`impl_phase9.md` được viết khi project mới ở Phase 4 — nhiều giả định không còn đúng. Em đã sửa các điểm sau:

1. **Admin route**: dùng `/dashboard/flash-sale/*` (sidebar permission-based) thay vì `/admin/*`. Lý do: codebase đã có pattern `DashboardSidebar` lọc menu theo permission rồi (`/dashboard/users`, `/dashboard/seller-applications` đều thế) — không cần tạo route group `/admin` riêng.
2. **Outbox**: `OutboxWriterService.writeEvent(tx, ...)` thay vì gọi thẳng `tx.outboxEvent.create()` — vì service này tự inject W3C trace context (anh không phải nhớ).
3. **Rate limit**: dùng `@RateLimit` decorator hiện có, không viết `FlashSaleRateLimitGuard` riêng.
4. **Idempotency**: dùng `@UseIdempotency()` interceptor — service layer không cần check key thủ công nữa.
5. **Stock release sau campaign**: hoàn unsold về `flashSaleStock` (budget gốc), KHÔNG hoàn về `totalStock`. Lý do em viết kỹ ở [§2.2 Invariant kho hàng](#22-invariant-kho-hàng).

---

## Phần 2 — Luồng end-to-end (FE → BE → DB)

Đây là phần dài nhất. Em đi theo **đúng thứ tự thời gian** một campaign sống: admin tạo → schedule → pre-warm → active → buyer mua → end → reconcile.

### 2.1 Tổng quan kiến trúc bằng 1 biểu đồ

```
┌──────────────────────────────────────────────────────────────────────┐
│  ADMIN UI                                                            │
│  /dashboard/flash-sale → tạo Campaign DRAFT                          │
│                       → Add Items (deduct flashSaleStock)            │
│                       → Schedule (DRAFT→SCHEDULED + 3 BullMQ jobs)   │
└──────────────┬───────────────────────────────────────────────────────┘
               │ POST /flash-sale/campaigns
               ▼
┌──────────────────────────────────────────────────────────────────────┐
│  BACKEND — FlashSaleCampaignService                                  │
│   - prisma.flashSaleCampaign.create(...)                             │
│   - prisma.inventory.update(flashSaleStock--, flashSaleReserved++)   │
│   - flashSaleQueue.add('prewarm-campaign', { campaignId },           │
│                        { delay: T-5min, jobId: 'prewarm:{id}' })     │
│   - flashSaleQueue.add('activate-campaign', ..., delay: T0)          │
│   - flashSaleQueue.add('end-campaign', ..., delay: T+endTime)        │
└──────────────┬───────────────────────────────────────────────────────┘
               │ thời gian trôi qua...
               ▼
       ┌────────────────────────────────────┐
       │  T-5min: BullMQ fires 'prewarm'    │
       │  → FlashSaleProcessor handles:     │
       │    SET flash:stock:{cid}:{skuId}   │
       │    SET flash:campaign:{cid} JSON   │
       │    DB status: SCHEDULED→PRE_WARMING│
       └───────────────┬────────────────────┘
                       ▼
       ┌────────────────────────────────────┐
       │  T0: BullMQ fires 'activate'       │
       │  → DB status: PRE_WARMING→ACTIVE   │
       │  → Update Redis meta status        │
       │  → Add REPEATABLE job              │
       │    'process-queue-batch' every 5s  │
       └───────────────┬────────────────────┘
                       ▼
┌──────────────────────────────────────────────────────────────────────┐
│  BUYER UI — /flash-sale/[slug]                                        │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │  WS connect: io('/flash-sale', { auth: { token } })           │ │
│  │  emit 'subscribe_campaign' → join room "campaign:{cid}"       │ │
│  │                                                                │ │
│  │  click "Mua ngay" trên SKU                                    │ │
│  │  → POST /flash-sale/campaigns/:id/queue/join                  │ │
│  │  → server: ZADD flash:queue:{cid} NX {timestamp} {userId}     │ │
│  │  → return { position, estimatedWaitSeconds }                  │ │
│  │                                                                │ │
│  │  UI hiện QueueWaitingScreen (loading + countdown ước lượng)  │ │
│  └─────────────────────┬──────────────────────────────────────────┘ │
│                         │                                           │
│        ┌────────────────▼─────────────────────────────────┐         │
│        │  Mỗi 5 giây, repeatable BullMQ worker chạy:    │         │
│        │  → ZPOPMIN flash:queue:{cid} 50                │         │
│        │  → SETEX flash:checkout:{cid}:{uid} 300 "1"    │         │
│        │  → gateway.notifyCheckoutReady(uid, ...)        │         │
│        │  → emit WS 'checkout_ready' tới user           │         │
│        └────────────────┬─────────────────────────────────┘         │
│                         │                                           │
│  ┌──────────────────────▼─────────────────────────────────────────┐ │
│  │  CheckoutReadyDialog mở (countdown 5min)                      │ │
│  │  click "Xác nhận"                                              │ │
│  │  → POST /flash-sale/campaigns/:id/purchase                    │ │
│  │     header: Idempotency-Key: <UUID>                           │ │
│  │     body: { skuId, quantity: 1 }                              │ │
│  └──────────────────────┬─────────────────────────────────────────┘ │
└─────────────────────────┼─────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────────────────┐
│  BACKEND — FlashSaleOrderService.placeOrder()                        │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │  IdempotencyInterceptor (trước service):                     │   │
│  │  - Tra DB platform.idempotency_keys theo header              │   │
│  │  - Nếu hit → trả cached response, KHÔNG chạy service         │   │
│  └──────────────┬───────────────────────────────────────────────┘   │
│                 ▼                                                    │
│  Step 1: GET flash:campaign:{cid} → verify status=ACTIVE           │
│  Step 2: GET flash:checkout:{cid}:{uid} → verify exists            │
│  Step 3: EVALSHA flash_purchase.lua                                │
│          KEYS: stockKey, userLimitKey                              │
│          ARGV: quantity, maxUserPerSku                             │
│          → 1 = OK, -1 = OUT_OF_STOCK, -2 = LIMIT_EXCEEDED         │
│  Step 4: prisma.$transaction:                                      │
│          - Order PENDING + OrderItem (price=flashSalePrice)        │
│          - flashSaleItem.soldCount++                               │
│          - inventory.flashSaleReserved--, flashSaleSold++          │
│          - outboxWriter.writeEvent('flash-sale.order.placed')      │
│  Step 5: DEL flash:checkout:{cid}:{uid} (token single-use)         │
│  Step 6: gateway.notifyOrderResult(uid, success, orderId)          │
│  Step 7: return order → FE redirect /orders/{id}                   │
│                                                                      │
│  ⚠️ Nếu Step 4 throw → catch:                                      │
│     - INCRBY flash:stock:{cid}:{skuId} (compensate)                │
│     - DECRBY flash:user_limit:{cid}:{uid}:{skuId}                  │
│     - throw 500                                                     │
└──────────────────────────────────────────────────────────────────────┘

       sau endTime...
       ┌───────────────────────────────────┐
       │  BullMQ fires 'end-campaign'      │
       │  → FlashSaleReconcileService:     │
       │    - so sánh Redis vs DB sold     │
       │    - fix discrepancy              │
       │    - hoàn unsold về flashSaleStock│
       │    - SCAN+DEL all Redis keys      │
       │    - DB status: ACTIVE→ENDED      │
       │    - WS broadcast 'campaign_ended'│
       └───────────────────────────────────┘
```

Phần còn lại của tài liệu sẽ zoom vào từng giai đoạn — giải thích cặn kẽ.

### 2.2 Invariant kho hàng (đọc kỹ)

Đây là chỗ rất dễ bug nếu không cẩn thận. Schema `Inventory` có 5 cột số:

```
totalStock         tổng kho thực
reservedStock      đang đặt cọc (chờ thanh toán cho ORDER thường)
flashSaleStock     budget cho flash sale (admin set tay từ trước)
flashSaleReserved  đã phân bổ vào campaign cụ thể, chưa bán
flashSaleSold      đã bán thực qua flash sale
```

**Why** chia thành 2 pool riêng (`totalStock` vs `flashSaleStock`)? Vì lúc campaign đang chạy:

- Buyer mua thường vẫn phải thấy đủ hàng → `totalStock - reservedStock` không bị ảnh hưởng.
- Buyer flash sale không "tranh hàng" với buyer thường.
- Admin chủ động quyết "100 cái trên 500 cái cho flash" — không phải code tự đoán.

**Invariant** mà em ép code phải giữ vững (nếu vi phạm = bug):

```
Trước addItems:    flashSaleStock=B, flashSaleReserved=0, flashSaleSold=0
                   (B là "budget" admin set trước cho SKU đó)

addItems(qty=A):   flashSaleStock=B-A, flashSaleReserved=A, flashSaleSold=0
                   (chuyển A từ budget sang "đã đặt chỗ")

Mỗi sale qty=q:    flashSaleStock=B-A, flashSaleReserved=A-q, flashSaleSold=Σq
                   (giảm reserved, tăng sold, không đụng budget)

End campaign,      flashSaleStock=B-S, flashSaleReserved=0,   flashSaleSold=S
unsold=A-S:        (hoàn unsold về budget, clear reserved)
```

Tổng `flashSaleStock + flashSaleReserved + flashSaleSold` luôn bằng B. Đây là **quantity invariant** — mọi update phải giữ.

Em đã suýt code sai chỗ này: ban đầu định hoàn unsold về `totalStock`, nhưng thế là phá invariant (vì `totalStock` là pool khác). Phải hoàn về `flashSaleStock` để budget admin set vẫn còn nguyên cho lần sau dùng.

### 2.3 Admin tạo campaign → schedule

#### 2.3.1 Form FE (admin)

Anh vào `/dashboard/flash-sale/new`. Page render component [AdminCampaignForm](frontend/src/modules/flash-sale/components/AdminCampaignForm.tsx) — `react-hook-form` + `zodResolver(createCampaignSchema)`.

**Why** dùng `<input type="datetime-local">` thay vì DateTimePicker custom? 2 lý do:

- Đây là tool admin nội bộ, không cần UX tinh xảo.
- Browser tự lo locale + keyboard navigation. Custom picker tiềm ẩn bug timezone.

Trade-off: trông "thô" hơn. Chấp nhận được vì user là admin technical.

Schema zod có một detail tinh tế:

```ts
queueIntervalMs: z.coerce.number().int().min(1000).max(60_000).default(5000);
```

**Why** `z.coerce.number()` thay vì `z.number()`? Vì `<input type="number">` trả `string` (HTML form values luôn là string). Coerce convert tự động. Nhưng coerce làm `z.input<T>` ≠ `z.output<T>` — input là `unknown`, output là `number`. Phải dùng `useForm<Input, any, Output>` 3 generic, không ít dev biết:

```ts
useForm<CreateCampaignFormInput, undefined, CreateCampaignFormValues>(...)
```

Em mắc phải lỗi này trong lần build đầu tiên — TypeScript chửi resolver type không khớp.

#### 2.3.2 Service tạo campaign (BE)

Service ở [flash-sale-campaign.service.ts](backend/src/modules/flash-sale/campaign/flash-sale-campaign.service.ts) làm 3 việc:

```ts
async create(adminId, dto) {
  // 1. Validate range
  if (start >= end) throw BadRequest;

  // 2. Insert campaign
  const campaign = await prisma.flashSaleCampaign.create({...});

  // 3. Audit log
  this.auditService.log({ action: 'flash_sale.campaign.created', ... });

  return campaign;
}
```

Status mặc định là `DRAFT`. **Why** không cho tạo trực tiếp ở trạng thái khác? Vì DRAFT là cửa ngõ duy nhất chấp nhận thay đổi — admin có thể edit info, add/remove items thoải mái. Sau khi schedule thì lock lại. Đây là pattern **Aggregate consistency** (Domain-Driven Design): mỗi state machine có "edit window" rõ ràng.

#### 2.3.3 Add items — lúc invariant phải giữ

Khi admin POST `/flash-sale/campaigns/:id/items`:

```ts
addItems(campaignId, dto) {
  if (campaign.status !== DRAFT) throw BadRequest;

  return prisma.$transaction(async (tx) => {
    for (const input of dto.items) {
      const sku = await tx.productSku.findUnique({
        where: { id: input.skuId },
        include: { inventory: true },
      });

      // Guard 1: giá flash phải nhỏ hơn giá gốc
      if (flashPrice >= sku.price) throw FlashSalePriceInvalidException;

      // Guard 2: budget có đủ không
      if (sku.inventory.flashSaleStock < input.allocatedStock)
        throw FlashSaleStockInsufficientException;

      // Atomic: chuyển từ budget sang reserved
      await tx.inventory.update({
        where: { skuId },
        data: {
          flashSaleStock: { decrement: A },
          flashSaleReserved: { increment: A },
          isFlashSale: true,
        },
      });

      await tx.flashSaleItem.create({...});
    }
  });
}
```

**Why** đặt 2 lệnh update vào `$transaction`? Vì nếu giữa lúc decrement `flashSaleStock` và increment `flashSaleReserved` mà service crash, invariant bị phá vĩnh viễn. Transaction đảm bảo cả 2 chạy hoặc cả 2 rollback.

**Why** validate `flashPrice < sku.price` ở service chứ không phải DB CHECK? Vì DB không biết `sku.price` (cross-table). Nhưng `allocatedStock >= 0` thì có CHECK constraint — defence-in-depth: ngay cả khi service buggy, DB cũng từ chối.

#### 2.3.4 Schedule — Nơi BullMQ delayed jobs vào cuộc

Đây là chỗ cần giải thích cặn kẽ vì BullMQ delayed jobs là chìa khóa của Phase 9.

##### BullMQ là gì? (Why)

Hãy tưởng tượng anh muốn nói "5 phút nữa hãy chạy hàm `prewarm(campaignId)`". Cách thường gặp là `setTimeout(prewarm, 5 * 60 * 1000)`. Vấn đề:

1. Nếu Node process crash giữa chừng, timeout mất → never fire.
2. Nếu deploy nhiều instance, mỗi instance cùng `setTimeout` → fire 3 lần.
3. Không biết job đang chờ, đã chạy, hay đã fail.

**BullMQ** giải quyết bằng cách lưu job vào Redis (durable). Có 1 process (gọi là **worker**) lấy job ra chạy theo thời gian được set. Nhiều instance chạy cùng worker — BullMQ dùng atomic Redis op để chỉ 1 instance pick được job đó.

Chính xác hơn:

- **Queue** (`flash-sale`): hộp thư chứa jobs.
- **Job**: 1 đơn vị công việc (`{ name, data, opts }`). Có `id` để dedupe.
- **Worker**: process subscribe vào queue, pick job, chạy hàm xử lý, mark complete/fail.
- **Delayed job**: có `opts.delay` — Redis lưu vào sorted set theo "thời điểm sẵn sàng", worker chỉ thấy nó khi đến giờ.
- **Repeatable job**: BullMQ tự đẻ ra job mới mỗi `opts.repeat.every` ms.

##### How — `schedule()` method

```ts
async schedule(campaignId) {
  // 1. State machine validate
  assertFlashSaleCampaignTransition(campaign.status, SCHEDULED);

  // 2. Phải còn ít nhất 5 phút trước startTime
  if (startMs - now < 5 * 60_000) throw FlashSaleScheduleTooSoonException;

  // 3. DB: status DRAFT → SCHEDULED
  await prisma.flashSaleCampaign.update({ where: { id }, data: { status: SCHEDULED } });

  // 4. Enqueue 3 jobs delayed
  await flashSaleQueue.add('prewarm-campaign',  { campaignId },
                           { jobId: `prewarm:${id}`,  delay: startMs - 5min - now });
  await flashSaleQueue.add('activate-campaign', { campaignId },
                           { jobId: `activate:${id}`, delay: startMs - now });
  await flashSaleQueue.add('end-campaign',      { campaignId },
                           { jobId: `end:${id}`,      delay: endMs - now });
}
```

**Why** đặt `jobId` deterministic (`prewarm:{campaignId}`)? Vì BullMQ dedup theo `jobId`: nếu admin lỡ schedule 2 lần, job thứ 2 bị reject — không có 2 prewarm chạy ghi đè data.

**Why** bắt buộc `startMs - now > 5min`? Vì pre-warm offset đúng 5 phút. Nếu admin schedule campaign chỉ còn 2 phút, delay của prewarm job = `2min - 5min = -3min` → BullMQ fire ngay → có thể prewarm trước khi DB commit `SCHEDULED` xong → race condition.

##### Trade-off — tại sao không dùng @nestjs/schedule (`@Cron`)?

`@Cron` của NestJS chạy theo lịch tĩnh (cron expression), không hợp với "1 campaign cụ thể tại 1 thời điểm cụ thể". Còn nếu dùng cron polling kiểu "mỗi phút quét DB tìm campaign sắp đến giờ" — chậm và lãng phí query.

BullMQ delayed job rất chính xác (Redis sorted set), không cần polling, durable.

### 2.4 Pre-warm — lý do tồn tại của Redis trong campaign

#### 2.4.1 Why pre-warm

Câu hỏi tự nhiên: "tại sao không lúc 12:00 user vào, mới đọc DB lấy stock?". Mô phỏng:

```
12:00:00.000 — 10.000 user đồng loạt nhấn URL Flash Sale
12:00:00.001 — 10.000 HTTP request → Nest backend
12:00:00.002 — 10.000 SELECT stock FROM inventories WHERE skuId IN (...)
12:00:00.050 — PostgreSQL: connection pool tối đa 100, 9.900 đang chờ
12:00:00.500 — TimeoutException các phía, worst case full crash
```

**Pre-warm** chuyển thế: trước T0 5 phút, đọc DB **1 lần**, đẩy data vào Redis. Khi user vào lúc 12:00, mọi read đều đập vào Redis (100k+ ops/s) — DB hoàn toàn idle.

#### 2.4.2 Redis key schema (locked)

```
flash:stock:{campaignId}:{skuId}                INTEGER  (remaining stock)
flash:campaign:{campaignId}                     JSON     (metadata snapshot)
flash:queue:{campaignId}                        ZSET     (member=userId, score=timestamp)
flash:checkout:{campaignId}:{userId}            "1"      (TTL 300s)
flash:user_limit:{campaignId}:{userId}:{skuId}  INTEGER  (đã mua bao nhiêu)
```

**Why** prefix `flash:`? Để `redis-cli SCAN flash:*` lọc dễ khi debug.

**Why** TTL = `endTime - now + 3h` (xem [flash-sale.constants.ts](backend/src/modules/flash-sale/flash-sale.constants.ts))? 3 giờ buffer là khoảng "an toàn" cho reconcile chạy chậm. Nếu TTL = đúng endTime → có lúc reconcile chưa kịp đọc thì key đã bay → mất data → không reconcile được.

**Why** `flash:checkout:*` chỉ TTL 300s? Đây là token cho user để vào checkout, hết 5 phút mà chưa mua thì coi như "bỏ lượt", token tự xóa, vị trí giải phóng cho người khác. Mặc dù queue đã pop user ra, vẫn có thể có người khác trong queue cần xếp hàng tiếp.

Em viết key builders thành module riêng [flash-sale-redis-keys.ts](backend/src/modules/flash-sale/helpers/flash-sale-redis-keys.ts):

```ts
export const FlashSaleRedisKeys = {
    stock: (cid, skuId) => `flash:stock:${cid}:${skuId}`,
    campaign: (cid) => `flash:campaign:${cid}`,
    queue: (cid) => `flash:queue:${cid}`,
    checkout: (cid, uid) => `flash:checkout:${cid}:${uid}`,
    userLimit: (cid, uid, skuId) => `flash:user_limit:${cid}:${uid}:${skuId}`,
    cleanupPattern: (cid) => `flash:*:${cid}*`,
};
```

**Why** không inline string template literal trong service? 2 lý do:

- Đổi prefix 1 chỗ, đổi cả module.
- IDE refactor (rename) không "bỏ sót" nếu có chỗ inline.

#### 2.4.3 Processor + idempotent guard

[FlashSaleProcessor](backend/src/modules/flash-sale/workers/flash-sale.processor.ts):

```ts
@Processor('flash-sale')
class FlashSaleProcessor extends WorkerHost {
    async process(job) {
        switch (job.name) {
            case 'prewarm-campaign':
                return this.handlePreWarm(job);
            case 'activate-campaign':
                return this.handleActivate(job);
            case 'end-campaign':
                return this.handleEnd(job);
            case 'process-queue-batch':
                return this.handleProcessQueueBatch(job);
        }
    }

    async handlePreWarm(job) {
        const campaign = await this.repo.findById(job.data.campaignId);
        if (campaign.status !== SCHEDULED) {
            // Idempotent guard — nếu BullMQ retry, không ghi đè data
            this.logger.warn(`status=${campaign.status} → skip`);
            return { skipped: true };
        }

        const pipeline = redis.pipeline();
        for (const item of campaign.items) {
            pipeline.set(stockKey, item.allocatedStock);
            pipeline.expire(stockKey, ttlSeconds);
        }
        pipeline.set(metaKey, JSON.stringify(meta));
        pipeline.expire(metaKey, ttlSeconds);
        await pipeline.exec();

        await prisma.flashSaleCampaign.update({ data: { status: PRE_WARMING } });
    }
}
```

**Why** dùng `redis.pipeline()` thay vì lệnh riêng lẻ? Nếu campaign có 50 items + 2 lệnh per item + 2 lệnh meta = 102 lệnh. Không pipeline = 102 round-trip × 0.5ms = 51ms. Pipeline = 1 round-trip = 0.5ms. Nhanh gấp 100 lần.

**Why** status check `=== SCHEDULED` rất quan trọng? BullMQ **retry** khi job throw. Pre-warm có thể chạy 2 lần (lần 1 fail giữa chừng, lần 2 retry). Nếu lần 2 chạy mà status đã là `ACTIVE` → data đã được mọi người DECRBY, ghi đè bằng `allocatedStock` ban đầu = oversell.

### 2.5 Activate — kích hoạt repeatable worker

```ts
async handleActivate(job) {
  if (campaign.status !== PRE_WARMING) return { skipped: true };

  await prisma.flashSaleCampaign.update({ data: { status: ACTIVE }});

  // Update Redis meta status — luôn set với EX explicit để KHÔNG drop TTL.
  // Reconcile dựa vào TTL như safety net (xem §2.4.2). Nếu TTL hiện tại đã
  // mất (-1) hoặc key không có (-2) → recompute từ endTime + buffer 3h.
  const raw = await redis.get(metaKey);
  if (raw) {
    const meta = JSON.parse(raw);
    meta.status = ACTIVE;
    const ttl = await redis.ttl(metaKey);
    const safeTtl = ttl > 0
      ? ttl
      : Math.max(60, Math.ceil((campaign.endTime.getTime() - Date.now()) / 1000) + 3 * 3600);
    await redis.set(metaKey, JSON.stringify(meta), 'EX', safeTtl);
  }

  // ⭐ Khởi động repeatable job xử lý queue qua upsertJobScheduler (BullMQ v5.7+).
  // upsertJobScheduler IDEMPOTENT — gọi lại cùng schedulerId sẽ replace, không
  // tạo duplicate scheduler entry. API cũ `add({ jobId, repeat })` không dedup
  // theo user jobId — đây là sự cố Critical đã sửa sau code review.
  await this.flashSaleQueue.upsertJobScheduler(
    `queue-process:${campaignId}`,
    { every: campaign.queueIntervalMs }, // 5000ms default
    {
      name: 'process-queue-batch',
      data: { campaignId },
      opts: { removeOnComplete: true, removeOnFail: 10 },
    },
  );
}
```

**Why** chỉ start repeatable worker lúc activate, không phải lúc schedule? Để worker không tốn tài nguyên khi campaign chưa active. Trước T0, queue rỗng anyway, chạy worker chỉ chiếm CPU.

**Why** `upsertJobScheduler` thay vì `add({ jobId, repeat })`? BullMQ repeatable job nội bộ lưu scheduler entry keyed bởi `(name, repeat-options-hash)`, không phải user-supplied `jobId`. Gọi `add()` lại với cùng `jobId` vẫn có thể tạo duplicate scheduler → 2 worker chạy song song. `upsertJobScheduler(id, repeat, template)` (v5.7+) đảm bảo idempotent: dedup chính xác theo `id`. Counterpart cleanup là `removeJobScheduler(id)` thay cho `getRepeatableJobs() + removeRepeatableByKey()` cũ.

### 2.6 Buyer browse + join queue

Đây là phần FE bắt đầu chạy.

#### 2.6.1 Socket.IO 101 — vì sao em chọn nó (How + Why)

Anh chưa làm Socket.IO bao giờ. Em cố giải thích từ con số 0:

##### Vì sao cần WebSocket

Buyer trên trang `/flash-sale/[slug]` muốn biết liên tục:

- Vị trí queue đang số mấy.
- Còn bao nhiêu hàng cho mỗi SKU.
- Khi nào tới lượt mình.

**Cách 1 — HTTP polling**: client mỗi 2 giây gọi `GET /queue/position`. Vấn đề:

- 10k user × 0.5 req/s = 5k req/s vô nghĩa.
- Latency: lúc tới lượt user thật sự, worst case anh chờ 2s mới biết. UX cùn.

**Cách 2 — Long polling**: server giữ HTTP request cho tới khi có update mới. Đỡ hơn nhưng vẫn 1 connection/user, scaling khó.

**Cách 3 — WebSocket**: 1 TCP connection 2 chiều, server **push** event xuống client ngay lập tức khi có update, không cần client hỏi. Mặc định Socket.IO là cái này (có fallback long-polling nếu network chặn WS).

##### Socket.IO khác gì native WebSocket?

Native WebSocket (RFC 6455) là protocol bare metal — chỉ có "send bytes / receive bytes". Socket.IO là **lib trên đầu**, thêm:

- **Auto reconnect** khi mạng đứt.
- **Rooms**: server nhóm sockets thành room, gọi `io.to(room).emit(...)` push tới tất cả thành viên. Phase 9 tận dụng: room `campaign:{cid}` chứa mọi socket đang xem campaign đó.
- **Namespaces**: chia logic thành kênh độc lập. Phase 9 dùng `/flash-sale` — không lẫn với namespace mặc định `/`.
- **Acknowledgements**: client emit có callback khi server confirm.
- **Auto JSON serialize**.

Trade-off: Socket.IO không "thuần WebSocket" — client phải dùng `socket.io-client` lib (~30KB), không nói chuyện với server bình thường được. Đổi lại tiện gấp nhiều.

##### Multi-instance — vì sao có Redis adapter

Tưởng tượng anh deploy backend 2 instance (Pod A, Pod B):

```
User Alice (subscribe campaign-X) ─── connect tới Pod A
User Bob   (subscribe campaign-X) ─── connect tới Pod B

Khi server muốn `io.to('campaign:campaign-X').emit('stock_update', ...)`:
  - Pod A có Alice trong room → push được
  - Pod B có Bob, nhưng Pod A không biết Bob tồn tại → Bob KHÔNG nhận event
```

Để 2 pod "biết" nhau, cần kênh trung gian. **Redis adapter** dùng Redis Pub/Sub:

```
Pod A.io.to(...).emit('stock_update', ...)
   → Adapter publish lên Redis channel "socket.io:campaign:X"
   → Pod B.adapter subscribe channel này, nhận message
   → Pod B push xuống Bob
```

Triển khai trong [redis-io-adapter.ts](backend/src/core/realtime/redis-io-adapter.ts):

```ts
class RedisIoAdapter extends IoAdapter {
  async connectToRedis() {
    const pubClient = createClient({ url });   // node-redis v4
    const subClient = pubClient.duplicate();
    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient);
  }

  createIOServer(port, options) {
    const server = super.createIOServer(port, { ...options, cors: {...} }) as Server;
    if (this.adapterConstructor) server.adapter(this.adapterConstructor);
    return server;
  }
}
```

Wire trong `main.ts`:

```ts
const redisIoAdapter = new RedisIoAdapter(app);
await redisIoAdapter.connectToRedis();
app.useWebSocketAdapter(redisIoAdapter);
```

**Why** không reuse `RedisService` ioredis client mà phải tạo `node-redis` client mới? Vì Socket.IO adapter cần `pSubscribe` (pattern subscribe blocking — connection nào subscribe rồi không gọi command thường được nữa). Nếu chia sẻ client với app → mọi `redis.get/set/del` của app sẽ bị stuck.

##### Gateway phía BE — auth + room + push

[FlashSaleGateway](backend/src/modules/flash-sale/realtime/flash-sale.gateway.ts):

```ts
@WebSocketGateway({ namespace: '/flash-sale' })
class FlashSaleGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private userSockets = new Map<string, Set<string>>(); // userId → Set<socketId>

  async handleConnection(client) {
    // Auth qua JWT trong handshake
    const token = client.handshake.auth?.token;
    const payload = await this.jwtService.verifyAsync(token, { secret });
    client.userId = payload.sub;

    // Track sockets — 1 user có thể mở nhiều tab
    let set = this.userSockets.get(userId) ?? new Set();
    set.add(client.id);
    this.userSockets.set(userId, set);
  }

  handleDisconnect(client) {
    // Cleanup, tránh memory leak
    const set = this.userSockets.get(client.userId);
    set?.delete(client.id);
    if (set?.size === 0) this.userSockets.delete(client.userId);
  }

  @SubscribeMessage('subscribe_campaign')
  async onSubscribeCampaign(@ConnectedSocket() client, @MessageBody() body) {
    // Validate UUID — không validate => client có thể join arbitrary room
    // (vd 'campaign:*'), thậm chí nhiều ngàn room/giây ⇒ DoS / cross-tenant leak.
    // Đây là sự cố Critical đã sửa sau code review.
    const cid = body?.campaignId;
    if (typeof cid !== 'string' || !UUID_RE.test(cid)) {
      return { event: 'error', data: { reason: 'INVALID_CAMPAIGN_ID' } };
    }
    await client.join(`campaign:${cid}`);
  }

  // Method gọi từ services — push event xuống user/room
  notifyCheckoutReady(userId, payload) {
    for (const socketId of this.userSockets.get(userId) ?? []) {
      this.server.to(socketId).emit('checkout_ready', payload);
    }
  }

  broadcastStockUpdate(campaignId, stocks) {
    this.server.to(`campaign:${campaignId}`).emit('stock_update', { stocks, ... });
  }
}
```

**Why** track `userSockets` Map thay vì chỉ dùng room? Vì có 2 loại push:

- **Targeted** (đến 1 user, mọi tab user mở): `checkout_ready`, `order_result`. Cần biết tất cả socketId của 1 userId.
- **Broadcast** (mọi user trong room): `stock_update`, `queue_position`. Đã có room.

Không dùng `socket.to(userId)` được vì userId không phải socketId. Có thể join mỗi user vào room `user:{userId}` — nhưng Map nhanh hơn (O(1) vs Redis adapter pubsub round-trip).

##### Provider FE — kết nối socket khi đăng nhập

[SocketProvider.tsx](frontend/src/modules/realtime/context/SocketProvider.tsx):

```tsx
export function SocketProvider({ children }) {
    const accessToken = useAuthStore((s) => s.accessToken);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const [socket, setSocket] = useState<FlashSaleSocket | null>(null);
    const [isConnected, setIsConnected] = useState(false);

    useEffect(() => {
        if (!isAuthenticated || !accessToken) return;

        const baseUrl = extractBaseUrl(env.API_URL); // 'http://localhost:8000'
        const instance = io(`${baseUrl}/flash-sale`, {
            auth: { token: accessToken },
            transports: ['websocket'],
            reconnection: true,
            reconnectionAttempts: 5,
        });

        instance.on('connect', () => setIsConnected(true));
        instance.on('disconnect', () => setIsConnected(false));

        setSocket(instance);
        return () => {
            instance.disconnect();
            setSocket(null);
        };
    }, [isAuthenticated, accessToken]);

    return <SocketContext.Provider value={{ socket, isConnected }}>{children}</SocketContext.Provider>;
}
```

Wrap quanh app trong [layout.tsx](frontend/src/app/layout.tsx).

**Why** lazy connect (chỉ connect khi đã login)? Vì backend gateway require JWT trong handshake — nếu connect trước login sẽ bị disconnect ngay. Tránh "spam connection" lúc user mới vào trang chưa login.

**Why** `transports: ['websocket']` ép pure WS? Default là `['polling', 'websocket']` — fallback long-polling nếu WS chặn. Không cần fallback trong dev/prod modern, ép thẳng WS để tiết kiệm 1 round-trip upgrade.

##### Hook subscription

[useFlashSaleEvents.ts](frontend/src/modules/realtime/hooks/useFlashSaleEvents.ts):

```ts
export function useFlashSaleSubscription(campaignId, handlers) {
    const { socket } = useFlashSaleSocket();

    useEffect(() => {
        if (!socket || !campaignId) return;

        const subscribe = () => socket.emit('subscribe_campaign', { campaignId });
        if (socket.connected) subscribe();
        socket.on('connect', subscribe); // ⭐ resubscribe khi reconnect

        if (handlers.onCheckoutReady) socket.on('checkout_ready', handlers.onCheckoutReady);
        if (handlers.onStockUpdate) socket.on('stock_update', handlers.onStockUpdate);
        // ... các events khác

        return () => {
            socket.off('connect', subscribe);
            socket.off('checkout_ready', handlers.onCheckoutReady);
            // ... cleanup
            if (socket.connected) socket.emit('unsubscribe_campaign', { campaignId });
        };
    }, [socket, campaignId]);
}
```

**Why** đăng ký `socket.on('connect', subscribe)`? Vì khi mạng đứt + reconnect, server-side đã quên anh trong room. Phải emit `subscribe_campaign` lại.

**Why** cleanup `off()` từng listener thay vì `removeAllListeners`? Vì component khác có thể đang nghe cùng event với cùng socket — không xóa lung tung của người khác.

#### 2.6.2 Join queue — Redis Sorted Set + ZADD NX

Buyer click "Mua ngay" → page gọi `useJoinQueueMutation`:

```ts
POST /flash-sale/campaigns/:id/queue/join
```

[FlashSaleQueueService.joinQueue](backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts):

```ts
async joinQueue(campaignId, userId) {
  const meta = await this.readMeta(campaignId); // GET flash:campaign:{cid}
  if (meta.status !== ACTIVE) throw CampaignNotActiveException;
  if (now < startTime || now >= endTime) throw CampaignTimeBoundException;

  const queueKey = FlashSaleRedisKeys.queue(campaignId);
  const now = Date.now();

  // ⭐ ZADD với flag NX — chỉ thêm nếu chưa có member đó
  await redis.zadd(queueKey, 'NX', now, userId);

  const rank = await redis.zrank(queueKey, userId);
  const position = rank + 1; // 0-indexed → 1-indexed
  const estimatedWaitSeconds = ceil(position / batchSize) * intervalMs / 1000;

  return { position, estimatedWaitSeconds };
}
```

##### Tại sao ZSET, không phải LIST?

Redis có 2 kiểu collection cho queue:

| Operation               | LIST (LPUSH/RPOP) | ZSET (ZADD/ZPOPMIN)                           |
| ----------------------- | ----------------- | --------------------------------------------- |
| FIFO order              | tự nhiên          | dùng timestamp làm score                      |
| Get position của 1 user | O(N), phải scan   | O(logN) — `ZRANK`                             |
| Dedup (1 user 1 vị trí) | không hỗ trợ      | `ZADD NX` flag — reject nếu member đã tồn tại |
| Pop batch N             | loop RPOP N lần   | `ZPOPMIN N` 1 command atomic                  |
| Remove user cụ thể      | O(N) (LREM)       | O(logN) — `ZREM`                              |

ZSET thắng mọi tiêu chí quan trọng. Trade-off: tốn nhiều memory hơn LIST (cần lưu cả score), nhưng với 10k user thì không đáng kể.

##### `ZADD NX` — lý do duy nhất 1 vị trí/user

Flag `NX` (Not eXist) cho ZADD: "chỉ thêm nếu member chưa tồn tại trong set". Nếu user đã có vị trí, gọi lại `ZADD NX` không thay đổi gì — return 0. Đây là **anti-bot căn bản**: bot không thể spam join queue 100 lần để chiếm 100 chỗ; 1 userId = 1 chỗ.

Trade-off: nếu user mất kết nối rồi vào lại, vị trí cũ vẫn giữ — không "ưu tiên" lần vào sau. Đúng tinh thần FIFO.

#### 2.6.3 Repeatable worker xử lý queue

Mỗi `queueIntervalMs` (default 5000ms), BullMQ fire job `process-queue-batch`. Handler:

```ts
async processBatch(campaignId) {
  if (meta.status !== ACTIVE) return 0;

  // ZPOPMIN N — atomic pop N member có score thấp nhất (early users)
  const popped = await redis.zpopmin(queueKey, batchSize); // [uid1, score1, uid2, ...]

  const pipeline = redis.pipeline();
  const userIds: string[] = [];
  for (let i = 0; i < popped.length; i += 2) {
    const uid = popped[i];
    userIds.push(uid);
    pipeline.set(checkoutKey(uid), '1', 'EX', 300); // SETEX
  }
  await pipeline.exec();

  // Push WS notification cho mỗi user
  for (const uid of userIds) {
    this.gateway.notifyCheckoutReady(uid, { ... });
  }

  // Broadcast queue + stock update tới room
  this.gateway.broadcastQueueUpdate(campaignId, { totalInQueue: ..., lastBatchSize: userIds.length });
  await this.broadcastStock(campaignId, meta);
}
```

##### Tại sao `ZPOPMIN` chứ không phải `ZRANGE` + `ZREM`?

```
Sai cách:
  ZRANGE queue 0 49        → [uid1, ..., uid50]
  ZREM queue uid1 ... uid50 → xoá 50 user

Vấn đề: giữa 2 command, có user mới ZADD vào → có thể bị xoá nhầm hoặc bị bỏ qua.

Đúng cách:
  ZPOPMIN queue 50         → atomic: vừa lấy vừa xóa, race-free.
```

`ZPOPMIN N` là 1 lệnh duy nhất, Redis single-thread đảm bảo không có operation nào xen vào. Đây là lý do em không dùng `ZRANGEBYSCORE + ZREM`.

##### Vì sao phải push WS từ worker, không phải từ HTTP handler?

Trình tự là: user gửi HTTP join queue → server ZADD → return position. **Sau đó** user "im lặng chờ". Không có HTTP request nào đang chạy lúc tới lượt user. Server cần 1 cách "tự động gọi" khi tới lượt → đó là WS push.

Nếu không có WS, phương án thay thế: client poll `GET /queue/position` mỗi 2s. Đây cũng là **fallback** em đã code (xem `useQueuePositionQuery` với `refetchInterval: 2000`) — phòng trường hợp socket fail.

#### 2.6.4 FE phản ứng khi nhận `checkout_ready`

Page `/flash-sale/[slug]` (xem [page.tsx](<frontend/src/app/(protected)/flash-sale/[slug]/page.tsx>)):

```tsx
const [joinResult, setJoinResult] = useState(null);
const [checkoutOpen, setCheckoutOpen] = useState(false);
const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<Date | null>(null);

useFlashSaleSubscription(campaignId, {
    onCheckoutReady: (payload) => {
        setCheckoutExpiresAt(new Date(Date.now() + payload.expiresInSeconds * 1000));
        setCheckoutOpen(true);
        toast.success('Đến lượt bạn — vui lòng xác nhận trong 5 phút!');
    },
    onStockUpdate: (payload) => setRealtimeStocks(payload.stocks),
    onQueuePosition: (payload) => setTotalInQueue(payload.totalInQueue),
    onOrderResult: (payload) => {
        if (payload.status === 'success') router.push(ROUTES.ORDERS.DETAIL(payload.orderId!));
    },
});
```

State machine của UI:

```
[init] ──"Mua ngay"── [joinQueue mutation] ──ok── [QueueWaitingScreen]
                                                       │
                              ──WS 'checkout_ready'────┤
                                                       ▼
                                              [CheckoutReadyDialog open]
                                                       │
                              ──"Xác nhận mua"─────────┤
                                                       ▼
                                              [purchase mutation]
                                                       │
                              ──ok──► router.push('/orders/{id}')
                              ──409 Hết hàng──► toast + close dialog
```

**Why** lưu `checkoutExpiresAt` (Date) thay vì `expiresInSeconds` (số)? Vì countdown ở `CountdownTimer` cần biết "tới ms nào thì hết", không phải "còn bao lâu lúc render". Nếu lưu seconds, mỗi render mới tính lại sai.

**Why** code `Date.now()` không nằm trong `useMemo`/render? React-hooks lint quy định "render phải thuần". `Date.now()` không thuần. Em đẩy việc tính `expiresAt` vào event handler `onCheckoutReady` — chạy 1 lần khi nhận event, lưu vào state, render thuần.

### 2.7 Purchase — Lua script trái tim hệ thống

Đây là chỗ sống còn của Phase 9. Em viết riêng phần này.

#### 2.7.1 Bài toán race condition

Còn 1 sản phẩm cuối, 2 user cùng nhấn "Mua":

```
T1: User A — GET stock → 1 (còn hàng)
T2: User B — GET stock → 1 (còn hàng)
T3: User A — DECRBY stock 1 → 0 ✓
T4: User B — DECRBY stock 1 → -1 ✗ OVERSELL
```

Cả 2 đều "thấy" còn hàng, cả 2 đều "trừ" → bán 2 cái trên 1 cái.

#### 2.7.2 4 phương án — Trade-off table

##### A. PostgreSQL `SELECT FOR UPDATE`

```sql
BEGIN;
  SELECT stock FROM inventories WHERE skuId = X FOR UPDATE; -- row lock
  -- check stock > 0
  UPDATE inventories SET stock = stock - 1 WHERE skuId = X;
COMMIT;
```

**Trade-off**: ACID strong, đơn giản, không cần Redis. NHƯNG row-level lock + connection pool 100-200 = throughput ~500 tx/s. 10k concurrent → 9.5k chờ → timeout cascade. **Không phù hợp Flash Sale**.

##### B. Optimistic locking (version column)

```sql
UPDATE inventories
SET stock = stock - 1, version = version + 1
WHERE skuId = X AND version = $oldVersion;
-- count = 0 → retry
```

**Trade-off**: không lock, throughput tốt hơn FOR UPDATE. Nhưng dưới áp lực 10k, **retry rate cao** → CPU spent retry, vẫn tắc. Order Phase 7 dùng pattern này (transition state) vì traffic thấp, nhưng Flash Sale là apples-to-oranges.

##### C. Distributed lock (Redlock)

```
LOCK lock:stock:X 5s
GET stock
DECRBY stock 1
UNLOCK
```

**Trade-off**: Lock contention — 10k user tranh nhau 1 lock → sequential. Throughput ~10k ops/s. Mỗi op cần 3 round-trip Redis (lock + op + unlock). Lock timeout nếu app crash.

##### D. Redis Lua atomic (lựa chọn của Phase 9)

```
EVALSHA flash_purchase.sha 3 stockKey limitKey metaKey 1 maxPerUser
  → 1 / -1 / -2 / -3
```

**Why** thắng:

- Redis single-thread → Lua script chạy nguyên khối, không xen.
- Không cần lock, không cần distributed coordination.
- 1 round-trip → latency <1ms.
- Throughput ~100k ops/s.

**Trade-off đắng nhất**: Logic phải đủ đơn giản để viết bằng Lua (Redis không cho call ra ngoài, không có if-else phức tạp với data từ DB). Flash Sale chỉ cần "check limit + DECRBY + INCRBY" — quá đơn giản. Nếu logic phức tạp hơn (vd cần JOIN 3 bảng) thì Lua không đủ, phải Redlock.

#### 2.7.3 Script Lua

[flash_purchase.lua](backend/src/modules/flash-sale/lua/flash_purchase.lua):

```lua
-- KEYS[1] = flash:stock:{cid}:{skuId}
-- KEYS[2] = flash:user_limit:{cid}:{uid}:{skuId}
-- KEYS[3] = flash:campaign:{cid}                   (JSON, có field "status")
-- ARGV[1] = quantity
-- ARGV[2] = maxUserPerSku

-- Step 0: Status guard. Reject ngay nếu meta thiếu hoặc status ≠ ACTIVE.
-- Bịt window TOCTOU: admin có thể flip ENDED giữa lúc placeOrder đọc meta
-- (HTTP layer) và Lua chạy → nếu không check trong script thì có thể vi phạm
-- DB CHECK `sold_count <= allocated_stock`.
local metaRaw = redis.call('GET', KEYS[3])
if not metaRaw then return -3 end       -- CAMPAIGN_NOT_ACTIVE (meta missing)
local meta = cjson.decode(metaRaw)
if meta.status ~= 'ACTIVE' then return -3 end

-- Step 1: Check user limit TRƯỚC (rẻ — không đụng stock)
local current = tonumber(redis.call('GET', KEYS[2]) or '0')
if current + tonumber(ARGV[1]) > tonumber(ARGV[2]) then
  return -2 -- USER_LIMIT_EXCEEDED
end

-- Step 2: DECRBY stock atomic
local remaining = redis.call('DECRBY', KEYS[1], ARGV[1])

-- Step 3: Nếu < 0 → rollback
if remaining < 0 then
  redis.call('INCRBY', KEYS[1], ARGV[1])
  return -1 -- OUT_OF_STOCK
end

-- Step 4: Stock OK → tăng user_limit
redis.call('INCRBY', KEYS[2], ARGV[1])
return 1 -- SUCCESS
```

**Why** thêm KEY 3 (meta) làm Step 0 status guard? Sự cố Critical sau code review: trước đây Lua chỉ check stock + user_limit. Nếu admin flip campaign sang ENDED hoặc reconcile chạy giữa lúc user đang `placeOrder`, Lua vẫn cho phép DECRBY → DB tx insert order với `flashSaleSold += qty` vượt `allocatedStock` → vi phạm CHECK. Đưa status check vào Lua đảm bảo cả 3 điều kiện (status, stock, limit) atomic trong cùng round-trip.

**Why** check user limit trước, DECRBY sau? Tiết kiệm 1 cặp DECRBY+INCRBY rollback nếu user đã hết quota — case này thông thường khá phổ biến (user spam click).

**Why** "DECRBY trước → check < 0 → rollback" thay vì "GET → check > 0 → DECRBY"? Trong Redis single-thread Lua thì 2 cách kết quả như nhau. Nhưng:

- DECRBY trả ngay giá trị mới — 1 command thay vì 2.
- Đỡ "race window" trong tâm trí khi đọc — code rõ là atomic.

##### Companion script: `flash_compensate.lua` — atomic rollback

[flash_compensate.lua](backend/src/modules/flash-sale/lua/flash_compensate.lua):

```lua
-- KEYS[1] = flash:stock:{cid}:{skuId}
-- KEYS[2] = flash:user_limit:{cid}:{uid}:{skuId}
-- ARGV[1] = quantity

local qty = tonumber(ARGV[1])
redis.call('INCRBY', KEYS[1], qty)        -- Hoàn stock

local current = tonumber(redis.call('GET', KEYS[2]) or '0')
local newLimit = current - qty
if newLimit < 0 then newLimit = 0 end     -- Clamp về 0 nếu sẽ âm

if newLimit == 0 then
  redis.call('DEL', KEYS[2])
else
  redis.call('SET', KEYS[2], newLimit)
end
return 1
```

**Why** cần script riêng cho compensation thay vì 2 lệnh `INCRBY stock` + `DECRBY user_limit` từ Node? Sự cố Critical sau code review: nếu DECRBY thứ 2 fail (network blip, Redis crash) → stock đã hoàn nhưng `user_limit` vẫn cao → user bị `USER_LIMIT_EXCEEDED` vĩnh viễn. Lua single-thread đảm bảo 2 thao tác all-or-nothing.

#### 2.7.4 Loader — EVALSHA + NOSCRIPT retry

[flash-sale-lua-loader.ts](backend/src/modules/flash-sale/helpers/flash-sale-lua-loader.ts):

```ts
export enum FlashPurchaseResult {
  SUCCESS = 1,
  OUT_OF_STOCK = -1,
  USER_LIMIT_EXCEEDED = -2,
  CAMPAIGN_NOT_ACTIVE = -3, // ⭐ Thêm sau code review
}

@Injectable()
class FlashSaleLuaLoader implements OnModuleInit {
  private flashPurchaseSha = '';
  private flashCompensateSha = '';   // ⭐ Thêm script compensate

  async onModuleInit() {
    await this.loadFlashPurchaseScript();
    await this.loadFlashCompensateScript();
    // Cả 2 script được SCRIPT LOAD → cache 40-char SHA1 cho EVALSHA.
  }

  async executeFlashPurchase({ stockKey, userLimitKey, metaKey, quantity, maxUserPerSku }) {
    try {
      return await redis.evalsha(this.flashPurchaseSha, 3,        // ⭐ 3 KEYS
                                 stockKey, userLimitKey, metaKey, // ⭐ + metaKey
                                 String(quantity), String(maxUserPerSku));
    } catch (err) {
      if ((err as Error).message?.includes('NOSCRIPT')) {
        await this.loadFlashPurchaseScript();
        return this.executeFlashPurchase(...);
      }
      throw err;
    }
  }

  // ⭐ Companion — gọi từ catch của placeOrder khi DB tx fail
  async executeFlashCompensate({ stockKey, userLimitKey, quantity }) {
    try {
      return await redis.evalsha(this.flashCompensateSha, 2,
                                 stockKey, userLimitKey,
                                 String(quantity));
    } catch (err) {
      if ((err as Error).message?.includes('NOSCRIPT')) {
        await this.loadFlashCompensateScript();
        return this.executeFlashCompensate(...);
      }
      throw err;
    }
  }
}
```

**Why** EVALSHA thay vì EVAL?

- `EVAL <full_script>` — gửi cả ~500 byte script qua wire mỗi call.
- `EVALSHA <sha1>` — chỉ gửi 40 ký tự hash, Redis lookup trong cache.

Với 100k call/s, savings đáng kể.

**NOSCRIPT** error xảy ra khi:

- Redis restart → script cache bay.
- Admin chạy `SCRIPT FLUSH`.

Em catch error này, gọi `SCRIPT LOAD` lại rồi retry — **transparent** với caller.

#### 2.7.5 placeOrder — đầy đủ flow

[FlashSaleOrderService.placeOrder](backend/src/modules/flash-sale/order/flash-sale-order.service.ts):

```ts
async placeOrder(userId, campaignId, dto) {
  // STEP 1: Verify campaign từ Redis (best-effort — Lua sẽ re-check status atomic)
  const meta = JSON.parse(await redis.get(campaignKey));
  if (meta.status !== ACTIVE) throw CampaignNotActiveException;

  // STEP 2: Verify checkout token
  if (!await redis.get(tokenKey)) throw CheckoutTokenMissingException;

  // STEP 3: Lua atomic — bao gồm cả status guard (KEYS[3] = metaKey).
  // Bịt window TOCTOU: admin có thể flip ENDED giữa STEP 1 và đây.
  const luaResult = await this.luaLoader.executeFlashPurchase({
    stockKey, userLimitKey, metaKey,         // ⭐ + metaKey
    quantity, maxUserPerSku: meta.maxUserPerSku,
  });
  if (luaResult === CAMPAIGN_NOT_ACTIVE) throw new CampaignNotActiveException(meta.status);
  if (luaResult === OUT_OF_STOCK)        throw new FlashSaleOutOfStockException();
  if (luaResult === USER_LIMIT_EXCEEDED) throw new FlashSaleUserLimitException(meta.maxUserPerSku);

  // Tới đây: Redis stock đã giảm. Nếu DB fail, PHẢI compensate atomic.

  let order;
  try {
    order = await prisma.$transaction(async (tx) => {
      // Lookup giá flash
      const flashItem = await tx.flashSaleItem.findUnique({...});
      const totalPrice = new Prisma.Decimal(flashItem.flashSalePrice).mul(quantity);

      // Tạo Order PENDING
      const order = await tx.order.create({
        data: {
          orderNumber: generateOrderNumber(), // 'FS-20260504-A3B7K2'
          userId, shopId, shopName,
          subTotal: totalPrice,
          totalPrice,
          status: PENDING,
          idempotencyKey: randomUUID(),
          items: {
            create: {
              skuId, quantity,
              price: flashItem.flashSalePrice,
              skuInfo: { source: 'flash-sale', campaignId, ... }
            }
          }
        }
      });

      // Cập nhật soldCount + Inventory
      await tx.flashSaleItem.update({ where: { id: flashItem.id },
                                      data: { soldCount: { increment: quantity }}});
      await tx.inventory.update({ where: { skuId },
                                  data: {
                                    flashSaleReserved: { decrement: quantity },
                                    flashSaleSold: { increment: quantity },
                                  }});

      // Outbox event — atomic với business write
      await this.outboxWriter.writeEvent(tx, {
        aggregateType: 'FlashSaleOrder',
        eventType: 'flash-sale.order.placed',
        payload: { orderId, userId, campaignId, ... }
      });

      return order;
    });
  } catch (err) {
    // ⭐ COMPENSATION qua Lua atomic — KHÔNG dùng 2 lệnh riêng (sự cố Critical đã sửa).
    // Nếu lệnh thứ 2 fail (network blip) → user_limit cao mãi → user bị USER_LIMIT_EXCEEDED
    // vĩnh viễn. Lua single-thread đảm bảo INCRBY stock + restore user_limit all-or-nothing.
    try {
      await this.luaLoader.executeFlashCompensate({ stockKey, userLimitKey, quantity });
    } catch (compErr) {
      // Compensation cũng fail (Redis unreachable): KHÔNG swallow — log để operator fix
      // tay; reconcile cuối campaign sẽ phát hiện discrepancy.
      this.logger.error(`COMPENSATION FAILED — Redis state inconsistent. ...`, compErr);
    }
    this.gateway.notifyOrderResult(userId, { status: 'failed', ... });
    throw new InternalServerErrorException(...);
  }

  // STEP 5: Cleanup checkout token (single-use)
  await redis.del(tokenKey);

  // STEP 6: Notify success
  this.gateway.notifyOrderResult(userId, { status: 'success', orderId: order.id, ... });

  return order;
}
```

##### Compensation pattern — vì sao chọn nó

Có 2 hệ thống: Redis (Lua decrement) và PostgreSQL (Order). Distributed transaction kinh điển.

**Phương án 1 — 2-Phase Commit (2PC)**: Cả 2 hệ thống cùng prepare → commit. Nếu 1 cái fail, cả 2 rollback. **Vấn đề**:

- Redis không support 2PC natively.
- 2PC blocking: tất cả tham gia phải wait cho coordinator → throughput giảm thê thảm.

**Phương án 2 — Saga**: Mỗi step có "compensation step" tương ứng. Step 1 (Lua decrement) có compensation là "INCRBY". Nếu Step 2 (DB) fail, gọi compensation của Step 1.

**Phương án 3 — Outbox + eventual**: Ghi cả 2 vào DB (Redis-state-mirror + Order), publish event qua outbox để consumer reflect lên Redis. Vấn đề: Redis là source of truth realtime → không phù hợp kịch bản này.

Em chọn **Saga (compensation manual)**:

```
Bình thường:  Lua DECRBY ─► DB INSERT ─► OK
Lỗi:          Lua DECRBY ─► DB FAIL   ─► Lua INCRBY ─► return error
```

Trade-off: Có **race window** (vài chục ms — bằng thời gian DB tx + outbox write) khi Redis stock đã trừ nhưng DB chưa commit/rollback. Trong window đó, Redis "nói còn 99", thực tế "100 vẫn chưa bán". Reconciliation cuối campaign sẽ fix nốt nếu có discrepancy.

**Sửa sau code review** (2026-05-06): compensation gốc dùng 2 lệnh `redis.incrby` + `redis.decrby` riêng với `.catch(() => undefined)` nuốt lỗi — nếu lệnh thứ 2 fail thì `user_limit` lên cao vĩnh viễn → user bị `USER_LIMIT_EXCEEDED` không bao giờ recovery. Đã chuyển sang `flash_compensate.lua` atomic + log structured khi compensation chính nó fail.

##### Idempotency — vì sao @UseIdempotency() đứng trước service

Buyer đôi khi nhấn nút "Xác nhận mua" 2 lần (network chậm, hết kiên nhẫn). Mỗi lần là 1 HTTP request riêng. Nếu service chạy 2 lần:

- Lần 1: Lua DECRBY 1, DB tạo order.
- Lần 2: Lua DECRBY 1 nữa (oversell!), DB tạo order thứ 2 (duplicate).

`@UseIdempotency()` interceptor chặn ở HTTP layer **trước khi** service chạy:

```
Request 1: header Idempotency-Key: abc-123
  Interceptor: Tra DB platform.idempotency_keys WHERE key='abc-123' → not found
              → claim key (INSERT row "in-flight")
              → cho service chạy
              → cache response
              → return response

Request 2: cùng header Idempotency-Key: abc-123
  Interceptor: tra DB → found "completed" với cached response
              → return cached response NGAY, không gọi service.
```

Service không phải biết gì về idempotency — interceptor lo. Đây là Stripe-spec.

**Why** không dedup ở service bằng `idempotencyKey` field trên `Order`? Vì service chạy SAU khi Lua đã DECRBY. Lúc service phát hiện duplicate, Redis đã giảm rồi. Phải compensate. Tốn thêm round-trip + race.

#### 2.7.6 Cleanup token

```ts
await redis.del(tokenKey);
```

**Why** cleanup ngay sau khi order tạo? Để token là **single-use**. Sau khi mua xong, dù còn TTL 4 phút, user không thể dùng token mua tiếp. Phải quay lại queue.

Nếu user huỷ giữa chừng (đóng dialog), token vẫn TTL 5 phút từ lúc cấp — sau đó tự bay.

### 2.8 End campaign + Reconciliation

##### 2.8.1 Vì sao cần reconciliation

Redis là source of truth lúc campaign ACTIVE. Nhưng đến cuối, **PostgreSQL phải là source of truth** (vĩnh viễn). Có 2 trường hợp Redis ≠ DB:

| Cảnh huống                                                           | Redis nói | DB nói | Cần làm gì                                                       |
| -------------------------------------------------------------------- | --------- | ------ | ---------------------------------------------------------------- |
| DB tx fail, compensation đã chạy                                     | còn 100   | sold 0 | match — không làm gì                                             |
| DB tx commit thành công, Redis network hỏng giữa Lua và compensation | còn 99    | sold 1 | match — không làm gì                                             |
| Compensation INCRBY fail (Redis crash đúng lúc) sau khi DB commit    | còn 100   | sold 1 | DB đúng — Redis sai. Reconcile theo DB?                          |
| Hard crash giữa Lua và DB tx start                                   | còn 99    | sold 0 | discrepancy thật — Redis đúng (đã decrement), DB phải tăng sold. |

Em chọn **Redis-as-truth** strategy: nếu Redis nói sold=N, thì DB phải khớp N. Lý do:

- Lua script chạy nguyên khối — DECRBY thành công nghĩa là ai đó đã claim slot. Không có "lỡ tay decrement".
- DB compensation có thể bị skip nếu app crash. Còn Redis compensation cũng vậy nhưng ít hơn (1 call thay vì cả tx).

Trade-off: nếu admin manually `redis-cli FLUSHDB` lúc đang campaign → Redis = empty → reconcile báo sold=allocated (vì allocated - 0 = allocated) → set DB sold=allocated dù thực tế bán ít hơn. Nhưng đây là manual mistake, không phải case bình thường.

##### 2.8.2 Reconciliation flow

[FlashSaleReconcileService.reconcile](backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts):

```ts
async reconcile(campaignId) {
  // STEP 0: Stop repeatable worker TRƯỚC khi snapshot, sau đó MGET 1 lần.
  // Đây là sự cố Critical đã sửa sau code review: thứ tự cũ stop worker cuối,
  // 2 vòng for-loop đọc redis.get riêng → giữa 2 vòng worker còn cấp checkout
  // token cho user mới → stock thay đổi → discrepancy/unsold tính sai.
  await this.stopQueueProcessing(campaignId); // -> removeJobScheduler(id)

  const stockKeys = campaign.items.map((it) => stockKey(campaignId, it.skuId));
  const stockSnapshot = await redis.mget(...stockKeys);
  const remainingBySkuId = new Map(
    campaign.items.map((it, i) => [it.skuId, Number(stockSnapshot[i] ?? 0)])
  );

  // STEP 1: discrepancy check (dùng snapshot)
  for (const item of campaign.items) {
    const remaining = remainingBySkuId.get(item.skuId);
    const redisSold = Math.max(0, item.allocatedStock - remaining);
    const dbSold = item.soldCount;
    const discrepancy = redisSold - dbSold;

    if (discrepancy !== 0) {
      await prisma.$transaction(async (tx) => {
        await tx.flashSaleItem.update({ data: { soldCount: redisSold }});
        await tx.inventory.update({ data: { flashSaleSold: { increment: discrepancy }}});
      });
    }
  }

  // STEP 2: campaign status -> ENDED (nếu chưa)
  if (campaign.status !== ENDED) {
    await prisma.flashSaleCampaign.update({ data: { status: ENDED }});
  }

  // STEP 3: Hoàn unsold về budget (cùng snapshot — KHÔNG re-read)
  for (const item of campaign.items) {
    const unsold = remainingBySkuId.get(item.skuId);
    if (unsold > 0) {
      await prisma.inventory.update({
        data: {
          flashSaleStock: { increment: unsold },
          flashSaleReserved: { decrement: unsold },
        }
      });
    }
  }

  // STEP 4: Cleanup Redis keys (SCAN + batch DEL)
  await this.archiveRedisKeys(campaignId, ...);

  // STEP 5: Broadcast (worker đã stop ở STEP 0)
  this.gateway.broadcastCampaignEnded(campaignId);
}
```

**Why** stop worker TRƯỚC discrepancy check + dùng MGET snapshot dùng chung? Trước đây thứ tự `stockSnapshot read 1 → discrepancy → stockSnapshot read 2 → unsold release → stop worker`. Nếu worker tick giữa 2 read thì giá trị thứ 2 lệch — unsold release sai. Bây giờ: stop worker đầu tiên → MGET 1 lần → cả discrepancy lẫn unsold release dùng cùng snapshot → consistent.

**Why** dùng `SCAN` + batch `DEL` thay vì `KEYS *` + 1 `DEL`?

- `KEYS pattern` blocking — Redis dừng phục vụ trong khi scan toàn keyspace.
- `SCAN` cursor-based, non-blocking.
- 1 `DEL` với 1000 keys cũng blocking. Chia batch 100 keys/lần.

Đây là kiến thức "đừng làm Redis phải nghĩ lâu" — chính sách production.

---

## Phần 3 — Frontend module map

### 3.1 Module `realtime`

```
modules/realtime/
  context/SocketProvider.tsx     ─ React context, lazy connect khi auth
  hooks/useFlashSaleEvents.ts    ─ subscribe campaign room + register listeners
  types/flash-sale-events.ts     ─ payload types đồng bộ với BE Gateway
  index.ts                        ─ public API
```

Wrap quanh app trong `app/layout.tsx`:

```tsx
<QueryProvider>
    <AuthProvider>
        <SocketProvider>{children}</SocketProvider>
    </AuthProvider>
</QueryProvider>
```

### 3.2 Module `flash-sale`

```
modules/flash-sale/
  types/flash-sale.types.ts          ─ FlashSaleCampaign, FlashSaleItem, ...
  schemas/create-campaign.schema.ts  ─ zod (kebab slug, time range, etc.)
  services/flash-sale.service.ts     ─ 11 endpoints REST
  hooks/
    flashSaleKeys.ts                 ─ query key factory
    useCampaignsQuery.ts             ─ list, detail, mutations admin + buyer
  components/
    CampaignStatusBadge.tsx
    CampaignCard.tsx                 ─ buyer list
    QueueWaitingScreen.tsx           ─ progress bar + position
    FlashSaleItemGrid.tsx            ─ grid SKU + Mua ngay
    CheckoutReadyDialog.tsx          ─ modal khi WS push tới lượt
    AdminCampaignForm.tsx            ─ react-hook-form + zod
    AdminItemPicker.tsx              ─ admin add/remove items
    AdminCampaignList.tsx            ─ table dashboard
  index.ts
```

### 3.3 Routes

| Route                        | File                                                                          | Layout                          |
| ---------------------------- | ----------------------------------------------------------------------------- | ------------------------------- |
| `/flash-sale`                | [page.tsx](<frontend/src/app/(protected)/flash-sale/page.tsx>)                | `(protected)` — có header buyer |
| `/flash-sale/[slug]`         | [page.tsx](<frontend/src/app/(protected)/flash-sale/[slug]/page.tsx>)         | `(protected)`                   |
| `/dashboard/flash-sale`      | [page.tsx](<frontend/src/app/(dashboard)/dashboard/flash-sale/page.tsx>)      | `(dashboard)` — sidebar admin   |
| `/dashboard/flash-sale/new`  | [page.tsx](<frontend/src/app/(dashboard)/dashboard/flash-sale/new/page.tsx>)  | `(dashboard)`                   |
| `/dashboard/flash-sale/[id]` | [page.tsx](<frontend/src/app/(dashboard)/dashboard/flash-sale/[id]/page.tsx>) | `(dashboard)`                   |

Sidebar entry trong [sidebar.config.ts](frontend/src/config/sidebar.config.ts) gated bởi `permission: 'flash-sale:read'` — chỉ ADMIN thấy (USER không có quyền này).

### 3.4 UI primitives mới

| File                                                                        | Vai trò                                                    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [tabs.tsx](frontend/src/components/ui/tabs.tsx)                             | Wrapper @base-ui/react Tabs                                |
| [progress.tsx](frontend/src/components/ui/progress.tsx)                     | Progress bar với 4 intent (default/success/warning/danger) |
| [CountdownTimer.tsx](frontend/src/components/flash-sale/CountdownTimer.tsx) | Đếm ngược + onExpire callback                              |

DateTimePicker không cần tạo — dùng native `<input type="datetime-local">` đủ cho admin internal.

---

## Phần 4 — File checklist (đã ship)

### Backend (26 files mới, 6 sửa)

**Mới:**

- [backend/prisma/models/marketing/flash_sale.prisma](backend/prisma/models/marketing/flash_sale.prisma)
- [backend/prisma/migrations/20260504150608_phase9_flash_sale_models/migration.sql](backend/prisma/migrations/20260504150608_phase9_flash_sale_models/migration.sql) — 9 CHECK constraints append
- [backend/src/core/realtime/redis-io-adapter.ts](backend/src/core/realtime/redis-io-adapter.ts)
- [backend/src/modules/flash-sale/](backend/src/modules/flash-sale/) gồm:
    - `flash-sale.module.ts`, `flash-sale.constants.ts`
    - `lua/flash_purchase.lua`, `lua/flash_compensate.lua` ⭐ (compensate atomic — sửa sau code review)
    - `lua/flash_purchase.spec.ts` ⭐ (9 integration test với real Redis — sửa sau code review)
    - `helpers/{flash-sale-redis-keys,flash-sale-lua-loader,flash-sale-state-machine}.ts`
    - `exceptions/flash-sale.exceptions.ts`
    - `dto/{create-campaign,add-items,place-flash-sale-order}.dto.ts`
    - `campaign/{repository,service,controller}.ts`
    - `queue/{service,controller}.ts`
    - `order/{service,controller}.ts`
    - `workers/{flash-sale.processor,flash-sale-reconcile.service}.ts`
    - `realtime/flash-sale.gateway.ts`

**Sửa:**

- [backend/prisma/models/iam/user.prisma](backend/prisma/models/iam/user.prisma) — reverse relation `flashSaleCampaignsMade`
- [backend/prisma/models/catalog/product.prisma](backend/prisma/models/catalog/product.prisma) — reverse relation `flashSaleItems`
- [backend/src/app.module.ts](backend/src/app.module.ts) — import FlashSaleModule
- [backend/src/main.ts](backend/src/main.ts) — `useWebSocketAdapter(redisIoAdapter)` trước listen
- [backend/nest-cli.json](backend/nest-cli.json) — assets bundling cho `flash-sale/lua/*.lua`
- [packages/shared-types/src/permissions.ts](packages/shared-types/src/permissions.ts) — 8 keys + USER role mapping

### Frontend (~22 files mới, 4 sửa)

**Mới:**

- [frontend/src/modules/realtime/](frontend/src/modules/realtime/) — provider + hook + types + index
- [frontend/src/modules/flash-sale/](frontend/src/modules/flash-sale/) — types, schemas, service, hooks, 8 components, index
- [frontend/src/components/ui/{tabs,progress}.tsx](frontend/src/components/ui/)
- [frontend/src/components/flash-sale/CountdownTimer.tsx](frontend/src/components/flash-sale/CountdownTimer.tsx)
- 5 page.tsx (buyer + admin)

**Sửa:**

- [frontend/src/app/layout.tsx](frontend/src/app/layout.tsx) — wrap SocketProvider
- [frontend/src/config/sidebar.config.ts](frontend/src/config/sidebar.config.ts) — menu Flash Sale
- [frontend/src/config/routes.ts](frontend/src/config/routes.ts) — `ROUTES.FLASH_SALE.*` + `ROUTES.DASHBOARD.FLASH_SALE_*`
- [frontend/package.json](frontend/package.json) — `socket.io-client@^4.8.3`

---

## Phần 5 — Pitfalls đã handle (kèm "nếu không thì sao")

| #   | Pitfall                                  | Nếu không xử lý →                                                         | Cách handle                                                         |
| --- | ---------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | `EVALSHA NOSCRIPT` khi Redis restart     | Mọi purchase fail tới khi restart app                                     | Lua loader catch error → reload script → retry                      |
| 2   | BullMQ admin schedule 2 lần              | 2 prewarm job ghi đè nhau, reset stock đã bán                             | `jobId` deterministic + `upsertJobScheduler` cho repeatable (v5.7+) |
| 3   | Compensation race window                 | Redis stock đã giảm + DB rollback → người khác thấy ít hàng giả           | Window vài chục ms, atomic Lua compensation, reconcile fix cuối     |
| 4   | Socket.IO memory leak                    | `userSockets` Map giữ disconnected sockets → OOM dài hạn                  | `handleDisconnect` cleanup                                          |
| 5   | TTL Redis hết trước reconcile            | Reconcile thấy stock = 0 (key bay) → set sold=allocated dù thực tế ít hơn | TTL = endTime + 3h buffer                                           |
| 6   | Pre-warm too soon (delay âm)             | Job fire ngay → ghi đè trước khi DB commit SCHEDULED                      | `schedule()` validate `startTime - now > 5min`, throw nếu fail      |
| 7   | Stock allocation mismatch                | Hoàn về `totalStock` thay vì `flashSaleStock` → invariant phá             | Reconcile increment `flashSaleStock`, decrement `flashSaleReserved` |
| 8   | Idempotency double-charge                | User nhấn 2 lần → 2 order, oversell                                       | `@UseIdempotency()` chặn ở HTTP layer trước Lua                     |
| 9   | Status race khi cancel                   | Cancel ACTIVE campaign → cleanup chưa đủ → user vẫn buy                   | State machine pure function block transition `ACTIVE→CANCELLED`     |
| 10  | Multi-instance Socket.IO không nhìn nhau | User Pod A không nhận event từ service Pod B                              | Redis adapter Pub/Sub, separate clients                             |
| 11  | UUID v7 không pass IsUUID('4')           | DTO reject mọi UUID Prisma sinh ra                                        | `@IsUUID('all')` trong DTO                                          |
| 12  | Lua asset không vào dist                 | Production runtime không tìm thấy `.lua` file                             | `nest-cli.json` assets entry                                        |

---

## Phần 6 — Out of scope (Phase 9 không làm)

- **CAPTCHA / device fingerprinting / IP reputation** — đẩy phase "Advanced Anti-bot".
- **Saga pattern thay compensation** — chỉ cần khi cross-service. Hiện monolith, compensation đủ.
- **Multi-currency Flash Sale** — VND only, đồng bộ policy hiện tại.
- **Flash Sale gộp với cart** — Phase 9 chỉ purchase 1 SKU/lần, đồng bộ Shopee real flow.
- **Notification email khi sắp đến giờ campaign** — đẩy Phase 10 Notifications.
- **Search / SEO cho flash-sale page** — đẩy Phase 11.
- **A/B testing campaign config**.

---

## Phần 7 — Definition of Done (đã đạt)

**Slice 1 — Backend** ✅

- Migration applied, `tsc --noEmit` + `nest build` + `eslint` clean.
- Manual REST flow end-to-end: admin create → schedule → user purchase → reconcile.
- Pitfalls 1–12 ở §5 đã handle.
- Audit log entries cho mọi state transition.

**Slice 2 — Frontend** ✅

- Admin tạo full campaign từ UI, thêm items, schedule.
- Buyer end-to-end UX: countdown → join queue → checkout dialog (qua WS) → redirect /orders.
- WS reconnect handling (subscribe lại khi `connect` event).
- `tsc --noEmit` + `next build` + `eslint` clean.

**Code review batch 1 (2026-05-06)** — 10/10 Critical đã fix:

- BE: Lua status guard (3rd KEY) + atomic compensate Lua + status flip mid-purchase, BullMQ `upsertJobScheduler`, reconcile reorder + MGET snapshot, WS UUID validate, `handleActivate` TTL recompute.
- FE: WS double-navigation, dialog idempotent guard, `useFlashSaleSubscription` ref pattern + bỏ `isConnected` khỏi deps, RBAC `flash-sale:join` gate.
- Test: 9 integration test cho `flash_purchase.lua` + `flash_compensate.lua` với real Redis (45/45 backend tests pass).

**Còn nợ (đẩy follow-up):**

- k6 load test 10k VU — chưa chạy.
- ~~Lua integration test với real Redis~~ ✅ Đã viết (`backend/src/modules/flash-sale/lua/flash_purchase.spec.ts`).
- Lighthouse score buyer page > 80 — chưa đo.
- Important issues (24) + Minor (15) từ code review — đẩy backlog Phase 9.x.

---

## Phần 8 — Phụ lục: Kiến thức nền có thể đọc thêm

Nếu anh muốn đào sâu, đây là các tài liệu em tham khảo lúc viết Phase 9:

- **Redis single-thread + Lua atomicity**: Redis docs — [EVAL](https://redis.io/commands/eval/), [Programmability with Lua](https://redis.io/docs/latest/develop/interact/programmability/eval-intro/).
- **Sorted Set commands**: [ZADD](https://redis.io/commands/zadd/), [ZPOPMIN](https://redis.io/commands/zpopmin/), [ZRANK](https://redis.io/commands/zrank/).
- **BullMQ delayed + repeatable jobs**: [BullMQ docs — Delayed](https://docs.bullmq.io/guide/jobs/delayed), [Repeatable](https://docs.bullmq.io/guide/jobs/repeatable).
- **Socket.IO**: [Rooms](https://socket.io/docs/v4/rooms/), [Namespaces](https://socket.io/docs/v4/namespaces/), [Redis adapter](https://socket.io/docs/v4/redis-adapter/).
- **Saga / Compensation**: Microservices Patterns (Chris Richardson), Chapter 4 — bản dịch hoặc nguyên gốc đều dễ hiểu.
- **Idempotency Stripe-spec**: [Stripe docs — Idempotent requests](https://docs.stripe.com/api/idempotent_requests).

Em viết tài liệu này dài chủ yếu vì Phase 9 là phase đầu tiên anh chạm Socket.IO + BullMQ delayed + Lua atomic. Lần sau tóm tắt sẽ ngắn hơn.

---

## Phần 9 — Function reference chi tiết (theo file)

Mục này list từng public method/component — anh có thể tra cứu nhanh khi đọc code mà chưa nhớ method này có vai trò gì. Mỗi entry có **Signature**, **Trách nhiệm**, **Lưu ý** (nếu có).

### 9.1 Backend — `modules/flash-sale/`

#### [helpers/flash-sale-redis-keys.ts](backend/src/modules/flash-sale/helpers/flash-sale-redis-keys.ts)

Pure module, không inject dependency. Mỗi function nhận id → trả Redis key string.

| Function                                        | Trả về                                 | Vai trò                                             |
| ----------------------------------------------- | -------------------------------------- | --------------------------------------------------- |
| `FlashSaleRedisKeys.stock(cid, skuId)`          | `flash:stock:{cid}:{skuId}`            | Stock còn lại của 1 SKU trong campaign — Lua DECRBY |
| `FlashSaleRedisKeys.campaign(cid)`              | `flash:campaign:{cid}`                 | Metadata snapshot JSON (status, startTime, items[]) |
| `FlashSaleRedisKeys.queue(cid)`                 | `flash:queue:{cid}`                    | ZSET virtual queue (member=userId, score=timestamp) |
| `FlashSaleRedisKeys.checkout(cid, uid)`         | `flash:checkout:{cid}:{uid}`           | Token user được phép checkout, TTL 300s             |
| `FlashSaleRedisKeys.userLimit(cid, uid, skuId)` | `flash:user_limit:{cid}:{uid}:{skuId}` | Số lượng đã mua, Lua INCRBY                         |
| `FlashSaleRedisKeys.cleanupPattern(cid)`        | `flash:*:{cid}*`                       | Pattern SCAN cleanup cuối campaign                  |

**Lưu ý**: Mọi service đụng Redis PHẢI import từ đây — không inline template literal.

#### [helpers/flash-sale-state-machine.ts](backend/src/modules/flash-sale/helpers/flash-sale-state-machine.ts)

Pure functions — copy pattern từ `OrderStateMachine`.

| Function                                      | Signature                   | Vai trò                                                                                                         |
| --------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `canTransitionFlashSaleCampaign(from, to)`    | `(from, to) => boolean`     | Pure check — không throw, không side effect                                                                     |
| `assertFlashSaleCampaignTransition(from, to)` | `(from, to) => void`        | Throw `BadRequestException` với code `INVALID_FLASH_SALE_CAMPAIGN_TRANSITION` nếu invalid. Dùng trước UPDATE DB |
| `isFlashSaleCampaignTerminal(status)`         | `(status) => boolean`       | Check ENDED hoặc CANCELLED                                                                                      |
| `getAllowedFlashSaleTransitions(status)`      | `(status) => readonly[...]` | List status có thể chuyển tới — UI conditional render                                                           |

Constants: `FLASH_SALE_CAMPAIGN_TRANSITIONS` (Record map), `FLASH_SALE_TERMINAL_STATUSES` (Set).

#### [helpers/flash-sale-lua-loader.ts](backend/src/modules/flash-sale/helpers/flash-sale-lua-loader.ts)

```ts
@Injectable()
class FlashSaleLuaLoader implements OnModuleInit
```

| Method                                                                                | Signature                               | Vai trò                                                                                          |
| ------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `onModuleInit()`                                                                      | `async () => void`                      | NestJS lifecycle — load `flash_purchase.lua` + `flash_compensate.lua` qua `SCRIPT LOAD`, lưu SHA1 |
| `loadFlashPurchaseScript()`                                                           | `private async () => void`              | Helper internal — đọc file `.lua` từ disk + `redis.script('LOAD', ...)`                          |
| `loadFlashCompensateScript()`                                                         | `private async () => void`              | Như trên cho `flash_compensate.lua`                                                              |
| `executeFlashPurchase({ stockKey, userLimitKey, metaKey, quantity, maxUserPerSku })` | `async (params) => FlashPurchaseResult` | Public API gọi Lua qua `EVALSHA` (3 KEYS). NOSCRIPT auto-reload + retry                          |
| `executeFlashCompensate({ stockKey, userLimitKey, quantity })`                       | `async (params) => number`              | Public API rollback atomic khi DB tx fail. NOSCRIPT auto-reload + retry                          |

Enum `FlashPurchaseResult { SUCCESS=1, OUT_OF_STOCK=-1, USER_LIMIT_EXCEEDED=-2, CAMPAIGN_NOT_ACTIVE=-3 }` đồng bộ với return của `flash_purchase.lua`.

#### [exceptions/flash-sale.exceptions.ts](backend/src/modules/flash-sale/exceptions/flash-sale.exceptions.ts)

8 exception classes, mỗi cái wrap `BadRequestException` hoặc `ConflictException` + `NotFoundException` với `code` + `message` tiếng Việt.

| Exception                             | Status | Code                                                                   |
| ------------------------------------- | ------ | ---------------------------------------------------------------------- |
| `CampaignNotFoundException`           | 404    | `FLASH_SALE_CAMPAIGN_NOT_FOUND`                                        |
| `CampaignNotActiveException`          | 400    | `FLASH_SALE_CAMPAIGN_NOT_ACTIVE`                                       |
| `CampaignTimeBoundException`          | 400    | `FLASH_SALE_CAMPAIGN_TIME_BOUND` (kèm reason BEFORE_START / AFTER_END) |
| `CheckoutTokenMissingException`       | 400    | `FLASH_SALE_CHECKOUT_TOKEN_MISSING`                                    |
| `FlashSaleOutOfStockException`        | 409    | `FLASH_SALE_OUT_OF_STOCK`                                              |
| `FlashSaleUserLimitException`         | 409    | `FLASH_SALE_USER_LIMIT_EXCEEDED`                                       |
| `FlashSaleScheduleTooSoonException`   | 400    | `FLASH_SALE_SCHEDULE_TOO_SOON`                                         |
| `FlashSaleStockInsufficientException` | 400    | `FLASH_SALE_STOCK_INSUFFICIENT`                                        |
| `FlashSalePriceInvalidException`      | 400    | `FLASH_SALE_PRICE_INVALID`                                             |

FE đọc `error.response.data.code` map ra UX message.

#### [campaign/flash-sale-campaign.repository.ts](backend/src/modules/flash-sale/campaign/flash-sale-campaign.repository.ts)

Thin Prisma wrapper — service không gọi prisma trực tiếp cho Campaign (test seam).

| Method                        | Signature                                  | Trả về               |
| ----------------------------- | ------------------------------------------ | -------------------- | ----------------------- |
| `findById(id)`                | `(id) => Promise<CampaignWithItems         | null>`               | Include items           |
| `findBySlug(slug)`            | `(slug) => Promise<CampaignWithItems       | null>`               | Include items           |
| `findByIdInTx(tx, id)`        | `(tx, id) => Promise<CampaignWithItems     | null>`               | Đọc trong tx của caller |
| `list({ statuses?, limit? })` | `(params) => Promise<CampaignWithItems[]>` | Sort `startTime` asc |

Type alias: `CampaignWithItems = FlashSaleCampaign & { items: FlashSaleItem[] }`.

#### [campaign/flash-sale-campaign.service.ts](backend/src/modules/flash-sale/campaign/flash-sale-campaign.service.ts)

Admin lifecycle.

| Method                            | Permission            | Vai trò                                                                                                                                                  |
| --------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `create(adminId, dto)`            | `flash-sale:create`   | INSERT DRAFT, validate time range, audit. P2002 → ConflictException slug duplicate                                                                       |
| `update(campaignId, dto)`         | `flash-sale:update`   | Chỉ DRAFT. Patch metadata. Re-validate time range sau update                                                                                             |
| `addItems(campaignId, dto)`       | `flash-sale:update`   | Chỉ DRAFT. Per-item: validate `flashPrice < sku.price`, đủ `flashSaleStock`, `tx.inventory.update` (atomic decrement+increment), tx.flashSaleItem.create |
| `removeItem(campaignId, itemId)`  | `flash-sale:update`   | Chỉ DRAFT. Reverse inventory pre-allocation                                                                                                              |
| `schedule(campaignId)`            | `flash-sale:schedule` | State machine assert. Validate `startTime - now > 5min`. UPDATE status → SCHEDULED. Enqueue 3 BullMQ jobs với `jobId` deterministic                      |
| `cancel(campaignId)`              | `flash-sale:schedule` | Chỉ DRAFT/SCHEDULED. State machine assert. Reverse inventory. Remove BullMQ jobs (best-effort)                                                           |
| `removeScheduledJobs(campaignId)` | private               | Get + remove 3 jobs theo jobId pattern                                                                                                                   |
| `listActive(limit)`               | `@Public()`           | List status IN (SCHEDULED, PRE_WARMING, ACTIVE)                                                                                                          |
| `list({ statuses, limit })`       | `@Public()`           | Generic list với filter                                                                                                                                  |
| `getDetail(idOrSlug)`             | `@Public()`           | Find by id hoặc slug. Nếu ACTIVE → đọc remaining stock từ Redis (pipeline GET tất cả items). Trả `stockSource: 'redis'                                   | 'db'` |

#### [campaign/flash-sale-campaign.controller.ts](backend/src/modules/flash-sale/campaign/flash-sale-campaign.controller.ts)

Routes prefix `/flash-sale/campaigns`. Guard chain: `JwtAuthGuard, PoliciesGuard`.

| Method                   | Route                       | Decorator                                                               |
| ------------------------ | --------------------------- | ----------------------------------------------------------------------- |
| `create(dto, req)`       | POST `/`                    | `@RequirePermissions('flash-sale:create')`                              |
| `update(id, dto)`        | PATCH `/:id`                | `@RequirePermissions('flash-sale:update')`                              |
| `addItems(id, dto)`      | POST `/:id/items`           | `@RequirePermissions('flash-sale:update')`                              |
| `removeItem(id, itemId)` | DELETE `/:id/items/:itemId` | `@RequirePermissions('flash-sale:update')`                              |
| `schedule(id)`           | POST `/:id/schedule`        | `@RequirePermissions('flash-sale:schedule')`                            |
| `cancel(id)`             | POST `/:id/cancel`          | `@RequirePermissions('flash-sale:schedule')`                            |
| `list(query)`            | GET `/`                     | `@Public()`. Parse `?status=ACTIVE,SCHEDULED&limit=20` thành array enum |
| `detail(idOrSlug)`       | GET `/:idOrSlug`            | `@Public()`                                                             |

#### [queue/flash-sale-queue.service.ts](backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts)

| Method                                          | Vai trò                                                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readMeta(campaignId)`                          | private — `GET flash:campaign:{cid}` + JSON parse. Throw `CampaignNotFoundException` nếu null                                                                                          |
| `joinQueue(campaignId, userId)`                 | `ZADD NX timestamp userId`. Trả `{ position, estimatedWaitSeconds }`. Throw nếu campaign != ACTIVE hoặc out of time bounds                                                             |
| `getPosition(campaignId, userId)`               | `ZRANK`. Trả `IN_QUEUE` / `CHECKOUT_READY` (nếu token tồn tại) / `NOT_IN_QUEUE`                                                                                                        |
| `processBatch(campaignId)`                      | Worker tick: `ZPOPMIN N` → pipeline `SETEX checkout:*` → `gateway.notifyCheckoutReady` mỗi user → `gateway.broadcastQueueUpdate` + `broadcastStock`. Idempotent guard status != ACTIVE |
| `broadcastStock(campaignId, meta)`              | private — pipeline GET stock keys → emit `stock_update` qua WS                                                                                                                         |
| `estimateWait(position, batchSize, intervalMs)` | private — `ceil(position / batchSize) * intervalMs / 1000`                                                                                                                             |

#### [queue/flash-sale-queue.controller.ts](backend/src/modules/flash-sale/queue/flash-sale-queue.controller.ts)

Prefix `/flash-sale/campaigns/:id/queue`.

| Method                      | Route           | Rate limit     | Permission        |
| --------------------------- | --------------- | -------------- | ----------------- |
| `join(campaignId, req)`     | POST `/join`    | `5 req / 10s`  | `flash-sale:join` |
| `position(campaignId, req)` | GET `/position` | `30 req / 10s` | (none — JWT only) |

#### [order/flash-sale-order.service.ts](backend/src/modules/flash-sale/order/flash-sale-order.service.ts)

| Method                                           | Vai trò                                                                                                                                   |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `placeOrder(userId, campaignId, dto)`            | Public API — coordinate Step 1→6: verify campaign + token, Lua decrement, DB tx, cleanup token, WS notify. Compensation trong catch block |
| `createOrderInTx(userId, campaignId, dto, meta)` | private — `prisma.$transaction` chứa Order create + flashSaleItem.update soldCount + Inventory update + outbox event                      |
| `generateOrderNumber()`                          | private — format `FS-YYYYMMDD-XXXXXX` (6 hex chars)                                                                                       |

#### [order/flash-sale-order.controller.ts](backend/src/modules/flash-sale/order/flash-sale-order.controller.ts)

| Method                           | Route                                     | Decorators                                                                                                                                               |
| -------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purchase(campaignId, dto, req)` | POST `/flash-sale/campaigns/:id/purchase` | `@RequirePermissions('flash-sale:purchase')`, `@UseIdempotency()`, `@RateLimit({ max: 5, windowMs: 10_000 })`, `@ApiHeader({ name: 'Idempotency-Key' })` |

#### [workers/flash-sale.processor.ts](backend/src/modules/flash-sale/workers/flash-sale.processor.ts)

```ts
@Processor('flash-sale')
class FlashSaleProcessor extends WorkerHost
```

| Method                         | Vai trò                                                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `process(job)`                 | Entry point — switch theo `job.name`                                                                             |
| `handlePreWarm(job)`           | Status check `=== SCHEDULED`. Pipeline SET stock + meta + EXPIRE. UPDATE DB → PRE_WARMING                        |
| `handleActivate(job)`          | Status check `=== PRE_WARMING`. UPDATE DB → ACTIVE. Update meta status. Add repeatable job `process-queue-batch` |
| `handleEnd(job)`               | Status check `!== ENDED`. Delegate `reconcileService.reconcile(campaignId)`                                      |
| `handleProcessQueueBatch(job)` | Delegate `queueService.processBatch(campaignId)`                                                                 |

#### [workers/flash-sale-reconcile.service.ts](backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts)

| Method                                 | Vai trò                                                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `reconcile(campaignId)`                | 6 bước: per-item compare/correct → status ENDED → release unsold → archive Redis → stop repeatable → broadcast WS. Trả `ReconciliationReport` |
| `archiveRedisKeys(campaignId, skuIds)` | private — gom known keys + SCAN cleanup pattern → batch DEL 100 keys/lần                                                                      |
| `stopQueueProcessing(campaignId)`      | private — `getRepeatableJobs()` + `removeRepeatableByKey(job.key)`                                                                            |

Type: `ReconciliationReport { campaignId, campaignName, items: ItemReport[], totalDiscrepancies, reconciledAt }`. `ItemReport` chứa `redisSold/dbSold/discrepancy/action`.

#### [realtime/flash-sale.gateway.ts](backend/src/modules/flash-sale/realtime/flash-sale.gateway.ts)

```ts
@WebSocketGateway({ namespace: '/flash-sale' })
class FlashSaleGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
```

| Method                                     | Vai trò                                                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `afterInit()`                              | Lifecycle — log "initialized"                                                                                        |
| `handleConnection(client)`                 | Verify JWT trong `client.handshake.auth.token`. Set `client.userId`. Track `userSockets` Map. Disconnect nếu invalid |
| `handleDisconnect(client)`                 | Cleanup `userSockets` Map (tránh memory leak)                                                                        |
| `onSubscribeCampaign(client, body)`        | `@SubscribeMessage('subscribe_campaign')` — `await client.join('campaign:{cid}')`                                    |
| `onUnsubscribeCampaign(client, body)`      | `await client.leave(...)`                                                                                            |
| `notifyCheckoutReady(userId, payload)`     | Server-side push targeted — emit cho mọi socketId của userId                                                         |
| `broadcastStockUpdate(campaignId, stocks)` | Emit `stock_update` tới room `campaign:{cid}`                                                                        |
| `broadcastQueueUpdate(campaignId, data)`   | Emit `queue_position` tới room                                                                                       |
| `broadcastCampaignEnded(campaignId)`       | Emit `campaign_ended` tới room                                                                                       |
| `notifyOrderResult(userId, payload)`       | Targeted — emit `order_result` cho user (success / failed)                                                           |
| `emitToUser(userId, event, payload)`       | private helper — fanout cho tất cả socketId của userId                                                               |

#### [core/realtime/redis-io-adapter.ts](backend/src/core/realtime/redis-io-adapter.ts)

```ts
class RedisIoAdapter extends IoAdapter
```

| Method                          | Vai trò                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `constructor(app)`              | Lưu `app` để `get(ConfigService)` sau                                                                |
| `connectToRedis()`              | Tạo pubClient + subClient `node-redis@4` (separate từ ioredis app), connect, build `createAdapter()` |
| `createIOServer(port, options)` | Override — chèn CORS từ FRONTEND_URL, gắn adapter constructor vào `server.adapter()`                 |

Wire trong `main.ts`:

```ts
const redisIoAdapter = new RedisIoAdapter(app);
await redisIoAdapter.connectToRedis();
app.useWebSocketAdapter(redisIoAdapter);
```

### 9.2 Frontend — `modules/`

#### [modules/realtime/context/SocketProvider.tsx](frontend/src/modules/realtime/context/SocketProvider.tsx)

| Export                   | Signature                       | Vai trò                                                                                                                                    |
| ------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `SocketProvider`         | `({ children }) => JSX`         | Wrap quanh app. Lazy connect khi `isAuthenticated && accessToken`. Setup `connect/disconnect/connect_error` listeners. Cleanup khi unmount |
| `useFlashSaleSocket`     | `() => { socket, isConnected }` | Hook đọc context                                                                                                                           |
| `extractBaseUrl(apiUrl)` | private helper                  | Strip path từ `http://host:port/api/v1` → `http://host:port` (Socket.IO connect tới root, namespace là path)                               |

#### [modules/realtime/hooks/useFlashSaleEvents.ts](frontend/src/modules/realtime/hooks/useFlashSaleEvents.ts)

| Hook                                             | Signature                                                                                                    | Vai trò                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `useFlashSaleSubscription(campaignId, handlers)` | `(string, { onCheckoutReady?, onStockUpdate?, onQueuePosition?, onCampaignEnded?, onOrderResult? }) => void` | Effect: emit `subscribe_campaign` (re-emit trên `connect`), register listeners, cleanup `unsubscribe_campaign` + `off()` listeners |

`handlers` optional — chỉ register listener nếu callback truyền vào.

#### [modules/flash-sale/services/flash-sale.service.ts](frontend/src/modules/flash-sale/services/flash-sale.service.ts)

11 methods, all return `Promise<ResponseDto<T>>` qua axios.

| Method                                          | HTTP   | Path                                                            |
| ----------------------------------------------- | ------ | --------------------------------------------------------------- |
| `listActive(limit)`                             | GET    | `/flash-sale/campaigns?limit=...`                               |
| `list({ statuses?, limit? })`                   | GET    | `/flash-sale/campaigns?status=...&limit=...`                    |
| `detail(idOrSlug)`                              | GET    | `/flash-sale/campaigns/:idOrSlug`                               |
| `create(input)`                                 | POST   | `/flash-sale/campaigns`                                         |
| `update(id, input)`                             | PATCH  | `/flash-sale/campaigns/:id`                                     |
| `addItems(id, items)`                           | POST   | `/flash-sale/campaigns/:id/items`                               |
| `removeItem(id, itemId)`                        | DELETE | `/flash-sale/campaigns/:id/items/:itemId`                       |
| `schedule(id)`                                  | POST   | `/flash-sale/campaigns/:id/schedule`                            |
| `cancel(id)`                                    | POST   | `/flash-sale/campaigns/:id/cancel`                              |
| `joinQueue(campaignId)`                         | POST   | `/flash-sale/campaigns/:id/queue/join`                          |
| `getPosition(campaignId)`                       | GET    | `/flash-sale/campaigns/:id/queue/position`                      |
| `placeOrder(campaignId, input, idempotencyKey)` | POST   | `/flash-sale/campaigns/:id/purchase` (header `Idempotency-Key`) |

#### [modules/flash-sale/hooks/useCampaignsQuery.ts](frontend/src/modules/flash-sale/hooks/useCampaignsQuery.ts)

11 hooks bao quanh service.

| Hook                                                    | Type          | Vai trò                                                        |
| ------------------------------------------------------- | ------------- | -------------------------------------------------------------- |
| `useCampaignsQuery({ statuses, limit })`                | `useQuery`    | List campaigns với filter                                      |
| `useCampaignDetailQuery(idOrSlug, { refetchInterval })` | `useQuery`    | Detail. Polling 5s khi ACTIVE để cập nhật stock                |
| `useCreateCampaignMutation()`                           | `useMutation` | + invalidate campaign list                                     |
| `useUpdateCampaignMutation(id)`                         | `useMutation` | + invalidate list + detail                                     |
| `useAddItemsMutation(id)`                               | `useMutation` | + invalidate detail                                            |
| `useRemoveItemMutation(id)`                             | `useMutation` | + invalidate detail                                            |
| `useScheduleCampaignMutation(id)`                       | `useMutation` | + invalidate list + detail                                     |
| `useCancelCampaignMutation(id)`                         | `useMutation` | + invalidate list + detail                                     |
| `useJoinQueueMutation(campaignId)`                      | `useMutation` | Trả `{ position, estimatedWaitSeconds }`                       |
| `useQueuePositionQuery(campaignId, { enabled })`        | `useQuery`    | `refetchInterval: 2000` — polling fallback nếu WS chưa connect |
| `usePlaceFlashSaleOrderMutation(campaignId)`            | `useMutation` | Body `{ input, idempotencyKey }`. + invalidate detail          |

`flashSaleKeys`: factory tạo query key (`['flash-sale', 'campaigns', 'list', { statuses }]` etc.)

#### [modules/flash-sale/components/](frontend/src/modules/flash-sale/components/)

| Component             | Props                                                                             | Vai trò                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `CampaignStatusBadge` | `{ status }`                                                                      | Badge màu theo enum status (DRAFT/SCHEDULED/PRE_WARMING/ACTIVE/ENDED/CANCELLED)                                              |
| `CampaignCard`        | `{ campaign }`                                                                    | Card buyer. Click → `/flash-sale/[slug]`. Hiện CountdownTimer khi SCHEDULED/ACTIVE                                           |
| `QueueWaitingScreen`  | `{ position, estimatedWaitSeconds, totalInQueue }`                                | Loading + position display + progress bar                                                                                    |
| `FlashSaleItemGrid`   | `{ items, realtimeStocks, onBuy, isLive, isPurchasing }`                          | Grid SKU. Stock hiển thị từ `realtimeStocks[skuId]` (WS update) ?? `item.remainingStock`. Disabled nếu hết hàng / chưa start |
| `CheckoutReadyDialog` | `{ open, onClose, onConfirm, isConfirming, expiresAt, skuLabel, flashSalePrice }` | Modal countdown 5min. `expiresAt` (Date) tính ở caller — không gọi `Date.now()` trong render                                 |
| `AdminCampaignForm`   | `{ onSubmit, isSubmitting }`                                                      | react-hook-form + zod. Convert `<input type="datetime-local">` → ISO 8601 trước submit                                       |
| `AdminItemPicker`     | `{ existingItems, onAdd, onRemove, canEdit }`                                     | Form add SKU + price + qty (validate qua `addItemSchema`). Table existing items với nút xoá                                  |
| `AdminCampaignList`   | `{ campaigns }`                                                                   | Table dashboard với CampaignStatusBadge                                                                                      |

#### [components/flash-sale/CountdownTimer.tsx](frontend/src/components/flash-sale/CountdownTimer.tsx)

| Component        | Props           | Vai trò                                        |
| ---------------- | --------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `CountdownTimer` | `{ target: Date | string, onExpire?, showSeconds?, className? }` | `setInterval` 1s update parts. Render segments (ngày/giờ/phút/giây). `onExpire` callback khi `target` qua |

#### [components/ui/](frontend/src/components/ui/)

| Component                                     | Vai trò                                             |
| --------------------------------------------- | --------------------------------------------------- | --------- | --------- | ----------- |
| `Tabs / TabsList / TabsTrigger / TabsContent` | Wrapper @base-ui/react Tabs. data-attribute styling |
| `Progress`                                    | `{ value: number (0-100), intent: 'default'         | 'success' | 'warning' | 'danger' }` |

### 9.3 Routes (FE pages)

| File                                                | Component default        | State quan trọng                                                                                                                                                                                            |
| --------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/(protected)/flash-sale/page.tsx`               | `FlashSaleListPage`      | `useCampaignsQuery({})` → grid CampaignCard                                                                                                                                                                 |
| `app/(protected)/flash-sale/[slug]/page.tsx`        | `FlashSaleDetailPage`    | `useCampaignDetailQuery(slug, { refetchInterval: 5000 })` + `useFlashSaleSubscription(campaignId, handlers)` + 5 state: `joinResult`, `totalInQueue`, `realtimeStocks`, `checkoutOpen`, `checkoutExpiresAt` |
| `app/(dashboard)/dashboard/flash-sale/page.tsx`     | `AdminFlashSaleListPage` | `Tabs` filter (Live/Draft/Finished/All) → `useCampaignsQuery({ statuses })`                                                                                                                                 |
| `app/(dashboard)/dashboard/flash-sale/new/page.tsx` | `AdminFlashSaleNewPage`  | `useCreateCampaignMutation()` → redirect `/[id]`                                                                                                                                                            |

| `app/(dashboard)/dashboard/flash-sale/[id]/ptoi vua lam phase 9 trong @.agents/task-v2.md và có viết 1 plan chi tiết luồng thực thi từ frontend đên đến backend step by     
   step và lưu trong @docs/superpowers/plans/2026-05-04-phase-9-flash-sale.md . cho tôi ý kiếnage.tsx` | `AdminFlashSaleDetailPage` | `useCampaignDetailQuery(id, { refetchInterval: 5000 })` + `Tabs` (Info/Items/Schedule). Schedule + Cancel buttons gọi mutations |

---

## Phần 10 — Cách đọc tài liệu này

- **Lần đầu đọc**: theo thứ tự Phần 1 → Phần 2 → Phần 3. Bỏ qua Phần 9.
- **Khi review code**: mở file lên, search `Phần 9` để tra method đó làm gì.
- **Khi gặp bug**: search keyword trong Phần 5 (Pitfalls) — có thể đã có người (= em past) gặp rồi.
- **Khi onboard người mới vào dự án**: cho họ đọc Phần 1 + 2.7 (Lua) + 2.6.1 (Socket.IO 101) — 3 phần này đủ context để họ debug Phase 9 độc lập.

