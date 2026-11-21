# Flash Sale Function Trace

Tài liệu này trace luồng Flash Sale ở mức hàm và câu lệnh quan trọng. Mục tiêu là khi đọc code, bạn có thể trả lời được: dòng này chạm vào Redis/DB nào, vì sao làm như vậy, nếu fail thì hệ thống xử lý ra sao.

Source chính:

- `backend/src/modules/flash-sale/campaign/flash-sale-campaign.service.ts`
- `backend/src/modules/flash-sale/workers/flash-sale.processor.ts`
- `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts`
- `backend/src/modules/flash-sale/order/flash-sale-order.service.ts`
- `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts`
- `backend/src/modules/flash-sale/lua/flash_purchase.lua`
- `backend/src/modules/flash-sale/lua/flash_compensate.lua`
- `backend/src/modules/flash-sale/helpers/flash-sale-redis-keys.ts`

## 1. Mental Model

Flash Sale tách làm 3 lớp:

| Lớp | Chịu trách nhiệm | Công nghệ |
|---|---|---|
| Lifecycle | Tạo campaign, add item, schedule, cancel, end | PostgreSQL + BullMQ |
| Runtime fast-path | Queue, checkout token, stock realtime | Redis |
| Durability | Order, sold count, inventory final, outbox events | PostgreSQL |

Redis là fast-path trong lúc campaign đang chạy. DB là nơi ghi order bền vững và là nơi reconcile sau campaign.

## 2. Redis Key Schema

Tất cả key nên build qua `FlashSaleRedisKeys`, không hardcode string trực tiếp.

| Key | Type | Ý nghĩa |
|---|---|---|
| `flash:campaign:{campaignId}` | String (JSON) | Metadata campaign sau prewarm. VD: `flash:campaign:c1` |
| `flash:stock:{campaignId}:{skuId}` | String (integer) | Stock còn lại của SKU trong campaign. VD: `flash:stock:c1:s1` |
| `flash:queue:{campaignId}` | Sorted Set | Hàng chờ ảo: member=`userId`, score=timestamp join. VD: `flash:queue:c1` |
| `flash:checkout:{campaignId}:{userId}` | String (TTL 300s) | Vé checkout 5 phút cho user đã được pop khỏi queue. VD: `flash:checkout:c1:u1` |
| `flash:user_limit:{campaignId}:{userId}:{skuId}` | String (integer) | Tổng số lượng user đã mua SKU này trong campaign. VD: `flash:user_limit:c1:u1:s1` |

## 3. Timeline Tổng Quan

```text
Admin create campaign
  -> DB: FlashSaleCampaign(DRAFT)

Admin add items
  -> DB tx: validate SKU, reserve flashSaleStock, create FlashSaleItem
  -> Outbox: inventory.changed, flash_sale.item.added

Admin schedule campaign
  -> BullMQ: add prewarm job, activate job, end job
  -> DB: campaign status SCHEDULED

T-5min prewarm job
  -> Redis: SET stock keys + campaign metadata
  -> DB: campaign status PRE_WARMING

T0 activate job
  -> DB: campaign status ACTIVE
  -> Redis: campaign metadata status ACTIVE
  -> BullMQ: start repeatable process-queue-batch job
  -> Outbox: flash_sale.campaign.activated

Buyer join queue
  -> Redis: ZADD queue NX now userId
  -> Redis: ZRANK queue userId

Queue worker tick
  -> Redis: ZPOPMIN queue batchSize
  -> Redis: SET checkout token EX 300
  -> Socket.IO: checkout_ready, queue_position, stock_update

Buyer purchase
  -> Redis Lua: check ACTIVE, check user limit, DECRBY stock
  -> DB tx: create Order, OrderItem, update sold counters, write outbox
  -> Redis: DEL checkout token
  -> Socket.IO: order_result

End job
  -> BullMQ: stop queue scheduler
  -> Redis: MGET stock snapshot
  -> DB: correct sold count, release unsold, status ENDED
  -> Redis: cleanup keys
  -> Socket.IO: campaign_ended
```

## 4. Campaign Management

### 4.1 `create(adminId, dto)`

File: `flash-sale-campaign.service.ts`

Hàm này tạo campaign mới với status `DRAFT`.

```ts
const start = dto.startTime;
const end = dto.endTime;
```

Lấy thời gian đã được `class-transformer` parse thành `Date` từ DTO.

```ts
if (start.getTime() >= end.getTime()) {
    throw new BadRequestException(...);
}
```

Check cross-field: `startTime` phải nhỏ hơn `endTime`. DTO chỉ validate từng field riêng lẻ, không biết quan hệ giữa 2 field.

```ts
const campaign = await this.prisma.flashSaleCampaign.create({
    data: {
        name: dto.name,
        slug: dto.slug,
        startTime: start,
        endTime: end,
        status: FlashSaleCampaignStatus.DRAFT,
        maxUserPerSku: dto.maxUserPerSku ?? 1,
        queueBatchSize: dto.queueBatchSize ?? 50,
        queueIntervalMs: dto.queueIntervalMs ?? 5000,
        createdBy: adminId,
    },
});
```

Insert row vào DB:

- `status = DRAFT`: chưa public runtime, chưa có Redis key.
- `maxUserPerSku`: giới hạn mỗi user mua tối đa bao nhiêu trên mỗi SKU.
- `queueBatchSize`: mỗi batch gọi bao nhiêu user ra khỏi queue.
- `queueIntervalMs`: khoảng cách giữa 2 lần gọi queue.

```ts
this.auditService.log({
    userId: adminId,
    action: 'flash_sale.campaign.created',
    entityType: 'FlashSaleCampaign',
    entityId: campaign.id,
    newValue: { ... },
});
```

Ghi audit log cho thao tác business-critical. Campaign ảnh hưởng giá và stock, nên cần truy vết ai tạo.

```ts
if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw new ConflictException(...);
}
```

Map Prisma unique violation thành HTTP 409. Trường hợp hay gặp là `slug` bị trùng.

### 4.2 `addItems(campaignId, dto)`

Hàm này thêm SKU vào campaign và đặt chỗ kho Flash Sale.

```ts
const campaign = await this.repo.findById(campaignId);
if (!campaign) throw new CampaignNotFoundException(campaignId);
```

Đọc campaign kèm items. Nếu không tồn tại, throw custom exception thay vì generic error.

