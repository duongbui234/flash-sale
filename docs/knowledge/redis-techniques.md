# Redis Techniques — Flash Sale E-Commerce

> Phân tích chuyên sâu 30 kỹ thuật Redis được áp dụng trong dự án, mapping với code thực tế, cấu trúc dữ liệu, lệnh Redis, trade-offs và câu hỏi phỏng vấn Senior/Staff.
>
> **Framework tư duy cho mỗi kỹ thuật: Context → Options → Trade-offs → Decision → Regret**
>
> Mỗi kỹ thuật KHÔNG tồn tại độc lập — chúng liên kết với nhau thành 1 hệ thống. Đọc theo thứ tự nhóm để hiểu bức tranh toàn cảnh.

---

## Mục lục

### Nhóm 1 — Atomicity & Stock Management (Trái tim Flash Sale)
1. [EVALSHA + NOSCRIPT Recovery](#1-evalsha--noscript-recovery)
2. [Compensation Rollback bằng Lua](#2-compensation-rollback-bằng-lua)
3. [Cache Stampede Fenced Lock](#3-cache-stampede-fenced-lock)
4. [Pre-warm Pipeline (Batch Loading)](#4-pre-warm-pipeline-batch-loading)
5. [MGET Atomic Snapshot cho Reconciliation](#5-mget-atomic-snapshot-cho-reconciliation)

### Nhóm 2 — Virtual Queue & Controlled Release
6. [ZADD NX — Anti-bot Queue Join](#6-zadd-nx--anti-bot-queue-join)
7. [ZPOPMIN — Atomic Batch Pop](#7-zpopmin--atomic-batch-pop)
8. [SETEX Checkout Token (TTL-based Access)](#8-setex-checkout-token-ttl-based-access)
9. [ZCARD + ZRANGE cho Queue Polling](#9-zcard--zrange-cho-queue-polling)

### Nhóm 3 — Authentication & Session Security
10. [Brute-force Prevention (INCR + EXPIRE)](#10-brute-force-prevention-incr--expire)
11. [Active Session Allowlist](#11-active-session-allowlist)
12. [Session Device Limit (ZSET FIFO)](#12-session-device-limit-zset-fifo)
13. [Refresh Token Rotation (GETDEL)](#13-refresh-token-rotation-getdel)
14. [Access Token Blocklist (TTL = JWT exp)](#14-access-token-blocklist-ttl--jwt-exp)
15. [Refresh Token Hash Storage + timingSafeEqual](#15-refresh-token-hash-storage--timingsafeequal)

### Nhóm 4 — Authorization & Cache Patterns
16. [Permissions Cache (SET + SISMEMBER)](#16-permissions-cache-set--sismember)
17. [Feature Flags 2-tier (L1 Map + L2 Hash + Pub/Sub)](#17-feature-flags-2-tier-l1-map--l2-hash--pubsub)
18. [Sliding Window Rate Limit (ZSET Pipeline)](#18-sliding-window-rate-limit-zset-pipeline)
19. [Token Bucket Rate Limit (Hash + Lua)](#19-token-bucket-rate-limit-hash--lua)
20. [Order Stats Cache (SETEX + Manual Invalidation)](#20-order-stats-cache-setex--manual-invalidation)
21. [Search Popular + Per-prefix Suggest Cache](#21-search-popular--per-prefix-suggest-cache)

### Nhóm 5 — Cleanup & Multi-instance Coordination
22. [SCAN-based Key Cleanup](#22-scan-based-key-cleanup)
23. [SCAN-based Metrics (Observability)](#23-scan-based-metrics-observability)
24. [Cron Distributed Lock (SETNX)](#24-cron-distributed-lock-setnx)
25. [Connection Isolation (Dedicated Pub/Sub Client)](#25-connection-isolation-dedicated-pubsub-client)
26. [Health Check PING (Readiness vs Liveness)](#26-health-check-ping-readiness-vs-liveness)

### Nhóm 6 — Edge Patterns & Trade-offs
27. [Step-up Authentication (lastAuthAt Window)](#27-step-up-authentication-lastauthat-window)
28. [User Anonymization (GDPR Cleanup)](#28-user-anonymization-gdpr-cleanup)
29. [`__noCache` Marker Pattern](#29-__nocache-marker-pattern)
30. [Cache Key Versioning](#30-cache-key-versioning)

---

# NHÓM 1 — ATOMICITY & STOCK MANAGEMENT

> 5 kỹ thuật này giải quyết bài toán cốt lõi của Flash Sale: **bán N sản phẩm cho 100k người mà không oversell, không deadlock, không phụ thuộc lock ngoài**.

---

## 1. EVALSHA + NOSCRIPT Recovery

### Context (WHY)
Hàng vạn request đập vào cùng lúc để tranh mua SKU. Logic "đọc DB → check → trừ kho → lưu" chắc chắn gây **overselling** (bán quá tay). Distributed lock (Redlock) tạo bottleneck latency lớn. Redis single-thread + Lua script cho phép chạy multi-step logic atomic mà không cần lock.

### Cấu trúc dữ liệu
- **String** (JSON) cho campaign meta: `flash:campaign:{cid}` → `{"status":"ACTIVE","maxUserPerSku":2,...}`
- **String** (Integer) cho stock: `flash:stock:{cid}:{skuId}` → `100`
- **String** (Integer) cho user limit: `flash:user_limit:{cid}:{userId}:{skuId}` → `0`

### Lệnh Redis
- `SCRIPT LOAD <lua>` — load script vào cache, trả về SHA1 (40 hex char)
- `EVALSHA <sha1> <numKeys> <keys...> <args...>` — chạy script đã load, không gửi text
- `EVAL <lua> <numKeys> <keys...> <args...>` — fallback khi NOSCRIPT
- `GET`, `DECRBY`, `INCRBY` (gọi từ trong Lua)

### Code thực tế
- Lua script: `backend/src/modules/flash-sale/lua/flash_purchase.lua:24-55`
- Loader + retry logic: `backend/src/modules/flash-sale/helpers/flash-sale-lua-loader.ts:35-110`

### Implementation
```lua
-- flash_purchase.lua — atomic stock decrement + per-user limit
local meta = cjson.decode(redis.call('GET', KEYS[3]))
if meta.status ~= 'ACTIVE' then return -3 end

local currentLimit = tonumber(redis.call('GET', KEYS[2]) or '0')
if currentLimit + qty > maxPerUser then return -2 end

local remaining = redis.call('DECRBY', KEYS[1], qty)
if remaining < 0 then
    redis.call('INCRBY', KEYS[1], qty)  -- rollback
    return -1
end
redis.call('INCRBY', KEYS[2], qty)
return 1
```

```typescript
// flash-sale-lua-loader.ts — NOSCRIPT auto-recovery
try {
    return await redis.evalsha(this.flashPurchaseSha, 3, ...keys, ...args);
} catch (err) {
    if (err.message.includes('NOSCRIPT')) {
        await this.loadFlashPurchaseScript();  // SCRIPT LOAD lại
        return this.executeFlashPurchase(params);  // retry
    }
    throw err;
}
```

### Trade-offs
| Aspect | EVALSHA | EVAL | Distributed Lock (Redlock) |
|---|---|---|---|
| **Bandwidth** | 40 byte SHA | ~500 byte script | Multi-RTT |
| **Latency** | 1 RTT | 1 RTT (nặng hơn) | 3-5 RTT |
| **Atomicity** | ✅ Single-thread | ✅ Single-thread | ⚠️ Best-effort |
| **NOSCRIPT resilience** | ⚠️ Cần recovery | Không cần | N/A |
| **Code maintainability** | ⚠️ Lua syntax khác | ⚠️ Lua syntax khác | ✅ Native language |

### Câu hỏi phỏng vấn
**Q1.1:** Tại sao dùng EVALSHA thay vì EVAL? Trong production, làm thế nào xử lý khi Redis bị restart xóa script cache?

**Q1.2:** Redis Lua script chạy atomic. Nhưng nếu trong Lua bạn gọi `redis.call('TIME')` thì sao trong môi trường Redis Cluster?

**Q1.3:** So sánh EVALSHA + Lua vs Redlock (distributed lock) cho bài toán oversell. Khi nào nên dùng cái nào?

---

## 2. Compensation Rollback bằng Lua

### Context (WHY)
Sau khi Lua #1 trừ stock thành công (DECRBY), DB transaction tạo Order có thể fail (network blip, timeout, FK violation). Nếu không rollback → Redis state lệch DB → user khác không mua được dù kho thực tế còn. Nếu rollback bằng 2 lệnh INCRBY riêng biệt mà 1 trong 2 fail → user_limit bị lock vĩnh viễn.

### Cấu trúc dữ liệu
- Cùng cấu trúc với #1 (String Integer cho stock + user_limit)

### Lệnh Redis
- `EVALSHA <compensate_sha> 2 stockKey userLimitKey qty`
- Trong Lua: `INCRBY`, `GET`, `SET`, `DEL`

### Code thực tế
- Lua: `backend/src/modules/flash-sale/lua/flash_compensate.lua:19-37`
- Caller: `backend/src/modules/flash-sale/order/flash-sale-order.service.ts:161-174`

### Implementation
```lua
-- flash_compensate.lua
local qty = tonumber(ARGV[1])
redis.call('INCRBY', KEYS[1], qty)  -- hoàn stock

local current = tonumber(redis.call('GET', KEYS[2]) or '0')
local newLimit = current - qty
if newLimit < 0 then newLimit = 0 end  -- defensive clamp

if newLimit == 0 then
    redis.call('DEL', KEYS[2])
else
    redis.call('SET', KEYS[2], newLimit)
end
return 1
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **2 lệnh riêng (INCRBY + DECRBY)** | Code đơn giản | Có race window — 1 lệnh fail → inconsistent |
| **Lua atomic (đang dùng)** | All-or-nothing | Cần maintain Lua script riêng |
| **Saga pattern (queue-based)** | Resilient, có retry | Latency cao hơn (qua RabbitMQ) |
| **Optimistic: không rollback** | Code đơn giản nhất | Stock lệch DB, cần reconcile job |

### Câu hỏi phỏng vấn
**Q2.1:** Tại sao compensation phải atomic? Nếu chỉ `INCRBY stock` mà quên `DECRBY user_limit` thì sao?

**Q2.2:** Nếu Lua compensation cũng fail (Redis down), hệ thống sẽ lâm vào trạng thái gì? Làm sao recover?

**Q2.3:** So sánh Compensation (rollback) vs Saga (forward recovery) vs 2PC. Khi nào nên dùng cái nào?

---

## 3. Cache Stampede Fenced Lock

### Context (WHY)
Cache miss đồng loạt (vd: cache hết hạn cùng lúc, hoặc cold start) → hàng nghìn request đập xuống Elasticsearch/DB cùng lúc → ES timeout → sập. Cần cơ chế "chỉ 1 request fetch, các request khác chờ kết quả".

### Cấu trúc dữ liệu
- **String**: `lock:<cache_key>` → `<randomUUID>` (fenced token, TTL 5s)
- **String**: `<cache_key>` → JSON result (TTL theo config)

### Lệnh Redis
- `SET lock:<key> <uuid> EX 5 NX` — atomic acquire-or-fail
- `GET <cache_key>` — đọc cache
- `SET <cache_key> <json> EX <ttl>` — ghi cache
- `EVAL <lua_compare_del>` — atomic release (compare value trước khi DEL)

### Code thực tế
- `backend/src/modules/search/services/search-cache.service.ts:30-109`

### Implementation
```typescript
// Fenced lock pattern
const token = randomUUID();
const acquired = (await client.set(lockKey, token, 'EX', 5, 'NX')) === 'OK';

if (!acquired) {
    // Poll cache mỗi 250ms × 3 lần (cover ES P95 ~500ms)
    for (let i = 0; i < 3; i++) {
        await sleep(250);
        const polled = await client.get(key);
        if (polled) return parse(polled);
    }
    // Fall through: lock holder chậm → fetch own (CircuitBreaker sẽ bảo vệ ES)
}

// Atomic release — compare token trước khi DEL (chống xóa nhầm lock của người khác)
const LOCK_RELEASE_LUA = `
    if redis.call('GET', KEYS[1]) == ARGV[1] then
        return redis.call('DEL', KEYS[1])
    else
        return 0
    end
`;
await client.eval(LOCK_RELEASE_LUA, 1, lockKey, token);
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **No lock (dogpile)** | Đơn giản | Tất cả request đập DB → sập |
| **SETNX + DEL (simple)** | Đơn giản | Có race: A acquire → TTL expire → B acquire → A finish → DEL xóa nhầm lock B |
| **Fenced Lock (đang dùng)** | Chống race giải phóng | Tốn 1 UUID + Lua release |
| **Single-flight in-process** | Cực nhanh | Không hoạt động multi-pod |
| **Probabilistic early refresh (XFetch)** | Không cần lock | Cần tune kỹ |

### Câu hỏi phỏng vấn
**Q3.1:** Tại sao lock value phải là UUID chứ không phải literal `'1'`? Phân tích race condition cụ thể.

**Q3.2:** Tại sao polling 250ms × 3 lần mà không phải 1 lần sleep 750ms? Polling có ý nghĩa gì về correctness vs performance?

**Q3.3:** Nếu lock holder bị GC pause 10 giây (> TTL 5s), các request đang poll sẽ làm gì? Làm sao tránh deadlock?

---

## 4. Pre-warm Pipeline (Batch Loading)

### Context (WHY)
Tại T-5min trước campaign, cần nạp toàn bộ stock + meta vào Redis để serve traffic 100k RPS. Nếu gọi 50 lần `SET` riêng lẻ → 50 RTT × ~1ms = 50ms → quá chậm cho startTime chính xác đến giây.

### Cấu trúc dữ liệu
- **String**: stock key + meta key (giống #1)

### Lệnh Redis
- Pipeline (gom nhiều lệnh thành 1 RTT, KHÔNG atomic):
  - `SET <stock_key> <value>` × N
  - `EXPIRE <stock_key> <ttl>` × N
  - `SET <meta_key> <json>`
  - `EXPIRE <meta_key> <ttl>`

### Code thực tế
- `backend/src/modules/flash-sale/workers/flash-sale.processor.ts:110-136`

### Implementation
```typescript
const pipeline = redis.pipeline();
for (const item of campaign.items) {
    const key = FlashSaleRedisKeys.stock(campaignId, item.skuId);
    pipeline.set(key, item.allocatedStock);
    pipeline.expire(key, ttlSeconds);
}
pipeline.set(metaKey, JSON.stringify(meta));
pipeline.expire(metaKey, ttlSeconds);
await pipeline.exec();  // 102 lệnh trong 1 RTT ~0.5ms
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Sequential SET** | Code rõ ràng | 50 items × 2 RTT = 100ms |
| **Pipeline (đang dùng)** | 1 RTT cho N lệnh | Không atomic (nếu 1 fail giữa chừng → partial state) |
| **Lua MULTI/EXEC** | Atomic | Tốn RTT riêng, không cần thiết vì setup 1 lần |
| **MSET + MGET** | 1 RTT | Cùng TTL cho tất cả key (không linh hoạt) |

### Câu hỏi phỏng vấn
**Q4.1:** Pipeline khác MULTI/EXEC ở điểm nào? Tại sao pre-warm dùng pipeline mà flash_purchase dùng Lua?

**Q4.2:** Nếu pipeline.exec() trả về lỗi ở lệnh thứ 50/100, các lệnh trước đó đã được thực thi chưa? Làm sao đảm bảo consistency?

**Q4.3:** Tại sao TTL = (endTime - now) + buffer 3 giờ? Buffer này phòng trường hợp gì?

---

## 5. MGET Atomic Snapshot cho Reconciliation

### Context (WHY)
Cuối campaign, cần so sánh Redis stock với DB `soldCount` để fix discrepancy. Nếu đọc từng key riêng lẻ giữa 2 bước (discrepancy check + unsold release) → có thể có ZPOPMIN trả user mới giữa chừng → số liệu step 1 ≠ step 3 → sai lệch nghiêm trọng.

### Cấu trúc dữ liệu
- Cùng stock key với #1

### Lệnh Redis
- `MGET <key1> <key2> ... <keyN>` — atomic multi-get (1 RTT, trả array)

### Code thực tế
- `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts:107-112`

### Implementation
```typescript
// 0. Stop queue worker TRƯỚC (removeJobScheduler) → stock ổn định
await this.stopQueueProcessing(campaignId);

// 0a. Snapshot toàn bộ stock trong 1 RTT
const stockKeys = campaign.items.map((it) =>
    FlashSaleRedisKeys.stock(campaignId, it.skuId));
const stockSnapshot = await redis.mget(...stockKeys);  // array 50 giá trị

// Snapshot này dùng cho CẢ step 1 (discrepancy) và step 3 (unsold release)
const remainingBySkuId = new Map();
campaign.items.forEach((it, idx) => {
    remainingBySkuId.set(it.skuId, Number(stockSnapshot[idx]) ?? 0);
});
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **GET từng key** | Linh hoạt | 50 RTT + race window giữa các lần đọc |
| **MGET (đang dùng)** | 1 RTT, atomic multi-read | Không atomic với writes sau đó |
| **Lua script wrapper** | Atomic với writes nếu cần | Overhead cho read-only |
| **WATCH/MULTI/EXEC** | Optimistic locking | Watch fail → retry, không cần cho snapshot |

### Câu hỏi phỏng vấn
**Q5.1:** MGET có atomic không? Nếu key K1 bị DEL giữa các key trong MGET, kết quả trả về là gì?

**Q5.2:** Tại sao cần `stopQueueProcessing` trước khi snapshot? Nếu không stop, race condition cụ thể xảy ra như thế nào?

**Q5.3:** Snapshot dùng cho cả 2 bước. Nếu bước 2 (DB update) mất 5 giây, trong khi đó có admin manual set `flash:stock:K1 = 999`, bước 3 sẽ làm gì? Đây có phải bug không?

---

# NHÓM 2 — VIRTUAL QUEUE & CONTROLLED RELEASE

> 4 kỹ thuật giải quyết bài toán "100k người muốn mua 1 SKU, DB chỉ chịu được ~10 INSERT/s".

---

## 6. ZADD NX — Anti-bot Queue Join

### Context (WHY)
Mỗi user có thể spam nhấn nút "Mua" hàng nghìn lần. Nếu join queue bằng SET thường → user chiếm nhiều slot → cản người khác. Cần đảm bảo **1 user = 1 vị trí** trong queue, idempotent (nhấn nhiều lần cũng chỉ 1 vị trí).

### Cấu trúc dữ liệu
- **Sorted Set (ZSET)**: `flash:queue:{cid}`
  - Member: `userId` (UUID string)
  - Score: `Date.now()` (timestamp milliseconds)
  - Sắp xếp tự nhiên theo score → FIFO

### Lệnh Redis
- `ZADD <key> NX <score> <member>` — chỉ thêm nếu member chưa tồn tại, trả 1 nếu insert, 0 nếu đã có
- `ZRANK <key> <member>` — trả vị trí 0-indexed, null nếu không có

### Code thực tế
- `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts:81-114`

### Implementation
```typescript
// ZADD NX — anti-bot tự nhiên: user spam 1000 lần cũng chỉ 1 vị trí
await redis.zadd(queueKey, 'NX', now, userId);

const rank = await redis.zrank(queueKey, userId);
if (rank === null) {
    // Edge case: user vừa bị pop giữa ZADD và ZRANK (worker tick đúng lúc)
    throw new BadRequestException({
        code: 'FLASH_SALE_QUEUE_RACE',
        message: 'Bạn đã được gọi vào checkout. Vui lòng kiểm tra thông báo.',
    });
}
const position = rank + 1;  // 1-indexed cho user-facing
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **List (LPUSH)** | FIFO rõ ràng | Không có "vị trí" của user ở giữa |
| **Set (SADD)** | Unique tự nhiên | Không có thứ tự |
| **ZSET + ZADD NX (đang dùng)** | 1 user = 1 vị trí + FIFO | Score = timestamp có thể collision nếu dùng Date.now() thuần |
| **ZSET + ZADD GT (chỉ update nếu score mới > score cũ)** | Cho phép refresh vị trí | Phức tạp, không cần thiết |

### Câu hỏi phỏng vấn
**Q6.1:** Tại sao score = `Date.now()` (millisecond) thay vì sequence number? Có thể có collision không? Nếu 2 user cùng timestamp thì sao?

**Q6.2:** ZADD NX có atomic không? Nếu 1000 request cùng join với cùng userId, chuyện gì xảy ra?

**Q6.3:** Edge case: user vừa ZADD xong, worker pop ngay → ZRANK trả null. Cách xử lý nào tốt hơn: throw error (đang dùng) hay return CHECKOUT_READY?

---

## 7. ZPOPMIN — Atomic Batch Pop

### Context (WHY)
Mỗi tick (5s) worker cần pop 50 users có score thấp nhất (sớm nhất) để cấp checkout token. Nếu dùng `ZRANGE 0 49` + `ZREM` riêng → race window giữa 2 lệnh (worker khác có thể pop cùng user).

### Cấu trúc dữ liệu
- Cùng ZSET với #6

### Lệnh Redis
- `ZPOPMIN <key> <count>` — atomic pop N members có score thấp nhất, trả `[member, score, member, score, ...]`
- Alternative: `ZPOPMAX` (ngược lại), `SPOP` (Set, không có score)

### Code thực tế
- `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts:180-228`

### Implementation
```typescript
// ZPOPMIN N — atomic pop N lowest-score members
const popped = await redis.zpopmin(queueKey, batchSize);
// popped = ['user1', '1700000001234', 'user2', '1700000001456', ...]

// Pipeline SETEX checkout token cho từng user
const pipeline = redis.pipeline();
const userIds: string[] = [];
for (let i = 0; i < popped.length; i += 2) {
    const userId = popped[i];
    userIds.push(userId);
    pipeline.set(
        FlashSaleRedisKeys.checkout(campaignId, userId),
        '1',
        'EX',
        CHECKOUT_TOKEN_TTL_SECONDS,  // 300s
    );
}
await pipeline.exec();
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **ZRANGE + ZREM riêng** | Có thể inspect trước khi xóa | Race condition giữa 2 lệnh |
| **ZPOPMIN (đang dùng)** | Atomic | Không rollback được nếu pipeline fail |
| **Lua script: range + remove** | Atomic + custom logic | Overhead cho pattern đơn giản |
| **LRANGE + LTRIM (List)** | Cũng atomic qua 1 lệnh LMPOP | Không có score → không có thứ tự tự nhiên |

### Câu hỏi phỏng vấn
**Q7.1:** ZPOPMIN trả về interleaved array `[member, score, member, score, ...]` — tại sao không trả array of objects? Đây là thiết kế tốt hay xấu?

**Q7.2:** Nếu ZPOPMIN thành công nhưng pipeline SETEX fail (network blip), user đã mất slot trong queue nhưng không có token. Làm sao recover? Design pattern nào phù hợp?

**Q7.3:** Tại sao `batchSize` mặc định 50 và `queueIntervalMs` mặc định 5000? Công thức nào để tính tỷ lệ này dựa trên throughput DB?

---

## 8. SETEX Checkout Token (TTL-based Access)

### Context (WHY)
Sau khi được pop, user có ~5 phút để hoàn tất đặt hàng. Nếu không đặt → token tự expire, slot trong queue mất. SETEX đảm bảo token **tự giải phóng** mà không cần cron cleanup.

### Cấu trúc dữ liệu
- **String**: `flash:checkout:{cid}:{userId}` → `'1'` (giá trị không quan trọng, chỉ cần tồn tại), TTL 300s

### Lệnh Redis
- `SETEX <key> <ttl_seconds> <value>` — SET + EXPIRE trong 1 lệnh atomic
- `GET <key>` — check token tồn tại
- `DEL <key>` — xóa token ngay khi user đặt hàng thành công (single-use)
- `EXISTS <key>` — alternative cho GET nếu không cần value

### Code thực tế
- `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts:206`
- Cleanup: `backend/src/modules/flash-sale/order/flash-sale-order.service.ts:190`

### Implementation
```typescript
// Cấp token (5 phút)
pipeline.set(
    FlashSaleRedisKeys.checkout(campaignId, userId),
    '1',
    'EX',
    CHECKOUT_TOKEN_TTL_SECONDS,  // 300
);

// Cleanup khi đặt hàng thành công
await redis.del(tokenKey).catch(() => undefined);  // single-use
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **SET không TTL** | Tồn tại vĩnh viễn | Không tự giải phóng → memory leak |
| **SET + EXPIRE riêng** | Linh hoạt | Race: nếu process crash giữa 2 lệnh → key vĩnh viễn |
| **SETEX (đang dùng)** | Atomic SET + TTL | Không update được TTL mà không xóa key |
| **SET ... EX (Redis 7+)** | Cú pháp mới, atomic | Cùng semantics với SETEX |

### Câu hỏi phỏng vấn
**Q8.1:** Tại sao cấp token cho từng user riêng (`flash:checkout:{cid}:{userId}`) thay vì dùng 1 key chung `flash:batch:{batchId}` cho cả 50 user? So sánh trade-offs.

**Q8.2:** User có thể dùng token 2 lần không? Làm sao enforce single-use? (Xem thêm #13 RTR)

**Q8.3:** Tại sao TTL 300s (5 phút)? Nếu DB chậm bất thường mất 4 phút cho transaction, user có đủ thời gian retry không?

---

## 9. ZCARD + ZRANGE cho Queue Polling

### Context (WHY)
User trong queue cần biết vị trí real-time. Nếu dùng WebSocket toàn bộ → quá tải. Cần fallback polling cho user mất kết nối WS hoặc refresh page. Cũng cần cho Admin dashboard.

### Cấu trúc dữ liệu
- Cùng ZSET queue (#6) + token (#8)

### Lệnh Redis
- `ZCARD <key>` — đếm tổng số members, O(1)
- `ZRANK <key> <member>` — trả rank 0-indexed, O(log N)
- `ZRANGE <key> <start> <stop>` — lấy members theo range, O(log N + M)
- `EXISTS <token_key>` — check token còn tồn tại không

### Code thực tế
- `backend/src/modules/flash-sale/queue/flash-sale-queue.service.ts:132-158`

### Implementation
```typescript
// 3-way status check
const rank = await redis.zrank(queueKey, userId);

if (rank !== null) {
    // Case 1: User vẫn trong queue
    return {
        status: 'IN_QUEUE',
        position: rank + 1,
        estimatedWaitSeconds: estimateWait(rank, batchSize, intervalMs),
    };
}

const tokenExists = await redis.exists(FlashSaleRedisKeys.checkout(campaignId, userId));
if (tokenExists === 1) {
    // Case 2: User đã được pop, đang có token
    return { status: 'CHECKOUT_READY' };
}

// Case 3: User chưa join hoặc đã hết lượt (token expired)
return { status: 'NOT_IN_QUEUE' };
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **WebSocket only** | Realtime, push | Mất kết nối → user mất thông tin |
| **Polling mỗi 2s (đang dùng)** | Resilient, fallback | Tốn bandwidth + Redis calls |
| **Long polling (BLPOP)** | Push khi có update | Block connection, scale kém |
| **Server-Sent Events (SSE)** | Realtime + HTTP-friendly | 1 chiều, vẫn cần polling fallback |

### Câu hỏi phỏng vấn
**Q9.1:** `estimateWaitSeconds` chỉ là ước lượng dựa trên `Math.ceil(position / batchSize) * intervalMs`. Nếu batch trống (không đủ 50 user), user phải chờ bao lâu? Công thức này có sai không?

**Q9.2:** ZRANK trả null khi user không trong queue. Sau khi pop, user nên chờ token ở đâu (WS notification hay poll)? So sánh trade-offs.

**Q9.3:** Nếu 1 triệu user trong queue, ZRANK có O(log N) ~ 20 step. Vậy mỗi polling request tốn bao nhiêu? Có cần optimize không?

---

# NHÓM 3 — AUTHENTICATION & SESSION SECURITY

> 6 kỹ thuật bảo vệ toàn bộ authentication lifecycle: từ login (chống brute-force) đến session management đến token rotation đến GDPR.

---

## 10. Brute-force Prevention (INCR + EXPIRE)

### Context (WHY)
Attacker dò mật khẩu bằng 2 cách:
1. **Single account, many passwords** từ nhiều IP → cần khóa theo email
2. **Many accounts, few passwords** từ 1 IP (password spraying) → cần khóa theo IP

Nếu chỉ khóa 1 trong 2 → attacker vẫn phá được.

### Cấu trúc dữ liệu
- **String** (Integer): `login_attempts:email:{email}` → count, TTL 900s
- **String** (Integer): `login_attempts:ip:{ip}` → count, TTL 3600s

### Lệnh Redis
- `INCR <key>` — tăng đếm, trả giá trị mới. **QUAN TRỌNG:** Nếu key chưa tồn tại → tạo mới với value 1
- `EXPIRE <key> <ttl>` — đặt TTL (chỉ set nến key chưa có TTL, hoặc luôn set nếu dùng `EXPIRE key ttl GT 0`)
- `GET <key>` — đọc count hiện tại

### Code thực tế
- `backend/src/modules/auth/auth.service.ts:74-134`

### Implementation
```typescript
async login(dto: LoginDto, ip: string) {
    // 1. Đọc đếm hiện tại (parallel với IP)
    const [emailAttempts, ipAttempts] = await Promise.all([
        redisClient.get(emailKey),
        redisClient.get(ipKey),
    ]);
    const isEmailBlocked = parseInt(emailAttempts ?? '0') >= 5;
    const isIpBlocked = parseInt(ipAttempts ?? '0') >= 20;

    // 2. LUÔN chạy bcrypt.compare() kể cả khi user không tồn tại
    // → Normalize response time, chống user enumeration
    const isPasswordValid = await bcrypt.compare(
        dto.password,
        user?.password ?? DUMMY_HASH,
    );

    // 3. Throw error SAU bcrypt (timing đã được normalize)
    if (isEmailBlocked) throw new UnauthorizedException('Tài khoản bị tạm khóa...');

    // 4. Nếu fail → tăng đếm
    if (!isPasswordValid) {
        const emailCount = await redisClient.incr(emailKey);
        if (emailCount === 1) {
            await redisClient.expire(emailKey, 15 * 60);  // chỉ set TTL lần đầu
        }
        // ... tương tự cho IP
    } else {
        // 5. Success → reset đếm
        await redisClient.del(emailKey, ipKey);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Application memory counter** | Latency cực thấp | Mất state khi restart, không sync multi-pod |
| **DB counter** | Persistent | Latency cao, lock contention |
| **Redis INCR + EXPIRE (đang dùng)** | Persistent + multi-pod + auto-cleanup | Network round-trip |
| **Sliding window log (ZSET)** | Chính xác hơn fixed window | Tốn memory hơn |

### Câu hỏi phỏng vấn
**Q10.1:** Tại sao `EXPIRE` chỉ set khi `INCR trả 1`? Nếu set EXPIRE mỗi lần INCR thì sao?

**Q10.2:** Tại sao cần normalize response time bằng DUMMY_HASH? Timing attack hoạt động cụ thể như thế nào?

**Q10.3:** Tại sao chọn ngưỡng 5 lần cho email, 20 lần cho IP? Tỷ lệ này có ý nghĩa gì về UX vs Security?

**Q10.4:** Sau khi user đăng nhập thành công, có cần `DEL` cả 2 key không? Nếu chỉ DEL 1 thì sao?

---

## 11. Active Session Allowlist

### Context (WHY)
JWT là stateless — server không biết token nào đã bị revoke cho đến khi expire. Blocklist giải quyết vấn đề nhưng:
- Blocklist check tốn 1 Redis call mỗi request
- Blocklist TTL phải = access token TTL (15 phút) → token lưu hành đến hết hạn

Allowlist là pattern **mạnh hơn**: server actively quản lý sessions, có thể kill session tức thì.

### Cấu trúc dữ liệu
- **String** (JSON): `session:{sid}` → `{"userId":"...","role":"...","createdAt":...,"lastAuthAt":...,"lastSeenAt":...}`, TTL 7 ngày (REFRESH_TOKEN_TTL)
- **String**: `blocklist:sid:{sid}` → `'1'` hoặc `'anonymized'`, TTL = remaining JWT lifetime (backward-compat)

### Lệnh Redis
- `GET <session_key>` — check session còn active
- `GET <blocklist_key>` — check có bị blacklist không
- `SET <session_key> <json> EX <ttl>` — tạo session
- `DEL <session_key>` — xóa session ngay lập tức (logout, reuse detection)

### Code thực tế
- Guard: `backend/src/common/guards/jwt-auth.guard.ts:54-65`
- Create session: `backend/src/modules/auth/auth.service.ts:225`
- Delete session: `backend/src/modules/auth/auth.service.ts:139` (logout), `:273` (revoke)

### Implementation
```typescript
// JwtAuthGuard — dual check
const session = await redisClient.get(`session:${payload.sid}`);
if (!session) {
    throw new UnauthorizedException('Phiên đăng nhập đã bị thu hồi');
}

const isBlocked = await redisClient.get(`blocklist:sid:${payload.sid}`);
if (isBlocked) {
    throw new UnauthorizedException('Token / Phiên đăng nhập đã bị thu hồi');
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **No allowlist, no blocklist** | Stateless | Không thể revoke token |
| **Blocklist only** | Cho phép stateless JWT | Phải check mỗi request, TTL = JWT TTL |
| **Allowlist only** | Tức thì kill session | 1 Redis call mỗi request (acceptable) |
| **Dual check (đang dùng)** | Linh hoạt — kill tức thì + backward-compat | 2 Redis calls mỗi request |

### Câu hỏi phỏng vấn
**Q11.1:** So sánh Allowlist vs Blocklist. Khi nào nên dùng cái nào? Production thường dùng gì?

**Q11.2:** Tại sao cần dual check (cả session + blocklist)? Blocklist thuần có đủ không?

**Q11.3:** Nếu Redis chết, hệ thống cho phép request đi qua hay block? Lý do?

---

## 12. Session Device Limit (ZSET FIFO)

### Context (WHY)
Bảo vệ tài khoản khỏi việc chia sẻ password cho nhiều người (1 account → 50 devices). Hoặc phát hiện bất thường (account bị compromise ở 1 IP lạ). Giới hạn 5 thiết bị, FIFO kick-out thiết bị cũ nhất.

### Cấu trúc dữ liệu
- **Sorted Set (ZSET)**: `user_sessions:{userId}`
  - Member: `sid` (Session ID, UUID v4)
  - Score: `Date.now()` (timestamp login)

### Lệnh Redis
- `ZADD <key> <score> <member>` — thêm session mới
- `ZCARD <key>` — đếm tổng sessions
- `ZRANGE <key> 0 N-1` — lấy N sessions có score thấp nhất (cũ nhất)
- `ZREM <key> <member>` — xóa session khỏi set

### Code thực tế
- `backend/src/modules/auth/auth.service.ts:212-245`

### Implementation
```typescript
// 1. Thêm session mới
await redisClient.zadd(sessionKey, currentTimestamp, sid);

// 2. Đếm tổng
const sessionCount = await redisClient.zcard(sessionKey);

// 3. Nếu vượt giới hạn → lấy sessions cũ nhất
if (sessionCount > 5) {
    const elementsToRemove = sessionCount - 5;
    const oldSids = await redisClient.zrange(sessionKey, 0, elementsToRemove - 1);

    // 4. Cleanup từng session cũ
    for (const oldSid of oldSids) {
        await redisClient.zrem(sessionKey, oldSid);
        await redisClient.del(`session:${oldSid}`, `refresh_token:${oldSid}`);
        await redisClient.set(`blocklist:sid:${oldSid}`, '1', 'EX', 15 * 60);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Hash với `sid` field** | Group by user tự nhiên | Không có thứ tự thời gian |
| **List (LPUSH + LTRIM)** | FIFO đơn giản | LTRIM xóa từ đầu, không chọn lọc |
| **ZSET (đang dùng)** | FIFO + có thể query "user đang ở thiết bị nào" | Score = timestamp có thể collision |
| **Sorted set với score = loginTime + deviceId** | Phân biệt device | Phức tạp hóa |

### Câu hỏi phỏng vấn
**Q12.1:** Tại sao ZSET mà không phải List? Có thể dùng List + LTRIM để giữ 5 phần tử cuối không?

**Q12.2:** Nếu user login lần thứ 6 với cùng thiết bị (cùng user agent, IP), hệ thống nên giữ thiết bị cũ hay kick? Pattern hiện tại có thông minh không?

**Q12.3:** Cleanup loop dùng `for ... of` với 3 lệnh Redis mỗi iteration. Tại sao không dùng pipeline?

---

## 13. Refresh Token Rotation (GETDEL)

### Context (WHY)
Nếu Refresh Token bị lộ, attacker có thể dùng nó liên tục → nạn nhân không biết. **RTR (Refresh Token Rotation)**: mỗi Refresh Token chỉ dùng được 1 lần, dùng xong phải thu hồi + cấp cặp mới.

Nếu dùng `GET` + `DEL` riêng → có race window: 2 request cùng gửi 1 token, cả 2 đều pass GET, cả 2 đều tạo token mới.

### Cấu trúc dữ liệu
- **String** (hash): `refresh_token:{sid}` → `<sha256(refresh_token)>` (hash, không phải plaintext), TTL 7 ngày

### Lệnh Redis
- `GETDEL <key>` — lấy value VÀ xóa key trong **1 lệnh atomic** (Redis 6.2+)
- Alternative cũ: `GET` + `DEL` (race condition)

### Code thực tế
- `backend/src/modules/auth/auth.service.ts:177-182`

### Implementation
```typescript
async refreshTokens(refresh_token: string) {
    // 1. Verify JWT signature + extract sid
    const payload = await this.jwtServ.verifyAsync(refresh_token, ...);
    const sid = payload.sid;

    // 2. Check session còn tồn tại không
    const session = await redisClient.get(`session:${sid}`);
    if (!session) {
        await this.revokeSession(user_id, sid, 'missing_session');
        throw new UnauthorizedException('Phiên đăng nhập đã bị thu hồi');
    }

    // 3. GETDEL atomic — lấy token cũ + xóa cùng lúc
    const storedToken = await redisClient.getdel(`refresh_token:${sid}`);

    if (!storedToken || !this.isRefreshTokenMatch(storedToken, refresh_token)) {
        // 4. Replay attack detected! Revoke toàn bộ sessions
        await this.revokeSession(user_id, sid, 'refresh_token_reuse_detected');
        throw new UnauthorizedException('Refresh token không hợp lệ');
    }

    // 5. Generate cặp token mới (rotate)
    return this.generateTokens(user_id, role, sid);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **GET + DEL riêng** | Đơn giản | Race condition 2 request cùng dùng 1 token |
| **GETDEL (đang dùng)** | Atomic | Yêu cầu Redis 6.2+ |
| **Lua: GET+DEL atomic** | Atomic + portable | Overhead so với GETDEL native |
| **MULTI/EXEC** | Transaction | Không phải single command, vẫn có 2 RTT nếu không dùng script |

### Câu hỏi phỏng vấn
**Q13.1:** Phân tích race condition khi dùng `GET` + `DEL` riêng. Tại sao GETDEL giải quyết được?

**Q13.2:** "Replay attack detected → revoke toàn bộ sessions". Tại sao revoke hết thay vì chỉ revoke session hiện tại?

**Q13.3:** Nếu 2 thiết bị cùng dùng 1 refresh token (vd user copy token cho 2 thiết bị trước khi rotate), hệ thống xử lý thế nào?

**Q13.4:** Tại sao cần Redis 6.2+? Phiên bản cũ hơn dùng Lua script tương đương như thế nào?

---

## 14. Access Token Blocklist (TTL = JWT exp)

### Context (WHY)
Khi user logout, Access Token (15 phút) vẫn còn hiệu lực cho đến khi JWT expire tự nhiên. Cần blocklist để reject token ngay lập tức khi user logout / bị admin ban.

**Tại sao cần cả Allowlist (Xem #11) lẫn Blocklist?**
- Allowlist: nguồn chính xác cho biết session còn active không
- Blocklist: backward-compat cho các token đang trong 15 phút cuối (khi chưa áp dụng allowlist)

### Cấu trúc dữ liệu
- **String**: `blocklist:sid:{sid}` → `'1'` hoặc `'anonymized'`
- **TTL** = `exp - currentTimestamp` (chính xác thời gian JWT còn lại)

### Lệnh Redis
- `SET <key> <value> EX <ttl>` — atomic set với TTL
- `GET <key>` — check blacklist

### Code thực tế
- `backend/src/modules/auth/auth.service.ts:136-156` (logout)
- `backend/src/modules/auth/services/user-anonymization.service.ts:64-74` (GDPR)

### Implementation
```typescript
async logout(userId: string, sid: string, exp: number) {
    // 1. Xóa session (allowlist) → guard reject ngay
    await redisClient.del(`session:${sid}`, `refresh_token:${sid}`);
    await redisClient.zrem(`user_sessions:${userId}`, sid);

    // 2. Tính TTL = thời gian còn lại của JWT
    const expiresIn = exp - Math.floor(Date.now() / 1000);
    if (expiresIn > 0) {
        // 3. Set blocklist với TTL chính xác
        await redisClient.set(`blocklist:sid:${sid}`, '1', 'EX', expiresIn);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Không blocklist** | Stateless | Token lưu hành đến hết hạn |
| **Static TTL (15 phút)** | Đơn giản | Key tồn tại dài hơn cần thiết nếu JWT sắp expire |
| **Dynamic TTL = JWT exp (đang dùng)** | Tự giải phóng đúng lúc cần | Tính toán thêm 1 lần |

### Câu hỏi phỏng vấn
**Q14.1:** Tại sao TTL blocklist = JWT exp mà không phải cố định 15 phút? Lợi ích cụ thể?

**Q14.2:** Blocklist value = `'1'` có ý nghĩa gì? Có thể dùng SET không value (boolean) không?

**Q14.3:** Nếu Redis fail khi set blocklist, session đã được DEL. Hậu quả? Mitigation?

---

## 15. Refresh Token Hash Storage + timingSafeEqual

### Context (WHY)
Defense in depth: Kể cả attacker dump được Redis (qua SQL injection, misconfig, insider threat) → không lấy được Refresh Token plaintext để dùng. Bắt buộc user phải login lại.

Ngoài ra, việc so sánh hash cần constant-time để chống timing attack.

### Cấu trúc dữ liệu
- **String** (hex hash): `refresh_token:{sid}` → `sha256(refresh_token).hex` (64 char), TTL 7 ngày

### Lệnh Redis
- `SET <key> <hash> EX <ttl>` — lưu hash
- `GETDEL <key>` — lấy hash + xóa (RTR, xem #13)

### Code thực tế
- `backend/src/modules/auth/auth.service.ts:251-260`

### Implementation
```typescript
private hashRefreshToken(refreshToken: string): string {
    return createHash('sha256').update(refreshToken).digest('hex');
}

private isRefreshTokenMatch(storedHash: string, refreshToken: string): boolean {
    const incomingHash = this.hashRefreshToken(refreshToken);
    const stored = Buffer.from(storedHash, 'hex');
    const incoming = Buffer.from(incomingHash, 'hex');

    // timingSafeEqual — chống timing attack
    // So sánh 2 buffer constant-time, early-return khi length khác (cần handle riêng)
    return stored.length === incoming.length && timingSafeEqual(stored, incoming);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Plaintext** | Đơn giản, debug dễ | Nếu Redis leak → mất token |
| **Hash SHA256 (đang dùng)** | Token không thể recover từ Redis | Không search được token theo prefix |
| **HMAC với secret** | Có thể verify mà không lưu secret | Phức tạp hơn |
| **Encrypted với KMS** | Bảo mật cao nhất | Overhead encryption, cần KMS |

### Câu hỏi phỏng vấn
**Q15.1:** Tại sao SHA256 mà không phải bcrypt/argon2? Refresh token là chuỗi random 256-bit, có cần salt không?

**Q15.2:** `timingSafeEqual` yêu cầu 2 buffer cùng length. Nếu length khác nhau, tại sao phải check riêng thay vì để timingSafeEqual throw?

**Q15.3:** Nếu Redis bị compromise, attacker có thể brute-force hash SHA256 của refresh token không? Tại sao?

---

# NHÓM 4 — AUTHORIZATION & CACHE PATTERNS

> 6 kỹ thuật về authorization (RBAC) và caching nhiều tầng — vấn đề "đọc nhanh + đồng bộ + an toàn".

---

## 16. Permissions Cache (SET + SISMEMBER)

### Context (WHY)
Mỗi request vào endpoint protected phải check permission. Query DB mỗi lần → chết dưới tải. Cần cache permission theo role, check O(1).

### Cấu trúc dữ liệu
- **Set (SET)**: `perms:{ROLE}` → set các permission keys
  - VD: `perms:ADMIN` = `{users:create, users:delete, products:create, ...}`

### Lệnh Redis
- `SADD <key> <member1> <member2> ...` — thêm nhiều permissions
- `SISMEMBER <key> <member>` — check 1 permission có thuộc set không, O(1)
- `SMEMBERS <key>` — lấy tất cả permissions
- `DEL <key>` — invalidate cache
- `EXPIRE <key> <ttl>` — TTL 1 giờ

### Code thực tế
- `backend/src/modules/authz/authz.service.ts:31-74` (check), `:172-202` (warm cache)

### Implementation
```typescript
// enforcePermission — O(1) check
async enforcePermission(role: string, permission: AppPermission): Promise<boolean> {
    const cacheKey = `perms:${role}`;

    // O(1) check
    const exists = await redis.sismember(cacheKey, permission);
    if (exists === 1) return true;

    // Cache miss → load from DB + warm cache
    await this.cacheRolePermissions(role);
    return (await redis.sismember(cacheKey, permission)) === 1;
}

// cacheRolePermissions — load từ DB + collapse hierarchy
private async cacheRolePermissions(role: string): Promise<void> {
    const directPerms = await this.prisma.rolePermission.findMany({...});

    // Hierarchy: ADMIN tự động có quyền của SELLER, USER
    const childRoles = this.getInheritedRoles(role);
    for (const childRole of childRoles) {
        const childPerms = await this.prisma.rolePermission.findMany({...});
        for (const rp of childPerms) {
            allKeys.add(rp.permission.key);
        }
    }

    // SADD batch
    if (allKeys.size > 0) {
        await redis.del(cacheKey);
        await redis.sadd(cacheKey, ...keysArray);
        await redis.expire(cacheKey, 3600);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Hash** | Group theo role | Check phải load full hoặc HGET specific field |
| **String (JSON array)** | Đơn giản | Check membership O(N) |
| **Set (đang dùng)** | O(1) SISMEMBER | Không có metadata (vd: scope) |
| **Bitfield** | Cực tiết kiệm memory | Khó debug, không flexible |

### Câu hỏi phỏng vấn
**Q16.1:** Tại sao Set mà không phải Hash? Hash với permission làm field có O(1) HEXISTS không?

**Q16.2:** Hierarchy collapse (ADMIN tự động có SELLER+USER permissions) được làm ở cache write-time. Tại sao không làm ở read-time (check cascade)?

**Q16.3:** TTL 1 giờ có hợp lý không? Nếu admin thêm permission mới, user phải đợi 1 giờ mới thấy?

**Q16.4:** Invalidate cache dùng `DEL perms:ADMIN` cũng phải DEL `perms:SELLER` nếu SELLER là con của ADMIN. Tại sao?

---

## 17. Feature Flags 2-tier (L1 Map + L2 Hash + Pub/Sub)

### Context (WHY)
Check Feature Flag xảy ra ở **mọi request** (kill-switch, A/B test). Nếu mỗi request gọi Redis → +1-2ms latency. Nếu cache local memory → không đồng bộ giữa pods khi admin thay đổi flag.

Giải pháp: **L1 (RAM local) + L2 (Redis Hash shared) + Pub/Sub (invalidate)**.

### Cấu trúc dữ liệu
- **L1 (in-process Map)**: `Map<flagName, FeatureFlag>` — latency 0ms
- **L1 Negative Cache (Set)**: tên flags không tồn tại (tránh query DB lặp)
- **L2 (Hash)**: `feature:flags:v1` → field = flagName, value = JSON FeatureFlag

### Lệnh Redis
- `HGET <key> <field>` — đọc 1 flag
- `HSET <key> <field> <value>` — ghi 1 flag
- `HDEL <key> <field>` — xóa flag khỏi L2
- `EXPIRE <key> <ttl>` — TTL safety net
- `PUBLISH <channel> <json>` — broadcast invalidation
- `SUBSCRIBE <channel>` — nhận invalidation từ pods khác

### Code thực tế
- L1/L2 cache: `backend/src/core/feature-flags/feature-flags.cache.ts:49-125`
- Pub/Sub: `backend/src/core/feature-flags/feature-flags.pubsub.ts:24-66`

### Implementation
```typescript
// L1 → L2 → PG fallback
async get(name: string): Promise<FeatureFlag | null> {
    // L1 — in-memory Map, 0ms latency
    const l1Hit = this.l1.get(name);
    if (l1Hit) return l1Hit;

    if (this.l1Negative.has(name)) return null;  // negative cache

    // L2 — Redis Hash
    const raw = await client.hget(this.l2Key, name);
    if (raw) {
        const flag = JSON.parse(raw);
        this.l1.set(name, flag);  // warm L1
        return flag;
    }

    // PG fallback
    const flag = await this.repository.findByName(name);
    if (flag) {
        this.l1.set(name, flag);
        await this.writeL2Safe(name, flag);  // warm L2
        return flag;
    }
    this.l1Negative.add(name);  // negative cache
    return null;
}

// Invalidate — 3 bước: L1 local + L2 shared + Pub/Sub broadcast
async invalidate(name: string, version: number, action: 'updated' | 'deleted') {
    this.l1.delete(name);  // 1. Local L1
    this.l1Negative.delete(name);
    await this.deleteL2Safe(name);  // 2. Shared L2
    await this.pubsub.publish({ flagName: name, version, action });  // 3. Broadcast
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **No cache** | Đơn giản | Mỗi request query DB |
| **L1 only (RAM)** | Latency 0ms | Không sync giữa pods |
| **L2 only (Redis)** | Multi-pod sync | +1-2ms mỗi request |
| **L1 + L2 + Pub/Sub (đang dùng)** | Latency 0ms + multi-pod sync | Phức tạp, cần handle race |

### Câu hỏi phỏng vấn
**Q17.1:** Tại sao cần cả L1 + L2 + Pub/Sub? Nếu chỉ L2 (Redis) thì sao?

**Q17.2:** Nếu Pub/Sub message bị drop (network blip), 1 pod không nhận được invalidation. Hậu quả? Mitigation?

**Q17.3:** Latency đồng bộ giữa các pods qua Pub/Sub là bao nhiêu? Có thể chấp nhận stale 12ms không?

**Q17.4:** Negative cache lưu ở L1 Set. Nếu admin TẠO flag mới cùng tên sau khi bị negative-cache, làm sao detect?

---

## 18. Sliding Window Rate Limit (ZSET Pipeline)

### Context (WHY)
Rate limit theo endpoint cụ thể (vd: `/auth/login` 5 req/phút/user, `/search` 30 req/phút/IP). Cần **sliding window** thay vì fixed window (tránh burst ở rìa window).

### Cấu trúc dữ liệu
- **Sorted Set (ZSET)**: `rate_limit:{userId|ip}:{path}`
  - Member: `{timestamp}-{random}` (unique per request)
  - Score: `timestamp` (millisecond)

### Lệnh Redis (Pipeline, KHÔNG Lua)
- `ZREMRANGEBYSCORE <key> 0 <windowStart>` — xóa entries cũ ngoài window
- `ZCARD <key>` — đếm entries trong window
- `ZADD <key> <now> <member>` — thêm request hiện tại
- `EXPIRE <key> <windowSec+1>` — cleanup TTL

### Code thực tế
- `backend/src/common/guards/rate-limit.guard.ts:48-56`

### Implementation
```typescript
const key = `rate_limit:${userId ?? ip}:${path}`;
const now = Date.now();
const windowStart = now - windowMs;
const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

// Pipeline 4 lệnh — 1 RTT, nhưng KHÔNG atomic
const pipeline = this.redisService.getClient().pipeline();
pipeline.zremrangebyscore(key, 0, windowStart);  // xóa cũ
pipeline.zcard(key);                              // đếm
pipeline.zadd(key, now, member);                  // thêm mới
pipeline.expire(key, windowSec + 1);              // TTL

const results = await pipeline.exec();
const currentCount = (results?.[1]?.[1] as number) ?? 0;

if (currentCount >= limit) {
    throw new HttpException('Quá nhiều request', 429);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Fixed window (INCR + EXPIRE)** | Đơn giản | Burst ở rìa window (vd: 100 req lúc 11:59 + 100 req lúc 12:00) |
| **Sliding window log (ZSET, đang dùng)** | Chính xác | Tốn memory (1 entry per request) |
| **Sliding window counter (2 fixed window weighted)** | Tiết kiệm memory | Xấp xỉ, không chính xác tuyệt đối |
| **Token bucket (#19)** | Smooth, linh hoạt | Phức tạp hơn |

### Câu hỏi phỏng vấn
**Q18.1:** Tại sao Pipeline mà không phải Lua? Trade-off giữa 2 cách?

**Q18.2:** Member = `{timestamp}-{random}` tại sao cần random? Nếu 2 request cùng millisecond từ cùng user thì sao?

**Q18.3:** `ZREMRANGEBYSCORE` xóa entries cũ. Nếu có 1 triệu entries trong key (rate limit cao), operation này tốn bao nhiêu?

---

## 19. Token Bucket Rate Limit (Hash + Lua)

### Context (WHY)
Một số endpoint cần rate limit **smooth** (không cứng như fixed window) và cho phép **burst** (bucket đầy thì xả nhanh, sau đó refill từ từ). Token bucket mô phỏng "bình chứa token có tốc độ nạp liên tục".

### Cấu trúc dữ liệu
- **Hash**: `tb:{name}:{key}` → field `tokens` (current count) + field `updated` (last refill timestamp)

### Lệnh Redis
- `HMGET <key> <field1> <field2>` — atomic read nhiều fields
- `HMSET <key> <field1> <val1> ...` — atomic write nhiều fields
- `PEXPIRE <key> <ms>` — TTL millisecond
- `EVALSHA <sha>` — chạy Lua script atomic

### Code thực tế
- Lua: `backend/src/throttler/token-bucket.lua:6-33`
- Store: `backend/src/throttler/token-bucket-redis.store.ts:36-68`

### Implementation
```lua
-- token-bucket.lua
local data = redis.call('HMGET', KEYS[1], 'tokens', 'updated')
local tokens = tonumber(data[1]) or capacity
local updated = tonumber(data[2]) or now

-- Refill tokens dựa trên thời gian trôi qua
local elapsedSec = math.max(0, (now - updated) / 1000)
tokens = math.min(capacity, tokens + elapsedSec * rate)

local allowed = 0
if tokens >= cost then
    tokens = tokens - cost
    allowed = 1
end

redis.call('HMSET', KEYS[1], 'tokens', tokens, 'updated', now)
redis.call('PEXPIRE', KEYS[1], math.ceil((capacity / rate) * 1000 * 2))

return { allowed, math.floor(tokens), resetMs }
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Sliding window log (#18)** | Chính xác tuyệt đối | Memory: 1 entry per request |
| **Token bucket (đang dùng)** | Smooth + burst support | Cần Lua script, phức tạp |
| **Leaky bucket** | Constant rate output | Không support burst |
| **Fixed window** | Rẻ nhất | Burst ở rìa |

### Câu hỏi phỏng vấn
**Q19.1:** Tại sao client truyền `now` (timestamp từ app) thay vì `redis.call('TIME')` trong Lua? Lợi ích cụ thể?

**Q19.2:** `PEXPIRE` = `(capacity / rate) * 1000 * 2`. Tại sao × 2? Nếu × 1.5 thì sao?

**Q19.3:** Token bucket vs Leaky bucket khác nhau thế nào? Khi nào nên dùng cái nào?

**Q19.4:** `HMSET` deprecate từ Redis 4.0, khuyến nghị dùng `HSET` (multi-field). Tại sao code này vẫn dùng HMSET?

---

## 20. Order Stats Cache (SETEX + Manual Invalidation)

### Context (WHY)
Seller dashboard hiển thị 3 counts (paid, processing, shipped 7d). Reload page liên tục → query DB liên tục → wasteful. Cache 60s để giảm tải.

### Cấu trúc dữ liệu
- **String** (JSON): `stats:seller:{ownerId}` → `{"paid":12,"processing":3,"shipped7d":45}`, TTL 60s

### Lệnh Redis
- `SETEX <key> <ttl> <value>` — atomic set + TTL
- `GET <key>` — đọc cache
- `DEL <key>` — invalidate khi order thay đổi trạng thái

### Code thực tế
- `backend/src/modules/order/order-stats.service.ts:40-77`

### Implementation
```typescript
async getSellerStats(ownerId: string): Promise<SellerStats> {
    // 1. Cache hit?
    const cached = await client.get(this.cacheKey(ownerId));
    if (cached) return JSON.parse(cached);

    // 2. Cache miss → query DB
    const [paid, processing, shipped7d] = await Promise.all([
        this.prisma.order.count({...}),
        this.prisma.order.count({...}),
        this.prisma.order.count({...}),
    ]);

    const stats: SellerStats = { paid, processing, shipped7d };

    // 3. SETEX — cache 60s
    await client.setex(this.cacheKey(ownerId), 60, JSON.stringify(stats));
    return stats;
}

// Invalidate sau khi order transition
async invalidateSellerStats(ownerId: string): Promise<void> {
    await this.redis.getClient().del(this.cacheKey(ownerId));
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **No cache** | Đơn giản | DB load cao |
| **TTL only (đang dùng)** | Auto-invalidate | Stale đến 60s |
| **Write-through** | Fresh ngay | Phải update cache ở mọi mutation |
| **Pub/Sub invalidation** | Fresh + scalable | Phức tạp |

### Câu hỏi phỏng vấn
**Q20.1:** 60s TTL có hợp lý không? Dashboard thường xem real-time, stale 60s có gây UX issue?

**Q20.2:** Tại sao không dùng write-through (update cache mỗi khi có order transition)? Trade-off?

**Q20.3:** Nếu Redis fail, fallback là gì? Có nên throw error hay trả stale data?

---

## 21. Search Popular + Per-prefix Suggest Cache

### Context (WHY)
Autocomplete gọi theo từng keystroke (10-20 lần / từ). Nếu mỗi keystroke query DB → waste. Nếu mỗi keystroke query ES → vẫn waste vì cùng 1 bộ popular queries.

### Cấu trúc dữ liệu
- **String** (JSON array): `search:popular:v1:top20` → top 20 queries trong 7 ngày, TTL 1 giờ
- **String** (JSON array): `search:suggest:queries:{prefix}` → 5 queries match prefix, TTL 5 phút
- **String** (JSON): `search:suggest:result:{query}` → full suggest payload, TTL 5 phút

### Lệnh Redis
- `SET <key> <value> EX <ttl>` — atomic set + TTL
- `GET <key>` — đọc cache
- `KEYS <pattern>` — anti-pattern (xem #22 SCAN)

### Code thực tế
- `backend/src/modules/search/services/search-popular.service.ts:43-100`
- `backend/src/modules/search/services/search-suggest.service.ts:37-104`

### Implementation
```typescript
// SearchPopularService — refresh cron 02:00 ICT mỗi ngày
async refreshPopular(): Promise<void> {
    const rows = await this.prisma.$queryRaw<PopularQuery[]>`
        SELECT query, COUNT(*)::int AS "searchCount"
        FROM search.search_log
        WHERE created_at > NOW() - INTERVAL '7 days'
          AND result_count > 0
        GROUP BY query
        ORDER BY COUNT(*) DESC
        LIMIT 20
    `;
    await client.set('search:popular:v1:top20', JSON.stringify(rows), 'EX', 3600);
}

// SearchSuggestService — per-prefix cache
async suggest(q: string): Promise<SearchSuggestDtoResponse> {
    // Cache full suggest payload
    const cacheKey = `search:suggest:result:${q.toLowerCase()}`;
    return this.cache.getOrFetch(cacheKey, 300, async () => {
        const popularQueries = await this.popular.getCachedPopular();
        const lowerQ = q.toLowerCase();

        // Per-prefix cache — tránh filter 20 queries mỗi keystroke
        const prefixKey = `search:suggest:queries:${lowerQ}`;
        const cached = await client.get(prefixKey);
        if (cached) return JSON.parse(cached);

        const matches = popularQueries
            .filter((p) => p.query.toLowerCase().startsWith(lowerQ))
            .slice(0, 5)
            .map((p) => p.query);

        await client.set(prefixKey, JSON.stringify(matches), 'EX', 300);
        return matches;
    });
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **No cache** | Fresh | DB/ES load cao |
| **Single cache key (popular only)** | 1 RTT cho mỗi keystroke | Filter 20 queries mỗi lần |
| **Per-prefix + per-query (đang dùng)** | Tối ưu 2 lớp | Nhiều key, cần invalidation thông minh |

### Câu hỏi phỏng vấn
**Q21.1:** Tại sao cần 2 lớp cache (popular + per-prefix + per-query)? Mỗi lớp giải quyết vấn đề gì?

**Q21.2:** Cache key versioned `v1` — khi nào rotate sang `v2`? Cách rotate an toàn?

**Q21.3:** Per-prefix cache TTL 5 phút. Nếu popular queries thay đổi (có query mới nổi lên), user sẽ thấy data cũ. Có nên TTL ngắn hơn?

---

# NHÓM 5 — CLEANUP & MULTI-INSTANCE COORDINATION

> 5 kỹ thuật giải quyết bài toán multi-pod deployment, cron coordination, và cleanup.

---

## 22. SCAN-based Key Cleanup

### Context (WHY)
Cuối campaign, cần xóa tất cả keys thuộc campaign (stock, queue, user_limit, checkout). Nếu dùng `KEYS flash:*` → O(N) **blocking** → Redis đơ 100ms+ với 1M keys.

### Cấu trúc dữ liệu
- Cùng các key của Flash Sale (#1, #6, #8)

### Lệnh Redis
- `SCAN <cursor> MATCH <pattern> COUNT <N>` — cursor-based iteration, non-blocking
- `DEL <key1> <key2> ... <keyN>` — batch delete (cũng blocking nếu N quá lớn)

### Code thực tế
- `backend/src/modules/flash-sale/workers/flash-sale-reconcile.service.ts:268-292`

### Implementation
```typescript
// SCAN cursor iteration
const pattern = FlashSaleRedisKeys.cleanupPattern(campaignId);  // 'flash:*:{cid}*'
let cursor = '0';
const knownKeys: string[] = [...];

do {
    const [next, found] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = next;
    if (found.length > 0) knownKeys.push(...found);
} while (cursor !== '0');

// Batch DEL 100 keys/lần
const unique = Array.from(new Set(knownKeys));
for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    if (chunk.length > 0) await redis.del(...chunk);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **KEYS <pattern>** | Đơn giản, trả full list | **BLOCKING** O(N), đơ Redis |
| **SCAN + DEL batch (đang dùng)** | Non-blocking, safe cho production | Code phức tạp hơn, cần dedup |

### Câu hỏi phỏng vấn
**Q22.1:** Phân tích sự khác nhau giữa KEYS và SCAN. Khi nào được dùng KEYS trong production?

**Q22.2:** `COUNT 200` là hint hay guarantee? Redis có thể trả ít hơn hoặc nhiều hơn không?

**Q22.3:** Tại sao batch DEL 100 keys/lần? Nếu DEL 1 lần 1000 keys có sao không?

**Q22.4:** Trong khi SCAN đang chạy, có thể có key mới được tạo match pattern. Làm sao đảm bảo cleanup hết?

---

## 23. SCAN-based Metrics (Observability)

### Context (WHY)
Cần Prometheus gauge cho: queue depth, stock remaining, active campaigns. Cron mỗi 30s scan tất cả active campaigns → emit metric.

### Cấu trúc dữ liệu
- Cùng các key của Flash Sale

### Lệnh Redis
- `SCAN <cursor> MATCH flash:campaign:* COUNT 100` — tìm active campaigns
- `GET <key>` — đọc stock
- `ZCARD <key>` — đếm queue
- `JSON.parse` cho campaign meta

### Code thực tế
- `backend/src/modules/flash-sale/flash-sale-metrics.scheduler.ts:32-67`

### Implementation
```typescript
@Cron(CronExpression.EVERY_30_SECONDS)
async emit(): Promise<void> {
    const client = this.redis.getClient();

    // SCAN tất cả campaign keys
    const campaignKeys: string[] = [];
    let cursor = '0';
    do {
        const [nextCursor, batch] = await client.scan(cursor, 'MATCH', 'flash:campaign:*', 'COUNT', 100);
        cursor = nextCursor;
        campaignKeys.push(...batch);
    } while (cursor !== '0');

    for (const key of campaignKeys) {
        const raw = await client.get(key);
        const meta = JSON.parse(raw);
        if (meta.status !== ACTIVE) continue;

        // Emit Prometheus gauges
        const queueLen = await client.zcard(FlashSaleRedisKeys.queue(meta.id));
        this.metrics.queueDepth.set({ campaign_id: meta.id }, queueLen);

        for (const item of meta.items) {
            const stockRaw = await client.get(FlashSaleRedisKeys.stock(meta.id, item.skuId));
            this.metrics.stockRemaining.set(
                { campaign_id: meta.id, sku_id: item.skuId },
                Number(stockRaw),
            );
        }
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Pull metrics từ Redis qua Prometheus exporter** | Prometheus-native | Cần expose port riêng |
| **Cron scan + push (đang dùng)** | Đơn giản, fit với existing metrics | Stale đến 30s, tốn bandwidth |
| **Counter tăng mỗi event** | Real-time | Cần emit ở mọi nơi có event |

### Câu hỏi phỏng vấn
**Q23.1:** Tại sao SCAN mỗi 30s mà không phải 5s? Trade-off giữa freshness vs overhead?

**Q23.2:** Nếu có 1000 active campaigns, mỗi lần scan mất bao lâu? Có cần optimize không?

**Q23.3:** Stale metrics (30s) có thể che giấu vấn đề nghiêm trọng không? Khi nào cần real-time?

---

## 24. Cron Distributed Lock (SETNX)

### Context (WHY)
Multi-pod deployment, mỗi pod chạy cron jobs. Nếu 3 pod cùng chạy payment-expiry cron → 3 lần query DB, 3 lần update, có thể duplicate work.

### Cấu trúc dữ liệu
- **String**: `cron:payment-expire` → value (UUID instance ID), TTL 600s
- **String**: `cron:order-auto-complete` → `'1'`, TTL 300s
- **String**: `cron:file-garbage-collector` → `'1'`, TTL 600s

### Lệnh Redis
- `SET <key> <value> EX <ttl> NX` — atomic acquire-or-fail
- `DEL <key>` — release lock
- `EVAL <lua_compare_del>` — atomic compare-and-delete (chỉ 1 trong 3 dùng)

### Code thực tế
- `backend/src/modules/payment/payment-expiry.service.ts:44-65` (dùng Lua compare-and-delete)
- `backend/src/modules/order/order-auto-complete.service.ts:27-66` (dùng DEL đơn giản)
- `backend/src/core/storage/file-garbage-collector.service.ts:39-104` (dùng DEL đơn giản)

### Implementation
```typescript
// Pattern A — với Lua compare-and-delete (payment-expiry)
private async acquireLock(): Promise<boolean> {
    const result = await this.redis.getClient()
        .set('cron:payment-expire', this.instanceId, 'EX', 600, 'NX');
    return result === 'OK';
}

private async releaseLock(): Promise<void> {
    const luaScript = `
        if redis.call("GET", KEYS[1]) == ARGV[1] then
            return redis.call("DEL", KEYS[1])
        else
            return 0
        end
    `;
    await this.redis.getClient().eval(luaScript, 1, this.LOCK_KEY, this.instanceId);
}

// Pattern B — DEL đơn giản (order-auto-complete, file-garbage-collector)
@Cron(CronExpression.EVERY_HOUR)
async processBatch(): Promise<void> {
    const acquired = await this.redis.getClient()
        .set('cron:order-auto-complete', '1', 'EX', 300, 'NX');
    if (!acquired) {
        this.logger.debug('Lock occupied, skip tick');
        return;
    }
    try {
        // ... process ...
    } finally {
        await this.redis.getClient().del('cron:order-auto-complete');
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **In-process cron guard** | Latency 0 | Không scale multi-pod |
| **SETNX + DEL (Pattern B)** | Đơn giản | Có race window nếu instance chạy quá TTL |
| **SETNX + Lua compare-and-delete (Pattern A)** | Chống race | Tốn 1 RTT cho EVAL |
| **Redlock** | Multi-master Redis | Phức tạp, controversial (theo Kleppmann) |
| **Postgres advisory lock** | Persistent | Tốn DB connection |

### Câu hỏi phỏng vấn
**Q24.1:** Phân tích race condition khi instance A acquire lock, chạy quá lâu (>TTL), B acquire lock mới, A finish và DEL → xóa nhầm lock của B. Mitigation?

**Q24.2:** Tại sao 3 services cùng dùng pattern cron lock nhưng 2 dùng DEL đơn giản, 1 dùng Lua? Có inconsistency không?

**Q24.3:** Redlock (Redis distributed lock algorithm) có phải silver bullet không? Tại sao Martin Kleppmann controversial về Redlock?

**Q24.4:** Tại sao không dùng `crontab` trên OS thay vì cron trong app? So sánh?

---

## 25. Connection Isolation (Dedicated Pub/Sub Client)

### Context (WHY)
Redis SUBSCRIBE / BLPOP / BRPOP là **blocking commands** — connection vào "subscribe mode" không thể nhận lệnh thường (GET, SET, INCR).

Nếu share connection giữa app code và Pub/Sub subscriber → app code sẽ **stuck** khi subscriber đang nhận message.

### Cấu trúc dữ liệu
- **Connection 1**: App chính (ioredis singleton) — cho mọi GET, SET, INCR, EVALSHA
- **Connection 2**: Feature flags subscriber — chỉ dùng SUBSCRIBE
- **Connection 3 + 4**: Socket.IO Redis adapter (pub + sub riêng)

### Lệnh Redis
- `SUBSCRIBE <channel>` — vào subscribe mode (blocking)
- `PSUBSCRIBE <pattern>` — pattern subscribe
- `PUBLISH <channel> <message>` — publish (vẫn dùng connection thường OK)
- `pubClient.duplicate()` — tạo connection mới cùng config

### Code thực tế
- `backend/src/core/feature-flags/feature-flags.pubsub.ts:24-48` (subscriber riêng)
- `backend/src/core/realtime/redis-io-adapter.ts:49-66` (Socket.IO pub + sub)

### Implementation
```typescript
// Feature flags — Dedicated subscriber connection
async onModuleInit() {
    this.subscriber = new Redis({  // Connection MỚI, không dùng RedisService
        host: this.configService.getOrThrow('redis.host', { infer: true }),
        port: this.configService.getOrThrow('redis.port', { infer: true }),
    });

    await this.subscriber.subscribe('feature-flags:invalidate');
    this.subscriber.on('message', (ch, raw) => {...});
}

// Socket.IO — 2 connections riêng (pub + sub)
async connectToRedis(): Promise<void> {
    const pubClient = createClient({ url });
    const subClient = pubClient.duplicate();  // connection mới

    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Share connection** | Tiết kiệm connection | Subscriber blocks toàn bộ app |
| **Dedicated subscriber (đang dùng)** | App không bị block | Tốn thêm connection |
| **`redis-cli MONITOR`** | Debug | KHÔNG dùng trong production (blocking) |

### Câu hỏi phỏng vấn
**Q25.1:** Tại sao SUBSCRIBE là blocking? Redis client thường xử lý mode này như thế nào?

**Q25.2:** Connection pool thường có 10-20 connections. Nếu mỗi Pub/Sub consumer chiếm 1 connection riêng, làm sao scale khi cần 50 channels?

**Q25.3:** PSUBSCRIBE `flash:*` (pattern subscribe) — rủi ro gì? Có nên dùng trong production?

---

## 26. Health Check PING (Readiness vs Liveness)

### Context (WHY)
Kubernetes cần biết khi nào pod **ready** (nhận traffic) vs **alive** (cần restart). Redis là dependency quan trọng, nhưng Redis chết không có nghĩa là pod cần restart — chỉ cần tạm ngưng nhận traffic.

### Cấu trúc dữ liệu
- Không có data cụ thể — chỉ PING

### Lệnh Redis
- `PING` — trả `PONG` nếu OK
- Liveness: KHÔNG check Redis (chỉ check heap memory)
- Readiness: CÓ check Redis

### Code thực tế
- `backend/src/health/health.controller.ts:33-74`

### Implementation
```typescript
@Get('live')  // Liveness — pod còn sống không
@Public()
@HealthCheck()
live(): Promise<HealthCheckResult> {
    return this.health.check([
        (): Promise<HealthIndicatorResult> =>
            this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
        // KHÔNG check Redis ở đây — Redis fail không cần restart pod
    ]);
}

@Get('ready')  // Readiness — pod có sẵn sàng nhận traffic không
@Public()
@HealthCheck()
async ready(): Promise<HealthCheckResult> {
    if (!this.readiness.isReady()) {
        throw new ServiceUnavailableException({...shutting down...});
    }
    return this.health.check([
        async () => {
            await this.prisma.$queryRaw`SELECT 1`;
            return { database: { status: 'up' } };
        },
        async () => {
            await this.redis.getClient().ping();  // ← Check Redis ở readiness
            return { redis: { status: 'up' } };
        },
        ...// RabbitMQ + ES
    ]);
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **1 endpoint /health check tất cả** | Đơn giản | K8s restart pod khi Redis fail (không cần thiết) |
| **Liveness vs Readiness (đang dùng)** | Restart khi cần, drain khi cần | Cần hiểu rõ K8s lifecycle |

### Câu hỏi phỏng vấn
**Q26.1:** Phân biệt liveness vs readiness probe trong Kubernetes. Hậu quả gì nếu nhầm lẫn?

**Q26.2:** Nếu Redis fail, pod không ready → K8s remove khỏi LB. Khi nào Redis recover, pod ready trở lại?

**Q26.3:** `readiness.markNotReady()` được gọi khi nào? Trong shutdown flow nào?

---

# NHÓM 6 — EDGE PATTERNS & TRADE-OFFS

> 4 kỹ thuật ít được nhắc đến nhưng giải quyết các edge case quan trọng trong production.

---

## 27. Step-up Authentication (lastAuthAt Window)

### Context (WHY)
Attacker lấy được access token (qua XSS, network capture) có thể gọi API thường. Nhưng **sensitive operations** (đổi password, refund, change bank account) cần xác thực lại trong vòng 15 phút → bắt buộc attacker phải có cả password.

### Cấu trúc dữ liệu
- **String** (JSON): `session:{sid}` → metadata có field `lastAuthAt` (timestamp lần login/refresh gần nhất có password)

### Lệnh Redis
- `GET <session_key>` — đọc session (đã có ở #11)
- `JSON.parse` để lấy `lastAuthAt`
- Date arithmetic ở app side: `Date.now() - lastAuthAt > 15 * 60 * 1000`

### Code thực tế
- `backend/src/common/guards/require-recent-auth.guard.ts:16-37`
- Update `lastAuthAt`: `backend/src/modules/auth/auth.service.ts:220`

### Implementation
```typescript
@Injectable()
export class RequireRecentAuthGuard implements CanActivate {
    private readonly RECENT_AUTH_WINDOW_MS = 15 * 60 * 1000;

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const sid = request.user?.sid;
        const sessionRaw = await this.redisServ.getClient().get(`session:${sid}`);
        if (!sessionRaw) throw new UnauthorizedException('Phiên đã bị thu hồi');

        const session = JSON.parse(sessionRaw);
        const lastAuthAt = session.lastAuthAt ?? session.createdAt;

        if (Date.now() - lastAuthAt > this.RECENT_AUTH_WINDOW_MS) {
            throw new UnauthorizedException('Vui lòng đăng nhập lại để thực hiện thao tác nhạy cảm');
        }
        return true;
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Always re-auth sensitive ops** | Bảo mật cao nhất | UX kém — phải nhập password mỗi lần |
| **No step-up** | UX tốt | Risk cao nếu token leak |
| **15-min window (đang dùng)** | Cân bằng UX + Security | 15 phút là đủ dài cho attack nếu chậm phát hiện |

### Câu hỏi phỏng vấn
**Q27.1:** 15 phút có hợp lý không? Stripe dùng 5 phút, Google dùng 1 giờ. Có guideline chung nào không?

**Q27.2:** `lastAuthAt` được update khi nào? Refresh token rotation có tính là "fresh auth" không?

**Q27.3:** Step-up auth có thể bị bypass nếu attacker dùng chính refresh token để rotate liên tục không?

---

## 28. User Anonymization (GDPR Cleanup)

### Context (WHY)
GDPR / Right to be Forgotten: User yêu cầu xóa tài khoản → phải xóa PII (email, name, phone) NHƯNG giữ FK (orders, reviews) cho business analytics. Đồng thời kill tất cả sessions đang active.

### Cấu trúc dữ liệu
- **String** (JSON): session keys + refresh token keys
- **Sorted Set (ZSET)**: `user_sessions:{userId}` để lấy tất cả sids
- **String** (blocklist): `blocklist:sid:{sid}` để chặn access token còn lưu hành

### Lệnh Redis
- `ZRANGE <key> 0 -1` — lấy tất cả members
- `DEL <key>` — xóa session + refresh token
- `SETEX <key> <ttl> <value>` — blocklist với value `'anonymized'`

### Code thực tế
- `backend/src/modules/auth/services/user-anonymization.service.ts:62-74`

### Implementation
```typescript
async anonymize(userId: string, reason: string): Promise<void> {
    // 1. Scrub PII in DB (KHÔNG xóa hard — preserve FK)
    await this.prisma.user.update({
        where: { id: userId },
        data: {
            email: `deleted-${emailHash}@anonymized.local`,
            name: 'Deleted User',
            phone: null,
            password: '__anonymized__',  // unbookable
            deleted: 1,
            status: 0,
        },
    });

    // 2. Best-effort invalidate all active sessions
    try {
        const client = this.redis.getClient();
        const sessionSetKey = `user_sessions:${userId}`;

        // Lấy tất cả sids
        const sids = await client.zrange(sessionSetKey, 0, -1);
        for (const sid of sids) {
            await client.del(`session:${sid}`, `refresh_token:${sid}`);
            await client.setex(`blocklist:sid:${sid}`, 15 * 60, 'anonymized');
        }
        await client.del(sessionSetKey);
    } catch (err) {
        this.logger.warn(`Failed to invalidate sessions: ${String(err)}`);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Hard delete user** | Clean | Cascade FK break → orders/reviews mất reference |
| **Soft delete + scrub PII (đang dùng)** | Preserve FK integrity | Phải handle "ghost user" ở UI |
| **Pseudonymization (hash email)** | Vẫn track được | Có thể re-identify với data khác |

### Câu hỏi phỏng vấn
**Q28.1:** Tại sao không hard delete? Phân tích cascade FK cụ thể.

**Q28.2:** Best-effort session cleanup — nếu Redis fail, user có thể dùng token cũ trong 15 phút tiếp theo. Mitigation?

**Q28.3:** `password: '__anonymized__'` — nếu attacker hash cái này, có thể login với password rỗng? Tại sao bcrypt round cao (12) bảo vệ?

---

## 29. `__noCache` Marker Pattern

### Context (WHY)
Một số query trả về data **không nên cache** (vd: degraded response từ Circuit Breaker, real-time data, user-specific). Caller muốn opt-out caching mà không phải skip wrapper.

### Cấu trúc dữ liệu
- Wrapper xử lý chung
- Caller trả object có field `__noCache: true` → wrapper strip marker + skip cache

### Lệnh Redis
- Không có lệnh đặc biệt — pattern ở application layer

### Code thực tế
- `backend/src/modules/search/services/search-cache.service.ts:91-97`

### Implementation
```typescript
async getOrFetch<T>(key: string, ttlSeconds: number, fetcher: () => Promise<T>): Promise<T> {
    // ... cache check ...

    try {
        const value = await fetcher();

        // Caller opt-out caching bằng marker
        const record = value as unknown as { __noCache?: boolean };
        if (record && typeof record === 'object' && record.__noCache) {
            const rest = { ...record };
            delete rest.__noCache;  // strip marker
            return rest as T;
        }

        // Normal: cache
        await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
        return value;
    } finally {
        // ... lock release ...
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Wrapper riêng cho mỗi case** | Explicit | Code duplication |
| **Marker pattern (đang dùng)** | 1 wrapper xử lý mọi case | Magic behavior, phải document |

### Câu hỏi phỏng vấn
**Q29.1:** Marker `__noCache` có thể bị caller quên không set. Pattern nào enforce tốt hơn?

**Q29.2:** Nếu caller set `__noCache: true` cho data quan trọng cần cache (bug), làm sao detect?

---

## 30. Cache Key Versioning

### Context (WHY)
Khi schema cache value thay đổi (vd: thêm field mới, đổi format), cache cũ sẽ deserialize sai. Versioning cho phép rotate sạch sẽ bằng cách bump key prefix.

### Cấu trúc dữ liệu
- **String** (versioned key): `search:popular:v1:top20`, `search:popular:v2:top20`
- TTL expiry tự nhiên xóa key cũ

### Lệnh Redis
- Không có lệnh đặc biệt — convention ở application layer
- `SET` với key mới
- Old key tự expire qua TTL

### Code thực tế
- `backend/src/modules/search/services/search-popular.service.ts:33`

### Implementation
```typescript
@Injectable()
export class SearchPopularService {
    // v1 — current version
    // v2 — khi schema thay đổi, bump lên v2
    private readonly CACHE_KEY = 'search:popular:v1:top20';
    private readonly CACHE_TTL_SECONDS = 3600;

    @Cron('0 2 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
    async refreshPopular(): Promise<void> {
        const rows = await this.prisma.$queryRaw<PopularQuery[]>`...`;
        await client.set(this.CACHE_KEY, JSON.stringify(rows), 'EX', this.CACHE_TTL_SECONDS);
    }
}
```

### Trade-offs
| Pattern | Pros | Cons |
|---|---|---|
| **Hard flush khi schema đổi** | Đảm bảo consistency | Cache miss storm → tải DB |
| **TTL tự expire** | Không cần action | Phải đợi TTL hết |
| **Versioning (đang dùng)** | Bump prefix, đọc key mới | Cần manual update constant |

### Câu hỏi phỏng vấn
**Q30.1:** Quy trình rotate cache từ `v1` sang `v2` an toàn? Có cần dual-read không?

**Q30.2:** Khi nào NÊN versioning vs KHÔNG NÊN? Ví dụ cụ thể?

**Q30.3:** Tại sao không dùng Redis Hash + version field thay vì key prefix? So sánh?

---

# TỔNG KẾT

## Bảng tổng hợp 30 kỹ thuật

| # | Kỹ thuật | Cấu trúc | Lệnh chính | File | Trade-off chính |
|---|---|---|---|---|---|
| 1 | EVALSHA + NOSCRIPT | String | EVALSHA, SCRIPT LOAD | flash_purchase.lua | Atomicity vs Network |
| 2 | Compensation Rollback | String | EVALSHA, INCRBY | flash_compensate.lua | All-or-nothing vs simple code |
| 3 | Fenced Lock | String | SETNX, Lua release | search-cache.service.ts | Stampede prevention vs complexity |
| 4 | Pre-warm Pipeline | String | Pipeline SET+EXPIRE | flash-sale.processor.ts | Latency vs atomicity |
| 5 | MGET Snapshot | String | MGET | flash-sale-reconcile.service.ts | Consistency vs complexity |
| 6 | ZADD NX Queue | ZSET | ZADD NX, ZRANK | flash-sale-queue.service.ts | Anti-bot tự nhiên |
| 7 | ZPOPMIN Batch | ZSET | ZPOPMIN | flash-sale-queue.service.ts | Atomic batch pop |
| 8 | SETEX Token | String | SETEX | flash-sale-queue.service.ts | Self-expiring access |
| 9 | ZCARD + ZRANGE | ZSET | ZCARD, ZRANK | flash-sale-queue.service.ts | Polling fallback |
| 10 | Brute-force | String | INCR, EXPIRE | auth.service.ts | 2-layer (email + IP) |
| 11 | Session Allowlist | String | GET, DEL | jwt-auth.guard.ts | Tức thì kill vs overhead |
| 12 | Session ZSET | ZSET | ZADD, ZCARD, ZRANGE | auth.service.ts | FIFO multi-device |
| 13 | RTR GETDEL | String | GETDEL | auth.service.ts | Atomic rotation |
| 14 | Blocklist | String | SET ... EX | auth.service.ts | TTL = JWT exp |
| 15 | Hash Storage | String | SET (hash value) | auth.service.ts | Defense in depth |
| 16 | Permissions Cache | Set | SISMEMBER, SADD | authz.service.ts | O(1) check |
| 17 | Feature Flags 2-tier | Map+Hash+Pub/Sub | HGET, PUBLISH | feature-flags.* | L1+L2 sync |
| 18 | Sliding Window | ZSET | Pipeline ZREMRANGEBYSCORE+ZCARD+ZADD | rate-limit.guard.ts | Chính xác vs memory |
| 19 | Token Bucket | Hash | HMSET (Lua) | token-bucket.lua | Smooth + burst |
| 20 | Order Stats | String | SETEX | order-stats.service.ts | TTL vs freshness |
| 21 | Search Cache | String | SET, GET | search-*.service.ts | 2-layer (popular+per-prefix) |
| 22 | SCAN Cleanup | (nhiều) | SCAN, DEL | flash-sale-reconcile.service.ts | Non-blocking vs KEYS |
| 23 | SCAN Metrics | (nhiều) | SCAN, GET, ZCARD | flash-sale-metrics.scheduler.ts | Observability |
| 24 | Cron Lock | String | SETNX, DEL | 3 services | Distributed coordination |
| 25 | Connection Isolation | (subscriber) | SUBSCRIBE riêng | feature-flags.pubsub.ts | Không block app |
| 26 | Health PING | (none) | PING | health.controller.ts | Liveness vs Readiness |
| 27 | Step-up Auth | String | GET session (lastAuthAt) | require-recent-auth.guard.ts | UX vs Security |
| 28 | Anonymization | String+ZSET | ZRANGE, DEL, SETEX | user-anonymization.service.ts | GDPR compliance |
| 29 | `__noCache` Marker | (none) | (application layer) | search-cache.service.ts | Caller opt-out |
| 30 | Cache Versioning | String | (convention) | search-popular.service.ts | Rotate sạch |

## Câu hỏi phỏng vấn TOP 20 (theo nhóm)

### Atomicity & Distributed Systems
1. So sánh EVALSHA + Lua vs Redlock vs 2PC. Khi nào nên dùng cái nào? (→ #1, #2)
2. Race condition giữa GET + DEL vs GETDEL? Tại sao Redis 6.2 cần GETDEL? (→ #13)
3. Cache stampede: 3 cách phòng chống (Fenced Lock / Single-flight / Probabilistic Refresh). Trade-off? (→ #3)
4. Pipeline vs MULTI/EXEC vs Lua. Khác nhau thế nào về atomicity? (→ #4, #18)

### Performance & Scalability
5. 100k RPS read-heavy. Tại sao multi-tier cache (L1+L2+Pub/Sub) tốt hơn chỉ Redis? (→ #17)
6. Sliding window log vs Sliding window counter vs Token bucket. Memory vs Accuracy trade-off? (→ #18, #19)
7. 1M keys trong Redis. KEYS vs SCAN. Memory và latency ảnh hưởng thế nào? (→ #22)
8. ZSET làm queue. Tại sao không dùng List? Tại sao ZADD NX quan trọng? (→ #6, #7)

### Security
9. Brute-force prevention 2 lớp (email + IP). Tại sao cần cả 2? (→ #10)
10. Session management: Blocklist vs Allowlist vs Dual-check. Khi nào dùng cái nào? (→ #11, #14)
11. Refresh Token Rotation. Tại sao GETDEL thay vì GET+DEL? Replay attack xử lý thế nào? (→ #13)
12. Timing attack là gì? Tại sao bcrypt.compare với DUMMY_HASH quan trọng? (→ #10)
13. Defense in depth: Hash refresh token + timingSafeEqual. Tại sao cần cả 2? (→ #15)
14. Step-up authentication cho sensitive operations. Trade-off UX vs Security? (→ #27)

### Multi-instance & Production
15. K8s readiness vs liveness. Tại sao Redis chỉ check ở readiness? (→ #26)
16. Cron job multi-pod. 3 cách coordinate (SETNX / Postgres advisory / Leader election). Trade-off? (→ #24)
17. Connection isolation cho Pub/Sub. Tại sao SUBSCRIBE là blocking? (→ #25)
18. Pub/Sub invalidation có thể drop message. Làm sao đảm bảo multi-pod sync? (→ #17)
19. Lua script recovery khi Redis restart. NOSCRIPT error handling? (→ #1)
20. Cleanup 1M keys cuối campaign. Pipeline DEL vs SCAN+DEL batch? (→ #22)

## Checklist tự đánh giá

- [ ] Giải thích được tại sao EVALSHA + Lua atomic cho oversell prevention
- [ ] Phân biệt được Pipeline, MULTI/EXEC, EVAL về atomicity
- [ ] Vẽ được diagram Cache Stampede + Fenced Lock
- [ ] Tính được memory của ZSET sliding window cho 1M users
- [ ] Giải thích RTR + Replay attack detection
- [ ] So sánh Allowlist vs Blocklist vs Dual-check
- [ ] Thiết kế được Cron distributed lock chống race
- [ ] Hiểu tại sao Pub/Sub cần dedicated connection
- [ ] Biết cách rotate cache key version safely
- [ ] Giải thích GDPR anonymization + preserve FK

## Tài liệu tham khảo nên đọc thêm

1. **Redis in Action** (Josiah Carlson) — Chapter 8: Scaling Redis
2. **Redis Design Patterns** (https://redis.io/learn/howtos/solutions/microservices) — Official patterns
3. **"How to do distributed locking"** (Martin Kleppmann) — Controversial về Redlock
4. **Stripe API best practices** — Idempotency, rate limiting
5. **OAuth 2.0 RFC 6749 + RFC 6750** — Token rotation
6. **GDPR Art. 17** — Right to erasure
7. **Kubernetes probes** — Liveness vs Readiness
8. **Feature flag best practices** (Martin Fowler) — Toggle types

---

> **Ghi chú cuối:** File này reference code thực tế tại `backend/src/`. Khi đi phỏng vấn, **đừng học thuộc** — hãy hiểu WHY mỗi kỹ thuật tồn tại. Interviewer thường đào sâu vào trade-off và edge case, không phải definition.
