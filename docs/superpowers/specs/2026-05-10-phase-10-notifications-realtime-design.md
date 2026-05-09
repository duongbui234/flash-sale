# Phase 10 — Notifications & Real-time (Design Spec)

- **Date**: 2026-05-10
- **Phase**: 10 (depends on Phase 7)
- **Status**: Design approved, awaiting implementation plan
- **Scope**: Full backend (10.1–10.5) + minimum frontend (bell, dropdown, full page, preferences)

## 1. Goals & Non-goals

### Goals
- Hệ thống notification đa kênh production-shape: **IN_APP** (DB), **SOCKET** (Socket.IO realtime), **EMAIL** (BullMQ + provider abstraction).
- **Outbox + RabbitMQ** làm spine: domain transaction commit ⇒ notification chắc chắn được phát (tận dụng infrastructure hiện có).
- User có thể tắt/bật notification theo từng `(type, channel)` (bảng preferences đầy đủ).
- Multi-instance ready từ V1: Socket.IO Redis adapter, RabbitMQ consumer scale ngang.
- Mailpit cho dev, SendGrid cho prod, swap qua ENV.
- Idempotent end-to-end: retry không tạo bản ghi/email trùng.

### Non-goals (defer)
- Bounce/complaint webhook + suppression list → Phase 10.x.
- SMS / Push (FCM) channel → enum đã mở, thêm dispatcher khi cần.
- i18n templates → V1 chỉ tiếng Việt.
- User-editable email templates qua admin UI → Phase 16+.
- Notification grouping/collapsing trên DB → V1 mỗi event 1 row.
- Notification archival/cleanup job → thêm khi DB lớn.
- Marketing/batch email → Phase 12 (Promotions/Vouchers).

## 2. Architecture Overview

### Component map

```
                              ┌──────────────────────────────────┐
 Domain Tx (order/payment/    │                                  │
 seller/flash-sale)           │   OutboxEvent (existing table)   │
       │                      │                                  │
       ▼                      └──────────┬───────────────────────┘
  prisma.tx + outbox row                  │ OutboxPublisher (existing)
                                          ▼
                              RabbitMQ exchange "domain.events" (existing)
                                          │
                          routing keys: order.placed, payment.failed, ...
                                          ▼
                       ┌────────────────────────────────────────┐
                       │  NotificationDispatchConsumer (NEW)    │
                       │   • map event → NotificationSpec[]     │
                       │   • check NotificationPreference       │
                       │   • render template                    │
                       │   • call dispatchers                   │
                       └─┬─────────────┬──────────────┬─────────┘
                         ▼             ▼              ▼
              InAppDispatcher   SocketDispatcher  EmailDispatcher
                  (DB insert)    (gateway emit)    (BullMQ enqueue)
                         │             │              │
                         ▼             ▼              ▼
                  notifications     user:{id}     "email" queue
                   table             socket room       │
                                                       ▼
                                              EmailWorker (BullMQ)
                                                       │
                                                       ▼
                                          EmailTransport interface
                                          ┌─────┴─────┐
                                       Mailpit   SendGrid
                                       (dev)     (prod)
```

### Sequence: `order.placed`
1. `OrderService.place()` mở Prisma transaction, ghi `Order` + `OutboxEvent("order.placed", payload)` cùng commit.
2. `OutboxPublisher` poll outbox → publish lên `domain.events` exchange với routing key `order.placed`.
3. `NotificationDispatchConsumer` (queue `notifications.dispatch`, bound vào whitelist routing keys) nhận message.
4. Consumer load `EVENT_NOTIFICATION_MAP[event]` → ra danh sách `(recipientUserId, notificationType, channels[])`.
5. Với mỗi recipient: query `NotificationPreference` để filter channels được bật.
6. Render template (Handlebars) → `{title, body, metadata}`.
7. **InAppDispatcher**: insert/upsert `Notification` row → trong cùng method gọi `SocketDispatcher` nếu channel SOCKET cũng enabled (DB trước, socket sau, để client refetch fallback luôn thấy).
8. **EmailDispatcher**: enqueue BullMQ `email` job với `{to, subject, html, idempotencyKey}`.
9. Consumer ack message. Nếu bất kỳ dispatcher throw, NACK requeue (giới hạn 3 lần → DLQ).

### Key invariants
- Domain transaction commit ⇒ notification chắc chắn được tạo (qua outbox).
- Mỗi outbox event có `eventId` (UUID); `Notification` table có unique `(eventId, userId)` ⇒ retry không tạo trùng.
- Email worker dùng `idempotencyKey = notificationId` ⇒ không gửi 2 lần.
- SendGrid down không block in-app/socket. Socket disconnect không block DB insert.