```ts
if (campaign.status !== FlashSaleCampaignStatus.DRAFT) {
    throw new BadRequestException(...);
}
```

Chỉ cho add item khi campaign còn `DRAFT`. Nếu đã schedule/prewarm thì stock và job đã được tính theo snapshot cũ, cho sửa sẽ tạo drift.

```ts
return this.prisma.$transaction(async (tx) => {
    const created = [];
    for (const input of dto.items) {
        ...
    }
    return created;
});
```

Toàn bộ add item chạy trong 1 transaction. Nếu item thứ 3 fail, 2 item trước đó rollback hết, không bị lệch stock.

Bên trong loop:

```ts
const sku = await tx.productSku.findUnique({
    where: { id: input.skuId },
    include: { inventory: true },
});
```

Lấy SKU và inventory. Cần inventory để biết còn bao nhiêu `flashSaleStock` có thể allocate.

```ts
const flashPrice = new Prisma.Decimal(input.flashSalePrice);
if (flashPrice.lte(0) || flashPrice.gte(sku.price)) {
    throw new FlashSalePriceInvalidException(input.skuId);
}
```

Giá flash sale nhận từ DTO dạng decimal string, sau đó convert sang `Prisma.Decimal`. Không dùng float vì tiền không được xử lý bằng floating point.

```ts
const available = inv?.flashSaleStock ?? 0;
if (available < input.allocatedStock) {
    throw new FlashSaleStockInsufficientException(...);
}
```

Check kho Flash Sale budget. Đây không phải `totalStock`; đây là phần hàng đã được tách riêng cho flash sale.

```ts
await tx.inventory.update({
    where: { skuId: input.skuId },
    data: {
        flashSaleStock: { decrement: input.allocatedStock },
        flashSaleReserved: { increment: input.allocatedStock },
        isFlashSale: true,
    },
});
```

Chuyển stock từ "budget có thể allocate" sang "đã reserve cho campaign":

- `flashSaleStock -= allocatedStock`
- `flashSaleReserved += allocatedStock`
- `isFlashSale = true`

Invariant ý tưởng:

```text
flashSaleStock + flashSaleReserved + flashSaleSold = tổng budget flash sale
```

```ts
await tx.flashSaleItem.create({
    data: {
        campaignId,
        skuId: input.skuId,
        flashSalePrice: flashPrice,
        allocatedStock: input.allocatedStock,
    },
});
```

Tạo row `FlashSaleItem`. Row này nối campaign với SKU, giá flash, và số lượng allocate.

```ts
await this.outbox.writeEvent(tx, {
    aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
    aggregateId: input.skuId,
    eventType: INVENTORY_ROUTING_KEYS.CHANGED,
    payload: { skuId: input.skuId, productId: sku.productId },
});
```

Ghi outbox event trong cùng transaction. ProductView/Search sẽ rebuild sau khi outbox publisher đẩy event lên RabbitMQ.

```ts
await this.outbox.writeEvent(tx, {
    aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ITEM,
    aggregateId: input.skuId,
    eventType: FLASH_SALE_ROUTING_KEYS.ITEM_ADDED,
    payload: { campaignId, skuId: input.skuId, productId: sku.productId },
});
```

Báo cho read-model rằng product này có Flash Sale item mới.

### 4.3 `schedule(campaignId)`

Hàm này chuyển campaign từ `DRAFT` sang `SCHEDULED` và tạo 3 BullMQ delayed jobs.

```ts
const campaign = await this.repo.findById(campaignId);
if (!campaign) throw new CampaignNotFoundException(campaignId);
```

Đọc campaign + items.

```ts
assertFlashSaleCampaignTransition(campaign.status, FlashSaleCampaignStatus.SCHEDULED);
```

Dùng state machine để đảm bảo chỉ `DRAFT -> SCHEDULED` hợp lệ. Nếu campaign đã `SCHEDULED`, `ACTIVE`, `ENDED`, không schedule lại.

```ts
if (campaign.items.length === 0) {
    throw new BadRequestException(...);
}
```

Campaign rỗng không có ý nghĩa runtime. Prewarm sẽ không có stock key nào.

```ts
const now = Date.now();
const startMs = campaign.startTime.getTime();
const endMs = campaign.endTime.getTime();
```

Chuyển Date sang epoch milliseconds để tính delay cho BullMQ.

```ts
if (startMs - now < MIN_SCHEDULE_LEAD_MS) {
    throw new FlashSaleScheduleTooSoonException(...);
}
```

Bắt buộc startTime cách hiện tại ít nhất 5 phút. Vì prewarm cần chạy tại `startTime - 5min`; nếu schedule quá sát giờ, prewarm delay âm và job có thể fire ngay.

```ts
const preWarmDelay = startMs - PRE_WARM_OFFSET_MS - now;
const activateDelay = startMs - now;
const endDelay = endMs - now;
```

Tính 3 delay:

- `preWarmDelay`: lúc nào nạp Redis.
- `activateDelay`: lúc nào mở bán.
- `endDelay`: lúc nào đóng campaign và reconcile.

```ts
await this.flashSaleQueue.add(
    FLASH_SALE_JOB.PRE_WARM,
    { campaignId },
    { jobId: `prewarm-${campaignId}`, delay: preWarmDelay, removeOnComplete: 100 },
);
```

Thêm BullMQ job `prewarm-campaign`. `jobId` deterministic giúp dedup nếu retry.

```ts
await this.flashSaleQueue.add(
    FLASH_SALE_JOB.ACTIVATE,
    { campaignId },
    { jobId: `activate-${campaignId}`, delay: activateDelay, removeOnComplete: 100 },
);
```

Thêm job activate đúng `startTime`.

```ts
await this.flashSaleQueue.add(
    FLASH_SALE_JOB.END,
    { campaignId },
    { jobId: `end-${campaignId}`, delay: endDelay, removeOnComplete: 100 },
);
```

Thêm job end đúng `endTime`.

Thứ tự quan trọng: enqueue job trước, update DB status sau. Nếu enqueue fail, campaign vẫn còn `DRAFT`, admin có thể retry. Nếu update DB trước rồi enqueue fail, campaign bị zombie `SCHEDULED` nhưng không có job.

```ts
await this.prisma.flashSaleCampaign.update({
    where: { id: campaignId },
    data: { status: FlashSaleCampaignStatus.SCHEDULED },
});
```

