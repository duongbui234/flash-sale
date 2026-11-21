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

<details>
<summary><b>Q1.1: Tại sao dùng EVALSHA thay vì EVAL? Trong production, làm thế nào xử lý khi Redis bị restart xóa script cache?</b></summary>

### WHY — EVALSHA tồn tại

**Bản chất vấn đề:** Mỗi lần gọi `EVAL`, client phải gửi **toàn bộ text** Lua script qua network. Script `flash_purchase.lua` của mình ~500 bytes, nhân với 100k RPS = **50MB/s bandwidth chỉ cho script text**, chưa tính keys + args. Đây là waste thuần túy vì script **không đổi** giữa các lần gọi.

**Cách EVALSHA giải quyết:**
```text
Lần đầu:  SCRIPT LOAD <lua_text>  → Redis trả SHA1 (40 hex chars)
Lần sau:  EVALSHA <sha1> 3 key1 key2 key3 arg1 arg2
          → Chỉ gửi 40 bytes thay vì ~500 bytes
```

**So sánh bandwidth:**
| | EVAL | EVALSHA |
|---|---|---|
| Payload mỗi request | ~500 bytes (script) + keys + args | 40 bytes (SHA) + keys + args |
| 100k RPS | ~50 MB/s wasted | ~4 MB/s |
| Network amplification | ~12x | 1x |

Redis parse script text mỗi lần EVAL, tuy nhiên cả EVAL và EVALSHA đều chạy từ compiled bytecode cache nội bộ (Redis sẽ cache compiled bytecode dựa trên SHA). Điểm khác biệt chính là **bandwidth**, không phải execution speed.

### Xử lý Redis restart (NOSCRIPT Recovery)

**Vấn đề:** Redis chỉ giữ script cache **in-memory**. Khi Redis restart (planned hoặc crash), toàn bộ script cache bị xóa. Lần gọi `EVALSHA` tiếp theo sẽ nhận error:
`NOSCRIPT No matching script. Please use EVAL.`

**Pattern trong project:** (xem `flash-sale-lua-loader.ts`)
Áp dụng chiến lược **Lazy recovery**:
1. Catch `NOSCRIPT` error.
2. Thực hiện `SCRIPT LOAD` lại script text để lấy SHA mới (giống SHA cũ vì cùng script text).
3. Retry lệnh `EVALSHA` vừa thất bại.

**Regret tiềm tàng:** Nếu Redis restart **đúng giữa flash sale peak**, request đầu tiên sau restart sẽ bị thêm ~1ms latency. Với 100k RPS, chỉ **1 request** chịu penalty này, các request sau đó EVALSHA bình thường. Acceptable.
</details>

<details>
<summary><b>Q1.2: <code>redis.call('TIME')</code> trong Redis Cluster — vấn đề gì?</b></summary>

### WHY đây là vấn đề
Redis Lua script có 1 ràng buộc thiết kế quan trọng: **scripts phải deterministic** — cùng input phải cho cùng output. Lý do: Redis replication.

```text
Master: chạy Lua → kết quả X
        → replicate script đến Replica
Replica: chạy Lua → phải ra cùng kết quả X
```

**`redis.call('TIME')` là non-deterministic command** vì:
- Master chạy lúc `T1`, trả `[1700000001, 234567]`
- Replica chạy lúc `T2` (chậm vài ms do replication lag), trả `[1700000001, 235890]`
- → **Kết quả khác nhau** giữa master và replica → **data divergence**

### Redis xử lý thế nào?

**Trước Redis 7.0:**
- Redis **cấm hoàn toàn** gọi non-deterministic commands (`TIME`, `RANDOMKEY`, `SRANDMEMBER`) **sau bất kỳ write command nào** trong Lua script
- Nếu gọi sẽ nhận error: `Write commands not allowed after non deterministic commands`
- Thứ tự quan trọng: `TIME` → `SET` = **error**. `SET` → `TIME` cũng **error** (từ Redis 3.2+)
- Thực tế: **bất kỳ lúc nào** gọi `TIME` trong script có writes đều bị chặn

**Từ Redis 7.0+ (Script Effects Replication):**
- Redis thay đổi cách replicate: thay vì gửi **script text** đến replica, Redis gửi **effects** (các lệnh write thực tế đã chạy)
- `TIME` **được phép** gọi vì replica không cần re-execute script
- Tuy nhiên, vẫn cần cẩn thận vì behavior phụ thuộc vào cấu hình `redis.replicate_commands()`

### Trong Redis Cluster cụ thể

Thêm một layer vấn đề nữa: **cross-slot restriction**. Trong Cluster mode:
- Mỗi Lua script chỉ được truy cập keys thuộc **cùng 1 hash slot**
- `TIME` không access key nào → bản thân nó không vi phạm cross-slot
- Nhưng nếu bạn dùng `TIME` để generate key name rồi truy cập → có thể trúng slot khác → **CROSSSLOT error**

### Decision cho flash sale project

Script `flash_purchase.lua` **không dùng `TIME`**. Thay vào đó, timestamp được truyền từ **application layer** qua `ARGV`:

```lua
-- ĐÚNG: timestamp từ app, deterministic trong Lua
local timestamp = tonumber(ARGV[3])

-- SAI: non-deterministic, sẽ gây vấn đề replication
-- local time = redis.call('TIME')
```

**Tại sao truyền từ app tốt hơn:**
1. **Deterministic** — script luôn cho cùng kết quả với cùng input
2. **Testable** — unit test có thể inject timestamp giả
3. **Consistent** — tất cả logic dùng cùng 1 timestamp (app server clock)
4. **Cluster-safe** — không vi phạm bất kỳ restriction nào

**Regret:** App server clocks có thể lệch nhau (clock skew). Nhưng trong project, timestamp chỉ dùng cho ZSET score (thứ tự queue), vài millisecond sai lệch không ảnh hưởng correctness.
</details>

<details>
<summary><b>Q1.3: So sánh EVALSHA + Lua vs Redlock (distributed lock) cho bài toán oversell. Khi nào nên dùng cái nào?</b></summary>

### Bản chất khác nhau hoàn toàn

| Aspect | EVALSHA + Lua | Redlock (Distributed Lock) |
|---|---|---|
| **Mô hình** | **Atomic script** — logic chạy bên trong Redis, single-threaded, không ai chen được | **Mutual exclusion** — acquire lock → chạy logic ở app → release lock |
| **Nơi logic chạy** | **Trong Redis** (Lua VM) | **Trong Application** (Node.js) |
| **Atomicity** | **Guaranteed** bởi Redis single-thread | **Best-effort** — clock drift, GC pause, network partition đều có thể phá vỡ |
| **Latency** | **1 RTT** (gửi script + nhận kết quả) | **3-5 RTT** (acquire N/2+1 nodes → logic → release) |
| **Throughput** | **100k+ ops/s** (bottleneck = Redis CPU) | **~1k-5k ops/s** (bottleneck = lock acquire/release overhead) |
| **Complexity** | Phải viết Lua, debug khó | Native language, debug dễ |

### Phân tích cho bài toán Oversell

**Scenario:** 100k users cùng mua 1 SKU có 100 sản phẩm.

**Với Lua (đang dùng):**
```text
User request → EVALSHA flash_purchase.lua
             → Lua: GET meta → check status
             → Lua: GET user_limit → check limit
             → Lua: DECRBY stock → if < 0 → INCRBY rollback
             → return result code
Tổng: 1 RTT, ~0.1ms
```

Tất cả logic chạy **bên trong Redis**, single-threaded → **không thể có race condition**. 100k requests xếp hàng, mỗi request ~0.1ms → xử lý hết trong ~10 giây.

**Với Redlock:**
```text
User request → Acquire lock (SET NX trên 3/5 Redis nodes)
             → ~3 RTT = ~3ms
             → App: GET stock từ Redis → check
             → App: DECRBY stock
             → Release lock (DEL trên 3/5 nodes)
             → ~2 RTT = ~2ms
Tổng: ~5 RTT, ~5ms per request
```

100k requests, mỗi request hold lock ~5ms → **serialized throughput ~200 req/s** → xử lý hết trong ~500 giây = **8 phút**. Hoàn toàn không chấp nhận được cho flash sale.

### Khi nào dùng Redlock?

Redlock phù hợp khi logic **không thể đưa vào Lua**:

| Scenario | Dùng Lua | Dùng Redlock |
|---|---|---|
| **Check + decrement stock** (chỉ Redis) | ✅ Perfect fit | ❌ Overkill |
| **Logic cần gọi HTTP/gRPC** (VD: verify payment) | ❌ Lua không gọi được external | ✅ Lock → call API → release |
| **Logic cần DB transaction** (VD: create order + update inventory) | ❌ Lua không access DB | ✅ Lock → DB tx → release |
| **Cron job distributed** (chỉ 1 pod chạy) | ❌ Không phải real-time | ✅ SETNX simple lock đủ |
| **Long-running workflow** (checkout 5 phút) | ❌ Lua block Redis thread | ✅ Lock với long TTL |

### Decision trong project

Project dùng **hybrid approach**:

1. **Lua cho hot path** (stock decrement) — `flash_purchase.lua`: 100k+ RPS, zero race condition
2. **SETNX simple lock cho cron** — Kỹ thuật #24: chỉ 1 pod chạy reconciliation job
3. **Không dùng Redlock** — vì không có scenario cần multi-node lock consensus

### Trade-off & Regret

**Lua limitations cần nhận thức:**
- **Không thể gọi external service** từ Lua (không HTTP, không gRPC)
- **Block Redis thread** trong khi chạy — script phải nhanh (< 5ms)
- **Debug khó** — không có breakpoint, chỉ có `redis.log()` và return codes
- **Memory limit** — Lua trong Redis không cho allocate nhiều memory

