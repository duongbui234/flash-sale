# Phase 10 — Test Scenarios

> Để test trực tiếp qua giao diện sau khi Bug 4 (eventId UUID) đã fix.

## 0. Pre-flight (5 phút)

```bash
cd /Users/ddevtk/code/flash-sale

# 1. Docker services up
docker compose up -d
docker ps    # phải thấy: postgres, redis, rabbitmq, mailpit, minio (5 service)

# 2. Mailpit UI
open http://localhost:8025    # browser load OK (rỗng)

# 3. RabbitMQ Management UI (debug)
open http://localhost:15672   # login guest/guest

# 4. RESTART backend (BẮT BUỘC — load Prisma client mới sau migration eventId)
# Trong terminal đang chạy backend: Ctrl+C → npm run dev:backend

# 5. Frontend dev (terminal khác)
npm run dev:frontend
```

**Verify backend boot logs có:**
- `Loaded N notification templates` (N=13)
- `[NotificationGateway] Mapped {/notifications}` hoặc tương đương
- KHÔNG có error `EventEmitter` / `RabbitMQ` / `Prisma`

---

## A. Happy Path — Order Placed (FLOW DUY NHẤT WORK)

> ⚠️ Phase 10 chỉ có `order.placed` (buyer side) đi end-to-end vì publisher CheckoutService có field `userId`. Mọi flow khác bị publisher gap (xem section F).

### A.1 — Setup browser

1. Mở `http://localhost:3000` → login bằng buyer account.
2. Mở **DevTools** (F12) → **Console** tab + **Network** tab (filter `WS`).
3. Verify:
   - Console KHÔNG có error đỏ
   - Network có 1 row `socket.io/?...` (WebSocket, status 101)
   - Header: icon 🔔 hiển thị, **không có badge** (count=0)

### A.2 — Place 1 order

1. Browse → add 1 SKU vào cart → checkout flow → confirm payment.
2. Trang "Đặt hàng thành công" hiện ra.

**Trong vòng 1-2 giây sau khi order success:**

| Vị trí | Expected |
|---|---|
| Toast popup góc màn hình | Title: `Đơn hàng #<orderId-short> đã đặt thành công`<br>Body: `Cảm ơn bạn! Tổng tiền: 395.677 ₫.` |
| Bell badge | Đỏ với số `1` |
| Mailpit `:8025` | 1 email mới: `[FlashSale] Đơn #... đã đặt` |

**Verify DB:**
```bash
docker exec flashsale_postgres psql -U root -d flashsale -c "
SELECT type, title, is_read, created_at FROM platform.notifications
ORDER BY created_at DESC LIMIT 3;
SELECT status, to_email, attempts FROM platform.email_delivery_logs
ORDER BY created_at DESC LIMIT 3;
"
```
- `notifications`: 1 row mới `type=ORDER_PLACED`, `is_read=false`
- `email_delivery_logs`: 1 row `status=SENT` (sau ~2s khi BullMQ worker process)

### A.3 — Click notification

1. Click 🔔 → dropdown mở, 1 row noti vừa rồi (dot xanh + nền primary/5).
2. Click row → navigate `/orders/<orderId>` + mark-read.
3. Bell badge biến mất (giảm về 0).
4. DB: `is_read=true`, `read_at` có timestamp.

### A.4 — Multi-tab sync

1. Mở tab 2 (incognito hoặc browser khác), login cùng user.
2. Đặt thêm 1 order ở tab 1.
3. **Tab 2** cũng nhận toast + bell badge tăng (cùng socket room `user:<userId>`).
4. Mark read ở tab 1 → tab 2 badge giảm tự động (qua `notification:read` event).

---

## B. Page `/notifications` (full)

### B.1 — Open

1. Click bell → footer "Xem tất cả" → navigate `/notifications`.
2. Header: "Thông báo" + button "Đánh dấu tất cả đã đọc".
3. Tabs: "Tất cả" (default) | "Chưa đọc".
4. List notifications, mỗi item có title/body/timestamp relative.

