# Phase 10: Notifications & Real-time — Hướng dẫn triển khai chi tiết

> **DEP:** Phase 7 (Order events — DONE), Phase 8 (Payment events — DONE), Phase 9 (Flash Sale events — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Redis, Socket.IO, RabbitMQ
> **Patterns:** Strategy Pattern, Observer/Listener, Template Engine, Redis Adapter

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích bên ngoài code bằng tiếng Việt.

---

## Tại sao Phase này quan trọng

Phase 10 là **lớp giao tiếp cuối cùng giữa hệ thống và người dùng**. Mọi sự kiện quan trọng — đặt hàng, thanh toán thất bại, flash sale sắp bắt đầu — đều vô nghĩa nếu người dùng không được thông báo kịp thời.

Ba tiêu chí bắt buộc:

1. **Multi-channel** — Cùng một sự kiện, gửi qua nhiều kênh (in-app, email, WebSocket) tùy mức độ quan trọng
2. **Non-blocking** — Email gửi async qua queue, Socket.IO push riêng biệt, không làm chậm request chính
3. **Scalable** — Khi chạy nhiều instance, mọi user đều nhận notification bất kể connect tới instance nào

| Phase nguồn | Sự kiện | Notification |
|---|---|---|
| Phase 7 (Order) | `order.placed`, `order.shipped`, `order.delivered` | Thông báo cho buyer + seller |
| Phase 8 (Payment) | `payment.completed`, `payment.failed` | Xác nhận / Cảnh báo lỗi |
| Phase 9 (Flash Sale) | `flash_sale.starting`, `flash_sale.checkout_ready` | Nhắc nhở + real-time push |
| Phase 5 (Seller) | `seller.approved`, `seller.rejected` | Email + in-app cho seller |

---

## Mục lục

1. [10.1 Notification Model](#101-notification-model)
2. [10.2 Multi-channel Dispatcher](#102-multi-channel-dispatcher)
3. [10.3 Notification Templates](#103-notification-templates)
4. [10.4 Event → Notification Mapping](#104-event--notification-mapping)
5. [10.5 Socket.IO Infrastructure](#105-socketio-infrastructure)
6. [10.6 Controller & DTOs](#106-controller--dtos)
7. [10.7 Email Channel & RabbitMQ](#107-email-channel--rabbitmq)
8. [10.8 Module Wiring](#108-module-wiring)
9. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
10. [Pitfalls & Gotchas](#pitfalls--gotchas)
11. [Interview HOT Questions](#interview-hot-questions)

---

## 10.1 Notification Model

Bảng `Notification` là **single source of truth** cho mọi thông báo. Socket.IO và email chỉ là phương tiện delivery, bảng này là bản ghi chính thức — đảm bảo user offline vẫn xem lại được, có unread count, có audit trail.

**File**: `backend/prisma/models/notification.prisma`

```prisma
model Notification {
  id        String    @id @default(uuid())
  userId    String    @map("user_id")
  type      String    // ORDER_PLACED, ORDER_SHIPPED, SELLER_APPROVED, FLASH_SALE_REMINDER, ...
  channel   String    // IN_APP, EMAIL, SOCKET
  title     String
  body      String
  metadata  Json?     // { orderId, orderNumber, trackingNumber, shopName, ... }
  isRead    Boolean   @default(false) @map("is_read")
  readAt    DateTime? @map("read_at")
  createdAt DateTime  @default(now()) @map("created_at")

  @@map("notifications")
  @@index([userId, isRead, createdAt(sort: Desc)])
  @@index([userId, createdAt(sort: Desc)])
  @@index([type])
  @@schema("platform")
}
```

**Tại sao `channel` lưu per-record?** Khi cùng sự kiện gửi qua nhiều kênh (IN_APP + EMAIL), tạo nhiều record — mỗi record một kênh. Cho phép track trạng thái riêng (email đã gửi? in-app đã đọc?) và query đơn giản: `WHERE channel = 'IN_APP' AND isRead = false`.

**Composite index** `[userId, isRead, createdAt(sort: Desc)]` phục vụ query phổ biến nhất: lấy notification chưa đọc của user, mới nhất trước — index scan O(log n) thay vì table scan O(n).

**File**: `backend/src/modules/notification/constants/notification.constants.ts`

```typescript
export const RABBITMQ_EMAIL_SERVICE = 'RABBITMQ_EMAIL_SERVICE';

export const NotificationType = {
  ORDER_PLACED: 'ORDER_PLACED',
  ORDER_SHIPPED: 'ORDER_SHIPPED',
  ORDER_DELIVERED: 'ORDER_DELIVERED',
  PAYMENT_COMPLETED: 'PAYMENT_COMPLETED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  SELLER_APPROVED: 'SELLER_APPROVED',
  SELLER_REJECTED: 'SELLER_REJECTED',
  FLASH_SALE_REMINDER: 'FLASH_SALE_REMINDER',
  FLASH_SALE_STARTED: 'FLASH_SALE_STARTED',
  REVIEW_REMINDER: 'REVIEW_REMINDER',
  SELLER_NEW_ORDER: 'SELLER_NEW_ORDER',
  SELLER_ORDER_CANCELLED: 'SELLER_ORDER_CANCELLED',
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

export const NotificationChannel = {
  IN_APP: 'IN_APP',
  EMAIL: 'EMAIL',
  SOCKET: 'SOCKET',
} as const;

export type NotificationChannel = (typeof NotificationChannel)[keyof typeof NotificationChannel];
```

Dùng `as const` object thay vì Prisma enum để mở rộng mà không cần migration.

---

## 10.2 Multi-channel Dispatcher

### Strategy Pattern

Mỗi kênh có logic hoàn toàn khác (DB insert, WebSocket emit, RabbitMQ publish). Strategy Pattern cho phép **thêm kênh mới mà không sửa code cũ**.

**File**: `backend/src/modules/notification/channels/notification-channel.interface.ts`

```typescript
export interface NotificationPayload {
  userId: string;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, any>;
}

export interface INotificationChannel {
  readonly channelName: string;
  /** Must NOT throw — log errors and return gracefully. */
  send(payload: NotificationPayload): Promise<void>;
}
```

**Quy tắc quan trọng**: `send()` không được throw. Nếu email fail, không được block in-app.

**File**: `backend/src/modules/notification/channels/in-app.channel.ts`

```typescript
@Injectable()
export class InAppChannel implements INotificationChannel {
  private readonly logger = new Logger(InAppChannel.name);
  readonly channelName = NotificationChannel.IN_APP;

  constructor(private readonly prisma: PrismaService) {}

  async send(payload: NotificationPayload): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          userId: payload.userId,
          type: payload.type,
          channel: this.channelName,
          title: payload.title,
          body: payload.body,
          metadata: payload.metadata ?? undefined,
          isRead: false,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to create in-app notification for user ${payload.userId}`, error.stack);
    }
  }
}
```

**File**: `backend/src/modules/notification/channels/socket.channel.ts`

```typescript
@Injectable()
export class SocketChannel implements INotificationChannel {
  private readonly logger = new Logger(SocketChannel.name);
  readonly channelName = NotificationChannel.SOCKET;

  constructor(private readonly gateway: NotificationGateway) {}

  async send(payload: NotificationPayload): Promise<void> {
    try {
      this.gateway.sendToUser(payload.userId, {
        type: payload.type,
        title: payload.title,
        body: payload.body,
        metadata: payload.metadata,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.error(`Failed socket push to user ${payload.userId}`, error.stack);
    }
  }
}
```

**File**: `backend/src/modules/notification/channels/email.channel.ts`

```typescript
@Injectable()
export class EmailChannel implements INotificationChannel {
  private readonly logger = new Logger(EmailChannel.name);
  readonly channelName = NotificationChannel.EMAIL;

  constructor(@Inject(RABBITMQ_EMAIL_SERVICE) private readonly emailClient: ClientProxy) {}

  async send(payload: NotificationPayload): Promise<void> {
    try {
      // Fire-and-forget to RabbitMQ — consumer handles actual email sending
      this.emailClient.emit('notification.email.send', {
        userId: payload.userId,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        metadata: payload.metadata,
        enqueuedAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.error(`Failed to enqueue email for user ${payload.userId}`, error.stack);
    }
  }
}
```

### NotificationService — Orchestrator

**File**: `backend/src/modules/notification/notification.service.ts`

```typescript
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly channelMap: Map<string, INotificationChannel>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly templateService: NotificationTemplateService,
    inAppChannel: InAppChannel,
    socketChannel: SocketChannel,
    emailChannel: EmailChannel,
  ) {
    this.channelMap = new Map();
    this.channelMap.set(inAppChannel.channelName, inAppChannel);
    this.channelMap.set(socketChannel.channelName, socketChannel);
    this.channelMap.set(emailChannel.channelName, emailChannel);
  }

  /** Dispatch to multiple channels in parallel — failure in one does not affect others. */
  async send(options: {
    userId: string;
    type: string;
    channels: string[];
    title: string;
    body: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    const payload: NotificationPayload = { ...options };

    const results = await Promise.allSettled(
      options.channels.map(async (name) => {
        const channel = this.channelMap.get(name);
        if (!channel) {
          this.logger.warn(`Unknown channel: ${name}`);
          return;
        }
        await channel.send(payload);
      }),
    );

    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length > 0) {
      this.logger.warn(`${failures.length}/${options.channels.length} channels failed for ${options.type}`);
    }
  }

  /** Resolve template then dispatch. */
  async sendFromTemplate(
    userId: string,
    type: string,
    channels: string[],
    templateData: Record<string, any>,
    metadata?: Record<string, any>,
  ): Promise<void> {
    const { title, body } = this.templateService.render(type, templateData);
    await this.send({ userId, type, channels, title, body, metadata });
  }

  async markRead(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notification) return null;
    if (notification.isRead) return notification;

    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return result.count;
  }

  /** Cursor-based pagination — consistent results when new notifications arrive. */
  async getUnread(userId: string, cursor?: string, limit = 20) {
    const notifications = await this.prisma.notification.findMany({
      where: {
        userId,
        isRead: false,
        channel: 'IN_APP',
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    return this.paginateResult(notifications, limit);
  }

  async getAll(userId: string, cursor?: string, limit = 20) {
    const notifications = await this.prisma.notification.findMany({
      where: {
        userId,
        channel: 'IN_APP',
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    return this.paginateResult(notifications, limit);
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, isRead: false, channel: 'IN_APP' },
    });
  }

  private paginateResult(items: any[], limit: number) {
    const hasMore = items.length > limit;
    const result = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore ? result[result.length - 1].createdAt.toISOString() : null;
    return { items: result, nextCursor, hasMore };
  }
}
```

**Tại sao `Promise.allSettled`?** `Promise.all` dừng ngay khi một promise reject → email fail sẽ block Socket. `allSettled` luôn chạy hết tất cả.

**Tại sao cursor-based?** Offset-based bị duplicate khi notification mới đến giữa chừng pagination. Cursor dùng `createdAt < cursor` nên kết quả ổn định.

---

## 10.3 Notification Templates

Tách nội dung khỏi logic — đổi wording chỉ sửa một chỗ, dễ hỗ trợ đa ngôn ngữ sau này. Dùng regex `{{variable}}` thay vì Handlebars — đủ cho notification, không cần thêm dependency.

**File**: `backend/src/modules/notification/notification-template.service.ts`

```typescript
@Injectable()
export class NotificationTemplateService {
  private readonly logger = new Logger(NotificationTemplateService.name);

  private readonly templates: Record<string, { title: string; body: string }> = {
    ORDER_PLACED: {
      title: 'Đặt hàng thành công',
      body: 'Đơn hàng #{{orderNumber}} đã được đặt thành công. Chúng tôi sẽ xử lý trong thời gian sớm nhất.',
    },
    ORDER_SHIPPED: {
      title: 'Đơn hàng đang vận chuyển',
      body: 'Đơn hàng #{{orderNumber}} đang được vận chuyển. Mã theo dõi: {{trackingNumber}}.',
    },
    ORDER_DELIVERED: {
      title: 'Đơn hàng đã giao thành công',
      body: 'Đơn hàng #{{orderNumber}} đã được giao. Hãy kiểm tra và xác nhận nhé!',
    },
    PAYMENT_COMPLETED: {
      title: 'Thanh toán thành công',
      body: 'Thanh toán {{amount}} cho đơn hàng #{{orderNumber}} đã hoàn tất qua {{provider}}.',
    },
    PAYMENT_FAILED: {
      title: 'Thanh toán thất bại',
      body: 'Thanh toán cho đơn hàng #{{orderNumber}} không thành công. Vui lòng thử lại.',
    },
    SELLER_APPROVED: {
      title: 'Shop đã được phê duyệt',
      body: 'Chúc mừng! Shop "{{shopName}}" đã được phê duyệt. Bạn có thể bắt đầu đăng bán sản phẩm.',
    },
    SELLER_REJECTED: {
      title: 'Yêu cầu mở shop bị từ chối',
      body: 'Shop "{{shopName}}" bị từ chối. Lý do: {{reason}}. Vui lòng chỉnh sửa và nộp lại.',
    },
    FLASH_SALE_REMINDER: {
      title: 'Flash Sale sắp bắt đầu!',
      body: 'Flash sale "{{saleName}}" sẽ bắt đầu sau {{minutesLeft}} phút. Chuẩn bị săn deal!',
    },
    FLASH_SALE_STARTED: {
      title: 'Flash Sale đã bắt đầu!',
      body: 'Flash sale "{{saleName}}" đã bắt đầu. Nhanh tay trước khi hết hàng!',
    },
    REVIEW_REMINDER: {
      title: 'Đánh giá đơn hàng',
      body: 'Bạn có hài lòng với đơn hàng #{{orderNumber}}? Hãy để lại đánh giá!',
    },
    SELLER_NEW_ORDER: {
      title: 'Đơn hàng mới',
      body: 'Bạn có đơn hàng mới #{{orderNumber}} từ khách hàng. Vui lòng xác nhận.',
    },
    SELLER_ORDER_CANCELLED: {
      title: 'Đơn hàng bị hủy',
      body: 'Đơn hàng #{{orderNumber}} đã bị hủy bởi {{cancelledBy}}. Lý do: {{reason}}.',
    },
  };

  render(type: string, data: Record<string, any>): { title: string; body: string } {
    const template = this.templates[type];
    if (!template) {
      this.logger.warn(`No template for type: ${type}`);
      return { title: type, body: JSON.stringify(data) };
    }
    return {
      title: this.interpolate(template.title, data),
      body: this.interpolate(template.body, data),
    };
  }

  private interpolate(template: string, data: Record<string, any>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const value = data[key];
      if (value === undefined || value === null) {
        this.logger.warn(`Missing template variable: ${key}`);
        return '';
      }
      return String(value);
    });
  }
}
```

---

## 10.4 Event → Notification Mapping

**File**: `backend/src/modules/notification/notification-event.listener.ts`

```typescript
@Injectable()
export class NotificationEventListener {
  private readonly logger = new Logger(NotificationEventListener.name);

  constructor(private readonly notificationService: NotificationService) {}

  @OnEvent('order.placed')
  async handleOrderPlaced(event: {
    orderId: string; orderNumber: string; buyerId: string; sellerId: string;
  }) {
    // Buyer: IN_APP + EMAIL
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'ORDER_PLACED',
      [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
      { orderNumber: event.orderNumber },
      { orderId: event.orderId, orderNumber: event.orderNumber },
    );
    // Seller: IN_APP + SOCKET
    await this.notificationService.sendFromTemplate(
      event.sellerId, 'SELLER_NEW_ORDER',
      [NotificationChannel.IN_APP, NotificationChannel.SOCKET],
      { orderNumber: event.orderNumber },
      { orderId: event.orderId, orderNumber: event.orderNumber },
    );
  }

  @OnEvent('order.shipped')
  async handleOrderShipped(event: {
    orderId: string; orderNumber: string; buyerId: string; trackingNumber?: string;
  }) {
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'ORDER_SHIPPED',
      [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
      { orderNumber: event.orderNumber, trackingNumber: event.trackingNumber ?? 'N/A' },
      { orderId: event.orderId, trackingNumber: event.trackingNumber },
    );
  }

  @OnEvent('order.delivered')
  async handleOrderDelivered(event: { orderId: string; orderNumber: string; buyerId: string }) {
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'ORDER_DELIVERED',
      [NotificationChannel.IN_APP, NotificationChannel.SOCKET],
      { orderNumber: event.orderNumber },
      { orderId: event.orderId },
    );
    // Review reminder
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'REVIEW_REMINDER',
      [NotificationChannel.IN_APP],
      { orderNumber: event.orderNumber },
      { orderId: event.orderId },
    );
  }

  @OnEvent('payment.completed')
  async handlePaymentCompleted(event: {
    orderId: string; orderNumber: string; buyerId: string; amount: number; provider: string;
  }) {
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'PAYMENT_COMPLETED',
      [NotificationChannel.IN_APP, NotificationChannel.SOCKET],
      { orderNumber: event.orderNumber, amount: new Intl.NumberFormat('vi-VN').format(event.amount) + ' VND', provider: event.provider },
      { orderId: event.orderId },
    );
  }

  @OnEvent('payment.failed')
  async handlePaymentFailed(event: { orderId: string; orderNumber: string; buyerId: string; reason?: string }) {
    await this.notificationService.sendFromTemplate(
      event.buyerId, 'PAYMENT_FAILED',
      [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
      { orderNumber: event.orderNumber },
      { orderId: event.orderId, reason: event.reason },
    );
  }

  @OnEvent('seller.approved')
  async handleSellerApproved(event: { userId: string; shopName: string; shopId: string }) {
    await this.notificationService.sendFromTemplate(
      event.userId, 'SELLER_APPROVED',
      [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
      { shopName: event.shopName },
      { shopId: event.shopId },
    );
  }

  @OnEvent('seller.rejected')
  async handleSellerRejected(event: { userId: string; shopName: string; reason: string }) {
    await this.notificationService.sendFromTemplate(
      event.userId, 'SELLER_REJECTED',
      [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
      { shopName: event.shopName, reason: event.reason },
      { shopName: event.shopName, reason: event.reason },
    );
  }

  @OnEvent('flash_sale.starting')
  async handleFlashSaleStarting(event: { saleId: string; saleName: string; subscriberIds: string[]; minutesLeft: number }) {
    await Promise.allSettled(
      event.subscriberIds.map((userId) =>
        this.notificationService.sendFromTemplate(
          userId, 'FLASH_SALE_REMINDER',
          [NotificationChannel.IN_APP, NotificationChannel.SOCKET],
          { saleName: event.saleName, minutesLeft: String(event.minutesLeft) },
          { saleId: event.saleId },
        ),
      ),
    );
  }

  @OnEvent('flash_sale.started')
  async handleFlashSaleStarted(event: { saleId: string; saleName: string; subscriberIds: string[] }) {
    await Promise.allSettled(
      event.subscriberIds.map((userId) =>
        this.notificationService.sendFromTemplate(
          userId, 'FLASH_SALE_STARTED',
          [NotificationChannel.IN_APP, NotificationChannel.SOCKET],
          { saleName: event.saleName },
          { saleId: event.saleId },
        ),
      ),
    );
  }
}
```

### Bảng tổng hợp Event → Channel

| Sự kiện | Người nhận | Kênh | Lý do chọn kênh |
|---|---|---|---|
| `order.placed` | Buyer | IN_APP + EMAIL | Email xác nhận quan trọng, cần giữ lại |
| `order.placed` | Seller | IN_APP + SOCKET | Seller cần biết ngay để xử lý |
| `order.shipped` | Buyer | IN_APP + EMAIL | Tracking number cần giữ tra cứu |
| `order.delivered` | Buyer | IN_APP + SOCKET | Xác nhận real-time, không cần email |
| `payment.failed` | Buyer | IN_APP + EMAIL | Cần hành động (thanh toán lại) → email đảm bảo nhận |
| `payment.completed` | Buyer | IN_APP + SOCKET | Chỉ xác nhận, Socket đủ |
| `seller.approved` | Seller | IN_APP + EMAIL | Milestone quan trọng |
| `flash_sale.*` | Subscribers | IN_APP + SOCKET | Cần real-time tuyệt đối |

---

## 10.5 Socket.IO Infrastructure

### Notification Gateway

**File**: `backend/src/modules/notification/notification.gateway.ts`

```typescript
@WebSocketGateway({
  namespace: '/notifications',
  cors: { origin: '*', credentials: true },
  transports: ['websocket', 'polling'],
})
export class NotificationGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(NotificationGateway.name);
  private readonly connectedUsers = new Map<string, Set<string>>(); // userId → socketIds

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  afterInit(): void {
    this.logger.log('Notification WebSocket Gateway initialized');
  }

  /** Authenticate on connection — JWT in handshake auth or Authorization header. */
  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = client.handshake.auth?.token
        || client.handshake.headers?.authorization?.replace('Bearer ', '');

      if (!token) { client.disconnect(true); return; }

      const payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      const userId = payload.sub;
      (client as any).userId = userId;
      await client.join(`user:${userId}`);

      if (!this.connectedUsers.has(userId)) this.connectedUsers.set(userId, new Set());
      this.connectedUsers.get(userId)!.add(client.id);

      this.logger.log(`User ${userId} connected (socket: ${client.id})`);
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const userId = (client as any).userId;
    if (userId) {
      const sockets = this.connectedUsers.get(userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) this.connectedUsers.delete(userId);
      }
    }
  }

  /** Send to all connected devices of a user via room. */
  sendToUser(userId: string, data: any): void {
    this.server.to(`user:${userId}`).emit('notification', data);
  }

  broadcast(data: any): void {
    this.server.emit('notification', data);
  }

  isUserOnline(userId: string): boolean {
    return (this.connectedUsers.get(userId)?.size ?? 0) > 0;
  }

  @SubscribeMessage('notification:ack')
  handleAck(@ConnectedSocket() client: Socket, @MessageBody() data: { notificationId: string }): void {
    this.logger.debug(`User ${(client as any).userId} ack ${data.notificationId}`);
  }
}
```

**Room strategy**: Mỗi user join room `user:{userId}`. Một user nhiều tab/thiết bị → nhiều sockets cùng room → `server.to()` gửi đến tất cả.

### Redis Adapter — Multi-instance Scaling

Khi chạy 2+ instances, Socket.IO lưu connection in-memory → instance A không biết connection ở B. Redis Adapter publish event qua Redis Pub/Sub, tất cả instances relay.

**File**: `backend/src/modules/notification/adapters/redis-io.adapter.ts`

```typescript
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter>;

  async connectToRedis(redisUrl: string): Promise<void> {
    const pubClient = createClient({ url: redisUrl });
    const subClient = pubClient.duplicate();

    pubClient.on('error', (err) => this.logger.error('Redis Pub error:', err.message));
    subClient.on('error', (err) => this.logger.error('Redis Sub error:', err.message));

    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient);
    this.logger.log('Redis IO Adapter connected');
  }

  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: process.env.CORS_ORIGIN || '*', credentials: true },
    });
    server.adapter(this.adapterConstructor);
    return server;
  }
}
```

Setup trong `main.ts`:

```typescript
const redisIoAdapter = new RedisIoAdapter(app);
await redisIoAdapter.connectToRedis(configService.get('REDIS_URL', 'redis://localhost:6379'));
app.useWebSocketAdapter(redisIoAdapter);
```

Client-side kết nối:

```typescript
const socket = io('http://localhost:3000/notifications', {
  auth: { token: 'eyJhbGciOi...' },
  transports: ['websocket'],
});
socket.on('notification', (data) => { /* update UI */ });
```

---

## 10.6 Controller & DTOs

**File**: `backend/src/modules/notification/dto/get-notifications.dto.ts`

```typescript
export class GetNotificationsDto {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) @Max(50) limit?: number = 20;
  @IsOptional() @IsString() filter?: 'all' | 'unread';
}
```

**File**: `backend/src/modules/notification/dto/mark-read.dto.ts`

```typescript
export class MarkReadParamDto {
  @IsUUID() id: string;
}
```

**File**: `backend/src/modules/notification/notification.controller.ts`

```typescript
@Controller('api/v1/notifications')
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  async list(@CurrentUser('id') userId: string, @Query() query: GetNotificationsDto) {
    return query.filter === 'unread'
      ? this.notificationService.getUnread(userId, query.cursor, query.limit)
      : this.notificationService.getAll(userId, query.cursor, query.limit);
  }

  @Get('unread-count') // MUST be before :id routes
  async unreadCount(@CurrentUser('id') userId: string) {
    return { count: await this.notificationService.getUnreadCount(userId) };
  }

  @Patch('read-all') // MUST be before :id routes
  @HttpCode(HttpStatus.OK)
  async markAllRead(@CurrentUser('id') userId: string) {
    const count = await this.notificationService.markAllRead(userId);
    return { success: true, message: `Đã đánh dấu ${count} notification đã đọc` };
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  async markRead(@CurrentUser('id') userId: string, @Param() params: MarkReadParamDto) {
    const result = await this.notificationService.markRead(userId, params.id);
    if (!result) throw new NotFoundException('Không tìm thấy notification');
    return { success: true, message: 'Đã đánh dấu đã đọc' };
  }
}
```

**Thứ tự route quan trọng**: `unread-count` và `read-all` phải khai báo **trước** `:id/read`. Nếu không, NestJS match "read-all" thành `id = "read-all"`.

---

## 10.7 Email Channel & RabbitMQ

Email **không gửi trực tiếp** trong channel. Đẩy vào RabbitMQ → consumer gửi async. Lý do: SMTP mất 1-5 giây, retry logic ở consumer, scale riêng biệt.

**File**: `backend/src/modules/notification/consumers/email.consumer.ts`

```typescript
@Controller()
export class EmailConsumer {
  private readonly logger = new Logger(EmailConsumer.name);
  constructor(private readonly mailer: MailerService) {}