## 3. Data Model

### Prisma schema (3 model mới + 2 enum mới)

```prisma
enum NotificationType {
  ORDER_PLACED
  ORDER_PAID
  ORDER_SHIPPED
  ORDER_DELIVERED
  ORDER_CANCELLED
  PAYMENT_FAILED
  REFUND_REQUESTED
  REFUND_APPROVED
  SELLER_APPLICATION_APPROVED
  SELLER_APPLICATION_REJECTED
  SELLER_NEW_ORDER
  FLASH_SALE_REMINDER
  FLASH_SALE_CHECKOUT_READY
  REVIEW_REMINDER
}

enum NotificationChannel {
  IN_APP
  EMAIL
  SOCKET   // không lưu DB; bookkeeping cho preference & log
}

model Notification {
  id          String              @id @default(uuid()) @db.Uuid
  userId      String              @db.Uuid
  type        NotificationType
  title       String              @db.VarChar(255)
  body        String              @db.Text
  metadata    Json                @default("{}")  // orderNumber, link, ...
  isRead      Boolean             @default(false)
  readAt      DateTime?
  createdAt   DateTime            @default(now())
  eventId     String              @db.Uuid

  user        User                @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([eventId, userId])
  @@index([userId, isRead, createdAt(sort: Desc)])
  @@index([userId, createdAt(sort: Desc)])
}

model NotificationPreference {
  userId    String              @db.Uuid
  type      NotificationType
  channel   NotificationChannel
  enabled   Boolean             @default(true)
  updatedAt DateTime            @updatedAt

  user      User                @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@id([userId, type, channel])
}

model EmailDeliveryLog {
  id              String   @id @default(uuid()) @db.Uuid
  notificationId  String?  @db.Uuid
  to              String   @db.VarChar(320)
  subject         String   @db.VarChar(500)
  status          String   @db.VarChar(32)   // QUEUED, SENT, FAILED, BOUNCED
  providerId      String?  @db.VarChar(128)  // provider message id (vd SendGrid)
  errorMessage    String?  @db.Text
  attempts        Int      @default(0)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  @@index([notificationId])
  @@index([status, createdAt(sort: Desc)])
}
```

### Default preference resolution
- **Pattern absence-as-default**: không seed ~14 type × 3 channel cho mỗi user. Chỉ insert row khi user override.
- Truy vấn: `enabled = preferences[type][channel] ?? DEFAULT_MAP[type][channel]`.
- `DEFAULT_MAP`: `EMAIL` cho `FLASH_SALE_REMINDER`, `REVIEW_REMINDER` mặc định OFF (giảm spam). Tất cả còn lại mặc định ON.

## 4. API Contract

### REST (mọi endpoint dùng JWT, rate limit user-tier 60 req/min, cursor pagination chuẩn dự án)

```
GET    /api/notifications?cursor=&limit=20&filter=unread|all
       → { items: Notification[], nextCursor, unreadCount }

GET    /api/notifications/unread-count
       → { count: number }

PATCH  /api/notifications/:id/read
PATCH  /api/notifications/read-all

GET    /api/me/notification-preferences
       → { items: [{type, channel, enabled, isDefault}] }

PATCH  /api/me/notification-preferences
       body: [{type, channel, enabled}]    // upsert/delete row override
```

V1 không hỗ trợ DELETE notification — giữ vĩnh viễn (cleanup job phase sau).

### Socket.IO (namespace `/notifications`)

**Client → Server**: chỉ connect với `auth.token` (JWT) trong handshake. Tự động join `user:{userId}`.

**Server → Client**:
- `notification:new` → `{ id, type, title, body, metadata, createdAt }` (full payload, client prepend không cần refetch).
- `notification:unread-count` → `{ count }` (sau mỗi mark-read / new noti).
- `notification:read` → `{ id }` (multi-device sync khi user đọc ở device khác).

### Permissions (authz)
- `notification:read` — list/read own notifications. Cấp BUYER, SELLER, ADMIN.
- `notification:update` — mark-read own.
- `notification:preference:manage` — own preferences.

## 5. Backend Components

### Module structure