Sau khi 3 job đã tạo thành công, mới flip DB status sang `SCHEDULED`.

## 5. Worker: Prewarm, Activate, Process Queue, End

File: `flash-sale.processor.ts`

### 5.1 `process(job)`

```ts
switch (job.name) {
    case FLASH_SALE_JOB.PRE_WARM:
        return this.handlePreWarm(job);
    case FLASH_SALE_JOB.ACTIVATE:
        return this.handleActivate(job);
    case FLASH_SALE_JOB.END:
        return this.handleEnd(job);
    case FLASH_SALE_JOB.PROCESS_QUEUE:
        return this.handleProcessQueueBatch(job);
}
```

Một BullMQ worker xử lý nhiều loại job. `job.name` là routing nội bộ trong queue `flash-sale`.

### 5.2 `handlePreWarm(job)`

```ts
const { campaignId } = job.data;
const campaign = await this.repo.findById(campaignId);
```

Lấy campaign từ DB, kèm items. Prewarm cần DB vì Redis lúc này chưa có metadata.

```ts
if (campaign.status !== FlashSaleCampaignStatus.SCHEDULED) {
    return { skipped: true };
}
```

Idempotency guard. Nếu BullMQ retry sau khi job đã thành công, status lúc đó có thể đã `PRE_WARMING`, không nạp lại để ghi đè Redis state.

```ts
const ttlSeconds = Math.ceil((campaign.endTime.getTime() - Date.now()) / 1000 + REDIS_KEY_BUFFER_SECONDS);
```

TTL của Redis key = thời gian còn lại đến endTime + buffer 3 giờ. Buffer giúp reconcile có thời gian đọc key sau khi campaign kết thúc.

```ts
const pipeline = redis.pipeline();
for (const item of campaign.items) {
    const key = FlashSaleRedisKeys.stock(campaignId, item.skuId);
    pipeline.set(key, item.allocatedStock);
    pipeline.expire(key, ttlSeconds);
}
```

Với mỗi SKU, nạp stock realtime vào Redis:

- `SET flash:stock:{campaignId}:{skuId} allocatedStock`
- `EXPIRE key ttlSeconds`

Dùng pipeline để gom nhiều command thành 1 round-trip tới Redis.

```ts
const meta = {
    id: campaign.id,
    name: campaign.name,
    slug: campaign.slug,
    startTime: campaign.startTime.toISOString(),
    endTime: campaign.endTime.toISOString(),
    status: FlashSaleCampaignStatus.PRE_WARMING,
    maxUserPerSku: campaign.maxUserPerSku,
    queueBatchSize: campaign.queueBatchSize,
    queueIntervalMs: campaign.queueIntervalMs,
    items: campaign.items.map(...),
};
```

Tạo metadata snapshot cho runtime. Queue service và order service sẽ đọc Redis meta thay vì query DB.

```ts
pipeline.set(metaKey, JSON.stringify(meta));
pipeline.expire(metaKey, ttlSeconds);
await pipeline.exec();
```

Ghi meta vào Redis. Sau `exec`, Redis đã sẵn sàng cho runtime, nhưng status vẫn là `PRE_WARMING`, chưa cho mua.

```ts
await this.prisma.flashSaleCampaign.update({
    where: { id: campaignId },
    data: { status: FlashSaleCampaignStatus.PRE_WARMING },
});
```

DB status cũng chuyển sang `PRE_WARMING` để admin/UI biết campaign đã được nạp cache.

### 5.3 `handleActivate(job)`

```ts
const campaign = await this.repo.findById(campaignId);
if (campaign.status !== FlashSaleCampaignStatus.PRE_WARMING) {
    return { skipped: true };
}
```

Activate chỉ hợp lệ sau prewarm. Nếu Redis chưa được nạp mà cho campaign active, user sẽ join/purchase fail.

```ts
const affectedProductIds = await this.prisma.$transaction(async (tx) => {
    await tx.flashSaleCampaign.update({
        where: { id: campaignId },
        data: { status: FlashSaleCampaignStatus.ACTIVE },
    });
    ...
    await this.outbox.writeEvent(tx, {
        aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN,
        aggregateId: campaignId,
        eventType: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ACTIVATED,
        payload: { campaignId, affectedProductIds: productIds },
    });
    return productIds;
});
```

Trong 1 DB transaction:

- update campaign status thành `ACTIVE`
- tìm product bị ảnh hưởng
- ghi outbox `flash_sale.campaign.activated`

Outbox giúp ProductView/Search rebuild sau commit.

```ts
const raw = await redis.get(metaKey);
if (raw) {
    const meta = JSON.parse(raw) as { status: string };
    meta.status = FlashSaleCampaignStatus.ACTIVE;
    const ttl = await redis.ttl(metaKey);
    const safeTtl = ttl > 0 ? ttl : ...;
    await redis.set(metaKey, JSON.stringify(meta), 'EX', safeTtl);
}
```

Update Redis metadata từ `PRE_WARMING` sang `ACTIVE`. Queue service và Lua purchase đều dựa vào field này để cho mua.

TTL được giữ lại. Nếu TTL bị mất, code recompute safe TTL để tránh key sống vĩnh viễn.

```ts
await this.flashSaleQueue.upsertJobScheduler(
    `queue-process-${campaignId}`,
    { every: campaign.queueIntervalMs },
    {
        name: FLASH_SALE_JOB.PROCESS_QUEUE,
        data: { campaignId },
        opts: { removeOnComplete: true, removeOnFail: 10 },
    },
);
```

Bật repeatable job xử lý queue. Cứ mỗi `queueIntervalMs`, BullMQ sẽ tạo job `process-queue-batch`.

`upsertJobScheduler` idempotent: nếu handler bị retry, scheduler cùng id sẽ được replace, không tạo duplicate worker.

### 5.4 `handleProcessQueueBatch(job)`

```ts
const popped = await this.queueService.processBatch(campaignId);
return { popped };
```

Worker không tự xử lý Redis queue ở đây, mà delegate sang `FlashSaleQueueService.processBatch`.

### 5.5 `handleEnd(job)`

```ts
if (campaign.status === FlashSaleCampaignStatus.ENDED) {
    return { skipped: true };
}
const report = await this.reconcileService.reconcile(campaignId);
```