### B.2 — Filter

1. Click tab "Chưa đọc" → list filter chỉ noti `is_read=false`.
2. Click "Tất cả" lại → tất cả.

### B.3 — Mark all read

1. Click "Đánh dấu tất cả đã đọc" → tất cả noti chuyển sang state đã đọc (mất dot xanh).
2. Bell badge → 0.
3. DB: tất cả row của user đó `is_read=true`.

---

## C. Page `/settings/notifications`

### C.1 — Open

1. Navigate `/settings/notifications`.
2. Thấy 5 group: Đơn hàng / Thanh toán / Shop / Flash Sale / Khác.
3. Mỗi row: type × 3 cột (Trong ứng dụng / Pop-up realtime / Email).
4. Hầu hết Switch ON + chip xám "Mặc định".
5. `FLASH_SALE_REMINDER × Email` và `REVIEW_REMINDER × Email`: Switch OFF mặc định.

### C.2 — Toggle off ORDER_PLACED × EMAIL

1. Tìm row `ORDER_PLACED` → cột `Email` → Switch off.
2. Verify Network tab: PATCH `/api/me/notification-preferences` (200).
3. Chip "Mặc định" biến mất → giờ là override.
4. Verify DB:
   ```bash
   docker exec flashsale_postgres psql -U root -d flashsale -c "
   SELECT * FROM platform.notification_preferences;
   "
   ```
   1 row `(userId, ORDER_PLACED, EMAIL, enabled=false)`.

### C.3 — Place order → email không gửi

1. Place 1 order khác.
2. **Vẫn có**: toast + bell badge + DB notification row.
3. **KHÔNG có**: email mới trong Mailpit.

### C.4 — Reset về default

1. Toggle ON lại `ORDER_PLACED × EMAIL`.
2. DB row override **biến mất** (absence-as-default pattern).
3. `SELECT count(*) FROM platform.notification_preferences;` → 0.

---

## D. Edge cases

### D.1 — Socket reconnect

1. DevTools → Network → tick "Offline".
2. Đặt order ở tab khác hoặc qua API → tab này KHÔNG nhận toast (đang offline).
3. Untick "Offline" → socket auto-reconnect (~1-2s).
4. On reconnect, hook fire invalidate cache → bell badge update + dropdown refresh khi mở.

### D.2 — Logout + login

1. Logout → socket disconnect (Network tab thấy WS row close).
2. Login user khác → WS connect mới với token khác.
3. Đặt order → noti chỉ tới user mới (không tới user cũ).

### D.3 — Mailpit down → email retry

1. `docker compose stop mailpit`.
2. Đặt order → email job enqueue → BullMQ worker fail → exponential backoff retry.
3. Verify:
   ```bash
   docker exec flashsale_postgres psql -U root -d flashsale -c "
   SELECT status, attempts, error_message FROM platform.email_delivery_logs
   ORDER BY created_at DESC LIMIT 1;
   "
   ```
   `status=QUEUED`, `attempts > 0`, `error_message` chứa "ECONNREFUSED".
4. `docker compose start mailpit` → đợi 30s-2 phút → email retry thành công, `status=SENT`.

---

## E. Smoke checklist (5 phút verify nhanh)

```
[ ] docker compose up -d (5 service running)
[ ] backend boot không error, log "Loaded N notification templates"
[ ] frontend boot không error
[ ] Login buyer → bell hiện ở header, badge=0
[ ] DevTools Network → 1 WS connection /socket.io/ status 101
[ ] DevTools Network → Messages tab thấy frame 40/notifications,{"sid":...}
[ ] Place 1 order → trong 2s:
    [ ] Toast popup
    [ ] Bell badge = 1
    [ ] Mailpit có email mới
    [ ] DB platform.notifications +1 row (type=ORDER_PLACED)
    [ ] DB platform.email_delivery_logs +1 row (status=SENT)
[ ] Click bell → dropdown 1 row, click row → mark-read + navigate /orders/...
[ ] Bell badge=0 sau click
[ ] /settings/notifications → toggle ORDER_PLACED:EMAIL off → place order → KHÔNG có email mới
[ ] Toggle ON lại → DB notification_preferences row biến mất
```