```
backend/src/modules/notification/
├── notification.module.ts
├── controllers/
│   ├── notification.controller.ts
│   └── notification-preference.controller.ts
├── services/
│   ├── notification.service.ts            (list, mark-read, count)
│   ├── notification-preference.service.ts (resolve default + override)
│   └── notification-template.service.ts   (Handlebars renderer + cache)
├── consumers/
│   └── notification-dispatch.consumer.ts  (RabbitMQ — fan-out point)
├── dispatchers/
│   ├── in-app.dispatcher.ts
│   ├── socket.dispatcher.ts
│   └── email.dispatcher.ts
├── realtime/
│   └── notification.gateway.ts            (Socket.IO namespace /notifications)
├── email/
│   ├── email.service.ts                   (BullMQ producer wrapper)
│   ├── email.worker.ts                    (BullMQ consumer)
│   ├── transport/
│   │   ├── email-transport.interface.ts   (port)
│   │   ├── mailpit.transport.ts           (SMTP localhost:1025)
│   │   ├── sendgrid.transport.ts
│   │   └── email-transport.factory.ts     (chọn theo ENV EMAIL_TRANSPORT)
│   └── email-delivery-log.service.ts
├── mappings/
│   └── event-notification.map.ts
├── templates/
│   ├── order-placed/
│   │   ├── in-app.title.hbs
│   │   ├── in-app.body.hbs
│   │   ├── email.subject.hbs
│   │   └── email.html.hbs
│   ├── ...
│   └── _layouts/
│       └── email-base.hbs
└── dto/
    ├── notification.dto.ts
    └── notification-preference.dto.ts
```

### Event → Notification mapping (single source of truth)

```ts
// mappings/event-notification.map.ts
type NotificationSpec = {
  type: NotificationType;
  channels: NotificationChannel[];
  recipient: (payload) => string | string[];   // resolve userId(s)
  template: string;                            // tên thư mục template
  metadata?: (payload) => Record<string, unknown>;
};

export const EVENT_NOTIFICATION_MAP: Record<string, NotificationSpec[]> = {
  'order.placed': [
    { type: ORDER_PLACED,      channels: [IN_APP, SOCKET, EMAIL],
      recipient: p => p.buyerId,   template: 'order-placed' },
    { type: SELLER_NEW_ORDER,  channels: [IN_APP, SOCKET],
      recipient: p => p.sellerIds, template: 'seller-new-order' },
  ],
  'order.paid':       [{ type: ORDER_PAID,      channels: [IN_APP, SOCKET, EMAIL], ... }],
  'order.shipped':    [{ type: ORDER_SHIPPED,   channels: [IN_APP, SOCKET, EMAIL], ... }],
  'order.delivered':  [{ type: ORDER_DELIVERED, channels: [IN_APP, SOCKET],         ... }],
  'order.cancelled':  [{ type: ORDER_CANCELLED, channels: [IN_APP, SOCKET, EMAIL], ... }],
  'payment.failed':   [{ type: PAYMENT_FAILED,  channels: [IN_APP, SOCKET, EMAIL], ... }],
  'refund.requested': [{ type: REFUND_REQUESTED, channels: [IN_APP, SOCKET, EMAIL], ... }],
  'refund.approved':  [{ type: REFUND_APPROVED, channels: [IN_APP, SOCKET, EMAIL], ... }],
  'seller.application.approved': [{ type: SELLER_APPLICATION_APPROVED, ... }],
  'seller.application.rejected': [{ type: SELLER_APPLICATION_REJECTED, ... }],
  'flash_sale.checkout_ready':   [{ type: FLASH_SALE_CHECKOUT_READY,
                                    channels: [SOCKET], ... }],   // ephemeral
  'flash_sale.reminder':         [{ type: FLASH_SALE_REMINDER, channels: [IN_APP, SOCKET], ... }],
  // ...
};
```

`NotificationDispatchConsumer` chỉ làm 3 việc: lookup map, resolve recipient, gọi dispatchers. Logic kinh doanh không lộn vào.

### Dispatchers (3 lớp mỏng, cùng interface)

```ts
interface NotificationDispatcher {
  send(ctx: DispatchContext): Promise<void>;
}
// DispatchContext = { eventId, userId, type, title, body, metadata, channel }
```

- **InAppDispatcher**: `prisma.notification.upsert` theo unique `(eventId, userId)` → idempotent. Sau khi insert, gọi `SocketDispatcher` cùng payload nếu `(type, SOCKET)` cũng được bật.
- **SocketDispatcher**: gọi `notificationGateway.emitToUser(userId, 'notification:new', payload)`. Không lưu DB. Không retry — nếu user offline, miss thì miss (in-app row vẫn có).
- **EmailDispatcher**: build `{to, subject, html, idempotencyKey: notificationId}` → `emailService.enqueue(job)`. Worker xử lý sau.

### Email pipeline