End job delegate sang reconcile. Reconcile mới là nội dung chính, đối soát Redis/DB, cleanup key và broadcast ended.

## 6. Queue Service: Từng Dòng Quan Trọng

File: `flash-sale-queue.service.ts`

### 6.1 `readMeta(campaignId)`

```ts
const raw = await this.redisService.getClient().get(FlashSaleRedisKeys.campaign(campaignId));
```

Đọc Redis key:

```text
GET flash:campaign:{campaignId}
```

Key này chỉ tồn tại sau prewarm. Nếu campaign mới `DRAFT` hoặc `SCHEDULED` nhưng chưa prewarm, Redis chưa có key.

```ts
if (!raw) throw new CampaignNotFoundException(campaignId);
```

Nếu key không có, coi như runtime không tìm thấy campaign. Trong ngữ cảnh queue/purchase, "không có Redis meta" nghĩa là "chưa sẵn sàng để join/mua".

```ts
return JSON.parse(raw) as CampaignMeta;
```

Parse JSON string thành object TypeScript. Metadata này gồm status, time window, queue config và item snapshot.

### 6.2 `joinQueue(campaignId, userId)`

Hàm này được gọi khi buyer bấm join queue.

```ts
const meta = await this.readMeta(campaignId);
```

Đọc campaign meta từ Redis. Không query DB để tránh thundering herd lúc campaign mở.

```ts
if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
    throw new CampaignNotActiveException(meta.status);
}
```

Chỉ cho join khi Redis meta đã `ACTIVE`. Nếu đang `PRE_WARMING`, user đến sớm sẽ bị chặn.

```ts
const now = Date.now();
```

Lấy timestamp hiện tại, đơn vị milliseconds từ Unix epoch. Giá trị này được dùng làm score trong Redis Sorted Set.

Ví dụ:

```text
now = 1766539200123
```

Số càng nhỏ nghĩa là user vào queue càng sớm.

```ts
if (now < new Date(meta.startTime).getTime()) {
    throw new CampaignTimeBoundException('BEFORE_START');
}
```

Bảo vệ trường hợp status Redis bị set ACTIVE sớm hoặc clock/job có lệch nhỏ. Vẫn không cho join trước startTime.

```ts
if (now >= new Date(meta.endTime).getTime()) {
    throw new CampaignTimeBoundException('AFTER_END');
}
```

Không cho join sau endTime, dù Redis meta chưa cleanup kịp.

```ts
const redis = this.redisService.getClient();
```

Lấy ioredis client từ RedisService. Từ đây mọi command Redis dùng cùng connection/config của app.

```ts
const queueKey = FlashSaleRedisKeys.queue(campaignId);
```

Build key hàng chờ:

```text
flash:queue:{campaignId}
```

Ví dụ:

```text
flash:queue:dddddddd-0000-0000-0000-000000000001
```

Key này là Redis Sorted Set.

```ts
await redis.zadd(queueKey, 'NX', now, userId);
```

Đây là dòng cốt lõi của virtual queue.

Tương đương Redis command:

```redis
ZADD flash:queue:{campaignId} NX {now} {userId}
```

Giải thích từng tham số:

| Thành phần | Giá trị trong code | Ý nghĩa |
|---|---|---|
| Command | `ZADD` | Thêm hoặc update member trong Sorted Set |
| Key | `queueKey` | Hàng chờ của campaign |
| Option | `NX` | Chỉ add nếu member chưa tồn tại |
| Score | `now` | Điểm sắp xếp, là timestamp user join |
| Member | `userId` | Định danh user trong queue |

Ví dụ cụ thể:

```ts
campaignId = 'c1';
queueKey = 'flash:queue:c1';
now = 1766539200123;
userId = 'u100';

await redis.zadd(queueKey, 'NX', now, userId);
```

Redis sẽ lưu:

```text
Sorted Set: flash:queue:c1
member = u100
score  = 1766539200123
```

Tại sao dùng Sorted Set?

- Cần sắp xếp user theo thứ tự đến trước.
- `score` là timestamp, score nhỏ hơn được pop trước.
- `ZPOPMIN` có thể lấy batch user đầu hàng một cách atomic.

Tại sao dùng `NX`?

- Nếu user double click hoặc bot spam join, user vẫn chỉ có 1 position.
- Nếu user đã có trong queue, Redis trả `0` và không update score.
- Không update score là quan trọng: user join lại không bị đẩy xuống cuối hàng, cũng không chiếm thêm slot.

Tại sao code không lấy return value?

`ZADD NX` trả:

- `1`: vừa insert user mới.
- `0`: user đã tồn tại trong queue.

Code không cần phân biệt, vì cả 2 trường hợp đều đọc lại `ZRANK` ngay sau đó để trả position hiện tại.

Edge case cần biết:

- Nếu 2 user có cùng `now` trong cùng millisecond, Redis sẽ sắp xếp tie-break theo member lexicographically.
- Nếu cần fairness tuyệt đối hơn nữa, có thể dùng score = timestamp + sequence nhỏ, nhưng hiện tại timestamp millisecond đủ tốt cho Phase 9.

```ts
const rank = await redis.zrank(queueKey, userId);
```

Tương đương:

```redis
ZRANK flash:queue:{campaignId} {userId}
```

`ZRANK` trả rank 0-based của user trong Sorted Set, theo score tăng dần.

Ví dụ queue:

```text
u1 score 1000
u2 score 1005
u3 score 1010
```

`ZRANK queue u1 = 0`, `ZRANK queue u2 = 1`, `ZRANK queue u3 = 2`.

```ts
if (rank === null) {
    throw new BadRequestException({
        code: 'FLASH_SALE_QUEUE_RACE',
        message: 'Bạn đã được gọi vào checkout. Vui lòng kiểm tra thông báo.',
    });
}
```

Nếu `rank === null`, user không còn trong queue. Có 2 khả năng:

- user chưa từng join, nhưng trường hợp này hiếm vì vừa `ZADD`.
- worker vừa `ZPOPMIN` user này giữa 2 lệnh `ZADD` và `ZRANK`.

Đây là race nhỏ nhưng có thật:

```text
T1: API ZADD user vào queue
T2: worker ZPOPMIN pop user ra, set checkout token
T3: API ZRANK user -> null
```

Nên message báo user kiểm tra checkout notification.

```ts
const position = rank + 1;
```