**Redlock limitations (Martin Kleppmann's critique):**
- **GC pause problem:** Process A acquire lock → GC pause 10s → lock TTL expire → Process B acquire → A resume → **cả 2 nghĩ mình hold lock**
- **Clock drift:** Node 1 clock fast → lock expire sớm hơn expected
- **Giải pháp:** Fencing token (sequence number) — nhưng nếu đã có fencing token thì **không cần Redlock** nữa!

> **Kết luận:** Cho bài toán oversell cụ thể (check + decrement atomic), Lua là **superior choice** vì atomicity guaranteed by design, không phải best-effort. Redlock chỉ cần khi logic **bắt buộc** chạy ở application layer.
</details>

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

<details>
<summary><b>Q2.1: Tại sao compensation phải atomic? Nếu chỉ `INCRBY stock` mà quên `DECRBY user_limit` thì sao?</b></summary>

**Tầm quan trọng của Atomicity trong Rollback**
Quá trình mua hàng cập nhật 2 giá trị: (1) giảm kho (`DECRBY stock`), và (2) tăng giới hạn mua của user (`INCRBY user_limit`).
Khi rollback, bắt buộc phải trả lại cả 2 giá trị này. Nếu chúng ta dùng 2 lệnh riêng biệt `INCRBY` và `DECRBY`, sẽ có **race window** — lệnh 1 thành công nhưng lệnh 2 thất bại (do Redis crash, timeout mạng).

**Hậu quả nếu chỉ `INCRBY stock` mà quên `DECRBY user_limit`:**
- Kho (`stock`) đã được trả lại, người khác có thể mua.
- Nhưng `user_limit` không giảm -> user bị hệ thống hiểu lầm là **đã mua hết lượt** (mặc dù transaction tạo đơn hàng thực tế đã thất bại). User này sẽ **bị khóa vĩnh viễn** khỏi việc mua sản phẩm đó.
- Đó là lý do script `flash_compensate.lua` được dùng để gom cả 2 thao tác thành một block atomic.
</details>

<details>
<summary><b>Q2.2: Nếu Lua compensation cũng fail (Redis down), hệ thống sẽ lâm vào trạng thái gì? Làm sao recover?</b></summary>

**Trạng thái hệ thống khi Lua compensation fail**
Nếu bản thân lệnh rollback fail (ví dụ: mất kết nối đến Redis, hoặc Redis crash), hệ thống sẽ rơi vào trạng thái **Inconsistent**:
- DB transaction (tạo order) đã fail/rollback.
- Redis vẫn giữ trạng thái đã trừ kho và đã tăng limit của user.
-> **Kết quả:** Kho bị "treo" (báo hết nhưng thực ra còn), user bị block oan.

**Làm sao recover?**
Có hai hướng xử lý trong kiến trúc:
1. **Reconciliation Job (đang dùng):** Chấp nhận lỗi tạm thời. Một cron job chạy vào cuối đợt flash sale sẽ so sánh tổng số `soldCount` thực tế trong DB với `stock` ban đầu để tính ra số lượng hàng bị treo, sau đó nhả lại kho (unlock).
2. **Outbox/DLQ (Mở rộng):** Thay vì gọi thẳng Redis từ worker, app lưu message "cần rollback" vào DB (Outbox pattern). Một worker khác sẽ liên tục thử lại việc gọi script Lua compensation cho đến khi thành công.
</details>

<details>
<summary><b>Q2.3: So sánh Compensation (rollback) vs Saga (forward recovery) vs 2PC. Khi nào nên dùng cái nào?</b></summary>

**So sánh 3 pattern xử lý Distributed Transaction**

| Aspect | Compensation (Đang dùng) | Saga Pattern | 2PC (Two-Phase Commit) |
|---|---|---|---|
| **Bản chất** | Lùi lại (Rollback) các step đã xong khi gặp lỗi | Tiến hoặc lùi bằng cách gửi chuỗi Event/Message | Khóa toàn bộ các node, commit đồng thời |
| **Atomicity** | Best-effort, có thể fail khi rollback | Eventual Consistency (cuối cùng sẽ đồng bộ) | Strict Consistency (ACID tuyệt đối) |
| **Latency** | Cực thấp (gọi trực tiếp) | Cao (qua Message Broker) | Rất cao (chờ consensus mạng) |
| **Độ phức tạp** | Thấp | Cao (cần quản lý State Machine / Choreography) | Cực cao |

**Khi nào dùng cái nào?**
- **Compensation:** Khi latency là tối quan trọng (như Flash Sale), số lượng service tham gia ít (chỉ Redis và DB). Chấp nhận việc rollback có thể fail và phải nhờ đến Reconciliation dọn dẹp.
- **Saga:** Phù hợp cho quy trình dài, nhiều microservices (ví dụ: Thanh toán -> Giao hàng -> Tích điểm). Không yêu cầu real-time phản hồi tức thì.
- **2PC:** Dành cho hệ thống tài chính/ngân hàng lõi, nơi mà Strict Consistency quan trọng hơn Availability và Latency.
</details>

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

<details>
<summary><b>Q3.1: Tại sao lock value phải là UUID chứ không phải literal <code>'1'</code>? Phân tích race condition cụ thể.</b></summary>

**Phân tích Race Condition (ABA Problem trong Lock)**
Nếu dùng giá trị tĩnh như `'1'`, ta sẽ gặp tình huống sau (kết hợp với việc Redis xóa lock bằng lệnh `DEL` thông thường):
1. **Request A** lấy lock thành công (`SET lock 1 EX 5 NX`).
2. Quá trình lấy data từ DB của **A** bị chậm (ví dụ 6s).
3. Do quá 5s, Redis **tự động xóa lock** của A (expire).
4. **Request B** đến và lấy lock thành công (`SET lock 1 EX 5 NX`).
5. Lúc này, **A** xử lý xong, gọi lệnh `DEL lock` (bởi vì giá trị là `'1'`, nó không biết lock hiện tại có phải của mình không).
6. **A đã vô tình xóa lock của B**.
7. **Request C** đến và lại lấy được lock, dẫn đến việc cả B và C cùng đập vào DB -> mất tác dụng Fenced Lock.

**Giải pháp với UUID (Fenced Token):**
Khi dùng `UUID`, mỗi request giữ một chữ ký riêng. Khi release lock, dùng Lua script để **chỉ xóa khi UUID khớp**:
```lua
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) ...
```
Điều này đảm bảo A không bao giờ xóa nhầm lock của B.
</details>

<details>
<summary><b>Q3.2: Tại sao polling 250ms × 3 lần mà không phải 1 lần sleep 750ms? Polling có ý nghĩa gì về correctness vs performance?</b></summary>

**Correctness vs Performance**
Mục tiêu là các request đến sau (không có lock) phải đợi request đầu tiên (có lock) ghi kết quả vào cache, sau đó lấy từ cache ra trả về cho user, thay vì cùng chọc vào DB.
- **Tại sao không sleep 750ms 1 lần?** Nếu DB trả kết quả rất nhanh (ví dụ 100ms), việc bắt user đợi hẳn 750ms là trải nghiệm tồi (latency penalty).
- **Tại sao lại poll 250ms × 3 lần?** Polling theo chu kỳ ngắn giúp request sớm phát hiện khi cache đã có (fast-exit). Ví dụ: lần poll đầu tiên ở 250ms thấy cache đã có -> trả về luôn -> tiết kiệm được 500ms so với việc sleep tĩnh. Khoảng 250ms được tune dựa trên thời gian truy vấn DB trung bình (P95) của project.
</details>

<details>
<summary><b>Q3.3: Nếu lock holder bị GC pause 10 giây (> TTL 5s), các request đang poll sẽ làm gì? Làm sao tránh deadlock?</b></summary>

**Hành vi của các request đang poll**
Khi Lock Holder bị GC pause 10s:
1. Lock trong Redis sẽ bị expire (sau 5s).
2. Các request đang poll sẽ hết 3 vòng lặp (3 x 250 = 750ms) mà vẫn không thấy cache.
3. Code sẽ thực thi phần `Fall through`: các request này sẽ tự động bỏ cuộc việc chờ đợi và **tự tiến hành query DB**.
Đây là cơ chế Fallback an toàn. Sẽ có hiện tượng DB nhận một lượng tải nhỏ (Dogpile chớp nhoáng), nhưng vẫn tốt hơn là deadlock hoặc bắt user chờ vô tận.

**Làm sao tránh deadlock?**
- Không có deadlock vì TTL trên Redis đảm bảo lock luôn được giải phóng sau 5s.
- DB cũng được bảo vệ thêm một lớp bằng **Circuit Breaker**. Nếu lượng Fall through query DB làm DB quá tải -> Circuit Breaker sẽ ngắt mạch (Open) và fail-fast các request, bảo vệ DB khỏi sập hoàn toàn.
</details>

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

<details>
<summary><b>Q4.1: Pipeline khác MULTI/EXEC ở điểm nào? Tại sao pre-warm dùng pipeline mà flash_purchase dùng Lua?</b></summary>

**Sự khác biệt cốt lõi**
- **Pipeline:** Là kỹ thuật thuần về mặt **Networking**. Client gom N lệnh lại, gửi lên Redis trong 1 packet TCP, và Redis trả về mảng N kết quả. Mục đích duy nhất là giảm **RTT (Round-Trip Time)**. Các lệnh trong Pipeline **không hề atomic** -> Redis có thể xen kẽ xử lý lệnh của client khác ở giữa.
- **MULTI/EXEC (Transactions):** Yêu cầu Redis phải thực thi khối lệnh một cách nguyên tử (Atomic). Các lệnh được queue lại, khi gọi `EXEC`, Redis chặn tất cả các client khác để xử lý trọn vẹn khối lệnh này.

**Tại sao chọn Pipeline cho Pre-warm, Lua cho Flash Purchase?**
- **Pre-warm (Load data T-5min):** Cần nạp 1000 keys vào Redis. Việc này chỉ do 1 Admin/Worker làm trước khi bán. Không có ai tranh giành ghi, nên không cần Atomic (MULTI/EXEC). Dùng Pipeline để load cực nhanh trong 1 RTT.
- **Flash Purchase:** 100.000 user giành giật mua. Cần đọc `stock` -> kiểm tra -> giảm `stock`. Logic phụ thuộc lẫn nhau, nếu không Atomic sẽ dẫn đến Oversell. Do đó bắt buộc phải dùng Lua.
</details>

<details>
<summary><b>Q4.2: Nếu pipeline.exec() trả về lỗi ở lệnh thứ 50/100, các lệnh trước đó đã được thực thi chưa? Làm sao đảm bảo consistency?</b></summary>

**Pipeline không có rollback**
Vì Pipeline không phải là Transaction (không Atomic), nếu lệnh thứ 50 bị lỗi (ví dụ sai cú pháp), **49 lệnh trước đó vẫn được thực thi và lưu vào Redis**, và 50 lệnh sau đó cũng sẽ tiếp tục được thực thi. Hệ thống sẽ rơi vào trạng thái Partial State.

**Đảm bảo Consistency trong Pre-warm**
Trong project, thao tác pre-warm được coi là **Idempotent** (có thể chạy lại bao nhiêu lần cũng ra cùng kết quả). 
Nếu Pipeline fail giữa chừng (network timeout, v.v.), Worker sẽ báo lỗi và cơ chế retry của Queue (BullMQ/RabbitMQ) sẽ chạy lại toàn bộ Job Pre-warm đè lên data cũ. Do chúng ta dùng lệnh `SET` đè, việc chạy lại toàn bộ Pipeline là an toàn và tự động đảm bảo Eventual Consistency.
</details>

<details>
<summary><b>Q4.3: Tại sao TTL = (endTime - now) + buffer 3 giờ? Buffer này phòng trường hợp gì?</b></summary>

**Mục đích của TTL Buffer**
Nếu flash sale kết thúc lúc 12:00, chúng ta không thể để cache TTL hết hạn chính xác lúc 12:00.000. Lý do là:
- Vẫn còn những user đã lấy được token lúc 11:59 và có 5 phút để thanh toán. Các process tạo order ở DB lúc 12:04 vẫn cần check `user_limit` ở Redis để biết user này có hợp lệ không.
- Cronjob **Reconciliation** chạy lúc 12:05 (sau khi kết thúc flash sale) cần snapshot lại toàn bộ data `stock` trong Redis để so khớp với DB.

**Buffer 3 giờ:**
Cung cấp thời gian an toàn cho các tác vụ hậu kỳ (tạo order đang treo, chạy cronjob báo cáo/đối soát, xử lý lỗi hệ thống) có thể truy xuất dữ liệu cache. Khi quá thời gian này, Redis sẽ tự động dọn dẹp để tiết kiệm RAM.
</details>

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

<details>
<summary><b>Q5.1: MGET có atomic không? Nếu key K1 bị DEL giữa các key trong MGET, kết quả trả về là gì?</b></summary>

**Tính Atomic của MGET**
Lệnh `MGET` trong Redis **hoàn toàn atomic**. Nghĩa là việc lấy giá trị của tất cả N keys sẽ được thực hiện trong một "block" nguyên khối, không có bất kỳ lệnh write nào từ client khác được phép chen vào giữa quá trình đọc N keys đó.

**Nếu K1 bị DEL giữa lúc MGET?**
Điều này **không thể xảy ra**. Vì Redis single-threaded và MGET atomic, lệnh `DEL` chỉ có thể chạy *trước* toàn bộ `MGET` hoặc *sau* toàn bộ `MGET`.
- Nếu `DEL` chạy trước: MGET trả về `null` cho vị trí của K1.
- Nếu `DEL` chạy sau: MGET trả về giá trị cũ của K1.
Do đó, snapshot trả về luôn biểu diễn một trạng thái nhất quán của Redis tại chính khoảnh khắc MGET được xử lý.
</details>

<details>
<summary><b>Q5.2: Tại sao cần `stopQueueProcessing` trước khi snapshot? Nếu không stop, race condition cụ thể xảy ra như thế nào?</b></summary>

**Race condition trong quá trình Reconciliation**
Reconciliation gồm 3 bước:
1. `MGET` đọc số dư kho trong Redis.
2. Cập nhật số liệu vào DB.
3. Trả lại kho ảo cho các event khác.

Nếu ta không dừng Queue Worker (worker đẩy user vào mua hàng), `stock` trong Redis sẽ liên tục thay đổi.
- **T0:** `MGET` đọc được tồn kho K1 là `5`.
- **T1:** Worker đẩy user vào mua -> K1 trong Redis giảm xuống `4`.
- **T2:** Bước 3 của Reconciliation nhả lại kho (unlock) dựa trên con số `5` tính từ T0.
-> **Lệch:** Chúng ta đã tính sai lượng hàng thực sự đã được bán sau T0, dẫn đến sai lệch kho nghiêm trọng. Việc `stopQueueProcessing` đảm bảo Redis State hoàn toàn tĩnh (frozen) trong lúc chạy đối soát.
</details>

<details>
<summary><b>Q5.3: Snapshot dùng cho cả 2 bước. Nếu bước 2 (DB update) mất 5 giây, trong khi đó có admin manual set `flash:stock:K1 = 999`, bước 3 sẽ làm gì? Đây có phải bug không?</b></summary>

**Vấn đề can thiệp thủ công vào luồng tự động**
- Ở Bước 1, MGET lấy được stock là `0`.
- Ở Bước 2 (đang đợi 5s), Admin vào Redis console gõ `SET flash:stock:K1 999`.
- Ở Bước 3, hệ thống dựa vào snapshot Bước 1 (stock = `0`) để quyết định nhả kho. Do thuật toán tính toán lượng chênh lệch (ví dụ: DB có 100, kho ảo đáng lẽ bằng 0) sẽ quyết định ghi đè lại kho Redis. Bước 3 sẽ ghi đè giá trị `999` của admin thành con số được hệ thống tính toán.

**Đây có phải bug không?**
**Không**. Trong các hệ thống tự động (Automated Job), **Machine State > Manual State**. Can thiệp tay vào Redis trong lúc một tiến trình đối soát (Reconcile) đang chạy là vi phạm quy trình vận hành (SOP). Code đang đúng chức trách của nó: khôi phục trạng thái chuẩn dựa trên snapshot atomic. Nếu admin muốn can thiệp kho, phải thao tác qua API/CMS để tạo audit trail, không được sửa thẳng vào Redis.
</details>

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

<details>
<summary><b>Q6.1: Tại sao score = `Date.now()` (millisecond) thay vì sequence number? Có thể có collision không? Nếu 2 user cùng timestamp thì sao?</b></summary>

**Date.now() vs Sequence Number**
- **Sequence Number:** Đòi hỏi phải dùng `INCR` trước để lấy số thứ tự (tốn thêm 1 RTT) và sau đó mới `ZADD`. Nó tạo ra single point of bottleneck cho toàn bộ các server ném vào queue.
- **Date.now():** Sinh ra ngay tại App server, không tốn thêm round trip đến Redis, tốc độ scale tuyến tính với số lượng Node.js instances.

**Vấn đề Collision (cùng timestamp)**
Trong JS, `Date.now()` trả về ms. Rất dễ xảy ra collision khi 100k RPS thì sẽ có hàng trăm request chui vào cùng 1 ms.
**Khi 2 user cùng score thì sao?** 
Redis Sorted Set xử lý các member có cùng score bằng cách sắp xếp theo Lexicographical (thứ tự từ điển của `userId`). Như vậy nó vẫn là Deterministic. User nào có chữ cái đầu UUID nhỏ hơn sẽ được pop ra trước. Trải nghiệm người dùng không bị ảnh hưởng vì việc xếp trước/sau trong cùng 1 phần nghìn giây hoàn toàn ngẫu nhiên và công bằng.
</details>

<details>
<summary><b>Q6.2: ZADD NX có atomic không? Nếu 1000 request cùng join với cùng userId, chuyện gì xảy ra?</b></summary>

**Tính Atomic của ZADD NX**
Lệnh `ZADD NX` hoàn toàn Atomic. Cờ `NX` (Not Exists) đảm bảo Redis sẽ tự nội bộ check sự tồn tại của `userId` và thêm vào trong một thao tác nguyên tử. Không có chuyện 2 request cùng nhận được status = inserted.

**Nếu 1000 request cùng join với 1 userId (Spam/Bot):**
- Request đầu tiên đến Redis sẽ được insert, trả về `1` (thành công).
- 999 request còn lại (dù đến cùng lúc) sẽ nhận được `0` (bỏ qua do NX).
- User chỉ giữ đúng 1 slot, đúng 1 vị trí (chính là thời điểm nhấn nút đầu tiên). Các lệnh click sau đó hoàn toàn vô hại (Idempotent), bảo vệ queue khỏi bị phình to bởi bot.
</details>

<details>
<summary><b>Q6.3: Edge case: user vừa ZADD xong, worker pop ngay → ZRANK trả null. Cách xử lý nào tốt hơn: throw error (đang dùng) hay return CHECKOUT_READY?</b></summary>

**Phân tích Edge Case**
Do Worker quét queue theo chu kỳ 5s (`ZPOPMIN`). Có một kẽ hở siêu nhỏ (Race window):
T0: User gõ lệnh Join Queue (`ZADD`).
T1: Worker đến chu kỳ, bốc user này ra khỏi Queue (`ZPOPMIN`) -> User mất khỏi ZSET.
T2: API Join Queue chạy lệnh tiếp theo là `ZRANK` để trả về thứ hạng -> Trả về `null`.

**So sánh 2 hướng xử lý:**
1. **Throw Error (đang dùng):** Đẩy một exception `FLASH_SALE_QUEUE_RACE` về Frontend. Frontend bắt lỗi này và tự động redirect user sang trang Checkout. Điểm trừ là biến một luồng logic bình thường thành Exception (dùng Exception for control flow).
2. **Return CHECKOUT_READY (Tốt hơn):** Code nên chủ động bắt trường hợp `rank === null`, tự động verify lại bằng `EXISTS checkout_token`. Nếu có, trả về HTTP 200 kèm status `CHECKOUT_READY`.
-> **Quyết định refactor:** Hướng 2 tốt hơn vì nó giữ API response thuần túy về mặt trạng thái (State machine) thay vì lạm dụng HTTP Error.
</details>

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

<details>
<summary><b>Q7.1: ZPOPMIN trả về interleaved array `[member, score, member, score, ...]` — tại sao không trả array of objects? Đây là thiết kế tốt hay xấu?</b></summary>

**Thiết kế của Redis Protocol (RESP)**
Redis là một C-level in-memory store. Giao thức RESP (REdis Serialization Protocol) được thiết kế cực giản để đạt hiệu năng tối đa.
Nó không có khái niệm Dictionary/Object ở cấp độ trả về, chỉ có Strings, Integers và Arrays.
Việc trả về mảng phẳng xen kẽ `[member1, score1, member2, score2]` (Interleaved Array) tiết kiệm CPU parsing và giảm memory allocation so với việc tạo mảng các object `{member: x, score: y}`. Đây là thiết kế rất tốt cho hệ thống Core, nhưng đòi hỏi application layer phải tự dùng vòng lặp (như vòng `for (i=0; i<length; i+=2)`) để deserialize.
</details>

<details>
<summary><b>Q7.2: Nếu ZPOPMIN thành công nhưng pipeline SETEX fail (network blip), user đã mất slot trong queue nhưng không có token. Làm sao recover? Design pattern nào phù hợp?</b></summary>

**Hậu quả khi đứt gãy luồng:**
Nếu `ZPOPMIN` lấy 50 users thành công (họ đã biến mất khỏi Queue), nhưng pipeline cấp token bị lỗi mạng, 50 users này vĩnh viễn rơi vào blackhole (Không ở trong queue, cũng không có token checkout).

**Cách giải quyết tốt hơn (Lua Script Reliable Pop):**
Dùng Lua script để gộp 2 thao tác thành một block nguyên tử:
```lua
local popped = redis.call('ZPOPMIN', KEYS[1], ARGV[1])
for i=1, #popped, 2 do
    local tokenKey = 'flash:checkout:' .. ARGV[2] .. ':' .. popped[i]
    redis.call('SETEX', tokenKey, 300, '1')
end
return popped
```
Bằng cách này, Pop user và Cấp token là **All-or-Nothing**. Nếu fail giữa chừng thì không ai bị pop.
**Regret:** Code hiện tại dùng Pipeline vì dễ viết bằng TypeScript, chấp nhận tỷ lệ lỗi cực thấp. Để production-ready hoàn toàn, nên chuyển đoạn worker logic này sang Lua.
</details>

<details>
<summary><b>Q7.3: Tại sao `batchSize` mặc định 50 và `queueIntervalMs` mặc định 5000? Công thức nào để tính tỷ lệ này dựa trên throughput DB?</b></summary>

**Lý thuyết xếp hàng (Queuing Theory)**
Queue sinh ra là cái van xả áp (Rate Limiter) để bảo vệ Database khỏi việc bị sập do số lượng kết nối quá lớn (Connection Pool Exhaustion / Row Lock Contention).

**Công thức thiết lập:**
- Giả sử DB của bạn có khả năng chịu tải (thử nghiệm bằng loadtest) là xử lý an toàn **10 Order Transactions / giây**.
- Có nghĩa là mỗi 5 giây, DB xử lý được: `10 * 5 = 50 orders`.
- Do đó: `queueIntervalMs = 5000`, `batchSize = 50`.
Tỷ lệ `batchSize / (intervalMs / 1000)` chính là TPS (Transactions Per Second) mà hệ thống dự kiến đưa vào hệ thống lõi.
Nếu đẩy nhanh hơn mức TPS chịu đựng này -> DB sẽ Timeout -> Transaction Fail -> Buộc phải Rollback kho (Compensation) tốn công vô ích.
</details>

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

<details>
<summary><b>Q8.1: Tại sao cấp token cho từng user riêng (`flash:checkout:{cid}:{userId}`) thay vì dùng 1 key chung `flash:batch:{batchId}` cho cả 50 user? So sánh trade-offs.</b></summary>

**Key riêng (`flash:checkout:{cid}:{userId}`)**
- **Pros:** Có thể kiểm tra (`EXISTS`) với O(1) ngay tại API guard cho đúng 1 user. Có thể xóa riêng rẽ token của từng user ngay khi họ mua xong (`DEL`) để đảm bảo Single-use.
- **Cons:** Tốn nhiều memory (1 triệu user pop ra = 1 triệu keys) và Redis phải cấp nhiều metadata cho từng key.

**Key chung (`flash:batch:{batchId}`) chứa Hash/Set các user**
- **Pros:** Tiết kiệm memory vì gom vào 1 key, quản lý expire nguyên một cụm 50 người dễ.
- **Cons:** Bất đồng bộ trong thời điểm mua hàng. Trong cụm 50 người, người A mua trong 10s, người B mua mất 4 phút. Không thể xóa key chung sớm. Phải cấu hình Set và dùng `SREM` để gỡ người đã mua, phức tạp hơn rất nhiều.
-> Dùng key riêng là Trade-off lấy memory đổi lại sự đơn giản tuyệt đối trong logic cấp/kiểm tra/xóa Token.
</details>

<details>
<summary><b>Q8.2: User có thể dùng token 2 lần không? Làm sao enforce single-use? (Xem thêm #13 RTR)</b></summary>

**Rủi ro Replay Attack**
Một user có thể lấy được token, sau đó mở 2 tab trình duyệt và bấm "Mua Hàng" cùng lúc. Cả 2 request đi qua Auth Guard vì token trên Redis vẫn tồn tại.
- Để chặn việc này, token phải bị tiêu hủy ngay lần sử dụng đầu tiên (**Single-use**).
- Trong hệ thống hiện tại, sau khi logic tạo Order thành công, mã token được xóa: `redis.del(tokenKey)`.
- **Race Condition:** Việc `DEL` nằm ở cuối luồng. Trong thời gian DB đang chạy (vài trăm ms), token chưa bị xóa. Do đó ta vẫn phải dựa vào cái chốt chặn thứ 2: Lua script kiểm tra `user_limit` (Kỹ thuật #1).
- Nếu Lua script đã trừ limit về 0, tab thứ 2 của user dù lọt qua được Token check nhưng sẽ bị văng ở vòng kiểm tra kho/limit trong Redis.
</details>

<details>
<summary><b>Q8.3: Tại sao TTL 300s (5 phút)? Nếu DB chậm bất thường mất 4 phút cho transaction, user có đủ thời gian retry không?</b></summary>

**Giới hạn UX và Business**
Flash Sale đòi hỏi sự khẩn trương. Cho user 5 phút là dư dả để họ review giỏ hàng, áp mã giảm giá và thanh toán.
- **Tại sao không phải 1 tiếng?** Nếu cho quá lâu, số lượng hàng sẽ bị "giam" trong giỏ hàng ảo, trong khi những người đang xếp hàng ngoài queue lại phải chờ lâu, làm mất đi tính "flash".
- **Nếu DB chậm mất 4 phút:** User sẽ chỉ còn 1 phút. Nếu giao dịch đầu tiên bị timeout (hết hạn connection), user bấm F5 thử lại, do còn 1 phút nên Token vẫn sống, user vẫn pass Auth và được thử mua.
- Ngay khi chốt sổ ở giây thứ 301, token sẽ expire, người này bị kick khỏi phòng và slot mua được chuyển cho các user khác đang đợi ở Worker `ZPOPMIN`.
</details>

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

<details>
<summary><b>Q9.1: `estimateWaitSeconds` chỉ là ước lượng dựa trên `Math.ceil(position / batchSize) * intervalMs`. Nếu batch trống (không đủ 50 user), user phải chờ bao lâu? Công thức này có sai không?</b></summary>

**Phân tích công thức ước lượng**
Công thức `(Vị trí / 50) * 5s` giả định rắng *mỗi 5s sẽ có đúng 50 user hoàn tất mua hàng*. 
- **Nếu có 1 batch bị trống:** Ví dụ DB đang quá tải, worker quyết định ngưng bốc người (Skip tick), hoặc một batch bốc ra nhưng toàn bot bị block. Lúc này thực tế sẽ trôi qua nhanh/chậm hơn ước tính.
- **Công thức có sai không?** CÓ, nó luôn luôn không hoàn hảo. Trong UX, số đếm ngược thường dùng kỹ thuật làm mượt (Smoothing). Frontend không nên hiển thị số giây đếm ngược cứng nhắc (vd: còn 43 giây), mà nên hiển thị "Khoảng 1 phút nữa" hoặc show Progress bar (Thứ hạng của bạn: 154) để user có cảm giác hệ thống đang chạy.
</details>

<details>
<summary><b>Q9.2: ZRANK trả null khi user không trong queue. Sau khi pop, user nên chờ token ở đâu (WS notification hay poll)? So sánh trade-offs.</b></summary>

**Poll vs Push (WebSocket/SSE)**
- **Polling (đang dùng):** User gọi API `/status` mỗi 3-5s. 
  - *Pros:* Code server đơn giản, hoàn toàn stateless, không lo đứt kết nối. Auto-recover rất tốt khi mạng chập chờn.
  - *Cons:* Nặng server nếu có 1 triệu user (1M requests / 5s = 200k RPS chỉ để check status).
- **WebSocket / Server-Sent Events (SSE):** Sau khi `ZPOPMIN`, worker bắn Pub/Sub cho Gateway, Gateway đẩy message WS/SSE xuống máy client.
  - *Pros:* Real-time, trải nghiệm mượt mà, không lãng phí băng thông rỗng.
  - *Cons:* Server phải giữ 1 triệu TCP connections mở. Yêu cầu setup Socket Cluster phức tạp, Cần Redis Pub/Sub adapter. Khó scale đột biến.
-> **Lựa chọn:** Bắt đầu với Polling để đảm bảo tính ổn định cao nhất, nếu traffic quá lớn thì chuyển sang Polling giãn cách (exponential backoff) hoặc kết hợp SSE.
</details>

<details>
<summary><b>Q9.3: Nếu 1 triệu user trong queue, ZRANK có O(log N) ~ 20 step. Vậy mỗi polling request tốn bao nhiêu? Có cần optimize không?</b></summary>

**Chi phí O(log N) của ZRANK**
Với 1 triệu elements, `log2(1.000.000) ≈ 20`. 20 phép so sánh trong cấu trúc SkipList của Redis trên RAM chạy cực kỳ nhanh, thường tiêu tốn cỡ `< 1 microsecond` (1 phần triệu giây). Chi phí mạng (RTT) và JSON parsing lớn gấp hàng nghìn lần so với bản thân lệnh `ZRANK`.
- Do đó, về mặt CPU của Redis, `ZRANK` không phải là bottleneck đáng lo ngại, nó rất nhẹ.
- **Có cần optimize không?** Điểm nghẽn không nằm ở CPU `ZRANK` mà nằm ở Network I/O (số lượng HTTP requests). Có thể optimize bằng cách để Nginx/CDN cache lại response của API status dựa trên JWT ở biên trong 2s, giúp giảm tải trực tiếp vào Node.js và Redis.
</details>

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

<details>
<summary><b>Q10.1: Tại sao `EXPIRE` chỉ set khi `INCR trả 1`? Nếu set EXPIRE mỗi lần INCR thì sao?</b></summary>

**Quy tắc set TTL với lệnh INCR**
Lệnh `INCR` bản thân nó không tạo ra TTL. Lần đầu tiên gọi `INCR` (trả về 1), key sẽ sống mãi mãi nếu không có lệnh `EXPIRE` đi kèm.
- **Tại sao chỉ set lúc = 1:** Ta muốn đếm số lần sai *trong một khung thời gian cố định* (ví dụ 15 phút kể từ lần sai đầu tiên).
- **Nếu set EXPIRE mỗi lần INCR:** Nghĩa là mỗi khi user nhập sai, bộ đếm lại được "gia hạn" thêm 15 phút (Sliding window/Renew TTL). Hệ quả: Nếu hacker lập trình bot nhập sai 1 lần mỗi 14 phút, bot này có thể dò password mãi mãi mà không bao giờ kích hoạt rule block (vì đếm mãi không đến 5, mà TTL thì cứ reset liên tục). Do đó, giữ nguyên Fixed Window bằng cách chỉ gán TTL 1 lần là đúng.
</details>

<details>
<summary><b>Q10.2: Tại sao cần normalize response time bằng DUMMY_HASH? Timing attack hoạt động cụ thể như thế nào?</b></summary>

**User Enumeration qua Timing Attack**
Hàm `bcrypt.compare()` tốn khoảng 100-300ms (tùy salt rounds).
- Nếu account tồn tại: API lấy password hash từ DB ra, chạy `bcrypt` mất 200ms, trả về lỗi "Sai mật khẩu" (250ms tổng cộng).
- Nếu account KHÔNG tồn tại: API check DB thấy không có account, trả về lỗi ngay lập tức "Sai mật khẩu" (50ms tổng cộng).
- Attacker nhận thấy: Nếu API trả về chậm (250ms), email đó chắc chắn có thật. Nếu nhanh (50ms), email chưa đăng ký. Bằng cách gửi 10.000 email, hacker thu thập được danh sách email xịn để chạy chiến dịch Phishing.

**Giải pháp DUMMY_HASH**
Dù user không tồn tại, code vẫn bắt CPU chạy hàm `bcrypt.compare(nhap_vao, DUMMY_HASH)`. Như vậy, mọi luồng logic đều mất ~250ms. Attacker không thể đoán được email có tồn tại hay không.
</details>

<details>
<summary><b>Q10.3: Tại sao chọn ngưỡng 5 lần cho email, 20 lần cho IP? Tỷ lệ này có ý nghĩa gì về UX vs Security?</b></summary>

**Cân bằng giữa Trải nghiệm và Bảo mật**
- **Email (5 lần):** Con người rất dễ quên pass và gõ sai (Caps Lock, nhầm phím). Ngưỡng 5 lần cung cấp đủ room cho lỗi con người. Nếu để 3 lần thì UX quá gắt, user dễ bực bội.
- **IP (20 lần):** Tại sao IP được sai nhiều hơn? Vì NAT (Network Address Translation). Ở quán cafe, văn phòng, nhà mạng 4G, hàng chục người dùng có thể chia sẻ chung 1 IP public. Nếu block IP chỉ ở ngưỡng 5 lần, một nhân viên gõ sai pass có thể khiến cả công ty bị block login. Ngưỡng 20 lần đủ lớn để bảo vệ người dùng chung mạng, nhưng đủ nhỏ để ngắt các cuộc tấn công Password Spraying.
</details>

<details>
<summary><b>Q10.4: Sau khi user đăng nhập thành công, có cần `DEL` cả 2 key không? Nếu chỉ DEL 1 thì sao?</b></summary>

**Tại sao phải DEL (Reset) đếm?**
Vì sau khi user đã nhập đúng password, họ chứng minh được mình là chính chủ. Các lỗi gõ sai trước đó (do Caps Lock, quên pass) nên được xóa đi.
- **Nếu chỉ DEL emailKey, quên DEL ipKey:** User đăng nhập thành công, email của họ an toàn. NHƯNG bộ đếm IP ở nhà mạng của họ vẫn đang nhớ (ví dụ: đã sai 4 lần). Nếu user đăng xuất rồi gõ sai lần nữa, IP sẽ tiến gần hơn tới ngưỡng block 20, gây ảnh hưởng đến người thân/đồng nghiệp dùng chung mạng IP đó. Do đó phải reset cả 2.
</details>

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

<details>
<summary><b>Q11.1: So sánh Allowlist vs Blocklist. Khi nào nên dùng cái nào? Production thường dùng gì?</b></summary>

**Allowlist vs Blocklist**
- **Allowlist (Whitelist):** Lưu trữ mọi phiên đăng nhập đang hoạt động. Phải check Redis cho *mọi* request. Ưu điểm: Quyền lực tuyệt đối, có thể list ra "Các thiết bị đang đăng nhập" và "Đăng xuất thiết bị kia".
- **Blocklist (Blacklist):** JWT bản thân nó tự chứng minh là đúng, chỉ khi nào user chủ động logout hoặc bị Ban thì Token mới đẩy vào Redis Blocklist. Ưu điểm: Redis rỗng (tiết kiệm ram).
- **Production dùng gì?** Hiện tại các hệ thống lớn đều dùng Allowlist (hoặc Session-based) kết hợp với JWT có TTL rất ngắn (ví dụ 10 phút). Vì yêu cầu bảo mật ngày càng cao (phải thu hồi được quyền ngay lập tức). Call 1 lệnh Redis GET chỉ tốn ~1ms, hoàn toàn xứng đáng cho bảo mật.
</details>

<details>
<summary><b>Q11.2: Tại sao cần dual check (cả session + blocklist)? Blocklist thuần có đủ không?</b></summary>

**Sự bù đắp khuyết điểm**
- Blocklist thuần không đủ vì: Nếu hacker chôm được token của user, hệ thống không hề biết (vì user chưa bấm logout). Khi user phát hiện và đổi password, nếu code quên không đẩy tất cả token cũ vào blocklist thì hacker vẫn dùng được.
- Project này chuyển dịch từ hệ thống cũ (chỉ dùng blocklist) sang hệ thống mới (dùng allowlist). Vẫn còn những JWT cũ đang được lưu hành (trong thời gian sống 15 phút) không nằm trong allowlist. Do đó cần check cả 2 để không làm đứt gãy kết nối của user cũ. (Backward Compatibility). Sau này có thể bỏ hẳn Blocklist.
</details>

<details>
<summary><b>Q11.3: Nếu Redis chết, hệ thống cho phép request đi qua hay block? Lý do?</b></summary>

**Fail Open vs Fail Closed**
- **Fail Open (Bỏ qua nếu Redis chết):** User có JWT xịn cứ cho đi qua. Rủi ro: Hacker dùng token đã bị thu hồi (đáng lẽ bị chặn) sẽ lọt vào.
- **Fail Closed (Chặn hết nếu Redis chết - Đang dùng):** Guard sẽ ném lỗi 500 hoặc 401 khi không kết nối được Redis. Không có Redis = Không xác thực được Session = Từ chối phục vụ.
-> **Quyết định:** Trong E-commerce có giao dịch tiền bạc, **Security > Availability**. Thà để hệ thống sập và treo thông báo bảo trì, còn hơn là để lọt hacker vào sửa địa chỉ giao hàng hoặc dùng tiền của account đã bị khóa. Fail Closed là bắt buộc.
</details>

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

<details>
<summary><b>Q12.1: Tại sao ZSET mà không phải List? Có thể dùng List + LTRIM để giữ 5 phần tử cuối không?</b></summary>

**ZSET vs List trong Session Management**
List (`LPUSH` + `LTRIM 0 4`) rất tốt để giữ đúng 5 phần tử gần nhất. Nhưng List có điểm yếu chết người: **Không thể tra cứu nhanh ngẫu nhiên**.
- Giả sử hệ thống muốn cấp tính năng: "Bạn đang đăng nhập ở 5 thiết bị, bạn muốn Logout thiết bị tên 'Chrome - Windows' không?".
- Nếu dùng List, bạn phải duyệt qua mảng, tìm phần tử khớp, rồi dùng `LREM` để xóa. Rất cồng kềnh.
- Với ZSET, cấu trúc này hoạt động như một HashTable + SortedArray. Bạn dễ dàng lấy ra được danh sách các thiết bị sắp xếp theo thời gian (`ZRANGE`), và xóa đích danh một session bất kỳ với `ZREM` ở độ phức tạp O(1).
</details>

<details>
<summary><b>Q12.2: Nếu user login lần thứ 6 với cùng thiết bị (cùng user agent, IP), hệ thống nên giữ thiết bị cũ hay kick? Pattern hiện tại có thông minh không?</b></summary>

**Vấn đề của Logic Session count thuần túy**
Pattern hiện tại chỉ đơn giản là đếm tổng số session ID. Nếu 1 user dùng đúng 1 điện thoại, nhưng họ đăng nhập -> xóa app -> cài lại -> đăng nhập (sinh ra Session ID mới), cứ lặp lại 6 lần, thì session đầu tiên (vốn đã bị vứt bỏ) sẽ đẩy session cuối cùng ra.
**Sự cải tiến:** Để thông minh hơn, khi login, client nên gửi kèm Device ID (UUID được sinh ra 1 lần lưu trong Keychain/Local Storage). App sẽ update thời gian (`ZADD`) đè lên Device ID cũ thay vì sinh ra Session mới. Từ đó tránh việc 1 thiết bị chiếm nhiều slot trong danh sách 5 sessions giới hạn.
</details>

<details>
<summary><b>Q12.3: Cleanup loop dùng `for ... of` với 3 lệnh Redis mỗi iteration. Tại sao không dùng pipeline?</b></summary>

**Optimization Point**
Đoạn code hiện tại duyệt mảng `oldSids` bằng `for ... of` và dùng `await` 3 lần cho mỗi session cũ.
- Nghĩa là: Nếu phải xóa 2 session cũ, code sẽ mất tới `2 x 3 = 6` Round Trips đến Redis.
- Đây là code có mùi (Code Smell) về mặt hiệu năng. Hoàn toàn NÊN dùng `redis.pipeline()` hoặc `redis.multi()` để gom toàn bộ lệnh xóa/block này vào 1 lần gọi mạng duy nhất, tối ưu I/O.
</details>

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

<details>
<summary><b>Q13.1: Phân tích race condition khi dùng `GET` + `DEL` riêng. Tại sao GETDEL giải quyết được?</b></summary>

**Race Window trong GET + DEL**
Nếu Refresh Token chỉ được dùng 1 lần (Single-use), và attacker lấy cắp được Token của bạn. Attacker viết script gửi 10 requests /refresh cùng lúc với bạn.
T0: Request của bạn gọi `GET key` -> Token tồn tại.
T0.1: Request của Hacker gọi `GET key` -> Token cũng vẫn tồn tại.
T1: Request của bạn gọi `DEL key` -> Xóa thành công, cấp Access Token mới.
T2: Request của Hacker gọi `DEL key` -> Lỗi nhưng Hacker vẫn được chạy dòng code cấp Access Token mới vì bước GET đã pass.
-> **Race Condition:** Cả bạn và Hacker đều tạo được Access Token mới.

Lệnh `GETDEL` được Redis 6.2 ra mắt thực hiện 2 thao tác lấy giá trị VÀ xóa key ngay lập tức ở tầng C-level single-thread. Đảm bảo request thứ 2 của Hacker sẽ nhận được `null` ngay lập tức. Chặn đứng Replay Attack.
</details>

<details>
<summary><b>Q13.2: "Replay attack detected → revoke toàn bộ sessions". Tại sao revoke hết thay vì chỉ revoke session hiện tại?</b></summary>

**Hành động dứt khoát khi bị xâm phạm**
Khi code nhận thấy một Refresh Token (vốn đã bị đổi và xóa rồi) lại bị gửi lên server lần thứ 2, điều này có nghĩa là Token cũ đã bị leak hoặc bị chặn bắt trên đường truyền mạng (Man-In-The-Middle). 
Tại thời điểm này, server **không thể biết** request hiện tại là của User thật hay Hacker. 
Cách an toàn nhất là kích hoạt chế độ **Báo động Đỏ**: Thu hồi toàn bộ quyền lực của account (xóa sạch mọi Session, mọi Refresh Token) ở tất cả các thiết bị. Bắt buộc user thật phải điền lại Email/Password để chứng minh danh tính.
</details>

<details>
<summary><b>Q13.3: Nếu 2 thiết bị cùng dùng 1 refresh token (vd user copy token cho 2 thiết bị trước khi rotate), hệ thống xử lý thế nào?</b></summary>

**Xử lý Token bị clone**
Trong mô hình này, mỗi Refresh Token gắn cứng với đúng 1 Session ID (`sid`). Không thể mang Refresh token của Điện thoại (Session A) qua máy tính (Session B) để dùng được, vì cấu trúc lưu trữ là `refresh_token:{sid}`.
Ngay cả khi hacker clone y hệt LocalStorage từ máy nạn nhân sang máy hacker, thiết bị nào gọi `/refresh` trước sẽ là thiết bị nhận được token mới. Thiết bị gọi sau (dù chậm 1ms) sẽ bị bắt vào luồng lỗi Replay Attack -> Kick toàn bộ hệ thống.
</details>

<details>
<summary><b>Q13.4: Tại sao cần Redis 6.2+? Phiên bản cũ hơn dùng Lua script tương đương như thế nào?</b></summary>

**Lịch sử lệnh GETDEL**
Redis trước 6.2 không có lệnh native `GETDEL`. Hồi đó lập trình viên phải tự viết Lua Script để đảm bảo Atomicity:
```lua
local val = redis.call('GET', KEYS[1])
if val then
    redis.call('DEL', KEYS[1])
end
return val
```
Từ 6.2, `GETDEL` được đưa thành core command để tối ưu memory allocation và tăng tốc độ parsing, giúp code NodeJS gọn nhẹ, chuẩn hóa hơn việc quản lý mã dùng một lần (nonce / single-use token).
</details>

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

<details>
<summary><b>Q14.1: Tại sao TTL blocklist = JWT exp mà không phải cố định 15 phút? Lợi ích cụ thể?</b></summary>

**Tối ưu Memory Cục bộ**
Giả sử Access Token (JWT) có hiệu lực mặc định là 15 phút. User A login lúc 12:00, JWT sẽ expire lúc 12:15.
- Đến 12:14, User A bấm Logout. Lúc này JWT chỉ còn sống **1 phút**.
- Nếu code fixed TTL của Blocklist là 15 phút (`EX 900`), thì key này sẽ nằm thừa mứa trong Redis đến tận 12:29. 14 phút dư thừa đó chiếm dụng RAM vô ích, vì sau 12:15, bản thân cái JWT đó ném lên server đã bị báo lỗi "Token Expired" ở hàm `jwt.verify()` rồi, không bao giờ tới lượt Redis chặn nó nữa.
- Việc tính `TTL = Thời gian Expire của JWT - Current Time` đảm bảo Key trong Redis sẽ biến mất CÙNG LÚC với thời điểm JWT hết hạn tự nhiên. Tối giản triệt để memory.
</details>

<details>
<summary><b>Q14.2: Blocklist value = `'1'` có ý nghĩa gì? Có thể dùng SET không value (boolean) không?</b></summary>

**Data Type của Redis**
Redis là cấu trúc Key-Value lưu chuỗi byte (String). Nó không có kiểu dữ liệu `Null` hay `Boolean` như các ngôn ngữ lập trình. Value tối thiểu bạn phải gán cho nó là 1 chuỗi string rỗng `""` hoặc ký tự `'1'`. Việc gán `'1'` tiết kiệm bộ nhớ nhất (chỉ tốn 1 byte cho value).
Đôi khi, ở các hệ thống cần GDPR (General Data Protection Regulation), value này có thể được gán là `anonymized` để báo hiệu cho các luồng xử lý khác biết session này bị block vì user đã gửi yêu cầu xóa dữ liệu.
</details>

<details>
<summary><b>Q14.3: Nếu Redis fail khi set blocklist, session đã được DEL. Hậu quả? Mitigation?</b></summary>

**Phân tích tình trạng gãy (Fail state)**
Luồng logout có 2 thao tác: (1) Xóa Session trong Allowlist. (2) Tạo record trong Blocklist.
Nếu bước 2 fail (timeout mạng): 
- Session đã bị xóa. API sẽ không còn coi thiết bị này là active.
- JWT cũ (còn hạn vài phút) KHÔNG có trong Blocklist.
- Hậu quả: Guard kiểm tra JWT -> pass. Kiểm tra Allowlist -> Fail.
Hệ thống hiện tại có check Allowlist, nên nếu Blocklist không tạo được, user cũng không dùng được token cũ. Do đó, lỗi này không quá nghiêm trọng. Việc tạo Blocklist chỉ có vai trò bao bọc cho các thiết kế cũ (backward compatibility) không áp dụng Allowlist.
</details>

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

<details>
<summary><b>Q15.1: Tại sao SHA256 mà không phải bcrypt/argon2? Refresh token là chuỗi random 256-bit, có cần salt không?</b></summary>

**Hash Functions cho Token vs Password**
- **Password (Mật khẩu con người):** Rất yếu, dễ đoán (123456, admin). Buộc phải dùng `bcrypt/argon2` để làm chậm quá trình băm (cố tình ngốn CPU) và phải thêm Salt (để chống Rainbow Tables).
- **Refresh Token:** Là một chuỗi mã vạch ngẫu nhiên máy sinh ra với entropy cực cao (độ dài 32-64 bytes, UUID hoặc Crypto Random). Xác suất trùng lặp/đoán mò gần như là 0. Do đó:
  1. Không cần thiết kế chống brute-force (bỏ qua bcrypt, dùng SHA256 cho cực nhanh).
  2. Không cần Salt, vì bản thân chuỗi token đó đã có độ nhiễu hoàn hảo.
</details>

<details>
<summary><b>Q15.2: `timingSafeEqual` yêu cầu 2 buffer cùng length. Nếu length khác nhau, tại sao phải check riêng thay vì để timingSafeEqual throw?</b></summary>

**Timing Attack trên phép so sánh chuỗi**
Hàm `===` chuẩn của JS sẽ trả về `false` ngay lập tức khi phát hiện ký tự đầu tiên của 2 chuỗi khác nhau. Hacker có thể lạm dụng việc này bằng cách gửi liên tục các mã token khác nhau và đo thời gian trả về để dò từng ký tự. Hàm `crypto.timingSafeEqual` sẽ luôn tốn một khoảng thời gian cố định bằng cách duyệt toàn bộ mảng bytes dù ký tự đầu tiên đã sai.

Tuy nhiên, `timingSafeEqual` ở cấp độ Native C của Nodejs yêu cầu 2 Buffer truyền vào phải **bằng nhau về độ dài**. Nếu truyền khác length, nó ném Error. Việc code ném Error sẽ tạo ra một timing khác biệt, làm lộ ra việc Hacker đang ném lên một chuỗi sai độ dài. Do đó, lập trình viên phải chủ động dùng phép `===` để kiểm tra length trước, và early return nếu sai (thao tác này mất O(1), không tiết lộ thông tin về nội dung token).
</details>

<details>
<summary><b>Q15.3: Nếu Redis bị compromise, attacker có thể brute-force hash SHA256 của refresh token không? Tại sao?</b></summary>

**Độ an toàn của Hash với High Entropy**
Nếu hacker dump toàn bộ Redis (lấy được file RDB/AOF), chúng sẽ thấy toàn Hash SHA256: `a7f9b8c2...`.
- Chúng muốn chạy phần mềm Hashcat để bẻ ngược lại thành Refresh Token gốc.
- Vấn đề là: Hashcat hoạt động bằng cách brute-force dựa trên từ điển (Dictionary) hoặc quy tắc tạo mật khẩu của con người. Refresh Token là dữ liệu chuỗi 256-bit tạo bởi thuật toán `crypto.randomBytes(32).toString('hex')`.
- Không gian mẫu là `16^64` (một con số lớn hơn số nguyên tử trong vũ trụ quan sát được). Không có hệ thống siêu máy tính nào trên thế giới có khả năng brute-force hay đảo ngược được hàm SHA256 với không gian đầu vào lớn như vậy. Dữ liệu trong Redis an toàn tuyệt đối.
</details>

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

<details>
<summary><b>Q16.1: Tại sao Set mà không phải Hash? Hash với permission làm field có O(1) HEXISTS không?</b></summary>

**Set vs Hash cho Membership Check**
Cả Set (`SISMEMBER`) và Hash (`HEXISTS`) đều cho thời gian tra cứu là O(1). Tuy nhiên, ta chọn Set vì:
- **Ngữ nghĩa (Semantics):** Dữ liệu của chúng ta là "Tập hợp các quyền" (A collection of unique items), hoàn toàn khớp với định nghĩa của Set. Hash được thiết kế để lưu Object (Key-Value pairs), việc gán Value thành `'1'` chỉ là một dạng workaround.
- **Tiện ích:** Redis Set hỗ trợ sẵn các toán tử tập hợp cực mạnh như `SINTER` (giao), `SUNION` (hợp), `SDIFF` (hiệu) rất hữu ích nếu sau này cần tính toán quyền hạn mix giữa nhiều roles khác nhau.
</details>

<details>
<summary><b>Q16.2: Hierarchy collapse (ADMIN tự động có SELLER+USER permissions) được làm ở cache write-time. Tại sao không làm ở read-time (check cascade)?</b></summary>

**Write-time vs Read-time Computation**
Trong bài toán RBAC, tỷ lệ Đọc (Check quyền) lớn hơn tỷ lệ Ghi (Cấp quyền) hàng triệu lần.
- Nếu làm ở **Read-time (Check cascade):** Khi API check xem Admin có quyền `create_product` không, code phải lội ngược từ Admin -> tìm các role con (Seller, User) -> Check từng role. Rất tốn CPU và I/O.
- Làm ở **Write-time (Hierarchy collapse):** Khi ghi vào Cache, ta tính toán phẳng (flatten) toàn bộ cây phân quyền. `perms:ADMIN` sẽ chứa đủ 100 quyền của nó và mọi role con. Khi check ở Read-time chỉ tốn đúng 1 phép tính O(1). Tối ưu tuyệt đối cho Hot Path.
</details>

<details>
<summary><b>Q16.3: TTL 1 giờ có hợp lý không? Nếu admin thêm permission mới, user phải đợi 1 giờ mới thấy?</b></summary>

**Vấn đề Cache Stale**
TTL 1 giờ là lớp bảo vệ dự phòng (Safety net) để giải phóng RAM cho những role không ai xài. Nó KHÔNG phải là cơ chế làm mới dữ liệu chính.
Hệ thống sử dụng cơ chế **Active Invalidation**. Khi Admin thêm/bớt permission trong DB, API sửa DB sẽ chủ động gọi lệnh `DEL perms:{ROLE}`. Ở request ngay sau đó của User, cache sẽ bị miss và tự động fetch data mới nhất từ DB lên. Không có độ trễ 1 giờ.
</details>

<details>
<summary><b>Q16.4: Invalidate cache dùng `DEL perms:ADMIN` cũng phải DEL `perms:SELLER` nếu SELLER là con của ADMIN. Tại sao?</b></summary>

**Sự liên kết trong Cây Phân Quyền (RBAC)**
Do áp dụng Hierarchy collapse (Q16.2), quyền của Role cha bao trùm Role con.
Nhưng nếu Role con (`SELLER`) được cấp thêm một quyền mới, thì Role cha (`ADMIN`) cũng mặc nhiên sở hữu quyền mới đó.
Vì vậy, khi sửa quyền của SELLER, ta phải Invalidate cache của chính SELLER, VÀ của toàn bộ các Role cha/ông nội nằm phía trên nó trong cây phân quyền. Nếu không, Admin sẽ bị mất quyền truy cập vào tính năng mới của Seller cho đến khi hết TTL 1 giờ.
</details>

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

<details>
<summary><b>Q17.1: Tại sao cần cả L1 + L2 + Pub/Sub? Nếu chỉ L2 (Redis) thì sao?</b></summary>

**Bài toán Hot Key và Network I/O**
Feature Flag được check ở **mọi request**, đôi khi nhiều lần trong cùng 1 request.
- Nếu **chỉ dùng L2 (Redis):** Một app có 10k RPS sẽ dội 10k đến 30k lệnh `HGET` lên Redis mỗi giây chỉ để check flag. Tốn 1-2ms RTT cho mỗi check, cộng dồn lại làm tăng đáng kể latency của API. Quan trọng hơn, Redis sẽ nghẽn cổ chai CPU (Hot Key Problem) vì tất cả cùng đập vào 1 key `feature:flags:v1`.
- **Thêm L1 (Memory Map):** RTT giảm xuống 0ms, Redis không bị tải.
- **Thêm Pub/Sub:** Đóng vai trò cầu nối thông báo cho toàn bộ các pod App Server (L1) ngay lập tức xóa Map local đi khi có Admin tắt/bật flag.
</details>

<details>
<summary><b>Q17.2: Nếu Pub/Sub message bị drop (network blip), 1 pod không nhận được invalidation. Hậu quả? Mitigation?</b></summary>

**Hậu quả khi mất gói tin Pub/Sub**
Redis Pub/Sub là "Fire and Forget" (Không có Ack, không lưu trữ). Nếu lúc message Invalidate được bắn đi mà Pod A đang bị giật lag mạng, Pod A sẽ vĩnh viễn dùng cờ cũ.
*Hậu quả:* Hệ thống bị "ngáo" (Inconsistent State). 9 Pod chạy code mới, 1 Pod vẫn bắt user chạy luồng code cũ.

**Mitigation (Giảm thiểu rủi ro):**
Lớp L1 được gán một mức TTL (ví dụ: dùng `lru-cache` với TTL = 30s hoặc 1 phút). Dù lỡ mất message Pub/Sub, thì sau tối đa 1 phút, Pod A cũng sẽ tự động xóa L1 và lấy bản mới từ L2/DB xuống. Chấp nhận inconsistency trong một khoảng thời gian ngắn.
</details>

<details>
<summary><b>Q17.3: Latency đồng bộ giữa các pods qua Pub/Sub là bao nhiêu? Có thể chấp nhận stale 12ms không?</b></summary>

**Độ trễ phân tán (Distributed Latency)**
Tốc độ lan truyền của Redis Pub/Sub trong cùng nội bộ VPC/Subnet là cực nhanh, thường dưới `1ms`. Tuy nhiên, thời gian NodeJS event-loop bắt được message, xử lý và xóa Map có thể tốn thêm vài ms. Tổng cộng độ trễ có thể rơi vào khoảng `2ms - 15ms`.
- **Có chấp nhận được không? CÓ**. Trong thực tế, việc tắt/bật một tính năng cho hàng triệu người không thể đòi hỏi tính đồng bộ tuyệt đối mức Microsecond. Việc có vài chục request lọt vào luồng cũ trong chớp mắt 12ms đó không gây tác động nghiêm trọng về mặt Business.
</details>

<details>
<summary><b>Q17.4: Negative cache lưu ở L1 Set. Nếu admin TẠO flag mới cùng tên sau khi bị negative-cache, làm sao detect?</b></summary>

**Vấn đề với Negative Cache (Cache những thứ không tồn tại)**
Khi code check flag `NEW_UI` nhưng DB không có, ta lưu chữ `NEW_UI` vào `l1Negative` để các request sau không gọi DB nữa.
- 5 phút sau Admin ấn nút tạo cờ `NEW_UI` ở trên Dashboard.
- **Cách detect:** Khi hàm tạo flag được gọi, nó cũng kích hoạt hàm `invalidate(name, action)`. Hàm này sẽ broadcast một message Pub/Sub báo "Flag NEW_UI vừa update". Tất cả các Pods nhận được message sẽ tự động xóa chữ `NEW_UI` khỏi tập `l1Negative` của chúng. Request tiếp theo sẽ lọt qua, xuống L2 và DB để kéo bản xịn về.
</details>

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

<details>
<summary><b>Q18.1: Tại sao Pipeline mà không phải Lua? Trade-off giữa 2 cách?</b></summary>

**Pipeline vs Lua Script trong Rate Limiting**
- **Trade-off:**
  - `Lua`: Đảm bảo Atomic tuyệt đối 100%. Rất tốt nhưng đòi hỏi viết script, maintain file `.lua`, khó debug.
  - `Pipeline`: Cực kỳ dễ code, chuẩn TypeScript, tốc độ gộp gói tin mạng (1 RTT) tương đương Lua. NHƯNG nó không Atomic (có thể bị Race Condition siêu nhỏ nếu các lệnh của user khác chèn vào giữa).
- **Lý do chọn Pipeline:** Rate Limit không phải là giao dịch tiền bạc (như Stock ở Kỹ thuật 1). Việc sai số 1-2 request (cho user vượt rào thêm 1 req lúc kẹt xe) không làm sập hệ thống. Ưu tiên sự đơn giản, dễ bảo trì của codebase thay vì nhồi nhét quá nhiều Lua scripts.
</details>

<details>
<summary><b>Q18.2: Member = `{timestamp}-{random}` tại sao cần random? Nếu 2 request cùng millisecond từ cùng user thì sao?</b></summary>

**Bản chất của Sorted Set**
Redis `ZSET` yêu cầu các Member phải **Unique (Duy nhất)**.
Nếu ta chỉ dùng `{timestamp}` làm member, và user bắn 2 request đến cùng một mili-giây (rất phổ biến do HTTP/2 Multiplexing), hai request này sẽ có cùng timestamp.
Khi gọi `ZADD key timestamp timestamp`, Redis thấy Member (là timestamp) đã tồn tại, nó sẽ update Score (cũng là timestamp) thay vì tạo thêm dòng mới. Kết quả: Rate limit đếm hụt (2 request nhưng chỉ tính là 1).
Việc thêm `-Math.random()` đằng sau đảm bảo mỗi request là một Member duy nhất, giúp `ZCARD` đếm chính xác số lượng thực tế.
</details>

<details>
<summary><b>Q18.3: `ZREMRANGEBYSCORE` xóa entries cũ. Nếu có 1 triệu entries trong key (rate limit cao), operation này tốn bao nhiêu?</b></summary>

**Hiệu năng của ZREMRANGEBYSCORE**
Độ phức tạp thuật toán của `ZREMRANGEBYSCORE` là **O(log(N) + M)**, với N là tổng số phần tử trong ZSET và M là số lượng phần tử bị xóa.
- Nếu Rate Limit là 1 triệu requests / phút (rất phi thực tế cho 1 single key IP/User, thường chỉ vài chục), ZSET sẽ có 1 triệu phần tử. `log(1M) ~ 20` operations, xóa đi M phần tử cũ.
- Redis phải tốn memory allocation để xóa. Nếu M lên đến hàng trăm nghìn, thao tác này sẽ **Block Thread** của Redis, gây nghẽn toàn bộ server (Latency Spikes).
- Do đó: Pattern ZSET Sliding Window **CHỈ NÊN DÙNG** cho các rate limit nhỏ (dưới 1000 req / window). Với Rate Limit cực lớn, phải chuyển sang thuật toán Sliding Window Counter hoặc Token Bucket.
</details>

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

<details>
<summary><b>Q19.1: Tại sao client truyền `now` (timestamp từ app) thay vì `redis.call('TIME')` trong Lua? Lợi ích cụ thể?</b></summary>

**Tính Deterministic của Lua Script**
Như đã giải thích ở Nhóm 1, gọi hàm `TIME` bên trong Lua sẽ phá vỡ quy tắc Deterministic (Kết quả script phải luôn giống nhau trên mọi bản sao). Ở các phiên bản Redis cũ, gọi `TIME` rồi ghi data sẽ văng lỗi.
Mặc dù Redis 7.0+ đã nới lỏng bằng chế độ Effects Replication, practice tốt nhất, an toàn nhất vẫn là App Server tự đo thời gian rồi truyền vào dạng biến số tĩnh (`ARGV`). Lúc này, cả Master và Replica đều thao tác trên một con số timestamp cố định được khóa cứng ngay từ đầu, loại bỏ hoàn toàn nguy cơ data divergence.
</details>

<details>
<summary><b>Q19.2: `PEXPIRE` = `(capacity / rate) * 1000 * 2`. Tại sao × 2? Nếu × 1.5 thì sao?</b></summary>

**Bảo vệ Key Lifecycle**
Công thức `(capacity / rate) * 1000` tính ra **thời gian để bucket đầy lại 100%**. (Ví dụ: sức chứa 10, rate 1 token/s -> cần 10 giây).
- **Tại sao phải set TTL?** Nếu người dùng không truy cập nữa, hệ thống phải dọn dẹp key này đi để giải phóng RAM.
- **Tại sao × 2 (hoặc 1.5)?** Nó cung cấp một buffer an toàn. Nghĩa là bucket đã đầy được một lúc lâu (gấp đôi thời gian nạp) mà vẫn chưa có ai xài. Lúc đó, ta có thể an toàn xóa key đi. Nếu user quay lại sau, hệ thống cấp key mới (bắt đầu ở mức đầy 100%), trải nghiệm của user không có sự khác biệt (vì đằng nào để yên thì nó cũng đã đầy).
- Nhân 1.5 hay 2 đều được, miễn là hệ số lớn hơn 1 để đảm bảo logic không cắt ngang lúc bucket đang trong trạng thái hồi phục.
</details>

<details>
<summary><b>Q19.3: Token bucket vs Leaky bucket khác nhau thế nào? Khi nào nên dùng cái nào?</b></summary>

**Sự khác biệt cốt lõi**
- **Token Bucket (Cái xô đựng thẻ):** Nước vào liên tục, Request rút thẻ. Điểm mạnh: Cho phép **Burst**. Nếu xô đang đầy 100 thẻ, người dùng có thể gửi ùn 100 request trong 1 giây, hệ thống vẫn pass hết. Phù hợp cho API User Facing (để web load ảnh, tài nguyên cùng lúc không bị chặn gắt).
- **Leaky Bucket (Cái xô lủng đáy):** Request rớt vào xô, xô nhỏ giọt ra với tốc độ cố định. Điểm mạnh: **Constant Output Rate**. Dù user ném vào 100 request cùng lúc, nó rớt vào xô, xô vẫn chỉ bơm từng request một xuống hệ thống lõi với tốc độ 1 req/giây. Phù hợp cho Message Queue, Background Worker để bảo vệ Database tuyệt đối (không bao giờ có burst).
</details>

<details>
<summary><b>Q19.4: `HMSET` deprecate từ Redis 4.0, khuyến nghị dùng `HSET` (multi-field). Tại sao code này vẫn dùng HMSET?</b></summary>

**Khả năng tương thích (Backward Compatibility)**
Redis 4.0 hợp nhất `HMSET` vào lệnh `HSET` (cho phép HSET truyền nhiều cặp key-value cùng lúc). Lệnh `HMSET` bị đánh dấu deprecated nhưng không bị gỡ bỏ để tránh phá vỡ các hệ thống cũ.
Trong script Lua, việc dùng `HMSET` đôi khi vẫn tồn tại vì thói quen của người viết (Copy/paste từ các template cũ) hoặc để tương thích với các driver Redis cực cũ chưa cập nhật syntax. Tuy nhiên, ở các dự án mới tinh, việc đổi dòng lệnh thành `redis.call('HSET', KEYS[1], 'tokens', tokens, 'updated', now)` là hoàn toàn đúng đắn và nên làm để codebase chuẩn chỉ.
</details>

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

<details>
<summary><b>Q20.1: 60s TTL có hợp lý không? Dashboard thường xem real-time, stale 60s có gây UX issue?</b></summary>

**Khái niệm "Real-time" trong UX**
Dashboard tổng hợp số liệu (Aggregated Data) không bao giờ cần real-time đến từng giây đối với con người.
Việc hiển thị "Đơn chờ duyệt: 154" trễ 60s hoàn toàn không làm sai lệch hoạt động vận hành của Seller. Khi họ bấm vào chi tiết danh sách đơn, lúc đó API kéo data thực tế (không cache) mới là thứ quan trọng.
Đổi lại sự kiện nhẫn 60 giây đó, Database được cứu khỏi việc phải thực hiện hàm `COUNT(*)` đắt đỏ liên tục mỗi lần user F5 trình duyệt. Đây là trade-off rất xuất sắc.
</details>

<details>
<summary><b>Q20.2: Tại sao không dùng write-through (update cache mỗi khi có order transition)? Trade-off?</b></summary>

**Write-through vs TTL Invalidation**
- Nếu dùng Write-through: Mỗi khi có 1 đơn hàng chuyển sang trạng thái "Đã thanh toán", ta lấy JSON từ cache ra, cộng `paid: +1`, rồi cất vào lại. 
- *Trade-off:* 
  1. Race condition cực kỳ rủi ro: Hai đơn hàng cập nhật cùng mili-giây sẽ dẫm chân lên nhau ghi đè làm sai lệch con số tổng. (Trừ khi phải viết code khóa Lock phức tạp).
  2. Ghi vô ích: Có thể order nổ liên tục 100 đơn/phút, hệ thống update cache hì hục 100 lần, nhưng Seller lại... đang ngủ, không hề mở trang Dashboard. (Cache trashing).
- Do đó, dùng TTL + Invalidation bằng lệnh `DEL` (Active Invalidation) là phương pháp lazy, nhàn nhã và đáng tin cậy nhất.
</details>

<details>
<summary><b>Q20.3: Nếu Redis fail, fallback là gì? Có nên throw error hay trả stale data?</b></summary>

**Fail Soft Strategy**
Khác với Authentication bắt buộc phải Fail Closed. Với Dashboard Statistics (Tính năng nice-to-have), ta phải dùng chiến lược **Fail Soft**.
- Nếu Redis báo lỗi (Timeout, Server Down), ta `catch` lỗi đó lại, in một dòng Log Warning, và trỏ luồng xử lý chạy thẳng xuống Database để `COUNT()` và trả về cho User.
- UX không bị ảnh hưởng (dữ liệu vẫn đúng).
- Về phía Server, DB sẽ bị dội tải (Degraded Performance) nhưng ít nhất dịch vụ kinh doanh không bị sập hoàn toàn.
</details>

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

<details>
<summary><b>Q21.1: Tại sao cần 2 lớp cache (popular + per-prefix + per-query)? Mỗi lớp giải quyết vấn đề gì?</b></summary>

**Phân tách vòng đời Dữ liệu**
- **Lớp 1 (Popular):** Một cục mảng bự (Top 200 từ khóa). Nặng nề, lấy từ DB thông qua hàm gom nhóm phức tạp. Nó rất chậm nên chỉ cần tính 1 lần mỗi giờ. Chứa "nguyên liệu thô".
- **Lớp 2 (Per-prefix):** Cache từng cụm từ gõ dở dang (ví dụ: gõ chữ `ip`, gợi ý ra `iphone 15`, `ipad`). Đây là kết quả của việc dùng thuật toán nhặt mảng thô (Lớp 1) đem đi Lọc (Filter). Lớp này đáp ứng với tốc độ gõ phím của User (từng keystroke), yêu cầu độ trễ phải < 10ms. Nó lưu sẵn kết quả đã chế biến.
- Hai lớp hoạt động kiểu Phễu: Lớp 1 cung cấp Data lớn (Chậm, Dày), Lớp 2 chặt nhỏ Data ra để phục vụ tận miệng User (Nhanh, Tức thì).
</details>

<details>
<summary><b>Q21.2: Cache key versioned `v1` — khi nào rotate sang `v2`? Cách rotate an toàn?</b></summary>

**Versioned Cache Strategy**
Chữ `v1` trong `search:popular:v1:top20` gọi là Cache Versioning.
- **Khi nào Rotate:** Ta nâng lên `v2` khi ta thay đổi Cấu trúc (Schema) của Data lưu bên trong JSON. Ví dụ, bản `v1` lưu mảng `["iphone", "samsung"]`. Giờ team Product muốn hiển thị thêm tag, ta đổi thành object: `[{"kw": "iphone", "tag": "hot"}]`.
- **Tại sao an toàn:** Nếu ta đè lên key cũ, code bản cũ (đang deploy dang dở) đọc trúng JSON Object sẽ crash ngay lập tức vì nó mong đợi Array of Strings. Việc đổi key sang `v2` giúp Code mới đọc ghi key mới, Code cũ đọc ghi key cũ. Hai phiên bản sống chung hòa bình trong quá trình Blue-Green Deployment.
</details>

<details>
<summary><b>Q21.3: Per-prefix cache TTL 5 phút. Nếu popular queries thay đổi (có query mới nổi lên), user sẽ thấy data cũ. Có nên TTL ngắn hơn?</b></summary>

**Đánh đổi giữa Độ "Tươi" (Freshness) và Hiệu năng**
- TTL 5 phút có nghĩa là nếu có một hot trend bùng nổ, tối đa 5 phút sau hệ thống gợi ý mới cập nhật nó.
- **Có nên ngắn hơn không (ví dụ 10 giây)?** Không cần thiết. Từ khóa tìm kiếm e-commerce (ngoại trừ Breaking News của hệ thống báo chí) thường thay đổi theo chu kỳ ngày (Day-night cycle) hoặc sự kiện campaign. Độ trễ 5 phút để một trend nổi lên bảng xếp hạng gợi ý là hoàn toàn có thể chấp nhận được. Gọt TTL xuống quá ngắn chỉ bào mòn CPU của Nodejs trong việc Regex Filter mảng Lớp 1 một cách vô nghĩa.
</details>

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

<details>
<summary><b>Q22.1: Phân tích sự khác nhau giữa KEYS và SCAN. Khi nào được dùng KEYS trong production?</b></summary>

**BLOCKING vs NON-BLOCKING**
- `KEYS *`: Tìm kiếm và quét qua TẤT CẢ các key trong RAM (O(N)). Trong lúc quét, Redis (vì là single-thread) sẽ **đứng hình hoàn toàn** (Blocking). Nếu bạn có 10 triệu keys, một lệnh `KEYS` có thể đóng băng Server trong vài giây. Các request mua hàng khác sẽ bị timeout và nổ tung.
- `SCAN`: Quét mảng hash table của Redis theo từng khối nhỏ (Cursor-based Iterator). Redis quét 1 chút -> trả về cursor -> nhảy sang phục vụ request khác -> quét tiếp khi được gọi lại. KHÔNG BAO GIỜ BLOCK SERVER.
- **Khi nào dùng KEYS trong production?** TUYỆT ĐỐI KHÔNG BAO GIỜ. Lệnh `KEYS` thường bị chặn (`rename-command KEYS ""`) bởi các DBA để phòng trừ lập trình viên lỡ tay gõ nhầm.
</details>

<details>
<summary><b>Q22.2: `COUNT 200` là hint hay guarantee? Redis có thể trả ít hơn hoặc nhiều hơn không?</b></summary>

**Bản chất của tham số COUNT trong SCAN**
`COUNT` chỉ là một lời Gợi ý (Hint) cho Redis về số lượng bucket (ngăn xếp trong hash table) mà nó nên kiểm tra trong một vòng quét, chứ không phải là Guarantee (Sự đảm bảo) về số keys trả về.
- Redis có thể trả về **nhiều hơn 200 keys**: Nếu 1 bucket có chứa danh sách liên kết dài (hash collision) và Redis lỡ quét trúng bucket đó, nó sẽ gom hết ra.
- Redis có thể trả về **0 keys (ít hơn 200)**: Dù mảng kết quả rỗng, nhưng `cursor` trả về khác 0 thì client vẫn phải quét tiếp. Điều này do bucket đang duyệt không chứa key nào match pattern.
</details>

<details>
<summary><b>Q22.3: Tại sao batch DEL 100 keys/lần? Nếu DEL 1 lần 1000 keys có sao không?</b></summary>

**Tránh Blocking ở lệnh DEL**
Mặc dù `SCAN` không block, nhưng khi ta gom danh sách keys lại và gọi lệnh xóa `DEL key1 key2 ... key1000`, thì lệnh `DEL` lại có thể gây block (đặc biệt nếu key chứa Hash/Set/ZSet quá lớn).
- Nếu xóa 1000 keys String cùng lúc thì thường không sao (vài ms).
- Nhưng nếu 1 trong 1000 keys đó là một cái Set bự chứa 5 triệu elements, lệnh `DEL` sẽ block Redis.
- Batch 100 keys/lần là một con số an toàn để cắt nhỏ thời gian xử lý I/O, giúp Redis có khoảng nghỉ để phục vụ request khác. (Nếu cần xóa cấu trúc lớn không block, Redis 4.0+ cung cấp lệnh `UNLINK`).
</details>

<details>
<summary><b>Q22.4: Trong khi SCAN đang chạy, có thể có key mới được tạo match pattern. Làm sao đảm bảo cleanup hết?</b></summary>

**Tính Nhất Quán (Consistency) của SCAN**
SCAN là một quá trình lặp dài hơi. Trong vài giây bạn đang SCAN, app vẫn đang thêm key mới. 
- **Theo tài liệu của Redis:** SCAN đảm bảo các keys tồn tại từ đầu đến cuối quá trình scan sẽ CHẮC CHẮN được quét qua. Những keys được tạo ra *trong lúc* đang scan có thể được trả về hoặc không.
- **Làm sao đảm bảo cleanup hết?** Bản chất của Background Garbage Collector là ta không cần thiết phải "sạch bong không tì vết" ngay lập tức. Nếu một key mới lọt lưới ở chu kỳ dọn rác lần này, nó sẽ được vớt lên và xóa ở chu kỳ dọn rác của cronjob 1 tiếng sau. Vận hành Production chấp nhận sự không trọn vẹn nhất thời để đổi lấy sự an toàn tổng thể.
</details>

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

<details>
<summary><b>Q23.1: Tại sao SCAN mỗi 30s mà không phải 5s? Trade-off giữa freshness vs overhead?</b></summary>

**Chu kỳ thu thập Metrics**
- Thu thập metrics tốn CPU và Network (App gọi `SCAN`, kéo hàng nghìn keys về Nodejs, tính toán, giữ trong RAM cho Prometheus lấy).
- Nếu scan mỗi 5s: Overhead quá nặng, đặc biệt khi event sale đang nóng, ta cần dành I/O cho việc bán hàng chứ không phải cho monitor.
- Nếu scan 30s: Chấp nhận độ trễ (stale) khi hiển thị trên biểu đồ Grafana. Đây là tiêu chuẩn ngành (chu kỳ scrape của Prometheus thường là 15s hoặc 30s).
</details>

<details>
<summary><b>Q23.2: Nếu có 1000 active campaigns, mỗi lần scan mất bao lâu? Có cần optimize không?</b></summary>

**Scale vấn đề SCAN**
Nếu có 1000 campaign, mỗi chiến dịch 10 sản phẩm -> 10,000 keys stock. SCAN 10,000 keys với count 200 tốn khoảng 50 lượt gọi mạng. Nodejs mất khoảng 100-200ms để hoàn thành hàm này. Hoàn toàn vô hại.
*Tối ưu nếu lên 1 triệu keys:* Lúc này hàm SCAN sẽ mất vài giây. Không nên SCAN nữa. Ta đổi qua Pattern: App sẽ bắn Event (qua Pub/Sub hoặc Kafka) "Stock vừa đổi thành 50" -> 1 service gom metrics riêng đứng nghe và update vào memory local.
</details>

<details>
<summary><b>Q23.3: Stale metrics (30s) có thể che giấu vấn đề nghiêm trọng không? Khi nào cần real-time?</b></summary>

**Giới hạn của Observability có độ trễ**
30 giây là một "mùa thu" trong hệ thống Flash Sale (đơn hàng vèo vèo).
Nếu lỗi phát sinh (chết kết nối DB, redis hết RAM) và hệ thống bắt đầu nổ lỗi 500, biểu đồ Stock Remaining trên Grafana sẽ đi ngang trong 30 giây rồi mới gãy. Điều này có thể làm DevOps chậm chân 30 giây.
*Tuy nhiên*, Stock Metrics là metrics mang tính "Business" (Theo dõi bán được bao nhiêu). Còn các lỗi chết người (Lỗi 500) được đếm bằng interceptor ở tầng Network (HTTP Requests) và đẩy qua Prometheus ngay tắp lự. Ta dùng đúng công cụ cho đúng việc.
</details>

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

<details>
<summary><b>Q24.1: Phân tích race condition khi instance A acquire lock, chạy quá lâu (>TTL), B acquire lock mới, A finish và DEL → xóa nhầm lock của B. Mitigation?</b></summary>

**Vấn đề Xóa Nhầm Lock (Lock Stealing/Accidental Release)**
- T0: Pod A lấy Lock thành công (Value="A", TTL=5 phút). Bắt đầu làm task.
- T1: Task quá nặng, 6 phút mới xong. Do quá 5 phút, Redis tự xóa Lock.
- T2 (Lúc phút thứ 5:01): Pod B lấy Lock thành công (Value="B", TTL=5 phút). Bắt đầu làm task y hệt. (Lúc này xảy ra 2 task chạy song song -> Lỗi Business).
- T3 (Lúc phút thứ 6:00): Pod A xong việc, nhắm mắt gọi `DEL key`. Redis xóa Lock "B" của Pod B.
- T4: Pod C bay vào múc Lock, vì Lock B đã bị A xóa oan uổng. Lại lặp vòng lặp.

**Mitigation (Cách sửa):**
1. Gán Value của Lock là `instance_id` (VD: UUID của Pod A).
2. Khi muốn giải phóng Lock, cấm dùng `DEL` thẳng. Phải dùng Lua Script kiểm tra: `Nếu GET(key) == 'A' thì mới được DEL(key)`. (Pattern A ở trên).
</details>

<details>
<summary><b>Q24.2: Tại sao 3 services cùng dùng pattern cron lock nhưng 2 dùng DEL đơn giản, 1 dùng Lua? Có inconsistency không?</b></summary>

**Đánh đổi (Trade-off) theo Nghiệp Vụ**
Sự inconsistency này là cố ý (Deliberate Design):
- `payment-expiry`: Xóa đơn hàng hết hạn, trả lại Stock. Rất nhạy cảm về Data (Nếu 2 pod cùng trả Stock sẽ làm Oversell). Task này tốn CPU tính toán. Bắt buộc dùng Lua để chống "Xóa nhầm lock".
- `order-auto-complete` / `garbage-collector`: Đổi trạng thái đơn cũ thành Hoàn thành, Xóa ảnh nháp. Đây là các job chạy Idempotent (Chạy đè 2 lần kết quả vẫn ra giống nhau). Task nhẹ hều, chạy 2-3s là xong. Code dùng `DEL` đơn giản cho dễ đọc, vì xác suất task kéo dài qua TTL (5 phút) là 0%.
</details>

<details>
<summary><b>Q24.3: Redlock (Redis distributed lock algorithm) có phải silver bullet không? Tại sao Martin Kleppmann controversial về Redlock?</b></summary>

**Sự Tranh Cãi về Redlock**
Redlock là thuật toán lấy Lock trên 5 node Redis độc lập (Đa số quá bán đồng ý thì lấy Lock).
- Kleppmann chỉ ra rằng thuật toán phụ thuộc quá nhiều vào Thời gian hệ thống (NTP Clock synchronization). Nếu 1 Node Redis bị trôi đồng hồ (Clock drift), TTL sẽ hết hạn sớm, làm hỏng Lock.
- Nếu Pod NodeJS bị Pause (Garbage Collection Pause của V8) ngay lúc vừa lấy xong Redlock, thời gian ngưng đọng làm Redlock trôi qua mất. Lúc tỉnh dậy, NodeJS cứ ngỡ mình vẫn cầm Lock.
- Kết luận: Redlock an toàn hơn Single-node SETNX, nhưng KHÔNG an toàn tuyệt đối 100%. Với E-commerce flash sale, dùng Single-node SETNX + PostgreSQL làm rào chắn cuối cùng (Unique Constraint) là đủ tốt và nhanh gọn hơn.
</details>

<details>
<summary><b>Q24.4: Tại sao không dùng `crontab` trên OS thay vì cron trong app? So sánh?</b></summary>

**Quản lý Vận Hành (Ops)**
- Dùng `crontab` OS: Cần viết file `.sh`, ssh vào máy chủ, gọi API bằng cURL. Khó debug, khó xem log, khi scale ra Kubernetes thì không biết đặt crontab ở container nào. (Khái niệm CronJob của K8s thì xài được).
- Dùng Cron trong App (NestJS `@Cron`): Logic và mã nguồn gom chung 1 chỗ. Tái sử dụng được Service layer, Logger, Database connection pool. Trừu tượng hóa hoàn hảo. Đó là lý do mọi framework hiện đại đều gom Cron vào code thay vì dùng OS.
</details>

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

<details>
<summary><b>Q25.1: Tại sao SUBSCRIBE là blocking? Redis client thường xử lý mode này như thế nào?</b></summary>

**Trạng thái Connection (Subscribe Mode)**
Khi gửi lệnh `SUBSCRIBE channel1`, TCP socket giữa App và Redis chính thức chuyển sang chế độ Streaming (Nghe ngóng liên tục). Lúc này, connection mất khả năng xử lý giao thức request-response thông thường. Nếu bạn cố ép nó `GET key` vào connection đó, Redis sẽ quăng lỗi.
- **Client NodeJS (ioredis):** Bắt buộc bạn phải dùng hàm `.duplicate()` để rẽ nhánh tạo ra một TCP socket riêng biệt dành riêng cho việc ngồi lỳ ở trạng thái Listening.
</details>

<details>
<summary><b>Q25.2: Connection pool thường có 10-20 connections. Nếu mỗi Pub/Sub consumer chiếm 1 connection riêng, làm sao scale khi cần 50 channels?</b></summary>

**Cách NodeJS Redis Client xử lý Channels**
NodeJS client không tạo 50 connections cho 50 channels.
Khi bạn gọi `subscriber.subscribe('chanA')`, connection số 2 rơi vào mode blocking.
Khi bạn tiếp tục gọi `subscriber.subscribe('chanB')`, thư viện `ioredis` sẽ KHÔNG tạo TCP socket thứ 3. Nó tiếp tục tái sử dụng connection số 2 và bảo Redis "Ê, gửi luôn cả message của chanB qua cái đường ống tao đang ngồi sẵn đây nè".
-> 1 Connection Subscribe có thể nghe hàng ngàn Channels cùng lúc. Rất nhẹ.
</details>

<details>
<summary><b>Q25.3: PSUBSCRIBE `flash:*` (pattern subscribe) — rủi ro gì? Có nên dùng trong production?</b></summary>

**Hiệu năng của Pattern Matching**
`PSUBSCRIBE` bắt Redis chạy thuật toán khớp chuỗi (Regex/Pattern) mỗi khi có 1 message sinh ra trên MỌI channels khác. Nếu bạn có 1 triệu channel, và 1 message nổ ra, Redis phải check coi message đó có khớp với pattern `flash:*` hay không. Tốn CPU O(N) theo số lượng pattern.
Production KHÔNG NÊN xài `PSUBSCRIBE` trừ khi lượng pattern rất nhỏ hoặc traffic cực thấp. Tốt nhất là Publish chỉ đích danh channel `flash:camp1`, `flash:camp2`.
</details>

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

<details>
<summary><b>Q26.1: Phân biệt liveness vs readiness probe trong Kubernetes. Hậu quả gì nếu nhầm lẫn?</b></summary>

**Hai khái niệm sống còn của K8s**
- **Readiness (Sẵn sàng):** "Tôi có thể nhận khách không?". Nếu Readiness fail (vd: Redis/DB rớt mạng), K8s sẽ **ngắt luồng traffic** từ Load Balancer vào Pod này, nhưng để nguyên cho Pod sống. Khách vào sẽ được điều phối qua Pod khác (nếu pod khác vẫn nối DB được).
- **Liveness (Sinh tồn):** "Tôi có bị kẹt/crash không?". Nếu Liveness fail (vd: Nodejs tràn RAM, deadlock), K8s sẽ **RÚT DÂY ĐIỆN VÀ KHỞI ĐỘNG LẠI (Restart)** cái Pod.

*Hậu quả khi nhầm lẫn:* Nếu bạn đưa Redis check vào Liveness. Lỡ Redis Cloud (AWS ElastiCache) bảo trì rớt mạng chớp nhoáng 5 giây. Liveness fail -> K8s sẽ restart 100 con Pod Nodejs của bạn cùng lúc. Đến khi Redis có mạng lại, hệ thống của bạn vẫn nằm bẹp vì 100 con Pod đang bận start-up lại tốn 20s. Bão 502 Bad Gateway!
</details>

<details>
<summary><b>Q26.2: Nếu Redis fail, pod không ready → K8s remove khỏi LB. Khi nào Redis recover, pod ready trở lại?</b></summary>

**Cơ chế Auto-recover của K8s**
Probe của K8s là dạng Polling (Liên tục gõ cửa mỗi 5s hoặc 10s).
Khi Redis rớt -> K8s gọi `/health/ready` -> trả về 503 (Fail) -> K8s gỡ Pod khỏi LB.
5s sau, 10s sau, 15s sau K8s vẫn miệt mài gọi `/health/ready` (Dù pod đã bị gỡ LB). Đến khi Redis có điện lại, hàm `.ping()` chạy thành công -> trả về 200 (Success) -> K8s mỉm cười và tự động gắn lại Pod vào LB, traffic lại ùa vào. Mọi thứ hàn gắn hoàn hảo không cần human touch.
</details>

<details>
<summary><b>Q26.3: `readiness.markNotReady()` được gọi khi nào? Trong shutdown flow nào?</b></summary>

**Graceful Shutdown**
Khi K8s muốn thu hồi hoặc scale down 1 Pod, nó sẽ bắn tín hiệu `SIGTERM` vào NodeJS process.
Nếu ta bắt sự kiện `SIGTERM` này, hành động ĐẦU TIÊN là gọi `readiness.markNotReady()`.
Làm vậy để báo cáo xạo với K8s rằng "Tui bệnh rồi", K8s sẽ lập tức gạt Pod ra khỏi LB, chặn request mới bay vào.
Sau đó, NodeJS có 30 giây rảnh rỗi để xử lý nốt các Request đang kẹt chưa trả lời, đóng connection Database, tắt file streams một cách êm đẹp trước khi bị rút điện tử hình. Chống rớt giao dịch đang làm dở (Draining).
</details>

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

<details>
<summary><b>Q27.1: 15 phút có hợp lý không? Stripe dùng 5 phút, Google dùng 1 giờ. Có guideline chung nào không?</b></summary>

**Xác định Cửa sổ Nhạy Cảm (Sensitive Window)**
Không có con số "One-size-fits-all", nó phụ thuộc vào Domain:
- **Ngân hàng/Thanh toán (Stripe, Paypal):** Cực kỳ nhạy cảm. Rời mắt khỏi màn hình là mất tiền. Window chỉ 5 phút.
- **Mạng xã hội/Tiện ích (Google, Github):** Rủi ro thấp hơn. Đòi hỏi nhập pass liên tục gây khó chịu cực độ (Friction). Window thường là 1 giờ - 3 giờ (riêng Github bắt nhập mật khẩu lại cho các thao tác đổi repo name).
- **Thương mại điện tử (Dự án này):** Đứng giữa 2 thái cực. 15 phút là con số hợp lý (bằng đúng TTL của Access Token) để ngăn ai đó xài máy tính bạn lúc bạn đi vệ sinh để đổi địa chỉ giao hàng.
</details>

<details>
<summary><b>Q27.2: `lastAuthAt` được update khi nào? Refresh token rotation có tính là "fresh auth" không?</b></summary>

**Định nghĩa "Fresh Auth"**
`lastAuthAt` chỉ được cập nhật khi Hệ thống nhận được một **Bằng chứng rõ ràng về Định danh Con người** (Explicit Human Identity Proof).
Bao gồm:
1. Gõ đúng Email/Password.
2. Gõ đúng Mã OTP / Magic Link.
3. Chạm vân tay / FaceID (nếu dùng WebAuthn).

**Refresh Token Rotation CÓ TÍNH LÀ FRESH AUTH KHÔNG? -> KHÔNG.**
Refresh Token là một con bot ẩn danh tự động chạy ngầm trong trình duyệt. Nó chạy mà không cần con người nhúng tay vào. Nếu tính nó là Fresh Auth, thì Hacker ôm được Refresh Token sẽ duy trì `lastAuthAt` vĩnh viễn ở trạng thái mới. Hacker sẽ đổi pass của bạn thoải mái.
</details>

<details>
<summary><b>Q27.3: Step-up auth có thể bị bypass nếu attacker dùng chính refresh token để rotate liên tục không?</b></summary>

**Ngăn chặn Bypass**
Như giải thích ở Q27.2, code xử lý `/refresh` chỉ tạo Access Token mới và Refresh Token mới, NHƯNG tuyệt đối KHÔNG cập nhật `lastAuthAt` trong Redis Session. Giá trị `lastAuthAt` vẫn giữ nguyên là timestamp của ngày hôm qua (lúc user gõ mật khẩu).
Do đó, dù Attacker có rotate Refresh Token 100 lần, khi chúng lấy Access Token đó đập vào endpoint nhạy cảm (được bảo vệ bởi `@RequireRecentAuth`), biến `lastAuthAt` lấy từ Redis ra vẫn quá cũ (>15 phút). Guard lập tức đá văng kèm mã HTTP 403 (Require Step-up Auth). Bypass là bất khả thi.
</details>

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

<details>
<summary><b>Q28.1: Tại sao không hard delete? Phân tích cascade FK cụ thể.</b></summary>

**Hệ Lụy của Hard Delete trong CSDL Quan Hệ**
Nếu bạn hard delete dòng dữ liệu `users(id=1)`:
- Do có khóa ngoại (Foreign Key Constraints), mọi bảng liên quan sẽ bị lỗi `violates foreign key constraint`, HOẶC phải xóa Cascade.
- Nếu xóa Cascade: Toàn bộ bảng `orders`, `invoices`, `audit_logs` của user đó sẽ bay màu. Việc này vi phạm quy tắc Kế toán & Pháp lý (Hóa đơn không được phép xóa dù khách hàng có biến mất, để phục vụ khai thuế).
- Do đó, Soft Delete (với `deleted_at`) kết hợp **Anonymization (Khuyết danh hóa)** là pattern chuẩn GDPR. Dữ liệu User bị xóa sạch danh tính (tên đổi thành Anonymous, email đổi thành xxxx), nhưng UUID vẫn giữ lại để nối với hóa đơn.
</details>

<details>
<summary><b>Q28.2: Best-effort session cleanup — nếu Redis fail, user có thể dùng token cũ trong 15 phút tiếp theo. Mitigation?</b></summary>

**Race Condition trong GDPR Erasure**
Khi xóa user, hệ thống phải đá user đó văng khỏi app. Code gọi `authService.revokeAllSessions(user.id)`. 
Hàm này đụng Redis để chèn vào Blocklist. Nếu Redis rớt mạng (fail) lúc này?
- User không bị đá văng ngay. Họ vẫn có thể đi shopping trong 15 phút tiếp theo (vì JWT cũ vẫn pass).
- **Tuy nhiên**, ở tầng Database, trạng thái `deleted_at` đã được bật. Mọi API (mua hàng, cập nhật giỏ hàng) khi chọc xuống DB đều sẽ vướng dòng code check `if (user.deleted_at) throw Error`.
- -> Mitigated (Rủi ro đã được hóa giải). Lớp bảo vệ JWT bị rách nhưng lớp DB đã chặn lại. User chỉ đọc được dữ liệu tĩnh từ cache trong 15p chứ không phá hoại được gì.
</details>

<details>
<summary><b>Q28.3: `password: '__anonymized__'` — nếu attacker hash cái này, có thể login với password rỗng? Tại sao bcrypt round cao (12) bảo vệ?</b></summary>

**Bảo vệ Password Field sau khi Xóa**
Bạn không thể để `password = null` nếu schema bắt buộc cột đó `NOT NULL`.
Bạn gán nó bằng chuỗi `__anonymized__`. Đây là bản TEXT TRẦN (Plaintext).
- Khi Hacker cố login với email cũ (nay đã bị đổi), nếu lọt qua được, Hacker gõ mật khẩu là gì đi nữa, code sẽ lấy mật khẩu đó, băm bằng hàm `bcrypt(input)` rồi so với chuỗi `__anonymized__` lưu trong DB.
- Hàm `bcrypt` sinh ra chuỗi có định dạng chuẩn (bắt đầu bằng `$2b$12$...`). Nó vĩnh viễn không bao giờ tạo ra một chuỗi trơn như `__anonymized__`. Do đó, phép so sánh `compare` LUÔN LUÔN TRẢ VỀ FALSE. Account đã chết vĩnh viễn.
</details>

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

<details>
<summary><b>Q29.1: Marker `__noCache` có thể bị caller quên không set. Pattern nào enforce tốt hơn?</b></summary>

**Thiết kế Interface (Interface Segregation)**
Việc dựa dẫm vào người gọi (caller) nhớ set một biến boolean (Magic Flag) là thiết kế yếu (Fragile Design). Caller rất dễ quên.
*Pattern thay thế (Robust hơn):*
Tách hàm `findProduct()` ra làm 2 hàm riêng biệt rạch ròi:
- `findProductForUser()`: Dùng L1+L2 Cache. Phục vụ API Public.
- `findProductForAdmin()` hoặc `findProductBypassCache()`: Đọc thẳng từ DB. Phục vụ Internal Worker, Admin Dashboard, Background Jobs.
Khi chia nhỏ Interface ra, lập trình viên sẽ gọi đúng tên hàm họ cần, không phải truyền cờ mập mờ nữa.
</details>

<details>
<summary><b>Q29.2: Nếu caller set `__noCache: true` cho data quan trọng cần cache (bug), làm sao detect?</b></summary>

**Giám sát Hệ thống (Observability)**
- Bug này cực kỳ khó phát hiện bằng Mắt Thường (Review Code) vì code vẫn chạy đúng nghiệp vụ, chỉ là hệ thống lén lút chậm đi.
- **Cách Detect:** Cài đặt các Metrics (Prometheus) để đo tỷ lệ **Cache Hit/Miss Ratio** trên các Endpoint cụ thể. Nếu biểu đồ Cache Hit Ratio của endpoint `/api/v1/products` bất ngờ sụp từ 98% xuống 10% sau một bản release, chắc chắn có Dev nào đó đã chèn cờ `__noCache` nhầm chỗ, vô tình xé rào mọi lớp Cache. Cảnh báo (Alerts) trên Datadog/Grafana sẽ réo chuông.
</details>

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

<details>
<summary><b>Q30.1: Quy trình rotate cache từ `v1` sang `v2` an toàn? Có cần dual-read không?</b></summary>

**Blue-Green Cache Deployment**
1. Đổi tên key trong code mới thành `...:v2:...`
2. Deploy code mới lên (Code mới chạy song song code cũ).
3. Code mới đọc `v2` -> Cache Miss (Vì Redis đang rỗng v2) -> Query DB -> Build JSON schema mới -> Lưu vào Redis `v2`.
4. Code cũ vẫn đọc `v1` -> Cache Hit (Vẫn ngon lành).
5. Sau khi 100% traffic chuyển sang Code mới. Key `v1` bị bỏ hoang, 1 tiếng sau hết TTL, Redis tự dọn sạch sẽ.
-> Quá trình mượt mà 100%, không cần viết logic dual-read (đọc v2 lỗi thì fallback về v1) cồng kềnh.
</details>

<details>
<summary><b>Q30.2: Khi nào NÊN versioning vs KHÔNG NÊN? Ví dụ cụ thể?</b></summary>

**Ứng dụng Versioning**
- **NÊN dùng Versioning:** Với các dữ liệu dạng JSON lớn, Array đan xen phức tạp (như Payload của Carts, Search Results, Product Metadata). Bất cứ khi nào bạn đổi tên biến trong JSON (ví dụ đổi `imgUrl` thành `images_url_list`), nếu code mới móc phải object cũ sinh ra từ hôm qua, nó sẽ crash. Phải đổi Version.
- **KHÔNG NÊN dùng Versioning:** Với các loại dữ liệu cơ bản (Primitive) như String, Number, Boolean, UUID. (Ví dụ: `rate_limit:ip` lưu con số đếm 5, 6; hoặc `cron:lock` lưu IP của Server). Các cấu trúc này không có Schema, không bị gãy format.
</details>

<details>
<summary><b>Q30.3: Tại sao không dùng Redis Hash + version field thay vì key prefix? So sánh?</b></summary>

**Key-Level Versioning vs Hash Field Versioning**
Nếu dùng Hash: `HSET product:123 v1 "{json1}" v2 "{json2}"`
- *Cons (Điểm yếu):* Lệnh `EXPIRE` của Redis chỉ áp dụng cho toàn bộ Key `product:123`. Bạn không thể set TTL 1 tiếng cho riêng cái `v1` và TTL 10 phút cho cái `v2`. Nghĩa là khi bạn lên đời `v3`, `v4`, cái đống `v1`, `v2` cũ sẽ nằm mãi trong Hash làm phình to RAM mà không có cách nào tự động dọn (Trừ khi chạy Worker đi xóa).
- Dùng Key Prefix (vd: `product:v1:123` và `product:v2:123`): Hai key độc lập, mỗi key có vòng đời TTL sinh tử tách biệt nhau hoàn toàn. Redis sẽ tự động dọn dẹp các key `v1` cũ bằng C-level eviction, bạn không phải viết thêm một dòng code nào cả.
</details>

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