```
EmailDispatcher → BullMQ "email" queue → EmailWorker
                                            │
                                            ├── render template (Handlebars + layout)
                                            ├── resolve user.email
                                            ├── insert EmailDeliveryLog (status=QUEUED)
                                            ├── call EmailTransport.send(mail)
                                            ├── update log (SENT + providerId / FAILED + error)
                                            └── on fail: BullMQ exponential backoff
                                                          (5s, 30s, 5m, 30m, 2h)
                                                          maxAttempts=5 → DLQ
```

`EmailTransport` interface tối thiểu:
```ts
interface EmailTransport {
  send(mail: { to, from, subject, html, text?, headers? }): Promise<{ providerId: string }>;
}
```

ENV mới: `EMAIL_TRANSPORT=mailpit|sendgrid`, `MAIL_FROM`, `SENDGRID_API_KEY`, `SMTP_HOST/PORT/USER/PASS`. Validate trong `env.validation.ts`.

Docker compose: thêm service `mailpit:axllent/mailpit` ports 1025 (SMTP) + 8025 (UI).

### Template engine
- **Handlebars** (`handlebars` package).
- Mỗi notification type có 1 thư mục: `in-app.title.hbs`, `in-app.body.hbs`, `email.subject.hbs`, `email.html.hbs`.
- Email layout chung qua `_layouts/email-base.hbs` (header logo, footer unsubscribe link).
- Helpers: `{{formatVnd}}`, `{{formatDate}}`, `{{link 'order' orderId}}`.
- Templates compiled cache in-memory (warm at module init).

## 6. Realtime Gateway

```
backend/src/modules/notification/realtime/notification.gateway.ts
```
- Namespace `/notifications` (tách khỏi `/flash-sale`).
- JWT trong handshake `auth.token` — reuse `JwtSocketAuthGuard` từ flash-sale gateway.
- `handleConnection`: verify token → `socket.data.userId` → join `user:{userId}`.
- Public: `gateway.emitToUser(userId, event, payload)` wrapper cho `server.of('/notifications').to('user:'+userId).emit(...)`.
- Redis adapter: reuse `core/realtime/redis-io-adapter.ts` — multi-instance ready.

## 7. Frontend

### Structure

```
frontend/src/features/notifications/
├── api/notification.api.ts
├── hooks/
│   ├── useNotifications.ts          (TanStack useInfiniteQuery)
│   ├── useUnreadCount.ts            (Query + sync với socket)
│   └── useNotificationSocket.ts     (manage socket connection)
├── components/
│   ├── NotificationBell.tsx
│   ├── NotificationDropdown.tsx
│   ├── NotificationItem.tsx
│   └── NotificationToast.tsx        (sonner-based)
├── pages/
│   ├── NotificationsPage.tsx               (route /notifications)
│   └── NotificationPreferencesPage.tsx     (route /settings/notifications)
└── types.ts
```

### UX flow

**Mount app (authenticated):**
1. `useUnreadCount` fetch `GET /notifications/unread-count` → set badge.
2. `useNotificationSocket` connect `/notifications` namespace.

**Nhận noti mới khi đang online:**
1. Server emit `notification:new` → hook nhận payload.
2. Update React Query cache: `unread-count` +1; prepend vào list cache nếu đã hydrate.
3. Show toast 5s, click toast → navigate `metadata.link`.
4. Bell badge cập nhật instant.

**User click bell:** open dropdown 10 noti gần nhất, không auto mark-read. Footer link "Xem tất cả" → `/notifications`.

**User click 1 notification:** `PATCH /notifications/:id/read` (optimistic), navigate `metadata.link`. Server emit `notification:read` → tabs khác sync.

**Trang `/notifications`:** infinite scroll, filter tab "Tất cả" / "Chưa đọc", bulk "Đánh dấu tất cả đã đọc", empty state.

**Trang `/settings/notifications`:** grid (rows = type group, cols = 3 channel) với Switch toggle. Save inline debounce 500ms. Cell chưa override hiện chip "Mặc định".

### Toast strategy
- **sonner** library. V1 pop từng toast (no grouping). Group/collapse defer.
- Respect `(type, SOCKET)` preference: enabled=false → silent, không pop toast (nhưng vẫn update badge).

### Connection resilience
- Reconnect tự động (Socket.IO default).
- On reconnect: refetch `unread-count` + page 1 list để bắt kịp miss khi disconnect.
- Không lo missed events: in-app row đã trong DB.

### Client-side dedup
- Hook `useNotificationSocket` giữ `Set<notificationId>` đã thấy trong 60s, ignore event trùng id.

## 8. Idempotency & Error Handling

### Idempotency lattice