Redis rank là 0-based, UI cần 1-based:

- rank 0 -> position 1
- rank 9 -> position 10

```ts
const estimatedWaitSeconds = this.estimateWait(position, meta.queueBatchSize, meta.queueIntervalMs);
```

Tính thời gian chờ ước lượng dựa trên:

- user đang ở vị trí mấy
- mỗi batch pop bao nhiêu user
- mỗi batch cách nhau bao lâu

```ts
return { position, estimatedWaitSeconds };
```

Trả về cho FE render: "Bạn đang ở vị trí X, ước tính chờ Y giây".

### 6.3 `getPosition(campaignId, userId)`

Hàm này dùng cho polling fallback khi WebSocket chưa connect hoặc user refresh page.

```ts
const redis = this.redisService.getClient();
const queueKey = FlashSaleRedisKeys.queue(campaignId);
const rank = await redis.zrank(queueKey, userId);
```

Đọc rank hiện tại của user trong queue.

```ts
if (rank !== null) {
    const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
    const meta = metaRaw ? (JSON.parse(metaRaw) as CampaignMeta) : null;
    const position = rank + 1;
    const estimatedWaitSeconds = meta
        ? this.estimateWait(position, meta.queueBatchSize, meta.queueIntervalMs)
        : position * 5;
    return { status: 'IN_QUEUE', position, estimatedWaitSeconds };
}
```

Nếu user còn trong queue:

- return `IN_QUEUE`
- tính position từ rank
- nếu đọc được meta thì estimate theo config campaign
- nếu mất meta thì fallback `position * 5`

```ts
const tokenExists = await redis.exists(FlashSaleRedisKeys.checkout(campaignId, userId));
```

Nếu user không còn trong queue, check tiếp checkout token.

Tương đương:

```redis
EXISTS flash:checkout:{campaignId}:{userId}
```

```ts
if (tokenExists === 1) return { status: 'CHECKOUT_READY' };
return { status: 'NOT_IN_QUEUE' };
```

3 trạng thái:

- `IN_QUEUE`: user đang chờ.
- `CHECKOUT_READY`: user đã được pop, còn token 5 phút để mua.
- `NOT_IN_QUEUE`: chưa join, đã hết token, hoặc campaign đã cleanup.

### 6.4 `processBatch(campaignId)`

Hàm này do BullMQ repeatable worker gọi mỗi `queueIntervalMs`.

```ts
const redis = this.redisService.getClient();
const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
```

Đọc Redis meta. Worker không cần query DB trong hot path.

```ts
if (!metaRaw) {
    this.logger.warn(`processBatch: meta missing cho campaign ${campaignId}`);
    return 0;
}
```

Nếu meta mất, không xử lý queue. Return `0` để worker tick này kết thúc an toàn.

```ts
const meta = JSON.parse(metaRaw) as CampaignMeta;
if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
    this.logger.debug(...);
    return 0;
}
```

Chỉ process queue khi campaign active. Nếu campaign vừa end, worker tick còn sót lại sẽ skip.

```ts
const queueKey = FlashSaleRedisKeys.queue(campaignId);
const batchSize = meta.queueBatchSize ?? 50;
```

Build key queue và lấy batch size. Default 50 user mỗi batch.

```ts
const popped = await redis.zpopmin(queueKey, batchSize);
```

Tương đương:

```redis
ZPOPMIN flash:queue:{campaignId} {batchSize}
```

`ZPOPMIN` làm 2 việc atomic:

1. Lấy N member có score nhỏ nhất.
2. Xóa các member đó khỏi Sorted Set.

Ví dụ queue:

```text
u1 score 1000
u2 score 1005
u3 score 1010
```

`ZPOPMIN queue 2` trả:

```text
['u1', '1000', 'u2', '1005']
```

Và queue còn lại:

```text
u3 score 1010
```

Tại sao dùng `ZPOPMIN` thay vì `ZRANGE` rồi `ZREM`?

- `ZRANGE + ZREM` là 2 command, có race window.
- 2 worker có thể cùng đọc cùng user trước khi xóa.
- `ZPOPMIN` là 1 command atomic, mỗi user chỉ bị pop 1 lần.

```ts
if (popped.length === 0) return 0;
```

Queue rỗng thì không làm gì.

```ts
const userIds: string[] = [];
const pipeline = redis.pipeline();
```

Tạo array để lưu user đã pop và pipeline để set token hàng loạt.

```ts
for (let i = 0; i < popped.length; i += 2) {
    const userId = popped[i];
    if (!userId) continue;
    userIds.push(userId);
    pipeline.set(FlashSaleRedisKeys.checkout(campaignId, userId), '1', 'EX', CHECKOUT_TOKEN_TTL_SECONDS);
}
```

Kết quả `ZPOPMIN` là mảng xen kẽ:

```text
[member1, score1, member2, score2, ...]
```

Nên loop `i += 2` để lấy member. Với mỗi user:

```redis
SET flash:checkout:{campaignId}:{userId} 1 EX 300
```

Ý nghĩa:

- Tạo checkout token.
- Token sống 300 giây.
- User có 5 phút để gọi purchase.
- Token không giữ stock, chỉ giữ quyền vào checkout.

```ts
await pipeline.exec();
```

Gửi tất cả `SET ... EX 300` tới Redis trong 1 round-trip.

```ts
for (const uid of userIds) {
    this.gateway.notifyCheckoutReady(uid, {
        campaignId,
        expiresInSeconds: CHECKOUT_TOKEN_TTL_SECONDS,
        message: 'Đến lượt bạn! Bạn có 5 phút để hoàn tất thanh toán.',
    });
}
```

Push Socket.IO event `checkout_ready` tới từng user. User có nhiều tab thì gateway fanout tới các socket của user đó.

```ts
const remaining = await redis.zcard(queueKey);
```

Tương đương:

```redis
ZCARD flash:queue:{campaignId}
```

Đếm còn bao nhiêu user đang chờ trong queue.

```ts
this.gateway.broadcastQueueUpdate(campaignId, {
    totalInQueue: remaining,
    lastBatchSize: userIds.length,
});
```

Broadcast tới room campaign để FE update queue progress.

```ts
await this.broadcastStock(campaignId, meta);
```

Đọc stock Redis và broadcast `stock_update`.

```ts
return userIds.length;
```

Trả số user được pop trong batch này, để BullMQ job result/log biết đã xử lý bao nhiêu.