11/11 pass → Phase 10 V1 ready.

---

## F. Flows KHÔNG hoạt động (publisher gap — biết trước)

Đừng hoang mang nếu các action sau **không** trigger notification:

| Action | Lý do | Behavior |
|---|---|---|
| Seller mark order shipped | Publisher `OrderService.transition()` thiếu `buyerId` | Backend log: `Spec ORDER_SHIPPED resolved 0 valid recipients...` |
| Order auto-deliver | Tương tự | Tương tự |
| Cancel order | Tương tự | Tương tự |
| Order paid (sau payment success) | Tương tự (mặc dù publisher có publish event) | Defensive guard skip |
| Payment fail (VNPay timeout) | Không có outbox publisher cho `payment.failed` | Event không tồn tại |
| Buyer request refund | `RefundService` chỉ audit log, không writeEvent | Event không tồn tại |
| Admin approve seller application | Dùng in-process EventEmitter, không qua outbox | Event không tới RabbitMQ |
| Flash sale checkout ready | Direct WebSocket, bypass outbox | Event không tới notification consumer |
| Seller nhận đơn mới | Spec cần `sellerIds[]`, publisher chỉ có `shopId` | Defensive guard skip |

→ Chỉ duy nhất `order.placed` (buyer side) đi end-to-end. Test tập trung scenario A.

---

## G. Debug nếu fail

### Notification không xuất hiện sau khi đặt order

```bash
# 1. Verify event tới outbox
docker exec flashsale_postgres psql -U root -d flashsale -c "
SELECT id, event_type, status FROM platform.outbox_events
ORDER BY created_at DESC LIMIT 3;
"
# Expected: row mới event_type='order.placed', status=PUBLISHED

# 2. Verify consumer xử lý
docker exec flashsale_postgres psql -U root -d flashsale -c "
SELECT event_id, processed_at FROM platform.processed_events
WHERE consumer='notification-dispatch'
ORDER BY processed_at DESC LIMIT 3;
"
# Expected: event_id khớp với outbox event id ở step 1

# 3. Verify notification table
docker exec flashsale_postgres psql -U root -d flashsale -c "
SELECT id, type, user_id, title FROM platform.notifications
ORDER BY created_at DESC LIMIT 3;
"

# 4. Check DLX (nếu consumer throw)
docker exec flashsale_rabbitmq rabbitmqctl list_queues name messages
# Nếu có queue có message > 0 trong DLX → consumer throw, xem log

# 5. Backend log error (redirect ra file để dễ grep)
# Restart backend với redirect:
# npm run dev:backend 2>&1 | tee /tmp/backend.log
# Sau đó:
grep -E "ERROR|Nack|handler failed" /tmp/backend.log | tail -20
```

### Frontend không nhận socket event

```bash
# DevTools Console → kiểm tra:
# - Có error connect_error?
# - Có log "[notif-socket] connected"?
# DevTools Network → Messages tab → có frame 40/notifications, 42/notifications,...?

# Backend log: "socket connected user=<id> sid=..."
```

---

## H. Cleanup sau khi test

```bash
# Xoá notifications + email logs để test session sau sạch:
docker exec flashsale_postgres psql -U root -d flashsale -c "
TRUNCATE platform.notifications;
TRUNCATE platform.email_delivery_logs;
TRUNCATE platform.notification_preferences;
TRUNCATE platform.processed_events RESTART IDENTITY CASCADE;  -- optional, reset dedup
"

# Xoá Mailpit inbox:
curl -X DELETE http://localhost:8025/api/v1/messages
```

---

**Khi test xong và mọi check pass**: commit phase 10 + cleanup file [seed-permissions-phase10.ts](backend/prisma/seeds/seed-permissions-phase10.ts) (one-shot helper, không cần ở repo) + merge branch.