  @EventPattern('notification.email.send')
  async handle(
    @Payload() data: { userId: string; type: string; title: string; body: string },
    @Ctx() context: RmqContext,
  ) {
    const channel = context.getChannelRef();
    const msg = context.getMessage();

    try {
      const email = await this.mailer.getUserEmail(data.userId);
      if (!email) { channel.ack(msg); return; }

      await this.mailer.sendEmail({
        to: email,
        subject: data.title,
        html: `<div style="font-family:Arial;max-width:600px;margin:0 auto;padding:20px">
          <h2>${data.title}</h2><p>${data.body}</p>
          <hr><small>Flash Sale E-Commerce</small></div>`,
      });
      channel.ack(msg);
    } catch (error) {
      this.logger.error(`Email failed for ${data.userId}: ${error.message}`);
      channel.nack(msg, false, true); // Requeue for retry
    }
  }
}
```

**File**: `backend/src/modules/notification/consumers/mailer.service.ts`

```typescript
@Injectable()
export class MailerService {
  private transporter: nodemailer.Transporter;

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService) {
    this.transporter = nodemailer.createTransport({
      host: config.get('SMTP_HOST', 'smtp.gmail.com'),
      port: config.get('SMTP_PORT', 587),
      secure: false,
      auth: { user: config.get('SMTP_USER'), pass: config.get('SMTP_PASS') },
    });
  }

  async sendEmail(opts: { to: string; subject: string; html: string }) {
    await this.transporter.sendMail({
      from: this.config.get('SMTP_FROM', 'Flash Sale <noreply@flashsale.vn>'),
      ...opts,
    });
  }

  async getUserEmail(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    return user?.email ?? null;
  }
}
```

---

## 10.8 Module Wiring

**File**: `backend/src/modules/notification/notification.module.ts`

```typescript
@Module({
  imports: [
    PrismaModule,
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({ secret: config.get('JWT_SECRET') }),
      inject: [ConfigService],
    }),
    ClientsModule.registerAsync([{
      name: RABBITMQ_EMAIL_SERVICE,
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        transport: Transport.RMQ,
        options: {
          urls: [config.get('RABBITMQ_URL', 'amqp://localhost:5672')],
          queue: 'notification_email_queue',
          queueOptions: { durable: true },
          noAck: false,
        },
      }),
      inject: [ConfigService],
    }]),
  ],
  controllers: [NotificationController, EmailConsumer],
  providers: [
    NotificationService, NotificationTemplateService,
    InAppChannel, SocketChannel, EmailChannel,
    NotificationGateway, NotificationEventListener, MailerService,
  ],
  exports: [NotificationService, NotificationGateway],
})
export class NotificationModule {}
```

Thêm vào `app.module.ts`: `import { NotificationModule } ...` → thêm vào `imports[]`.

### Packages cần cài

```bash
npm install @nestjs/websockets @nestjs/platform-socket.io socket.io @socket.io/redis-adapter nodemailer
npm install -D @types/nodemailer
```

---

## Danh sách file & Thứ tự triển khai

### File mới

| # | File | Mô tả |
|---|---|---|
| 1 | `backend/prisma/models/notification.prisma` | Prisma model |
| 2 | `backend/src/modules/notification/constants/notification.constants.ts` | Constants |
| 3 | `backend/src/modules/notification/channels/notification-channel.interface.ts` | Interface |
| 4 | `backend/src/modules/notification/channels/in-app.channel.ts` | In-app channel |
| 5 | `backend/src/modules/notification/channels/socket.channel.ts` | Socket channel |
| 6 | `backend/src/modules/notification/channels/email.channel.ts` | Email channel |
| 7 | `backend/src/modules/notification/notification-template.service.ts` | Template engine |
| 8 | `backend/src/modules/notification/notification.service.ts` | Core service |
| 9 | `backend/src/modules/notification/notification.gateway.ts` | WebSocket gateway |
| 10 | `backend/src/modules/notification/adapters/redis-io.adapter.ts` | Redis adapter |
| 11 | `backend/src/modules/notification/notification-event.listener.ts` | Event listener |
| 12 | `backend/src/modules/notification/notification.controller.ts` | REST endpoints |
| 13 | `backend/src/modules/notification/dto/get-notifications.dto.ts` | Query DTO |
| 14 | `backend/src/modules/notification/dto/mark-read.dto.ts` | Param DTO |
| 15 | `backend/src/modules/notification/consumers/email.consumer.ts` | Email consumer |
| 16 | `backend/src/modules/notification/consumers/mailer.service.ts` | Nodemailer wrapper |
| 17 | `backend/src/modules/notification/notification.module.ts` | Module wiring |

### File cần sửa

| File | Thay đổi |
|---|---|
| `backend/src/app.module.ts` | Import NotificationModule |
| `backend/src/main.ts` | Setup RedisIoAdapter |
| `backend/.env.example` | Thêm SMTP_*, RABBITMQ_URL |

### Thứ tự triển khai

```
Bước 1: notification.prisma → prisma migrate dev
Bước 2: constants + interface (không dependency)
Bước 3: notification-template.service.ts
Bước 4: notification.gateway.ts + redis-io.adapter.ts
Bước 5: 3 channels (phụ thuộc interface + gateway)
Bước 6: notification.service.ts (phụ thuộc channels + template)
Bước 7: DTOs + controller
Bước 8: notification-event.listener.ts
Bước 9: mailer.service.ts + email.consumer.ts
Bước 10: notification.module.ts → app.module.ts → main.ts
```

---

## Pitfalls & Gotchas

### 1. Gửi email trong request cycle

**SAI**: `await nodemailer.sendMail()` trong service → block 3-5 giây.
**ĐÚNG**: Đẩy vào RabbitMQ queue, consumer gửi async. API trả về ngay.

### 2. Không có Redis Adapter cho Socket.IO

**SAI**: Dùng `IoAdapter` mặc định.
**ĐÚNG**: `RedisIoAdapter` với `@socket.io/redis-adapter`.
**Hậu quả**: 2 instances → 50% notification mất (user connect instance khác).

### 3. Chỉ push Socket, không lưu DB

**SAI**: `server.emit()` mà không tạo record.
**ĐÚNG**: Luôn tạo IN_APP record trước, Socket chỉ là kênh bổ sung.
**Hậu quả**: Không badge count, user offline mất notification vĩnh viễn.

### 4. Route parameter conflict

**SAI**: `:id/read` khai báo trước `read-all` → NestJS match "read-all" thành `id`.
**ĐÚNG**: Static routes (`unread-count`, `read-all`) trước dynamic routes (`:id`).

### 5. Promise.all thay vì Promise.allSettled

**SAI**: `Promise.all(channels.map(...))` → email fail chặn Socket.
**ĐÚNG**: `Promise.allSettled` đảm bảo mọi channel đều chạy.

### 6. WebSocket không xác thực

**SAI**: `handleConnection` không verify JWT → ai cũng connect và join room `user:{targetId}`.
**ĐÚNG**: Verify JWT, disconnect nếu invalid. Periodic re-validation cho token expiry.

### 7. N+1 query cho nhiều subscribers

**SAI**: Loop `findUnique` cho mỗi subscriber khi gửi flash sale notification.
**ĐÚNG**: IN_APP + SOCKET channels chỉ cần userId, không cần query user. Email channel lookup ở consumer.

### 8. Token expire trên WebSocket

**SAI**: Chỉ verify lúc connect, connection sống mãi.
**ĐÚNG**: Periodic validation mỗi 5 phút hoặc client reconnect khi refresh token.

---

## Interview HOT Questions

### Q1: Multi-channel dispatch hoạt động thế nào?

Strategy Pattern: mỗi kênh implement `INotificationChannel` với method `send()`. `NotificationService` lưu channels trong Map, nhận danh sách kênh cần gửi, thực thi song song bằng `Promise.allSettled`. Mỗi channel tự handle lỗi — failure ở email không block in-app. Thêm kênh mới (SMS) chỉ cần tạo class + đăng ký.

### Q2: Socket.IO scale multi-instance bằng cách nào?

Socket.IO lưu connection in-memory. Nhiều instances → instance A không biết connection ở B. Redis Adapter publish event qua Redis Pub/Sub, tất cả instances subscribe và relay. Redis là message bus giữa instances. Cần sticky sessions nếu dùng long-polling fallback.

### Q3: Notification ordering có đảm bảo không?

Không hoàn toàn — multi-channel chạy song song nên email có thể đến trước in-app. Trong cùng kênh (in-app), ordering qua `createdAt DESC`. Cross-channel ordering không cần thiết. Nếu cần strict ordering (chat), dùng sequence number thay vì timestamp.

### Q4: Tại sao RabbitMQ cho email thay vì BullMQ?

RabbitMQ đã có từ Phase 7, persistent message sống sót qua broker restart, Dead Letter Exchange built-in cho retry, routing flexibility (exchange types). BullMQ cũng hợp lệ nhưng phụ thuộc Redis persistence.

### Q5: User có 100.000+ notifications thì sao?

Cursor-based pagination O(log n) nhờ composite index. Thêm: auto-archive sau 90 ngày, soft limit 1000 records mới nhất, unread count cache Redis TTL 30 giây.

### Q6: Event listener có thể miss event không?

`@OnEvent` là in-process — server crash thì mất. Chấp nhận được cho notification. Nếu cần guarantee, dùng Outbox Pattern từ Phase 7: lưu event cùng transaction, relay worker publish lên RabbitMQ.