### 6.5 `broadcastStock(campaignId, meta)`

```ts
if (!meta.items || meta.items.length === 0) return;
```

Không có item thì không có stock để broadcast.

```ts
const redis = this.redisService.getClient();
const pipeline = redis.pipeline();
for (const item of meta.items) {
    pipeline.get(FlashSaleRedisKeys.stock(campaignId, item.skuId));
}
```

Với mỗi item, queue command:

```redis
GET flash:stock:{campaignId}:{skuId}
```

Dùng pipeline để tránh N round-trip Redis.

```ts
const results = await pipeline.exec();
```

Nhận kết quả dạng mảng `[[err, value], [err, value], ...]`.

```ts
const stocks: Record<string, number> = {};
meta.items.forEach((item, idx) => {
    const raw = results?.[idx]?.[1];
    stocks[item.skuId] = raw !== null && raw !== undefined ? Number(raw) : 0;
});
```

Map kết quả Redis về object:

```json
{
  "sku-1": 20,
  "sku-2": 0
}
```

Nếu key mất thì coi là `0` để FE không hiện stock ảo.

```ts
this.gateway.broadcastStockUpdate(campaignId, stocks);
```

Push `stock_update` tới room `campaign:{campaignId}`.

### 6.6 `estimateWait(position, batchSize, intervalMs)`

```ts
const batchesAhead = Math.ceil(position / Math.max(1, batchSize));
return Math.ceil((batchesAhead * intervalMs) / 1000);
```

Công thức:

```text
batchesAhead = ceil(position / batchSize)
waitSeconds  = ceil(batchesAhead * intervalMs / 1000)
```

Ví dụ:

```text
position = 120
batchSize = 50
intervalMs = 5000

batchesAhead = ceil(120 / 50) = 3
waitSeconds = ceil(3 * 5000 / 1000) = 15
```

User thấy: còn khoảng 15 giây.

## 7. Purchase Service

File: `flash-sale-order.service.ts`

### 7.1 `placeOrder(userId, campaignId, dto)`

```ts
const armed = await this.featureFlags.isEnabled('flash_sale_kill_switch', { userId });
if (!armed) {
    throw new ServiceUnavailableException(...);
}
```

Kill switch runtime. Admin có thể tắt Flash Sale purchase nếu phát hiện oversell, Redis lỗi, DB lỗi, hoặc payment incident.

```ts
const metaRaw = await redis.get(FlashSaleRedisKeys.campaign(campaignId));
if (!metaRaw) throw new CampaignNotFoundException(campaignId);
const meta = JSON.parse(metaRaw) as CampaignMeta;
```

Đọc campaign runtime metadata từ Redis.

```ts
if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
    throw new CampaignNotActiveException(meta.status);
}
```

Service layer check campaign active trước khi mua.

```ts
const now = Date.now();
if (now < new Date(meta.startTime).getTime()) throw new CampaignTimeBoundException('BEFORE_START');
if (now >= new Date(meta.endTime).getTime()) throw new CampaignTimeBoundException('AFTER_END');
```

Time-bound guard. Status active nhưng clock/job lệch vẫn không được mua ngoài khung giờ.

```ts
const tokenKey = FlashSaleRedisKeys.checkout(campaignId, userId);
const hasToken = await redis.get(tokenKey);
if (!hasToken) throw new CheckoutTokenMissingException();
```

Buyer phải có checkout token. Token này do queue worker cấp bằng `SET ... EX 300`.

Nếu không có token:

- user chưa tới lượt
- token đã hết 5 phút
- token đã bị xóa sau purchase thành công

```ts
const stockKey = FlashSaleRedisKeys.stock(campaignId, skuId);
const userLimitKey = FlashSaleRedisKeys.userLimit(campaignId, userId, skuId);
const metaKey = FlashSaleRedisKeys.campaign(campaignId);
```

Build 3 key cho Lua:

- stock key để trừ tồn
- user limit key để check quota
- campaign meta key để check status ACTIVE trong Lua

```ts
const luaResult = await this.luaLoader.executeFlashPurchase({
    stockKey,
    userLimitKey,
    metaKey,
    quantity,
    maxUserPerSku: meta.maxUserPerSku,
});
```

Gọi Lua script atomic trong Redis. Đây là nơi chống oversell.

Lua return:

| Code | Ý nghĩa | Service map thành |
|---|---|---|
| `1` | Success | tiếp tục DB transaction |
| `-1` | Out of stock | `FlashSaleOutOfStockException` |
| `-2` | User limit exceeded | `FlashSaleUserLimitException` |
| `-3` | Campaign not active | `CampaignNotActiveException` |

```ts
order = await this.createOrderInTx(userId, campaignId, dto, meta);
```

Sau khi Redis đã trừ stock thành công, ghi order vào DB transaction.

```ts
catch (err) {
    await this.luaLoader.executeFlashCompensate({ stockKey, userLimitKey, quantity });
    ...
}
```

Nếu DB transaction fail sau khi Lua đã trừ stock, phải compensate Redis:

- `INCRBY stock quantity`
- giảm hoặc xóa `user_limit`

Dùng Lua compensation để 2 thao tác atomic với nhau.

```ts
await redis.del(tokenKey).catch(() => undefined);
```

Xóa checkout token sau khi order thành công. Token single-use, user không thể dùng lại để mua lần 2.

```ts
this.gateway.notifyOrderResult(userId, {
    campaignId,
    status: 'success',
    orderId: order.id,
    message: 'Đặt hàng thành công',
});
```

Push result tới user qua Socket.IO.

### 7.2 `createOrderInTx(userId, campaignId, dto, meta)`

Hàm này chạy trong Prisma transaction.

```ts
const flashItem = await tx.flashSaleItem.findUnique({
    where: { campaignId_skuId: { campaignId, skuId } },
    include: { sku: { include: { product: { select: { name: true, shopId: true } } } } },
});
```

Lấy FlashSaleItem và snapshot SKU/product. Cần:

- giá flash
- product name
- shopId
- attributes
- original price

```ts
const flashPrice = flashItem.flashSalePrice;
const subTotal = new Prisma.Decimal(flashPrice).mul(quantity);
const totalPrice = subTotal;
```

Tính tiền bằng `Prisma.Decimal`, không dùng float.