| Layer | Cơ chế | Hệ quả khi retry |
|---|---|---|
| Outbox publisher | mỗi event có `eventId` UUID | RabbitMQ message có thể duplicate (at-least-once) |
| Dispatch consumer | check `messaging_processed_event` table (đã có) | duplicate message bị skip ack ngay |
| InApp dispatcher | `prisma.notification.upsert` theo `(eventId, userId)` | retry không tạo row trùng |
| Email dispatcher | BullMQ `jobId = ${eventId}:${userId}:EMAIL` | enqueue lần 2 với cùng jobId bị bỏ |
| Email worker | check `EmailDeliveryLog.status=SENT` theo `notificationId` | email không gửi 2 lần |
| Socket dispatcher | không idempotent | client dedup theo `notification.id` |

### Error matrix

| Failure | Effect | Strategy |
|---|---|---|
| RabbitMQ down | Outbox accumulate, không mất event | Outbox publisher retry với backoff (đã có) |
| Consumer mapping/template error | Message NACK | DLQ sau 3 lần — alert admin, không block events khác |
| Prisma insert fail | Consumer NACK + requeue | RabbitMQ retry; DB down lâu → DLQ |
| Socket emit user offline | Silent miss, không retry | DB row vẫn có, fetch sau thấy |
| BullMQ email job fail | Backoff 5s/30s/5m/30m/2h | maxAttempts=5 → DLQ; log status=FAILED |
| SendGrid 5xx | Job retry | BullMQ backoff |
| SendGrid 4xx (invalid email) | Don't retry, log FAILED | Phase sau: bounce webhook → suppression |
| Template render error | Throw → consumer NACK → DLQ | Test fixture cover mọi template để bắt sớm |

### Observability
- Mọi dispatcher log: `eventId, userId, type, channel, status, durationMs`.
- Metrics (Phase 15 wire vào Prometheus):
  - `notifications_dispatched_total{type,channel,status}` counter
  - `email_delivery_duration_seconds` histogram
  - `notification_consumer_lag_seconds`
- Trace context propagate qua RabbitMQ headers (đã có pattern trong messaging module).

## 9. Testing Strategy

| Lớp | Loại | Verify |
|---|---|---|
| `event-notification.map.ts` | Unit | Mọi entry resolve recipient đúng kiểu |
| `NotificationTemplateService` | Unit + snapshot | Render đúng cho fixture, không null/undefined trong output |
| `InAppDispatcher` | Integration (real DB) | Idempotent với cùng `eventId` |
| `EmailWorker` | Integration | Mailpit transport gửi → verify qua Mailpit API `/api/v1/messages` |
| `NotificationGateway` | Integration | Connect với JWT, nhận event đúng room, multi-instance qua Redis adapter |
| `NotificationDispatchConsumer` | E2E | Publish RabbitMQ message → assert 3 dispatcher chạy + DB row + email log |
| Frontend hooks | RTL + MSW | Bell badge update khi socket push, optimistic mark-read |

**Gate**: tất cả test xanh + load-test 1k noti/s qua consumer (k6 hoặc autocannon nội bộ) trước khi mark Phase 10 DONE.

## 10. Migration & Rollout

- 1 Prisma migration: 3 table mới + 2 enum mới. Chạy `audit-migration` skill trước khi apply.
- Permissions seed thêm 3 key — chạy seed sau migrate.
- ENV mới: `EMAIL_TRANSPORT`, `MAIL_FROM`, `SMTP_*`, `SENDGRID_API_KEY`. Update `.env.example`.
- Docker compose thêm Mailpit service.
- Rollout không cần feature flag — đây là greenfield.
- Sau merge: smoke test trigger 1 order → verify in-app + socket + Mailpit nhận email.

## 11. Implementation Order (rough)

1. Prisma schema + migration + permissions seed
2. NotificationModule scaffold + DTO + REST controller (mock dispatcher)
3. NotificationGateway + Redis adapter wiring
4. Frontend bell + dropdown + page + socket hook (gọi mock API)
5. Template service + Handlebars + sample 2 templates
6. Dispatchers (InApp, Socket) + EVENT_NOTIFICATION_MAP cho `order.placed`
7. Consumer + RabbitMQ topology binding + processed-event dedup
8. EmailTransport interface + Mailpit adapter + BullMQ queue/worker + EmailDeliveryLog
9. Còn lại event mappings (shipped, delivered, payment.failed, seller.*, flash_sale.*)
10. Preferences API + UI page
11. SendGrid adapter + ENV switch
12. Tests + load test gate

Plan chi tiết step-by-step sẽ được viết qua skill `writing-plans` ở bước kế tiếp.