```ts
const order = await tx.order.create({
    data: {
        orderNumber: this.generateOrderNumber(),
        userId,
        shopId: flashItem.sku.product.shopId,
        subTotal,
        totalPrice,
        status: OrderStatus.PENDING,
        items: { create: { ... } },
    },
    include: { items: true },
});
```

Tạo order `PENDING` và nested order item trong cùng insert transaction.

```ts
skuInfo: {
    source: 'flash-sale',
    campaignId,
    productName: flashItem.sku.product.name,
    attributes: flashItem.sku.attributes,
    originalPrice: flashItem.sku.price.toString(),
    flashSalePrice: flashPrice.toString(),
}
```

Snapshot thông tin SKU vào order item. Nếu sau này product/SKU đổi tên, order cũ vẫn hiện đúng thông tin tại thời điểm mua.

```ts
await tx.flashSaleItem.update({
    where: { id: flashItem.id },
    data: { soldCount: { increment: quantity } },
});
```

Tăng `soldCount` trên FlashSaleItem. Field này dùng cho admin tracking và reconcile.

```ts
await tx.inventory.update({
    where: { skuId },
    data: {
        flashSaleReserved: { decrement: quantity },
        flashSaleSold: { increment: quantity },
    },
});
```

Chuyển hàng từ "reserved cho campaign" sang "sold":

- `flashSaleReserved -= quantity`
- `flashSaleSold += quantity`

```ts
await this.outboxWriter.writeEvent(tx, {
    aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
    aggregateId: skuId,
    eventType: INVENTORY_ROUTING_KEYS.CHANGED,
    payload: { skuId, productId },
});
```

Báo read-model cập nhật stock.

```ts
await this.outboxWriter.writeEvent(tx, {
    aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ORDER,
    aggregateId: order.id,
    eventType: 'flash-sale.order.placed',
    payload: { ... },
});
```

Ghi event order placed vào outbox. Request không publish RabbitMQ trực tiếp; outbox publisher sẽ poll và publish sau commit.

## 8. Lua Scripts

### 8.1 `flash_purchase.lua`

Script nhận:

```text
KEYS[1] = stockKey
KEYS[2] = userLimitKey
KEYS[3] = metaKey
ARGV[1] = quantity
ARGV[2] = maxUserPerSku
```

```lua
local metaRaw = redis.call('GET', KEYS[3])
if not metaRaw then
  return -3
end
```

Đọc campaign meta. Nếu meta mất, campaign không active.

```lua
local meta = cjson.decode(metaRaw)
if meta.status ~= 'ACTIVE' then
  return -3
end
```

Check status ACTIVE ngay trong Lua. Lý do: service đã check trước đó, nhưng có TOCTOU window giữa service check và Redis decrement.

```lua
local currentUserPurchases = tonumber(redis.call('GET', KEYS[2]) or '0')
local requestedQty = tonumber(ARGV[1])
local maxPerUser = tonumber(ARGV[2])
```

Đọc user đã mua bao nhiêu, parse quantity và limit.

```lua
if currentUserPurchases + requestedQty > maxPerUser then
  return -2
end
```

Nếu vượt giới hạn, reject trước khi đụng stock.

```lua
local remainingAfterDecrement = redis.call('DECRBY', KEYS[1], requestedQty)
```

Trừ stock atomic:

```redis
DECRBY flash:stock:{campaignId}:{skuId} quantity
```

Redis Lua chạy single-threaded, không command nào xen vào giữa.

```lua
if remainingAfterDecrement < 0 then
  redis.call('INCRBY', KEYS[1], requestedQty)
  return -1
end
```

Nếu stock bị âm, rollback ngay trong cùng script rồi return out-of-stock.

```lua
redis.call('INCRBY', KEYS[2], requestedQty)
return 1
```

Nếu stock đủ, tăng user limit và return success.

### 8.2 `flash_compensate.lua`

Dùng khi DB transaction fail sau Lua purchase success.

```lua
redis.call('INCRBY', KEYS[1], qty)
```

Hoàn stock về Redis.

```lua
local current = tonumber(redis.call('GET', KEYS[2]) or '0')
local newLimit = current - qty
if newLimit < 0 then
  newLimit = 0
end
```

Tính user limit mới, clamp không cho âm.

```lua
if newLimit == 0 then
  redis.call('DEL', KEYS[2])
else
  redis.call('SET', KEYS[2], newLimit)
end
```

Nếu user không còn purchase count thì xóa key. Nếu còn thì set lại count mới.

## 9. Reconcile Sau Campaign

File: `flash-sale-reconcile.service.ts`

### 9.1 `reconcile(campaignId)`

```ts
const campaign = await this.repo.findById(campaignId);
if (!campaign) throw new CampaignNotFoundException(campaignId);
```

Đọc campaign từ DB. Reconcile dùng DB campaign/items làm danh sách đối soát.

```ts
await this.stopQueueProcessing(campaignId).catch(...);
```

Dừng repeatable queue worker trước khi snapshot stock. Nếu worker còn cấp checkout token trong lúc reconcile, state có thể tiếp tục thay đổi.

```ts
const stockKeys = campaign.items.map((it) => FlashSaleRedisKeys.stock(campaignId, it.skuId));
const stockSnapshot = stockKeys.length > 0 ? await redis.mget(...stockKeys) : [];
```

Đọc snapshot Redis stock 1 lần bằng `MGET`.

```ts
remainingBySkuId.set(it.skuId, raw !== null ? Number(raw) : 0);
```

Map remaining stock theo SKU. Nếu key mất, coi là `0`.

```ts
const redisSold = Math.max(0, item.allocatedStock - remaining);
const dbSold = item.soldCount;
const discrepancy = redisSold - dbSold;
```

Tính số đã bán theo Redis và số đã bán theo DB:

```text
redisSold = allocatedStock - redisRemaining
discrepancy = redisSold - dbSold
```

```ts
if (discrepancy !== 0) {
    await tx.flashSaleItem.update({ data: { soldCount: redisSold } });
    await tx.inventory.update({
        data: { flashSaleSold: { increment: discrepancy } },
    });
}
```

Nếu lệch, sửa DB theo Redis snapshot. Redis là source-of-truth runtime cho stock đã bị decrement.

```ts
await tx.flashSaleCampaign.update({
    where: { id: campaignId },
    data: { status: FlashSaleCampaignStatus.ENDED },
});
```

Đóng campaign.

```ts
await this.outbox.writeEvent(tx, {
    aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_CAMPAIGN,
    aggregateId: campaignId,
    eventType: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ENDED,
    payload: { campaignId, affectedProductIds },
});
```

Báo read-model/search rebuild để bỏ flag Flash Sale khỏi listing/search.

```ts
const unsold = remainingBySkuId.get(item.skuId) ?? 0;
if (unsold <= 0) continue;
await tx.inventory.update({
    where: { skuId: item.skuId },
    data: {
        flashSaleStock: { increment: unsold },
        flashSaleReserved: { decrement: unsold },
    },
});
```

Hoàn hàng chưa bán:

- `flashSaleStock += unsold`
- `flashSaleReserved -= unsold`

Sau reconcile, phần reserved còn lại của campaign được clear.

```ts
await this.archiveRedisKeys(campaignId, campaign.items.map((i) => i.skuId));
```

Cleanup Redis keys để không giữ dữ liệu cũ.

```ts
this.gateway.broadcastCampaignEnded(campaignId);
```

Push `campaign_ended` tới user đang xem campaign.

### 9.2 `archiveRedisKeys(campaignId, skuIds)`

```ts
const knownKeys = [
    FlashSaleRedisKeys.campaign(campaignId),
    FlashSaleRedisKeys.queue(campaignId),
    ...skuIds.map((sku) => FlashSaleRedisKeys.stock(campaignId, sku)),
];
```

Build các key biết trước:

- campaign meta
- queue
- stock keys

```ts
const pattern = FlashSaleRedisKeys.cleanupPattern(campaignId);
let cursor = '0';
do {
    const [next, found] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = next;
    if (found.length > 0) knownKeys.push(...found);
} while (cursor !== '0');
```

Dùng `SCAN`, không dùng `KEYS`.

Lý do:

- `KEYS flash:*` blocking Redis nếu keyspace lớn.
- `SCAN` cursor-based, ít gây spike latency hơn.

Pattern dùng để tìm key động như:

- `flash:checkout:{campaignId}:{userId}`
- `flash:user_limit:{campaignId}:{userId}:{skuId}`

```ts
const unique = Array.from(new Set(knownKeys));
for (let i = 0; i < unique.length; i += REDIS_CLEANUP_BATCH_SIZE) {
    const chunk = unique.slice(i, i + REDIS_CLEANUP_BATCH_SIZE);
    if (chunk.length > 0) await redis.del(...chunk);
}
```

Dedup key rồi delete theo batch. Không delete hàng nghìn key trong 1 command lớn để tránh block Redis lâu.

## 10. Socket.IO Events

File: `flash-sale.gateway.ts`

| Event | Ai nhận | Khi nào emit | Payload chính |
|---|---|---|---|
| `checkout_ready` | 1 user | Queue worker pop user | `campaignId`, `expiresInSeconds` |
| `queue_position` | Room campaign | Sau mỗi batch | `totalInQueue`, `lastBatchSize` |
| `stock_update` | Room campaign | Sau queue batch | map `skuId -> remainingStock` |
| `order_result` | 1 user | Purchase success/fail | `status`, `orderId?`, `message` |
| `campaign_ended` | Room campaign | Sau reconcile | `campaignId`, `endedAt` |

## 11. Redis Command Cheat Sheet

| Code | Redis command | Tác dụng |
|---|---|---|
| `redis.get(key)` | `GET key` | Đọc string value |
| `redis.set(key, value, 'EX', ttl)` | `SET key value EX ttl` | Set string có TTL |
| `redis.exists(key)` | `EXISTS key` | Check key có tồn tại |
| `redis.del(key)` | `DEL key` | Xóa key |
| `redis.zadd(queueKey, 'NX', now, userId)` | `ZADD queueKey NX now userId` | Add user vào sorted set nếu chưa có |
| `redis.zrank(queueKey, userId)` | `ZRANK queueKey userId` | Lấy vị trí 0-based của user |
| `redis.zpopmin(queueKey, batchSize)` | `ZPOPMIN queueKey batchSize` | Pop N user đầu hàng |
| `redis.zcard(queueKey)` | `ZCARD queueKey` | Đếm số user còn trong queue |
| `redis.mget(...keys)` | `MGET key1 key2 ...` | Đọc nhiều key string cùng lúc |
| `redis.scan(cursor, 'MATCH', pattern, 'COUNT', n)` | `SCAN cursor MATCH pattern COUNT n` | Quét key non-blocking |
| `pipeline.get(key)` | queued `GET` | Gom nhiều GET vào 1 round-trip |
| `pipeline.exec()` | execute pipeline | Gửi toàn bộ command trong pipeline |

## 12. Các Invariant Cần Nhớ

1. Một user chỉ có 1 queue position trong campaign: `ZADD NX`.
2. Queue token không trừ stock: `flash:checkout:*` chỉ là quyền checkout 5 phút.
3. Stock chỉ bị trừ trong Lua purchase: `DECRBY` nằm trong atomic script.
4. Nếu Redis trừ stock xong mà DB fail, compensation phải hoàn Redis.
5. Campaign active runtime dựa vào Redis meta, không dựa vào DB read trong hot path.
6. Reconcile phải stop queue scheduler trước khi snapshot Redis stock.
7. Sau campaign, unsold stock được release từ `flashSaleReserved` về `flashSaleStock`.
8. Outbox event phải ghi trong cùng DB transaction với business write.

## 13. Quick Trace: Dòng `ZADD NX`

Dòng code:

```ts
await redis.zadd(queueKey, 'NX', now, userId);
```

Nếu biến có giá trị:

```ts
queueKey = 'flash:queue:c1';
now = 1766539200123;
userId = 'u100';
```

Redis command tương đương:

```redis
ZADD flash:queue:c1 NX 1766539200123 u100
```

Kết quả:

```text
flash:queue:c1
  u100 -> score 1766539200123
```

Nếu user `u100` gọi lại:

```redis
ZADD flash:queue:c1 NX 1766539200999 u100
```

Redis không update score vì có `NX`. User vẫn giữ vị trí cũ, không bị tạo duplicate.

Sau đó:

```ts
const rank = await redis.zrank(queueKey, userId);
const position = rank + 1;
```

`ZRANK` lấy thứ tự 0-based, service convert sang 1-based để trả cho UI.