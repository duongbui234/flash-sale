# Phase 10 — Notifications & Real-time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Triển khai hệ thống notification đa kênh (IN_APP / SOCKET / EMAIL) end-to-end: domain event qua outbox + RabbitMQ → fan-out 3 dispatcher, có preferences per user, frontend bell + dropdown + page + toast realtime, email qua provider abstraction (Mailpit dev / SendGrid prod) + BullMQ queue.

**Architecture:** Reuse infra hiện có — OutboxWriter (Phase 7), `orders.events` topic exchange + BaseConsumer dedup, Redis IO adapter cho Socket.IO multi-instance, BullMQ. Module mới `notification` ở `backend/src/modules/notification/` với 3 dispatcher + 1 consumer + 1 gateway + 1 worker, `frontend/src/features/notifications/` cho UI. EVENT_NOTIFICATION_MAP làm single source of truth event → notification spec.

**Tech Stack:** NestJS 11, Prisma (multi-schema), `@golevelup/nestjs-rabbitmq`, `@nestjs/websockets` + Socket.IO + Redis adapter, BullMQ, Handlebars, Nodemailer, Mailpit (dev SMTP), SendGrid (prod), React + TanStack Query + sonner toast.

**Spec:** [`docs/superpowers/specs/2026-05-10-phase-10-notifications-realtime-design.md`](../specs/2026-05-10-phase-10-notifications-realtime-design.md)

---

## Pre-flight

- [ ] **Confirm clean working tree**: `git status` → no uncommitted changes (kiểm tra qua hook session-start).
- [ ] **Confirm branch**: tạo branch `phase-10-notifications` (`git checkout -b phase-10-notifications`).
- [ ] **Confirm services running**: `docker ps` thấy postgres, redis, rabbitmq up.

---

## File Structure (overview)

**Backend** — `backend/src/modules/notification/`:
```
notification.module.ts
controllers/
  notification.controller.ts
  notification-preference.controller.ts
services/
  notification.service.ts
  notification-preference.service.ts
  notification-template.service.ts
consumers/
  notification-dispatch.consumer.ts
dispatchers/
  in-app.dispatcher.ts
  socket.dispatcher.ts
  email.dispatcher.ts
realtime/
  notification.gateway.ts
email/
  email.service.ts
  email.worker.ts
  transport/
    email-transport.interface.ts
    mailpit.transport.ts
    sendgrid.transport.ts
    email-transport.factory.ts
  email-delivery-log.service.ts
mappings/
  event-notification.map.ts
  default-preferences.ts
templates/
  order-placed/{in-app.title.hbs,in-app.body.hbs,email.subject.hbs,email.html.hbs}
  ... (per type)
  _layouts/email-base.hbs
dto/
  notification.dto.ts
  notification-preference.dto.ts
```

**Backend (config + topology)** — modified:
- `backend/prisma/models/platform/notification.prisma` (NEW)
- `backend/src/modules/messaging/topology.ts` (add notification queue config helper)
- `backend/src/config/env.validation.ts` (add EMAIL_*/SENDGRID_API_KEY)
- `backend/src/app.module.ts` (register NotificationModule)
- `backend/src/main.ts` (already has Redis IO adapter)
- `packages/shared-types/src/permissions.ts` (3 new permission keys)
- `backend/prisma/seed.ts` (seed notification permissions to roles)

**Backend (docker + env)** — modified:
- `docker-compose.yml` (add mailpit service)
- `.env.example` (add EMAIL_*/SENDGRID_API_KEY/MAIL_FROM)

**Frontend** — `frontend/src/features/notifications/`:
```
api/notification.api.ts
hooks/
  useNotifications.ts
  useUnreadCount.ts
  useNotificationSocket.ts
  useNotificationPreferences.ts
components/
  NotificationBell.tsx
  NotificationDropdown.tsx
  NotificationItem.tsx
  NotificationToast.tsx
pages/
  NotificationsPage.tsx
  NotificationPreferencesPage.tsx
types.ts
```

**Frontend (integration)** — modified:
- `frontend/src/app/layout/Header.tsx` (mount `<NotificationBell />`)
- `frontend/src/app/router.tsx` (add `/notifications` and `/settings/notifications` routes)
- `frontend/src/app/providers.tsx` (mount `<NotificationToaster />` if separate from app sonner)

---

## Task 1: Prisma schema + migration

**Files:**
- Create: `backend/prisma/models/platform/notification.prisma`
- Test: manual — run `npx prisma validate` + `npx prisma migrate dev --create-only`

- [ ] **Step 1.1: Create notification.prisma**

```prisma
// backend/prisma/models/platform/notification.prisma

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

  @@schema("platform")
}

enum NotificationChannel {
  IN_APP
  EMAIL
  SOCKET

  @@schema("platform")
}

model Notification {
  id        String           @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  userId    String           @map("user_id") @db.Uuid
  type      NotificationType
  title     String           @db.VarChar(255)
  body      String           @db.Text
  metadata  Json             @default("{}")
  isRead    Boolean          @default(false) @map("is_read")
  readAt    DateTime?        @map("read_at")
  createdAt DateTime         @default(now()) @map("created_at")
  eventId   String           @map("event_id") @db.Uuid

  @@unique([eventId, userId], name: "notif_event_user_unique")
  @@index([userId, isRead, createdAt(sort: Desc)], name: "notif_user_unread_idx")
  @@index([userId, createdAt(sort: Desc)], name: "notif_user_created_idx")
  @@map("notifications")
  @@schema("platform")
}

model NotificationPreference {
  userId    String              @map("user_id") @db.Uuid
  type      NotificationType
  channel   NotificationChannel
  enabled   Boolean             @default(true)
  updatedAt DateTime            @updatedAt @map("updated_at")

  @@id([userId, type, channel])
  @@map("notification_preferences")
  @@schema("platform")
}

model EmailDeliveryLog {
  id             String    @id @default(dbgenerated("uuid_generate_v7()")) @db.Uuid
  notificationId String?   @map("notification_id") @db.Uuid
  toEmail        String    @map("to_email") @db.VarChar(320)
  subject        String    @db.VarChar(500)
  status         String    @db.VarChar(32) // QUEUED | SENT | FAILED | BOUNCED
  providerId     String?   @map("provider_id") @db.VarChar(128)
  errorMessage   String?   @map("error_message") @db.Text
  attempts       Int       @default(0)
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")

  @@index([notificationId], name: "email_log_notif_idx")
  @@index([status, createdAt(sort: Desc)], name: "email_log_status_idx")
  @@map("email_delivery_logs")
  @@schema("platform")
}
```

- [ ] **Step 1.2: Validate schema**

Run: `cd backend && npx prisma validate`
Expected: `The schema at prisma/schema.prisma is valid 🚀`

- [ ] **Step 1.3: Generate migration (create-only, không apply)**

Run: `cd backend && npx prisma migrate dev --create-only --name phase10_notifications`
Expected: file `backend/prisma/migrations/<timestamp>_phase10_notifications/migration.sql` được tạo, app chưa apply.

- [ ] **Step 1.4: Audit migration SQL**

Invoke `/audit-migration` skill. Expected: PASS — không có DROP, không có rename, không có NOT NULL trên column hiện hữu.

- [ ] **Step 1.5: Apply migration**

Run: `cd backend && npx prisma migrate dev`
Expected: migration applied, `notifications`, `notification_preferences`, `email_delivery_logs` tables tồn tại trong schema `platform`.

- [ ] **Step 1.6: Regenerate Prisma client**

Run: `cd backend && npx prisma generate`
Expected: client regenerated, `Notification`, `NotificationPreference`, `EmailDeliveryLog` types xuất hiện trong `src/generated/prisma/client.d.ts`.

- [ ] **Step 1.7: Commit**

```bash
git add backend/prisma/models/platform/notification.prisma backend/prisma/migrations/
git commit -m "feat(phase10): prisma schema cho notification + email delivery log"
```

---

## Task 2: Permissions + role seed

**Files:**
- Modify: `packages/shared-types/src/permissions.ts`
- Modify: `backend/prisma/seed/permissions.ts` (hoặc file tương đương — verify path qua `grep -r 'PERMISSION_DEFS' backend/prisma/`)
- Test: `cd backend && npx tsx prisma/seed.ts` đầu ra include 3 keys mới.

- [ ] **Step 2.1: Thêm 3 permission keys vào shared-types**

Edit `packages/shared-types/src/permissions.ts`, thêm vào `PERMISSION_DEFS`:

```ts
NOTIFICATION: {
    READ: { key: 'notification:read', description: 'Read own notifications' },
    UPDATE: { key: 'notification:update', description: 'Mark own notifications as read' },
},
NOTIFICATION_PREFERENCE: {
    MANAGE: {
        key: 'notification_preference:manage',
        description: 'Manage own notification preferences (per channel/type)',
    },
},
```

- [ ] **Step 2.2: Build shared-types**

Run: `cd packages/shared-types && pnpm build`
Expected: `dist/permissions.js` chứa 3 keys mới.

- [ ] **Step 2.3: Cấp 3 permissions cho BUYER, SELLER, ADMIN trong seed**

Find seed file: `grep -rn "ROLE_PERMISSION_MAP\|seedPermissions\|notification:read" backend/prisma/`. Update mapping để cả 3 role đều có `notification:read`, `notification:update`, `notification_preference:manage`.

Ví dụ snippet (chỉnh theo cấu trúc thực tế):

```ts
// backend/prisma/seed/permissions.ts
const COMMON_USER_PERMS = [
    PERMISSION_DEFS.NOTIFICATION.READ.key,
    PERMISSION_DEFS.NOTIFICATION.UPDATE.key,
    PERMISSION_DEFS.NOTIFICATION_PREFERENCE.MANAGE.key,
];
// → push vào BUYER, SELLER, ADMIN role permission arrays.
```

- [ ] **Step 2.4: Run seed**

Run: `cd backend && npx tsx prisma/seed.ts`
Expected: log có dòng `Upserted permission notification:read`, etc.

- [ ] **Step 2.5: Verify với /check-permission skill**

Invoke `/check-permission notification:read` — expected: cả 3 role đều có.

- [ ] **Step 2.6: Commit**

```bash
git add packages/shared-types/src/permissions.ts backend/prisma/seed/
git commit -m "feat(phase10): add notification permissions cho mọi role"
```

---

## Task 3: NotificationModule scaffold + DTO + REST controller (read API)

**Files:**
- Create: `backend/src/modules/notification/notification.module.ts`
- Create: `backend/src/modules/notification/dto/notification.dto.ts`
- Create: `backend/src/modules/notification/services/notification.service.ts`
- Create: `backend/src/modules/notification/services/notification.service.spec.ts`
- Create: `backend/src/modules/notification/controllers/notification.controller.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 3.1: Write failing test cho NotificationService.list**

```ts
// backend/src/modules/notification/services/notification.service.spec.ts
import { Test } from '@nestjs/testing';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationService } from './notification.service';

describe('NotificationService.list', () => {
    let svc: NotificationService;
    let prisma: PrismaService;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [NotificationService, PrismaService],
        }).compile();
        svc = moduleRef.get(NotificationService);
        prisma = moduleRef.get(PrismaService);
    });

    afterEach(async () => {
        await prisma.notification.deleteMany();
    });

    it('returns most-recent first, paginated cursor', async () => {
        const userId = '00000000-0000-7000-8000-000000000001';
        for (let i = 0; i < 5; i++) {
            await prisma.notification.create({
                data: {
                    userId,
                    eventId: `00000000-0000-7000-8000-00000000000${i}` as any,
                    type: 'ORDER_PLACED',
                    title: `t${i}`,
                    body: `b${i}`,
                },
            });
        }
        const page = await svc.list(userId, { limit: 3 });
        expect(page.items).toHaveLength(3);
        expect(page.items[0].title).toBe('t4');
        expect(page.nextCursor).toBeTruthy();
    });

    it('filters unread when filter=unread', async () => {
        const userId = '00000000-0000-7000-8000-000000000002';
        await prisma.notification.create({
            data: { userId, eventId: 'aaaaaaaa-0000-7000-8000-000000000001' as any,
                    type: 'ORDER_PLACED', title: 'unread', body: '', isRead: false },
        });
        await prisma.notification.create({
            data: { userId, eventId: 'aaaaaaaa-0000-7000-8000-000000000002' as any,
                    type: 'ORDER_PLACED', title: 'read', body: '', isRead: true },
        });
        const page = await svc.list(userId, { limit: 10, filter: 'unread' });
        expect(page.items.map(i => i.title)).toEqual(['unread']);
    });
});
```

- [ ] **Step 3.2: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/services/notification.service.spec.ts`
Expected: FAIL — `Cannot find module './notification.service'`.

- [ ] **Step 3.3: Implement NotificationService.list + count + markRead**

```ts
// backend/src/modules/notification/services/notification.service.ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';

export interface ListOpts {
    cursor?: string;
    limit: number;
    filter?: 'all' | 'unread';
}

@Injectable()
export class NotificationService {
    constructor(private readonly prisma: PrismaService) {}

    async list(userId: string, opts: ListOpts) {
        const where: Record<string, unknown> = { userId };
        if (opts.filter === 'unread') where.isRead = false;

        const items = await this.prisma.notification.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: opts.limit + 1,
            ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
        });
        const hasMore = items.length > opts.limit;
        const page = hasMore ? items.slice(0, -1) : items;
        const unreadCount = await this.prisma.notification.count({
            where: { userId, isRead: false },
        });
        return {
            items: page,
            nextCursor: hasMore ? page[page.length - 1].id : null,
            unreadCount,
        };
    }

    async unreadCount(userId: string): Promise<number> {
        return this.prisma.notification.count({ where: { userId, isRead: false } });
    }

    async markRead(userId: string, id: string): Promise<void> {
        const result = await this.prisma.notification.updateMany({
            where: { id, userId, isRead: false },
            data: { isRead: true, readAt: new Date() },
        });
        if (result.count === 0) {
            // either not found or already read — check existence to differentiate
            const exists = await this.prisma.notification.findFirst({
                where: { id, userId },
                select: { id: true },
            });
            if (!exists) throw new NotFoundException('Notification not found');
        }
    }

    async markAllRead(userId: string): Promise<{ count: number }> {
        const result = await this.prisma.notification.updateMany({
            where: { userId, isRead: false },
            data: { isRead: true, readAt: new Date() },
        });
        return { count: result.count };
    }
}
```

- [ ] **Step 3.4: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/services/notification.service.spec.ts`
Expected: 2 passed.

- [ ] **Step 3.5: Create DTOs**

```ts
// backend/src/modules/notification/dto/notification.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ListNotificationsQueryDto {
    @ApiProperty({ required: false }) @IsOptional() @IsUUID()
    cursor?: string;

    @ApiProperty({ required: false, default: 20, minimum: 1, maximum: 50 })
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
    limit: number = 20;

    @ApiProperty({ required: false, enum: ['all', 'unread'], default: 'all' })
    @IsOptional() @IsIn(['all', 'unread'])
    filter: 'all' | 'unread' = 'all';
}

export class NotificationItemDto {
    @ApiProperty() id!: string;
    @ApiProperty() type!: string;
    @ApiProperty() title!: string;
    @ApiProperty() body!: string;
    @ApiProperty({ type: Object }) metadata!: Record<string, unknown>;
    @ApiProperty() isRead!: boolean;
    @ApiProperty({ type: String, nullable: true }) readAt!: Date | null;
    @ApiProperty() createdAt!: Date;
}

export class ListNotificationsResponseDto {
    @ApiProperty({ type: [NotificationItemDto] }) items!: NotificationItemDto[];
    @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
    @ApiProperty() unreadCount!: number;
}
```

- [ ] **Step 3.6: Create controller**

```ts
// backend/src/modules/notification/controllers/notification.controller.ts
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequirePermissions } from 'src/modules/authz/require-permissions.decorator';
import { PermissionsGuard } from 'src/modules/authz/permissions.guard';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { NotificationService } from '../services/notification.service';
import { ListNotificationsQueryDto, ListNotificationsResponseDto } from '../dto/notification.dto';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('notifications')
export class NotificationController {
    constructor(private readonly svc: NotificationService) {}

    @Get()
    @RequirePermissions('notification:read')
    list(
        @CurrentUser('sub') userId: string,
        @Query() q: ListNotificationsQueryDto,
    ): Promise<ListNotificationsResponseDto> {
        return this.svc.list(userId, q);
    }

    @Get('unread-count')
    @RequirePermissions('notification:read')
    async unreadCount(@CurrentUser('sub') userId: string) {
        return { count: await this.svc.unreadCount(userId) };
    }

    @Patch(':id/read')
    @HttpCode(204)
    @RequirePermissions('notification:update')
    async markRead(
        @CurrentUser('sub') userId: string,
        @Param('id', new ParseUUIDPipe()) id: string,
    ): Promise<void> {
        await this.svc.markRead(userId, id);
    }

    @Patch('read-all')
    @RequirePermissions('notification:update')
    markAllRead(@CurrentUser('sub') userId: string) {
        return this.svc.markAllRead(userId);
    }
}
```

- [ ] **Step 3.7: Tạo NotificationModule**

```ts
// backend/src/modules/notification/notification.module.ts
import { Module } from '@nestjs/common';
import { NotificationController } from './controllers/notification.controller';
import { NotificationService } from './services/notification.service';

@Module({
    controllers: [NotificationController],
    providers: [NotificationService],
    exports: [NotificationService],
})
export class NotificationModule {}
```

- [ ] **Step 3.8: Đăng ký NotificationModule trong AppModule**

Edit `backend/src/app.module.ts`, thêm `NotificationModule` vào array `imports`.

- [ ] **Step 3.9: Smoke test endpoint**

Run: `pnpm dev:backend` (background). Login lấy JWT, gọi:
```bash
curl -H "Authorization: Bearer $JWT" http://localhost:8000/api/notifications
```
Expected: `200 { items: [], nextCursor: null, unreadCount: 0 }`.

- [ ] **Step 3.10: Commit**

```bash
git add backend/src/modules/notification backend/src/app.module.ts
git commit -m "feat(phase10): notification REST API list/count/mark-read"
```

---

## Task 4: NotificationGateway + Redis adapter wiring

**Files:**
- Create: `backend/src/modules/notification/realtime/notification.gateway.ts`
- Create: `backend/src/modules/notification/realtime/notification.gateway.spec.ts`
- Modify: `backend/src/modules/notification/notification.module.ts`

- [ ] **Step 4.1: Inspect existing Socket auth pattern**

Read `backend/src/modules/flash-sale/realtime/flash-sale.gateway.ts` — copy JWT auth approach (handshake `auth.token`, decode + verify, set `socket.data.userId`).

- [ ] **Step 4.2: Write gateway test**

```ts
// backend/src/modules/notification/realtime/notification.gateway.spec.ts
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { Server } from 'socket.io';
import { NotificationGateway } from './notification.gateway';

describe('NotificationGateway.emitToUser', () => {
    it('emits to correct room', async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [
                NotificationGateway,
                { provide: JwtService, useValue: { verify: () => ({ sub: 'u1' }) } },
            ],
        }).compile();
        const gateway = moduleRef.get(NotificationGateway);

        const emitSpy = jest.fn();
        const toSpy = jest.fn().mockReturnValue({ emit: emitSpy });
        const ofSpy = jest.fn().mockReturnValue({ to: toSpy });
        gateway.server = { of: ofSpy } as unknown as Server;

        gateway.emitToUser('u1', 'notification:new', { foo: 1 });

        expect(ofSpy).toHaveBeenCalledWith('/notifications');
        expect(toSpy).toHaveBeenCalledWith('user:u1');
        expect(emitSpy).toHaveBeenCalledWith('notification:new', { foo: 1 });
    });
});
```

- [ ] **Step 4.3: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/realtime/notification.gateway.spec.ts`
Expected: FAIL — `Cannot find module './notification.gateway'`.

- [ ] **Step 4.4: Implement gateway**

```ts
// backend/src/modules/notification/realtime/notification.gateway.ts
import { Logger } from '@nestjs/common';
import {
    OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({ namespace: '/notifications', cors: { origin: true, credentials: true } })
export class NotificationGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server!: Server;
    private readonly logger = new Logger(NotificationGateway.name);

    constructor(private readonly jwt: JwtService) {}

    async handleConnection(socket: Socket): Promise<void> {
        const token = (socket.handshake.auth?.token as string) ??
                      socket.handshake.headers.authorization?.replace(/^Bearer\s+/, '');
        if (!token) {
            socket.disconnect(true);
            return;
        }
        try {
            const payload = this.jwt.verify(token) as { sub: string };
            socket.data.userId = payload.sub;
            await socket.join(`user:${payload.sub}`);
            this.logger.debug(`socket connected user=${payload.sub} sid=${socket.id}`);
        } catch (err) {
            this.logger.warn(`socket auth failed sid=${socket.id}`);
            socket.disconnect(true);
        }
    }

    handleDisconnect(socket: Socket): void {
        this.logger.debug(`socket disconnected user=${socket.data.userId} sid=${socket.id}`);
    }

    emitToUser(userId: string, event: string, payload: unknown): void {
        this.server.of('/notifications').to(`user:${userId}`).emit(event, payload);
    }
}
```

- [ ] **Step 4.5: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/realtime/notification.gateway.spec.ts`
Expected: PASS.

- [ ] **Step 4.6: Register gateway trong NotificationModule**

Edit `notification.module.ts` thêm `NotificationGateway` vào `providers` + `exports`. Import `JwtModule` (kế thừa từ AuthModule global hoặc forRootAsync — verify pattern hiện tại: `grep -rn "JwtModule.register" backend/src/modules/auth/`).

- [ ] **Step 4.7: Verify Redis IO adapter active**

Read `backend/src/main.ts` — confirm `new RedisIoAdapter(app)` được set. Nếu chưa set namespace toàn cục thì kiểm tra adapter cũng phải attach cho namespace `/notifications` (Redis adapter đăng ký global).

- [ ] **Step 4.8: Smoke test**

Browser DevTools console (sau khi login):
```js
const s = io('http://localhost:8000/notifications', { auth: { token: localStorage.getItem('accessToken') } });
s.on('connect', () => console.log('connected'));
```
Expected: log `connected`. Backend log: `socket connected user=<userId>`.

- [ ] **Step 4.9: Commit**

```bash
git add backend/src/modules/notification/realtime backend/src/modules/notification/notification.module.ts
git commit -m "feat(phase10): notification websocket gateway namespace /notifications"
```

---

## Task 5: Frontend bell + dropdown + page (REST only, no socket yet)

**Files:**
- Create: `frontend/src/features/notifications/types.ts`
- Create: `frontend/src/features/notifications/api/notification.api.ts`
- Create: `frontend/src/features/notifications/hooks/useNotifications.ts`
- Create: `frontend/src/features/notifications/hooks/useUnreadCount.ts`
- Create: `frontend/src/features/notifications/components/NotificationBell.tsx`
- Create: `frontend/src/features/notifications/components/NotificationDropdown.tsx`
- Create: `frontend/src/features/notifications/components/NotificationItem.tsx`
- Create: `frontend/src/features/notifications/pages/NotificationsPage.tsx`
- Modify: `frontend/src/app/layout/Header.tsx`
- Modify: `frontend/src/app/router.tsx`

- [ ] **Step 5.1: Define types**

```ts
// frontend/src/features/notifications/types.ts
export type NotificationType =
    | 'ORDER_PLACED' | 'ORDER_PAID' | 'ORDER_SHIPPED' | 'ORDER_DELIVERED'
    | 'ORDER_CANCELLED' | 'PAYMENT_FAILED' | 'REFUND_REQUESTED' | 'REFUND_APPROVED'
    | 'SELLER_APPLICATION_APPROVED' | 'SELLER_APPLICATION_REJECTED' | 'SELLER_NEW_ORDER'
    | 'FLASH_SALE_REMINDER' | 'FLASH_SALE_CHECKOUT_READY' | 'REVIEW_REMINDER';

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'SOCKET';

export interface Notification {
    id: string;
    type: NotificationType;
    title: string;
    body: string;
    metadata: Record<string, unknown> & { link?: string };
    isRead: boolean;
    readAt: string | null;
    createdAt: string;
}

export interface NotificationPage {
    items: Notification[];
    nextCursor: string | null;
    unreadCount: number;
}
```

- [ ] **Step 5.2: API client**

```ts
// frontend/src/features/notifications/api/notification.api.ts
import { apiClient } from '@/shared/api/client';
import type { Notification, NotificationPage } from '../types';

export const notificationApi = {
    list: async (params: { cursor?: string; limit?: number; filter?: 'all' | 'unread' }) =>
        (await apiClient.get<NotificationPage>('/notifications', { params })).data,

    unreadCount: async () =>
        (await apiClient.get<{ count: number }>('/notifications/unread-count')).data.count,

    markRead: async (id: string): Promise<void> => {
        await apiClient.patch(`/notifications/${id}/read`);
    },

    markAllRead: async () =>
        (await apiClient.patch<{ count: number }>('/notifications/read-all')).data,
};
```

- [ ] **Step 5.3: Hooks**

```ts
// frontend/src/features/notifications/hooks/useNotifications.ts
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationApi } from '../api/notification.api';

export const useNotifications = (filter: 'all' | 'unread' = 'all') =>
    useInfiniteQuery({
        queryKey: ['notifications', filter],
        queryFn: ({ pageParam }) =>
            notificationApi.list({ cursor: pageParam as string | undefined, limit: 20, filter }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
    });

export const useMarkRead = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => notificationApi.markRead(id),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['notifications'] });
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        },
    });
};

export const useMarkAllRead = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: () => notificationApi.markAllRead(),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['notifications'] });
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        },
    });
};
```

```ts
// frontend/src/features/notifications/hooks/useUnreadCount.ts
import { useQuery } from '@tanstack/react-query';
import { notificationApi } from '../api/notification.api';

export const useUnreadCount = () =>
    useQuery({
        queryKey: ['notifications', 'unread-count'],
        queryFn: () => notificationApi.unreadCount(),
        staleTime: 30_000,
    });
```

- [ ] **Step 5.4: Components**

```tsx
// frontend/src/features/notifications/components/NotificationItem.tsx
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { vi } from 'date-fns/locale';
import type { Notification } from '../types';

export function NotificationItem({
    notification,
    onClick,
}: {
    notification: Notification;
    onClick: (n: Notification) => void;
}) {
    const link = (notification.metadata.link as string) ?? '#';
    const time = formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true, locale: vi });
    return (
        <Link
            to={link}
            onClick={() => onClick(notification)}
            className={`flex gap-3 px-4 py-3 hover:bg-muted/50 ${
                notification.isRead ? '' : 'bg-primary/5'
            }`}
        >
            {!notification.isRead && <span className="mt-2 h-2 w-2 rounded-full bg-primary" />}
            <div className="flex-1 min-w-0">
                <p className="font-medium text-sm">{notification.title}</p>
                <p className="text-sm text-muted-foreground line-clamp-2">{notification.body}</p>
                <p className="text-xs text-muted-foreground mt-1">{time}</p>
            </div>
        </Link>
    );
}
```

```tsx
// frontend/src/features/notifications/components/NotificationDropdown.tsx
import { Link } from 'react-router-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { useNotifications, useMarkAllRead, useMarkRead } from '../hooks/useNotifications';
import { NotificationItem } from './NotificationItem';

export function NotificationDropdown() {
    const { data, isLoading } = useNotifications();
    const markRead = useMarkRead();
    const markAllRead = useMarkAllRead();

    const items = data?.pages.flatMap((p) => p.items).slice(0, 10) ?? [];

    return (
        <div className="w-96 max-h-[28rem] flex flex-col">
            <div className="px-4 py-3 border-b flex items-center justify-between">
                <h3 className="font-semibold">Thông báo</h3>
                <Button variant="ghost" size="sm" onClick={() => markAllRead.mutate()}>
                    Đánh dấu đã đọc
                </Button>
            </div>
            <ScrollArea className="flex-1">
                {isLoading && <div className="px-4 py-8 text-center text-sm text-muted-foreground">Đang tải…</div>}
                {!isLoading && items.length === 0 && (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                        Chưa có thông báo nào
                    </div>
                )}
                {items.map((n) => (
                    <NotificationItem key={n.id} notification={n} onClick={(x) => markRead.mutate(x.id)} />
                ))}
            </ScrollArea>
            <div className="border-t px-4 py-2 text-center">
                <Link to="/notifications" className="text-sm text-primary hover:underline">
                    Xem tất cả
                </Link>
            </div>
        </div>
    );
}
```

```tsx
// frontend/src/features/notifications/components/NotificationBell.tsx
import { Bell } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { useUnreadCount } from '../hooks/useUnreadCount';
import { NotificationDropdown } from './NotificationDropdown';

export function NotificationBell() {
    const { data: count = 0 } = useUnreadCount();
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="relative" aria-label="Thông báo">
                    <Bell className="h-5 w-5" />
                    {count > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center
                                         rounded-full bg-destructive px-1 text-[10px] font-medium text-destructive-foreground">
                            {count > 99 ? '99+' : count}
                        </span>
                    )}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="p-0">
                <NotificationDropdown />
            </PopoverContent>
        </Popover>
    );
}
```

- [ ] **Step 5.5: Mount bell trong header**

Edit `frontend/src/app/layout/Header.tsx` — import `NotificationBell` và mount cạnh user menu (chỉ render khi đã login).

- [ ] **Step 5.6: Tạo NotificationsPage (full)**

```tsx
// frontend/src/features/notifications/pages/NotificationsPage.tsx
import { useState } from 'react';
import { useNotifications, useMarkAllRead, useMarkRead } from '../hooks/useNotifications';
import { NotificationItem } from '../components/NotificationItem';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

export default function NotificationsPage() {
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useNotifications(filter);
    const markRead = useMarkRead();
    const markAllRead = useMarkAllRead();
    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="container max-w-2xl py-6">
            <header className="flex items-center justify-between mb-4">
                <h1 className="text-2xl font-bold">Thông báo</h1>
                <Button variant="outline" size="sm" onClick={() => markAllRead.mutate()}>
                    Đánh dấu tất cả đã đọc
                </Button>
            </header>
            <Tabs value={filter} onValueChange={(v) => setFilter(v as 'all' | 'unread')}>
                <TabsList>
                    <TabsTrigger value="all">Tất cả</TabsTrigger>
                    <TabsTrigger value="unread">Chưa đọc</TabsTrigger>
                </TabsList>
                <TabsContent value={filter} className="mt-4 rounded-md border bg-card divide-y">
                    {items.length === 0 && (
                        <div className="py-12 text-center text-muted-foreground">Chưa có thông báo</div>
                    )}
                    {items.map((n) => (
                        <NotificationItem key={n.id} notification={n} onClick={(x) => markRead.mutate(x.id)} />
                    ))}
                </TabsContent>
            </Tabs>
            {hasNextPage && (
                <div className="flex justify-center mt-4">
                    <Button variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                        {isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
                    </Button>
                </div>
            )}
        </div>
    );
}
```

- [ ] **Step 5.7: Đăng ký route**

Edit `frontend/src/app/router.tsx`, thêm:
```tsx
{ path: '/notifications', element: <ProtectedRoute><NotificationsPage /></ProtectedRoute> },
```

- [ ] **Step 5.8: Smoke test**

Run dev:
```bash
pnpm dev
```
Login → header thấy bell (badge 0) → click bell → dropdown empty state. Click "Xem tất cả" → `/notifications` empty state.

- [ ] **Step 5.9: Commit**

```bash
git add frontend/src/features/notifications frontend/src/app
git commit -m "feat(phase10): frontend bell + dropdown + notifications page (REST)"
```

---

## Task 6: Frontend socket hook + toast realtime

**Files:**
- Create: `frontend/src/features/notifications/hooks/useNotificationSocket.ts`
- Modify: `frontend/src/app/providers.tsx` (mount hook globally trong AuthProvider scope)

- [ ] **Step 6.1: Verify socket.io-client installed**

Run: `grep socket.io-client frontend/package.json`. Nếu chưa: `cd frontend && pnpm add socket.io-client`.

- [ ] **Step 6.2: Implement socket hook**

```ts
// frontend/src/features/notifications/hooks/useNotificationSocket.ts
import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/hooks/useAuth';
import type { Notification } from '../types';

const RECENT_DEDUP_WINDOW_MS = 60_000;

export function useNotificationSocket() {
    const { accessToken, isAuthenticated } = useAuth();
    const qc = useQueryClient();
    const socketRef = useRef<Socket | null>(null);
    const seenRef = useRef<Map<string, number>>(new Map());

    useEffect(() => {
        if (!isAuthenticated || !accessToken) return;

        const url = import.meta.env.VITE_API_URL?.replace(/\/api$/, '') ?? 'http://localhost:8000';
        const sock = io(`${url}/notifications`, { auth: { token: accessToken } });
        socketRef.current = sock;

        const dedup = (id: string): boolean => {
            const now = Date.now();
            for (const [k, t] of seenRef.current) {
                if (now - t > RECENT_DEDUP_WINDOW_MS) seenRef.current.delete(k);
            }
            if (seenRef.current.has(id)) return false;
            seenRef.current.set(id, now);
            return true;
        };

        sock.on('notification:new', (n: Notification) => {
            if (!dedup(n.id)) return;

            qc.setQueryData<{ count: number } | number>(
                ['notifications', 'unread-count'],
                (prev) => {
                    const c = typeof prev === 'number' ? prev : (prev?.count ?? 0);
                    return c + 1;
                },
            );
            qc.invalidateQueries({ queryKey: ['notifications'] });

            toast(n.title, {
                description: n.body,
                action: n.metadata?.link
                    ? { label: 'Xem', onClick: () => (window.location.href = n.metadata.link as string) }
                    : undefined,
                duration: 5000,
            });
        });

        sock.on('notification:unread-count', ({ count }: { count: number }) => {
            qc.setQueryData(['notifications', 'unread-count'], count);
        });

        sock.on('notification:read', () => {
            qc.invalidateQueries({ queryKey: ['notifications'] });
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        });

        sock.on('connect', () => {
            // refetch on reconnect to catch up missed events
            qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
            qc.invalidateQueries({ queryKey: ['notifications'] });
        });

        return () => {
            sock.disconnect();
            socketRef.current = null;
        };
    }, [accessToken, isAuthenticated, qc]);
}
```

- [ ] **Step 6.3: Mount hook ở root authenticated layout**

Find authenticated layout component (vd `AppLayout.tsx` hoặc `ProtectedRoute`). Mount:
```tsx
import { useNotificationSocket } from '@/features/notifications/hooks/useNotificationSocket';

export function AppLayout({ children }: { children: React.ReactNode }) {
    useNotificationSocket();
    return <>{children}</>;
}
```

- [ ] **Step 6.4: Smoke test**

Login → DevTools Network tab thấy WebSocket connect tới `/notifications`. Backend log: `socket connected user=…`.

- [ ] **Step 6.5: Commit**

```bash
git add frontend/src/features/notifications/hooks/useNotificationSocket.ts frontend/src/app
git commit -m "feat(phase10): frontend socket hook nhận notification realtime + toast"
```

---

## Task 7: Template service (Handlebars)

**Files:**
- Create: `backend/src/modules/notification/services/notification-template.service.ts`
- Create: `backend/src/modules/notification/services/notification-template.service.spec.ts`
- Create: `backend/src/modules/notification/templates/order-placed/{in-app.title.hbs,in-app.body.hbs,email.subject.hbs,email.html.hbs}`
- Create: `backend/src/modules/notification/templates/_layouts/email-base.hbs`
- Modify: `backend/package.json` — add `handlebars` (`pnpm add handlebars`)

- [ ] **Step 7.1: Cài handlebars**

Run: `cd backend && pnpm add handlebars`

- [ ] **Step 7.2: Tạo layout + sample templates**

```hbs
{{!-- backend/src/modules/notification/templates/_layouts/email-base.hbs --}}
<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>{{subject}}</title></head>
<body style="font-family:Arial,sans-serif;background:#f7f7f7;margin:0;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">
    <h1 style="margin:0 0 16px;font-size:20px;color:#111">FlashSale</h1>
    {{{content}}}
    <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
    <p style="font-size:12px;color:#888">
      Bạn có thể tắt loại thông báo này tại
      <a href="{{frontendUrl}}/settings/notifications">cài đặt thông báo</a>.
    </p>
  </div>
</body></html>
```

```hbs
{{!-- order-placed/in-app.title.hbs --}}
Đơn hàng #{{orderNumber}} đã đặt thành công
```
```hbs
{{!-- order-placed/in-app.body.hbs --}}
Cảm ơn bạn! Tổng tiền: {{formatVnd total}}.
```
```hbs
{{!-- order-placed/email.subject.hbs --}}
[FlashSale] Đơn #{{orderNumber}} đã đặt
```
```hbs
{{!-- order-placed/email.html.hbs --}}
<p>Xin chào {{buyerName}},</p>
<p>Đơn hàng <strong>#{{orderNumber}}</strong> của bạn đã được đặt thành công.</p>
<p>Tổng giá trị: <strong>{{formatVnd total}}</strong></p>
<p><a href="{{frontendUrl}}/orders/{{orderId}}" style="color:#0066cc">Xem chi tiết đơn hàng →</a></p>
```

- [ ] **Step 7.3: Write template service test**

```ts
// backend/src/modules/notification/services/notification-template.service.spec.ts
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotificationTemplateService } from './notification-template.service';

describe('NotificationTemplateService', () => {
    let svc: NotificationTemplateService;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [
                NotificationTemplateService,
                { provide: ConfigService, useValue: { get: () => 'http://localhost:3000' } },
            ],
        }).compile();
        svc = moduleRef.get(NotificationTemplateService);
        await svc.warmup();
    });

    it('renders in-app title + body với formatVnd helper', () => {
        const r = svc.renderInApp('order-placed', { orderNumber: 'OD123', total: 150000 });
        expect(r.title).toBe('Đơn hàng #OD123 đã đặt thành công');
        expect(r.body).toBe('Cảm ơn bạn! Tổng tiền: 150.000 ₫.');
    });

    it('renders email subject + html với layout wrap', () => {
        const r = svc.renderEmail('order-placed', {
            orderId: 'ord-1', orderNumber: 'OD123', total: 150000, buyerName: 'A',
        });
        expect(r.subject).toBe('[FlashSale] Đơn #OD123 đã đặt');
        expect(r.html).toContain('<!doctype html>');
        expect(r.html).toContain('<strong>#OD123</strong>');
        expect(r.html).toContain('150.000 ₫');
    });

    it('throws when template type missing', () => {
        expect(() => svc.renderInApp('non-existent', {})).toThrow(/template not found/);
    });
});
```

- [ ] **Step 7.4: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/services/notification-template.service.spec.ts`
Expected: FAIL — service chưa tồn tại.

- [ ] **Step 7.5: Implement template service**

```ts
// backend/src/modules/notification/services/notification-template.service.ts
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import Handlebars from 'handlebars';

const TEMPLATES_DIR = path.resolve(__dirname, '..', 'templates');

interface CompiledTemplate {
    inAppTitle: HandlebarsTemplateDelegate;
    inAppBody: HandlebarsTemplateDelegate;
    emailSubject: HandlebarsTemplateDelegate;
    emailHtml: HandlebarsTemplateDelegate;
}

@Injectable()
export class NotificationTemplateService implements OnModuleInit {
    private readonly logger = new Logger(NotificationTemplateService.name);
    private readonly cache = new Map<string, CompiledTemplate>();
    private layoutEmail!: HandlebarsTemplateDelegate;

    constructor(private readonly config: ConfigService) {}

    async onModuleInit() {
        this.registerHelpers();
        await this.warmup();
    }

    private registerHelpers() {
        Handlebars.registerHelper('formatVnd', (val: unknown) => {
            const n = Number(val);
            if (!Number.isFinite(n)) return String(val);
            return `${n.toLocaleString('vi-VN')} ₫`;
        });
        Handlebars.registerHelper('formatDate', (val: unknown) => {
            const d = val instanceof Date ? val : new Date(val as string);
            return d.toLocaleString('vi-VN');
        });
    }

    async warmup(): Promise<void> {
        // load layout
        this.layoutEmail = Handlebars.compile(
            await fs.readFile(path.join(TEMPLATES_DIR, '_layouts', 'email-base.hbs'), 'utf8'),
        );
        // load all template folders (not _layouts)
        const dirs = (await fs.readdir(TEMPLATES_DIR, { withFileTypes: true }))
            .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
            .map((d) => d.name);

        for (const dir of dirs) {
            const folder = path.join(TEMPLATES_DIR, dir);
            const compiled: CompiledTemplate = {
                inAppTitle: Handlebars.compile(await read(folder, 'in-app.title.hbs')),
                inAppBody: Handlebars.compile(await read(folder, 'in-app.body.hbs')),
                emailSubject: Handlebars.compile(await readOptional(folder, 'email.subject.hbs')),
                emailHtml: Handlebars.compile(await readOptional(folder, 'email.html.hbs')),
            };
            this.cache.set(dir, compiled);
        }
        this.logger.log(`Loaded ${this.cache.size} notification templates`);
    }

    renderInApp(templateName: string, data: Record<string, unknown>): { title: string; body: string } {
        const t = this.get(templateName);
        return {
            title: t.inAppTitle(data).trim(),
            body: t.inAppBody(data).trim(),
        };
    }

    renderEmail(templateName: string, data: Record<string, unknown>): { subject: string; html: string } {
        const t = this.get(templateName);
        const ctx = { ...data, frontendUrl: this.config.get('FRONTEND_URL') };
        const subject = t.emailSubject(ctx).trim();
        const inner = t.emailHtml(ctx);
        const html = this.layoutEmail({ subject, content: inner, frontendUrl: ctx.frontendUrl });
        return { subject, html };
    }

    private get(name: string): CompiledTemplate {
        const t = this.cache.get(name);
        if (!t) throw new Error(`template not found: ${name}`);
        return t;
    }
}

async function read(dir: string, file: string): Promise<string> {
    return fs.readFile(path.join(dir, file), 'utf8');
}
async function readOptional(dir: string, file: string): Promise<string> {
    try {
        return await fs.readFile(path.join(dir, file), 'utf8');
    } catch {
        return '';
    }
}
```

- [ ] **Step 7.6: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/services/notification-template.service.spec.ts`
Expected: 3 passed.

- [ ] **Step 7.7: Đăng ký provider**

Add `NotificationTemplateService` vào `notification.module.ts` providers + exports.

- [ ] **Step 7.8: Cấu hình build sao chép templates folder**

Mở `backend/nest-cli.json`, đảm bảo `compilerOptions.assets` include `**/*.hbs`:
```json
{
    "compilerOptions": {
        "assets": [{ "include": "**/*.hbs", "outDir": "dist", "watchAssets": true }]
    }
}
```
(nếu đã có rule chung thì xác nhận; nếu chưa thì thêm)

- [ ] **Step 7.9: Commit**

```bash
git add backend/src/modules/notification/services/notification-template.service.* \
        backend/src/modules/notification/templates \
        backend/nest-cli.json \
        backend/package.json backend/pnpm-lock.yaml
git commit -m "feat(phase10): notification template service handlebars + sample order-placed"
```

---

## Task 8: NotificationPreferenceService + default map + REST + frontend

**Files:**
- Create: `backend/src/modules/notification/mappings/default-preferences.ts`
- Create: `backend/src/modules/notification/services/notification-preference.service.ts`
- Create: `backend/src/modules/notification/services/notification-preference.service.spec.ts`
- Create: `backend/src/modules/notification/dto/notification-preference.dto.ts`
- Create: `backend/src/modules/notification/controllers/notification-preference.controller.ts`
- Create: `frontend/src/features/notifications/hooks/useNotificationPreferences.ts`
- Create: `frontend/src/features/notifications/pages/NotificationPreferencesPage.tsx`
- Modify: `frontend/src/app/router.tsx`

- [ ] **Step 8.1: Default map**

```ts
// backend/src/modules/notification/mappings/default-preferences.ts
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

// Override OFF: marketing-style notifications muốn opt-in cho email.
// Tất cả combo còn lại default ON.
const DEFAULT_OFF: Array<[NotificationType, NotificationChannel]> = [
    ['FLASH_SALE_REMINDER', 'EMAIL'],
    ['REVIEW_REMINDER', 'EMAIL'],
];

export function defaultEnabled(type: NotificationType, channel: NotificationChannel): boolean {
    return !DEFAULT_OFF.some(([t, c]) => t === type && c === channel);
}
```

- [ ] **Step 8.2: Write service test**

```ts
// backend/src/modules/notification/services/notification-preference.service.spec.ts
import { Test } from '@nestjs/testing';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationPreferenceService } from './notification-preference.service';

describe('NotificationPreferenceService', () => {
    let svc: NotificationPreferenceService;
    let prisma: PrismaService;
    const userId = '00000000-0000-7000-8000-000000000010';

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [NotificationPreferenceService, PrismaService],
        }).compile();
        svc = moduleRef.get(NotificationPreferenceService);
        prisma = moduleRef.get(PrismaService);
    });

    afterEach(async () => {
        await prisma.notificationPreference.deleteMany({ where: { userId } });
    });

    it('isEnabled returns default when no row', async () => {
        expect(await svc.isEnabled(userId, 'ORDER_PLACED', 'IN_APP')).toBe(true);
        expect(await svc.isEnabled(userId, 'FLASH_SALE_REMINDER', 'EMAIL')).toBe(false);
    });

    it('isEnabled honors override row', async () => {
        await svc.upsertMany(userId, [
            { type: 'ORDER_PLACED', channel: 'EMAIL', enabled: false },
        ]);
        expect(await svc.isEnabled(userId, 'ORDER_PLACED', 'EMAIL')).toBe(false);
    });

    it('upsertMany deletes row when matches default', async () => {
        await svc.upsertMany(userId, [
            { type: 'ORDER_PLACED', channel: 'EMAIL', enabled: false },
        ]);
        // setting back to true (default) should delete the override
        await svc.upsertMany(userId, [
            { type: 'ORDER_PLACED', channel: 'EMAIL', enabled: true },
        ]);
        const rows = await prisma.notificationPreference.findMany({ where: { userId } });
        expect(rows).toHaveLength(0);
    });
});
```

- [ ] **Step 8.3: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/services/notification-preference.service.spec.ts`
Expected: FAIL — service chưa tồn tại.

- [ ] **Step 8.4: Implement service**

```ts
// backend/src/modules/notification/services/notification-preference.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';
import { defaultEnabled } from '../mappings/default-preferences';

export interface PreferenceUpsertItem {
    type: NotificationType;
    channel: NotificationChannel;
    enabled: boolean;
}

@Injectable()
export class NotificationPreferenceService {
    constructor(private readonly prisma: PrismaService) {}

    async isEnabled(userId: string, type: NotificationType, channel: NotificationChannel): Promise<boolean> {
        const row = await this.prisma.notificationPreference.findUnique({
            where: { userId_type_channel: { userId, type, channel } },
            select: { enabled: true },
        });
        return row ? row.enabled : defaultEnabled(type, channel);
    }

    async listResolved(userId: string): Promise<Array<PreferenceUpsertItem & { isDefault: boolean }>> {
        const overrides = await this.prisma.notificationPreference.findMany({
            where: { userId },
            select: { type: true, channel: true, enabled: true },
        });
        const overrideMap = new Map(overrides.map((o) => [`${o.type}:${o.channel}`, o.enabled]));
        const result: Array<PreferenceUpsertItem & { isDefault: boolean }> = [];
        for (const t of Object.values(NotificationType)) {
            for (const c of Object.values(NotificationChannel)) {
                const key = `${t}:${c}`;
                const overridden = overrideMap.has(key);
                result.push({
                    type: t,
                    channel: c,
                    enabled: overridden ? overrideMap.get(key)! : defaultEnabled(t, c),
                    isDefault: !overridden,
                });
            }
        }
        return result;
    }

    async upsertMany(userId: string, items: PreferenceUpsertItem[]): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            for (const it of items) {
                if (it.enabled === defaultEnabled(it.type, it.channel)) {
                    await tx.notificationPreference.deleteMany({
                        where: { userId, type: it.type, channel: it.channel },
                    });
                } else {
                    await tx.notificationPreference.upsert({
                        where: { userId_type_channel: { userId, type: it.type, channel: it.channel } },
                        create: { userId, ...it },
                        update: { enabled: it.enabled },
                    });
                }
            }
        });
    }
}
```

- [ ] **Step 8.5: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/services/notification-preference.service.spec.ts`
Expected: 3 passed.

- [ ] **Step 8.6: DTOs + controller**

```ts
// backend/src/modules/notification/dto/notification-preference.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

export class PreferenceItemDto {
    @ApiProperty({ enum: NotificationType }) @IsEnum(NotificationType)
    type!: NotificationType;
    @ApiProperty({ enum: NotificationChannel }) @IsEnum(NotificationChannel)
    channel!: NotificationChannel;
    @ApiProperty() @IsBoolean()
    enabled!: boolean;
}

export class UpdatePreferencesDto {
    @ApiProperty({ type: [PreferenceItemDto] })
    @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PreferenceItemDto)
    items!: PreferenceItemDto[];
}
```

```ts
// backend/src/modules/notification/controllers/notification-preference.controller.ts
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequirePermissions } from 'src/modules/authz/require-permissions.decorator';
import { PermissionsGuard } from 'src/modules/authz/permissions.guard';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { UpdatePreferencesDto } from '../dto/notification-preference.dto';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('me/notification-preferences')
export class NotificationPreferenceController {
    constructor(private readonly svc: NotificationPreferenceService) {}

    @Get()
    @RequirePermissions('notification_preference:manage')
    async list(@CurrentUser('sub') userId: string) {
        return { items: await this.svc.listResolved(userId) };
    }

    @Patch()
    @RequirePermissions('notification_preference:manage')
    async update(@CurrentUser('sub') userId: string, @Body() dto: UpdatePreferencesDto) {
        await this.svc.upsertMany(userId, dto.items);
        return { items: await this.svc.listResolved(userId) };
    }
}
```

- [ ] **Step 8.7: Đăng ký**

Add `NotificationPreferenceService` + `NotificationPreferenceController` vào `notification.module.ts` (controllers/providers/exports).

- [ ] **Step 8.8: Frontend hook**

```ts
// frontend/src/features/notifications/hooks/useNotificationPreferences.ts
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import type { NotificationChannel, NotificationType } from '../types';

export interface ResolvedPreference {
    type: NotificationType;
    channel: NotificationChannel;
    enabled: boolean;
    isDefault: boolean;
}

export const useNotificationPreferences = () =>
    useQuery({
        queryKey: ['notification-preferences'],
        queryFn: async () =>
            (await apiClient.get<{ items: ResolvedPreference[] }>('/me/notification-preferences')).data.items,
    });

export const useUpdateNotificationPreferences = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (items: Array<Pick<ResolvedPreference, 'type' | 'channel' | 'enabled'>>) =>
            (await apiClient.patch<{ items: ResolvedPreference[] }>('/me/notification-preferences', { items })).data.items,
        onSuccess: (items) => qc.setQueryData(['notification-preferences'], items),
    });
};
```

- [ ] **Step 8.9: Frontend page**

```tsx
// frontend/src/features/notifications/pages/NotificationPreferencesPage.tsx
import { useMemo } from 'react';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { useNotificationPreferences, useUpdateNotificationPreferences } from '../hooks/useNotificationPreferences';

const TYPE_GROUPS: Record<string, { label: string; types: string[] }> = {
    order:    { label: 'Đơn hàng',  types: ['ORDER_PLACED','ORDER_PAID','ORDER_SHIPPED','ORDER_DELIVERED','ORDER_CANCELLED'] },
    payment:  { label: 'Thanh toán',types: ['PAYMENT_FAILED','REFUND_REQUESTED','REFUND_APPROVED'] },
    seller:   { label: 'Shop',      types: ['SELLER_APPLICATION_APPROVED','SELLER_APPLICATION_REJECTED','SELLER_NEW_ORDER'] },
    flash:    { label: 'Flash Sale',types: ['FLASH_SALE_REMINDER','FLASH_SALE_CHECKOUT_READY'] },
    other:    { label: 'Khác',      types: ['REVIEW_REMINDER'] },
};
const CHANNELS = ['IN_APP','SOCKET','EMAIL'] as const;
const CHANNEL_LABEL: Record<string, string> = { IN_APP: 'Trong ứng dụng', SOCKET: 'Pop-up realtime', EMAIL: 'Email' };

export default function NotificationPreferencesPage() {
    const { data: prefs = [] } = useNotificationPreferences();
    const update = useUpdateNotificationPreferences();

    const grid = useMemo(() => {
        const m = new Map<string, { enabled: boolean; isDefault: boolean }>();
        prefs.forEach((p) => m.set(`${p.type}:${p.channel}`, { enabled: p.enabled, isDefault: p.isDefault }));
        return m;
    }, [prefs]);

    const toggle = (type: string, channel: string, enabled: boolean) => {
        update.mutate([{ type: type as never, channel: channel as never, enabled }]);
    };

    return (
        <div className="container max-w-3xl py-6 space-y-6">
            <h1 className="text-2xl font-bold">Cài đặt thông báo</h1>
            {Object.entries(TYPE_GROUPS).map(([key, group]) => (
                <section key={key} className="rounded-md border bg-card">
                    <h2 className="px-4 py-3 border-b font-semibold">{group.label}</h2>
                    <table className="w-full text-sm">
                        <thead><tr className="text-left text-muted-foreground border-b">
                            <th className="px-4 py-2">Loại</th>
                            {CHANNELS.map((c) => (<th key={c} className="px-4 py-2">{CHANNEL_LABEL[c]}</th>))}
                        </tr></thead>
                        <tbody>
                        {group.types.map((t) => (
                            <tr key={t} className="border-b last:border-b-0">
                                <td className="px-4 py-3">{t}</td>
                                {CHANNELS.map((c) => {
                                    const cell = grid.get(`${t}:${c}`);
                                    return (
                                        <td key={c} className="px-4 py-3">
                                            <div className="flex items-center gap-2">
                                                <Switch
                                                    checked={cell?.enabled ?? true}
                                                    onCheckedChange={(v) => toggle(t, c, v)}
                                                />
                                                {cell?.isDefault && <Badge variant="outline" className="text-xs">Mặc định</Badge>}
                                            </div>
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                        </tbody>
                    </table>
                </section>
            ))}
        </div>
    );
}
```

- [ ] **Step 8.10: Đăng ký route**

Edit router thêm `/settings/notifications` element `<NotificationPreferencesPage />`.

- [ ] **Step 8.11: Smoke test**

`pnpm dev` → login → `/settings/notifications` → toggle 1 switch → reload page → giá trị giữ nguyên. Reset về default → row biến mất khỏi DB (`SELECT * FROM platform.notification_preferences`).

- [ ] **Step 8.12: Commit**

```bash
git add backend/src/modules/notification \
        frontend/src/features/notifications \
        frontend/src/app/router.tsx
git commit -m "feat(phase10): notification preferences API + UI page"
```

---

## Task 9: InApp + Socket dispatchers

**Files:**
- Create: `backend/src/modules/notification/dispatchers/in-app.dispatcher.ts`
- Create: `backend/src/modules/notification/dispatchers/socket.dispatcher.ts`
- Create: `backend/src/modules/notification/dispatchers/in-app.dispatcher.spec.ts`

- [ ] **Step 9.1: Write in-app dispatcher test**

```ts
// backend/src/modules/notification/dispatchers/in-app.dispatcher.spec.ts
import { Test } from '@nestjs/testing';
import { PrismaService } from 'src/core/database/prisma.service';
import { InAppDispatcher } from './in-app.dispatcher';
import { SocketDispatcher } from './socket.dispatcher';
import { NotificationGateway } from '../realtime/notification.gateway';
import { NotificationPreferenceService } from '../services/notification-preference.service';

describe('InAppDispatcher.send', () => {
    let dispatcher: InAppDispatcher;
    let prisma: PrismaService;
    const emitToUser = jest.fn();
    const isEnabled = jest.fn().mockResolvedValue(true);

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [
                InAppDispatcher,
                SocketDispatcher,
                PrismaService,
                { provide: NotificationGateway, useValue: { emitToUser } },
                { provide: NotificationPreferenceService, useValue: { isEnabled } },
            ],
        }).compile();
        dispatcher = moduleRef.get(InAppDispatcher);
        prisma = moduleRef.get(PrismaService);
    });

    afterEach(async () => {
        await prisma.notification.deleteMany();
        emitToUser.mockClear();
    });

    it('inserts notification + emits socket event', async () => {
        await dispatcher.send({
            eventId: 'cccccccc-0000-7000-8000-000000000001',
            userId:  'cccccccc-0000-7000-8000-000000000002',
            type: 'ORDER_PLACED',
            title: 'T', body: 'B', metadata: { orderId: 'x' },
        });
        const rows = await prisma.notification.findMany();
        expect(rows).toHaveLength(1);
        expect(emitToUser).toHaveBeenCalledTimes(2); // notification:new + notification:unread-count
        expect(emitToUser).toHaveBeenCalledWith(rows[0].userId, 'notification:new', expect.objectContaining({ id: rows[0].id }));
    });

    it('is idempotent on retry với same eventId+userId', async () => {
        const ctx = {
            eventId: 'cccccccc-0000-7000-8000-000000000003',
            userId:  'cccccccc-0000-7000-8000-000000000004',
            type: 'ORDER_PLACED' as const, title: 'T', body: 'B', metadata: {},
        };
        await dispatcher.send(ctx);
        await dispatcher.send(ctx);
        const rows = await prisma.notification.findMany();
        expect(rows).toHaveLength(1);
    });

    it('skips socket emit khi (type, SOCKET) preference disabled', async () => {
        isEnabled.mockImplementation(async (_u, _t, channel: string) => channel !== 'SOCKET');
        await dispatcher.send({
            eventId: 'cccccccc-0000-7000-8000-000000000005',
            userId:  'cccccccc-0000-7000-8000-000000000006',
            type: 'ORDER_PLACED', title: 'T', body: 'B', metadata: {},
        });
        const rows = await prisma.notification.findMany();
        expect(rows).toHaveLength(1);
        expect(emitToUser).not.toHaveBeenCalled();
        isEnabled.mockResolvedValue(true);
    });
});
```

- [ ] **Step 9.2: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/dispatchers/in-app.dispatcher.spec.ts`
Expected: FAIL — modules chưa tồn tại.

- [ ] **Step 9.3: Implement SocketDispatcher**

```ts
// backend/src/modules/notification/dispatchers/socket.dispatcher.ts
import { Injectable } from '@nestjs/common';
import { NotificationGateway } from '../realtime/notification.gateway';

export interface SocketPayload {
    id: string;
    type: string;
    title: string;
    body: string;
    metadata: Record<string, unknown>;
    createdAt: Date;
}

@Injectable()
export class SocketDispatcher {
    constructor(private readonly gateway: NotificationGateway) {}

    sendNew(userId: string, payload: SocketPayload): void {
        this.gateway.emitToUser(userId, 'notification:new', payload);
    }

    sendUnreadCount(userId: string, count: number): void {
        this.gateway.emitToUser(userId, 'notification:unread-count', { count });
    }

    sendRead(userId: string, id: string): void {
        this.gateway.emitToUser(userId, 'notification:read', { id });
    }
}
```

- [ ] **Step 9.4: Implement InAppDispatcher**

```ts
// backend/src/modules/notification/dispatchers/in-app.dispatcher.ts
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationType } from 'src/generated/prisma/client';
import { SocketDispatcher } from './socket.dispatcher';
import { NotificationPreferenceService } from '../services/notification-preference.service';

export interface DispatchContext {
    eventId: string;
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    metadata: Record<string, unknown>;
}

@Injectable()
export class InAppDispatcher {
    private readonly logger = new Logger(InAppDispatcher.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly socket: SocketDispatcher,
        private readonly prefs: NotificationPreferenceService,
    ) {}

    async send(ctx: DispatchContext): Promise<void> {
        // Idempotent insert. Unique (eventId, userId) — duplicate retry → row đã có, return existing.
        const created = await this.prisma.notification.upsert({
            where: { notif_event_user_unique: { eventId: ctx.eventId, userId: ctx.userId } },
            create: {
                userId: ctx.userId,
                eventId: ctx.eventId,
                type: ctx.type,
                title: ctx.title,
                body: ctx.body,
                metadata: ctx.metadata as object,
            },
            update: {}, // idempotent: existing row giữ nguyên
        });

        // Socket fan-out chỉ khi user bật (type, SOCKET).
        if (await this.prefs.isEnabled(ctx.userId, ctx.type, 'SOCKET')) {
            this.socket.sendNew(ctx.userId, {
                id: created.id,
                type: created.type,
                title: created.title,
                body: created.body,
                metadata: created.metadata as Record<string, unknown>,
                createdAt: created.createdAt,
            });
            const count = await this.prisma.notification.count({
                where: { userId: ctx.userId, isRead: false },
            });
            this.socket.sendUnreadCount(ctx.userId, count);
        }
    }
}
```

- [ ] **Step 9.5: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/dispatchers/in-app.dispatcher.spec.ts`
Expected: 3 passed.

- [ ] **Step 9.6: Đăng ký**

Add `InAppDispatcher`, `SocketDispatcher` vào `notification.module.ts` providers + exports.

- [ ] **Step 9.7: Wire mark-read socket fanout**

Edit `notification.service.ts` markRead/markAllRead — sau khi update DB, gọi `socketDispatcher.sendRead(userId, id)` + `sendUnreadCount(userId, newCount)`. Inject `SocketDispatcher` vào constructor.

- [ ] **Step 9.8: Smoke test**

Manual: chạy backend, gọi PATCH `/notifications/<id>/read` → DevTools nhận `notification:read` event.

- [ ] **Step 9.9: Commit**

```bash
git add backend/src/modules/notification
git commit -m "feat(phase10): in-app + socket dispatchers + mark-read fanout"
```

---

## Task 10: Email transport interface + Mailpit + factory + ENV + Docker

**Files:**
- Create: `backend/src/modules/notification/email/transport/email-transport.interface.ts`
- Create: `backend/src/modules/notification/email/transport/mailpit.transport.ts`
- Create: `backend/src/modules/notification/email/transport/email-transport.factory.ts`
- Modify: `backend/src/config/env.validation.ts`
- Modify: `.env.example`
- Modify: `docker-compose.yml`
- Modify: `backend/package.json` (add `nodemailer`, `@types/nodemailer` dev)

- [ ] **Step 10.1: Cài deps**

Run: `cd backend && pnpm add nodemailer && pnpm add -D @types/nodemailer`

- [ ] **Step 10.2: Add Mailpit service**

Edit `docker-compose.yml`:
```yaml
  mailpit:
    image: axllent/mailpit:latest
    container_name: flash-sale-mailpit
    ports:
      - "1025:1025"   # SMTP
      - "8025:8025"   # Web UI
    restart: unless-stopped
```

Run: `docker compose up -d mailpit` → mở `http://localhost:8025` thấy UI.

- [ ] **Step 10.3: Update ENV validation**

Edit `backend/src/config/env.validation.ts`:
```ts
// Phase 10 — Email
EMAIL_TRANSPORT: Joi.string().valid('mailpit','sendgrid').default('mailpit'),
MAIL_FROM: Joi.string().email().default('no-reply@flash-sale.local'),
SMTP_HOST: Joi.string().default('localhost'),
SMTP_PORT: Joi.number().default(1025),
SMTP_USER: Joi.string().optional().allow(''),
SMTP_PASS: Joi.string().optional().allow(''),
SENDGRID_API_KEY: Joi.string().optional().allow(''),
```

Edit `.env.example`:
```
# Phase 10 — Email
EMAIL_TRANSPORT=mailpit
MAIL_FROM=no-reply@flash-sale.local
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SENDGRID_API_KEY=
```

- [ ] **Step 10.4: Interface**

```ts
// backend/src/modules/notification/email/transport/email-transport.interface.ts
export const EMAIL_TRANSPORT = Symbol('EMAIL_TRANSPORT');

export interface SendMailInput {
    to: string;
    from: string;
    subject: string;
    html: string;
    text?: string;
    headers?: Record<string, string>;
}

export interface EmailTransport {
    send(mail: SendMailInput): Promise<{ providerId: string }>;
}
```

- [ ] **Step 10.5: Mailpit transport**

```ts
// backend/src/modules/notification/email/transport/mailpit.transport.ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import { EmailTransport, SendMailInput } from './email-transport.interface';

@Injectable()
export class MailpitTransport implements EmailTransport {
    private readonly logger = new Logger(MailpitTransport.name);
    private readonly transporter: Transporter;

    constructor(private readonly config: ConfigService) {
        this.transporter = createTransport({
            host: this.config.getOrThrow<string>('SMTP_HOST'),
            port: this.config.getOrThrow<number>('SMTP_PORT'),
            secure: false,
            auth: this.config.get<string>('SMTP_USER')
                ? { user: this.config.get('SMTP_USER'), pass: this.config.get('SMTP_PASS') }
                : undefined,
        });
    }

    async send(mail: SendMailInput): Promise<{ providerId: string }> {
        const info = await this.transporter.sendMail({
            from: mail.from,
            to: mail.to,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            headers: mail.headers,
        });
        this.logger.debug(`mailpit sent messageId=${info.messageId} to=${mail.to}`);
        return { providerId: info.messageId };
    }
}
```

- [ ] **Step 10.6: Factory**

```ts
// backend/src/modules/notification/email/transport/email-transport.factory.ts
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { EMAIL_TRANSPORT, EmailTransport } from './email-transport.interface';
import { MailpitTransport } from './mailpit.transport';

export const emailTransportFactory = {
    provide: EMAIL_TRANSPORT,
    inject: [ConfigService, ModuleRef],
    useFactory: async (config: ConfigService, ref: ModuleRef): Promise<EmailTransport> => {
        const transport = config.get<string>('EMAIL_TRANSPORT', 'mailpit');
        const logger = new Logger('EmailTransportFactory');
        switch (transport) {
            case 'mailpit':
                logger.log('Using MailpitTransport');
                return ref.get(MailpitTransport, { strict: false });
            case 'sendgrid':
                // populated trong Task 14
                throw new Error('SendGridTransport chưa được implement (Task 14).');
            default:
                throw new Error(`Unknown EMAIL_TRANSPORT: ${transport}`);
        }
    },
};
```

- [ ] **Step 10.7: Đăng ký factory + Mailpit provider**

Edit `notification.module.ts` providers:
```ts
import { MailpitTransport } from './email/transport/mailpit.transport';
import { emailTransportFactory } from './email/transport/email-transport.factory';
// ...
providers: [
    // ...existing...
    MailpitTransport,
    emailTransportFactory,
],
```

- [ ] **Step 10.8: Smoke test**

Tạo file scratch `backend/src/scratch/test-mailpit.ts`:
```ts
// chạy: pnpm tsx src/scratch/test-mailpit.ts
import { createTransport } from 'nodemailer';
const t = createTransport({ host: 'localhost', port: 1025 });
t.sendMail({
    from: 'no-reply@flash-sale.local',
    to: 'buyer@example.com',
    subject: 'smoke test',
    html: '<p>hello mailpit</p>',
}).then((info) => console.log('sent', info.messageId));
```
Mở `http://localhost:8025` → thấy email.

Xoá file scratch sau khi verify.

- [ ] **Step 10.9: Commit**

```bash
git add backend/src/modules/notification/email \
        backend/src/config/env.validation.ts \
        .env.example docker-compose.yml \
        backend/package.json backend/pnpm-lock.yaml
git commit -m "feat(phase10): email transport interface + mailpit dev (docker + nodemailer)"
```

---

## Task 11: BullMQ email queue + worker + EmailDeliveryLog + EmailDispatcher

**Files:**
- Create: `backend/src/modules/notification/email/email-delivery-log.service.ts`
- Create: `backend/src/modules/notification/email/email.service.ts`
- Create: `backend/src/modules/notification/email/email.worker.ts`
- Create: `backend/src/modules/notification/email/email.worker.spec.ts`
- Create: `backend/src/modules/notification/dispatchers/email.dispatcher.ts`
- Modify: `backend/src/modules/notification/notification.module.ts`

- [ ] **Step 11.1: Verify BullMQ infra**

Run: `grep -rn "BullModule\|new Queue\|new Worker" backend/src` — confirm BullMQ đã được setup ở module nào (vd payment expiry). Nếu có pattern queue setup chung thì reuse; nếu không, ta tạo riêng cho email.

- [ ] **Step 11.2: EmailDeliveryLogService**

```ts
// backend/src/modules/notification/email/email-delivery-log.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class EmailDeliveryLogService {
    constructor(private readonly prisma: PrismaService) {}

    async createQueued(input: {
        notificationId?: string; toEmail: string; subject: string;
    }): Promise<string> {
        const row = await this.prisma.emailDeliveryLog.create({
            data: { ...input, status: 'QUEUED', attempts: 0 },
            select: { id: true },
        });
        return row.id;
    }

    async markSent(logId: string, providerId: string): Promise<void> {
        await this.prisma.emailDeliveryLog.update({
            where: { id: logId },
            data: { status: 'SENT', providerId, attempts: { increment: 1 } },
        });
    }

    async markFailed(logId: string, error: string, willRetry: boolean): Promise<void> {
        await this.prisma.emailDeliveryLog.update({
            where: { id: logId },
            data: {
                status: willRetry ? 'QUEUED' : 'FAILED',
                errorMessage: error.slice(0, 5000),
                attempts: { increment: 1 },
            },
        });
    }

    async existsSent(notificationId: string): Promise<boolean> {
        const r = await this.prisma.emailDeliveryLog.findFirst({
            where: { notificationId, status: 'SENT' },
            select: { id: true },
        });
        return !!r;
    }
}
```

- [ ] **Step 11.3: EmailService (BullMQ producer)**

```ts
// backend/src/modules/notification/email/email.service.ts
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';

export const EMAIL_QUEUE_NAME = 'notifications.email';

export interface EmailJobData {
    notificationId: string | null;   // null nếu email không thuộc Notification
    eventId: string | null;
    userId: string | null;
    to: string;
    subject: string;
    html: string;
    text?: string;
    logId: string;
}

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(EmailService.name);
    private queue!: Queue<EmailJobData>;

    constructor(private readonly config: ConfigService) {}

    onModuleInit() {
        this.queue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
            connection: {
                host: this.config.getOrThrow('REDIS_HOST'),
                port: this.config.getOrThrow<number>('REDIS_PORT'),
                password: this.config.get('REDIS_PASSWORD') || undefined,
            },
            defaultJobOptions: {
                attempts: 5,
                backoff: { type: 'exponential', delay: 5_000 }, // 5s, 10s, 20s, 40s, 80s — bumped via spec curve
                removeOnComplete: 1000,
                removeOnFail: 5000,
            },
        });
    }

    async onModuleDestroy() {
        await this.queue?.close();
    }

    async enqueue(jobId: string, data: EmailJobData): Promise<void> {
        await this.queue.add('send', data, { jobId });
    }
}
```

> **Note**: BullMQ exponential backoff dùng base delay × 2^attemptsMade. Để đạt đúng chuỗi 5s/30s/5m/30m/2h theo spec, cần custom backoff function — V1 chấp nhận chuỗi 5s/10s/20s/40s/80s đơn giản hơn. Nếu cần đúng chuỗi spec thì step phụ ở Task 14.

- [ ] **Step 11.4: Email worker test**

```ts
// backend/src/modules/notification/email/email.worker.spec.ts
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { EmailWorker } from './email.worker';
import { EMAIL_TRANSPORT } from './transport/email-transport.interface';
import { EmailDeliveryLogService } from './email-delivery-log.service';

describe('EmailWorker.process', () => {
    let worker: EmailWorker;
    const send = jest.fn().mockResolvedValue({ providerId: 'msg-1' });
    const markSent = jest.fn();
    const markFailed = jest.fn();
    const existsSent = jest.fn().mockResolvedValue(false);

    beforeEach(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [
                EmailWorker,
                { provide: ConfigService, useValue: { get: () => 'no-reply@x', getOrThrow: () => 'localhost' } },
                { provide: EMAIL_TRANSPORT, useValue: { send } },
                { provide: EmailDeliveryLogService, useValue: { markSent, markFailed, existsSent } },
            ],
        }).compile();
        worker = moduleRef.get(EmailWorker);
        send.mockClear(); markSent.mockClear(); markFailed.mockClear(); existsSent.mockClear();
    });

    const buildJob = (over: Partial<Parameters<typeof worker.process>[0]['data']> = {}) =>
        ({
            id: 'job-1',
            attemptsMade: 0,
            opts: { attempts: 5 },
            data: {
                notificationId: 'n1', eventId: 'e1', userId: 'u1',
                to: 'a@b.c', subject: 'S', html: '<p>X</p>', logId: 'log-1', ...over,
            },
        } as unknown as Job<any>);

    it('skips send khi already SENT (idempotent)', async () => {
        existsSent.mockResolvedValue(true);
        await worker.process(buildJob());
        expect(send).not.toHaveBeenCalled();
    });

    it('sends via transport + marks log SENT', async () => {
        await worker.process(buildJob());
        expect(send).toHaveBeenCalled();
        expect(markSent).toHaveBeenCalledWith('log-1', 'msg-1');
    });

    it('marks log FAILED + rethrows on transport error (last attempt)', async () => {
        send.mockRejectedValueOnce(new Error('SMTP down'));
        const job = buildJob();
        Object.assign(job, { attemptsMade: 4 }); // last attempt — willRetry=false
        await expect(worker.process(job)).rejects.toThrow('SMTP down');
        expect(markFailed).toHaveBeenCalledWith('log-1', 'SMTP down', false);
    });
});
```

- [ ] **Step 11.5: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/email/email.worker.spec.ts`
Expected: FAIL — worker chưa tồn tại.

- [ ] **Step 11.6: Implement EmailWorker**

```ts
// backend/src/modules/notification/email/email.worker.ts
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Worker } from 'bullmq';
import { EMAIL_QUEUE_NAME, EmailJobData } from './email.service';
import { EMAIL_TRANSPORT, EmailTransport } from './transport/email-transport.interface';
import { EmailDeliveryLogService } from './email-delivery-log.service';

@Injectable()
export class EmailWorker implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(EmailWorker.name);
    private worker?: Worker<EmailJobData>;

    constructor(
        private readonly config: ConfigService,
        @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
        private readonly deliveryLog: EmailDeliveryLogService,
    ) {}

    onModuleInit() {
        this.worker = new Worker<EmailJobData>(
            EMAIL_QUEUE_NAME,
            (job) => this.process(job),
            {
                connection: {
                    host: this.config.getOrThrow('REDIS_HOST'),
                    port: this.config.getOrThrow<number>('REDIS_PORT'),
                    password: this.config.get('REDIS_PASSWORD') || undefined,
                },
                concurrency: 8,
            },
        );
        this.worker.on('failed', (job, err) =>
            this.logger.warn(`email job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
        );
    }

    async onModuleDestroy() {
        await this.worker?.close();
    }

    async process(job: Job<EmailJobData>): Promise<void> {
        const data = job.data;
        // Idempotency: skip nếu đã SENT (consumer dedup ở producer side là chính, đây là thứ 2 layer).
        if (data.notificationId && (await this.deliveryLog.existsSent(data.notificationId))) {
            this.logger.debug(`skip already-sent notif ${data.notificationId}`);
            return;
        }
        try {
            const { providerId } = await this.transport.send({
                to: data.to,
                from: this.config.get<string>('MAIL_FROM') ?? 'no-reply@flash-sale.local',
                subject: data.subject,
                html: data.html,
                text: data.text,
            });
            await this.deliveryLog.markSent(data.logId, providerId);
        } catch (err) {
            const msg = (err as Error).message ?? String(err);
            const willRetry = job.attemptsMade + 1 < (job.opts.attempts ?? 5);
            await this.deliveryLog.markFailed(data.logId, msg, willRetry);
            throw err; // BullMQ retry hoặc DLQ
        }
    }
}
```

- [ ] **Step 11.7: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/email/email.worker.spec.ts`
Expected: 3 passed.

- [ ] **Step 11.8: EmailDispatcher**

```ts
// backend/src/modules/notification/dispatchers/email.dispatcher.ts
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationType } from 'src/generated/prisma/client';
import { EmailService } from '../email/email.service';
import { EmailDeliveryLogService } from '../email/email-delivery-log.service';
import { NotificationTemplateService } from '../services/notification-template.service';

export interface EmailDispatchContext {
    eventId: string;
    notificationId: string | null;
    userId: string;
    type: NotificationType;
    templateName: string;
    templateData: Record<string, unknown>;
}

@Injectable()
export class EmailDispatcher {
    private readonly logger = new Logger(EmailDispatcher.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly emailService: EmailService,
        private readonly templates: NotificationTemplateService,
        private readonly deliveryLog: EmailDeliveryLogService,
    ) {}

    async send(ctx: EmailDispatchContext): Promise<void> {
        const user = await this.prisma.user.findUnique({
            where: { id: ctx.userId },
            select: { email: true },
        });
        if (!user?.email) {
            this.logger.warn(`Skip email — user ${ctx.userId} has no email`);
            return;
        }

        const { subject, html } = this.templates.renderEmail(ctx.templateName, ctx.templateData);

        const logId = await this.deliveryLog.createQueued({
            notificationId: ctx.notificationId ?? undefined,
            toEmail: user.email,
            subject,
        });

        const jobId = `${ctx.eventId}:${ctx.userId}:EMAIL`;
        await this.emailService.enqueue(jobId, {
            notificationId: ctx.notificationId,
            eventId: ctx.eventId,
            userId: ctx.userId,
            to: user.email,
            subject,
            html,
            logId,
        });
    }
}
```

- [ ] **Step 11.9: Đăng ký**

Add `EmailDeliveryLogService`, `EmailService`, `EmailWorker`, `EmailDispatcher` vào `notification.module.ts` providers + (export `EmailDispatcher`).

- [ ] **Step 11.10: Smoke test pipeline**

Tạo file scratch `backend/src/scratch/test-email-pipeline.ts`:
```ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { EmailDispatcher } from '../modules/notification/dispatchers/email.dispatcher';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const dispatcher = app.get(EmailDispatcher);
    await dispatcher.send({
        eventId: '00000000-0000-7000-8000-000000000099',
        notificationId: null,
        userId: '<EXISTING_USER_ID>',  // thay bằng user thật trong DB
        type: 'ORDER_PLACED' as never,
        templateName: 'order-placed',
        templateData: { orderId: 'x', orderNumber: 'OD-99', total: 250000, buyerName: 'A' },
    });
    await app.close();
}
main();
```

Run: `cd backend && pnpm tsx src/scratch/test-email-pipeline.ts`. Mở Mailpit UI :8025 → email xuất hiện. SELECT * FROM platform.email_delivery_logs → status SENT.

Xoá file scratch.

- [ ] **Step 11.11: Commit**

```bash
git add backend/src/modules/notification
git commit -m "feat(phase10): bullmq email queue + worker + dispatcher + delivery log"
```

---

## Task 12: EVENT_NOTIFICATION_MAP + NotificationDispatchConsumer

**Files:**
- Create: `backend/src/modules/notification/mappings/event-notification.map.ts`
- Create: `backend/src/modules/notification/consumers/notification-dispatch.consumer.ts`
- Create: `backend/src/modules/notification/consumers/notification-dispatch.consumer.spec.ts`
- Modify: `backend/src/modules/notification/notification.module.ts`

- [ ] **Step 12.1: Define mapping table — chỉ `order.placed` ở task này**

```ts
// backend/src/modules/notification/mappings/event-notification.map.ts
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

export interface NotificationSpec {
    type: NotificationType;
    channels: NotificationChannel[];
    /** resolve recipient userId(s) từ event payload */
    recipient: (payload: any) => string | string[];
    /** template folder name (under backend/src/modules/notification/templates/) */
    template: string;
    /** transform payload thành template data (V1 default = pass-through) */
    templateData?: (payload: any) => Record<string, unknown>;
    /** in-app metadata (link, refs) */
    metadata?: (payload: any) => Record<string, unknown>;
}

export const EVENT_NOTIFICATION_MAP: Record<string, NotificationSpec[]> = {
    'order.placed': [
        {
            type: 'ORDER_PLACED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => p.buyerId,
            template: 'order-placed',
            templateData: (p) => ({
                orderId: p.orderId, orderNumber: p.orderNumber, total: p.total, buyerName: p.buyerName ?? 'bạn',
            }),
            metadata: (p) => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }),
        },
    ],
    // ... thêm ở Task 13
};
```

- [ ] **Step 12.2: Consumer test**

```ts
// backend/src/modules/notification/consumers/notification-dispatch.consumer.spec.ts
import { Test } from '@nestjs/testing';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { NotificationDispatchConsumer } from './notification-dispatch.consumer';
import { InAppDispatcher } from '../dispatchers/in-app.dispatcher';
import { EmailDispatcher } from '../dispatchers/email.dispatcher';
import { NotificationTemplateService } from '../services/notification-template.service';
import { NotificationPreferenceService } from '../services/notification-preference.service';

describe('NotificationDispatchConsumer', () => {
    let consumer: NotificationDispatchConsumer;
    const inApp = { send: jest.fn() };
    const email = { send: jest.fn() };
    const renderInApp = jest.fn().mockReturnValue({ title: 'T', body: 'B' });
    const isEnabled = jest.fn().mockResolvedValue(true);

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            providers: [
                NotificationDispatchConsumer,
                { provide: PrismaService, useValue: { $transaction: (fn: any) => fn({}) } as any },
                { provide: ProcessedEventService, useValue: { markProcessed: async () => true } },
                { provide: InAppDispatcher, useValue: inApp },
                { provide: EmailDispatcher, useValue: email },
                { provide: NotificationTemplateService, useValue: { renderInApp } },
                { provide: NotificationPreferenceService, useValue: { isEnabled } },
            ],
        }).compile();
        consumer = moduleRef.get(NotificationDispatchConsumer);
    });

    afterEach(() => { inApp.send.mockClear(); email.send.mockClear(); });

    it('dispatches order.placed → in-app + email khi user enable cả 2', async () => {
        await consumer.handle(
            { buyerId: 'u1', orderId: 'o1', orderNumber: 'OD1', total: 1000 },
            {
                properties: {
                    headers: { 'x-event-id': '11111111-0000-7000-8000-000000000001', 'x-routing-key': 'order.placed' },
                    messageId: '11111111-0000-7000-8000-000000000001',
                },
            } as any,
        );
        expect(inApp.send).toHaveBeenCalledTimes(1);
        expect(inApp.send).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', title: 'T' }));
        expect(email.send).toHaveBeenCalledTimes(1);
    });

    it('skips in-app khi (type, IN_APP) preference disabled', async () => {
        isEnabled.mockImplementation(async (_u, _t, c: string) => c !== 'IN_APP');
        await consumer.handle(
            { buyerId: 'u1', orderId: 'o2', orderNumber: 'OD2', total: 1000 },
            {
                properties: {
                    headers: { 'x-event-id': '22222222-0000-7000-8000-000000000001', 'x-routing-key': 'order.placed' },
                    messageId: '22222222-0000-7000-8000-000000000001',
                },
            } as any,
        );
        expect(inApp.send).not.toHaveBeenCalled();
        expect(email.send).toHaveBeenCalled();
        isEnabled.mockResolvedValue(true);
    });
});
```

- [ ] **Step 12.3: Run failing test**

Run: `cd backend && pnpm test src/modules/notification/consumers/notification-dispatch.consumer.spec.ts`
Expected: FAIL — module chưa tồn tại.

- [ ] **Step 12.4: Implement consumer**

```ts
// backend/src/modules/notification/consumers/notification-dispatch.consumer.ts
import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ORDERS_DLX_EXCHANGE, ORDERS_EVENTS_EXCHANGE } from 'src/modules/messaging/topology';
import { InAppDispatcher } from '../dispatchers/in-app.dispatcher';
import { EmailDispatcher } from '../dispatchers/email.dispatcher';
import { NotificationTemplateService } from '../services/notification-template.service';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { EVENT_NOTIFICATION_MAP, NotificationSpec } from '../mappings/event-notification.map';

const QUEUE_NAME = 'notifications.dispatch.q';

// Whitelist routing keys consumer subscribe. Mỗi routing key trong EVENT_NOTIFICATION_MAP
// phải xuất hiện ở đây — nếu không sẽ không nhận được message dù map đã định nghĩa.
const ROUTING_KEYS = [
    'order.placed',
    'order.paid',
    'order.shipped',
    'order.delivered',
    'order.cancelled',
    'payment.failed',
    'refund.requested',
    'refund.approved',
    'seller.application.approved',
    'seller.application.rejected',
    'flash_sale.checkout_ready',
    'flash_sale.reminder',
];

@Injectable()
export class NotificationDispatchConsumer extends BaseConsumer {
    protected readonly consumerName = 'notification-dispatch';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly inApp: InAppDispatcher,
        private readonly email: EmailDispatcher,
        private readonly templates: NotificationTemplateService,
        private readonly prefs: NotificationPreferenceService,
    ) {
        super(prisma, processedEvents);
    }

    @RabbitSubscribe({
        exchange: ORDERS_EVENTS_EXCHANGE,
        routingKey: ROUTING_KEYS,
        queue: QUEUE_NAME,
        queueOptions: { durable: true, deadLetterExchange: ORDERS_DLX_EXCHANGE },
    })
    async handle(payload: any, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p) => {
            const routingKey = (raw.properties.headers?.['x-routing-key'] as string) ?? raw.fields?.routingKey;
            if (!routingKey) {
                this.logger.warn('Message missing routing key — skip');
                return;
            }
            const specs = EVENT_NOTIFICATION_MAP[routingKey];
            if (!specs) {
                this.logger.debug(`No notification mapping for ${routingKey} — skip`);
                return;
            }
            const eventId = (raw.properties.headers?.['x-event-id'] as string) ?? raw.properties.messageId!;
            for (const spec of specs) {
                await this.handleSpec(spec, p, eventId);
            }
        });
    }

    private async handleSpec(spec: NotificationSpec, payload: unknown, eventId: string): Promise<void> {
        const recipients = ([] as string[]).concat(spec.recipient(payload));
        const tplData = spec.templateData ? spec.templateData(payload) : (payload as Record<string, unknown>);
        const metadata = spec.metadata ? spec.metadata(payload) : {};
        const { title, body } = this.templates.renderInApp(spec.template, tplData);

        for (const userId of recipients) {
            // IN_APP (insert + maybe socket)
            if (spec.channels.includes('IN_APP') && (await this.prefs.isEnabled(userId, spec.type, 'IN_APP'))) {
                await this.inApp.send({ eventId, userId, type: spec.type, title, body, metadata });
            }
            // SOCKET-only spec (vd flash_sale.checkout_ready) — nếu không có IN_APP nhưng có SOCKET,
            // ta vẫn cần gửi qua socket trực tiếp (không insert DB).
            // Tuy nhiên IN_APP đã tự fan-out socket; spec SOCKET-only thì InApp.send sẽ skip nếu IN_APP không trong channels.
            // Trường hợp pure SOCKET (không IN_APP): emit socket trực tiếp tại đây nếu cần.
            if (
                !spec.channels.includes('IN_APP') &&
                spec.channels.includes('SOCKET') &&
                (await this.prefs.isEnabled(userId, spec.type, 'SOCKET'))
            ) {
                // ephemeral SOCKET — chỉ phát realtime, không persist
                // (Note: implement nếu cần ở Task 13 cho flash_sale.checkout_ready)
            }
            // EMAIL
            if (spec.channels.includes('EMAIL') && (await this.prefs.isEnabled(userId, spec.type, 'EMAIL'))) {
                await this.email.send({
                    eventId,
                    notificationId: null,    // V1: email không reference notification row.
                                              // Phase 10.x: link bằng cách query lại notification.id sau insert.
                    userId,
                    type: spec.type,
                    templateName: spec.template,
                    templateData: tplData,
                });
            }
        }
    }
}
```

> **Note**: Liên kết `EmailDeliveryLog.notificationId ↔ Notification.id` ở V1 để null. Lý do: in-app insert chạy độc lập với email enqueue (parallel-safe). Phase 10.x có thể restructure để fetch back the inserted notification id.

- [ ] **Step 12.5: Run test → pass**

Run: `cd backend && pnpm test src/modules/notification/consumers/notification-dispatch.consumer.spec.ts`
Expected: 2 passed.

- [ ] **Step 12.6: Đăng ký consumer**

Add `NotificationDispatchConsumer` vào `notification.module.ts` providers. Verify `MessagingModule` đã `@Global()` (đã confirm — không cần re-import).

- [ ] **Step 12.7: Smoke test end-to-end với order.placed**

```bash
pnpm dev:backend
```
Frontend hoặc curl: place order. Quan sát:
- Backend log: `Outbox event written: type=order.placed`, `notification-dispatch handle`, `email job enqueued`.
- DB: `SELECT * FROM platform.notifications WHERE type='ORDER_PLACED'` → 1 row.
- Browser DevTools console: log `notification:new` socket event (nếu đang mở app).
- Mailpit UI: email xuất hiện.

- [ ] **Step 12.8: Commit**

```bash
git add backend/src/modules/notification
git commit -m "feat(phase10): notification dispatch consumer + order.placed event mapping"
```

---

## Task 13: Remaining event mappings + templates

**Files:**
- Modify: `backend/src/modules/notification/mappings/event-notification.map.ts`
- Create: 12 thư mục template mới dưới `backend/src/modules/notification/templates/`

- [ ] **Step 13.1: Tạo template folder cho mỗi event chưa có**

For each pair `<routing-key>` / `<template-name>`, tạo 4 file (skip email files cho channel chỉ-SOCKET):

| routing key | template folder | channels |
|---|---|---|
| order.paid | `order-paid` | IN_APP, SOCKET, EMAIL |
| order.shipped | `order-shipped` | IN_APP, SOCKET, EMAIL |
| order.delivered | `order-delivered` | IN_APP, SOCKET |
| order.cancelled | `order-cancelled` | IN_APP, SOCKET, EMAIL |
| order.placed (seller) | `seller-new-order` | IN_APP, SOCKET |
| payment.failed | `payment-failed` | IN_APP, SOCKET, EMAIL |
| refund.requested | `refund-requested` | IN_APP, SOCKET, EMAIL |
| refund.approved | `refund-approved` | IN_APP, SOCKET, EMAIL |
| seller.application.approved | `seller-application-approved` | IN_APP, SOCKET, EMAIL |
| seller.application.rejected | `seller-application-rejected` | IN_APP, SOCKET, EMAIL |
| flash_sale.reminder | `flash-sale-reminder` | IN_APP, SOCKET |
| flash_sale.checkout_ready | `flash-sale-checkout-ready` | SOCKET (ephemeral) |

Mỗi folder cần `in-app.title.hbs`, `in-app.body.hbs`. Folders có EMAIL channel cần thêm `email.subject.hbs`, `email.html.hbs`.

Sample (order-shipped):
```hbs
{{!-- order-shipped/in-app.title.hbs --}}
Đơn #{{orderNumber}} đang được giao
```
```hbs
{{!-- order-shipped/in-app.body.hbs --}}
Mã vận đơn: {{trackingNumber}}. Dự kiến giao ngày {{formatDate estimatedAt}}.
```
```hbs
{{!-- order-shipped/email.subject.hbs --}}
[FlashSale] Đơn #{{orderNumber}} đang được giao
```
```hbs
{{!-- order-shipped/email.html.hbs --}}
<p>Đơn hàng <strong>#{{orderNumber}}</strong> của bạn đã được giao cho đơn vị vận chuyển.</p>
<p>Mã vận đơn: <code>{{trackingNumber}}</code></p>
<p><a href="{{frontendUrl}}/orders/{{orderId}}">Theo dõi đơn hàng →</a></p>
```

(viết tương tự cho 11 folder còn lại — copy template `order-placed` làm gốc rồi thay nội dung).

- [ ] **Step 13.2: Mở rộng EVENT_NOTIFICATION_MAP**

```ts
// thêm vào event-notification.map.ts
'order.placed': [
    /* spec buyer (đã có) */,
    {
        type: 'SELLER_NEW_ORDER', channels: ['IN_APP', 'SOCKET'],
        recipient: (p) => p.sellerIds ?? [],   // CheckoutService publish phải set sellerIds[]
        template: 'seller-new-order',
        templateData: (p) => ({ orderNumber: p.orderNumber, total: p.total }),
        metadata: (p) => ({ orderId: p.orderId, link: `/seller/orders/${p.orderId}` }),
    },
],
'order.paid':       [{ type: 'ORDER_PAID',     channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.buyerId, template: 'order-paid',
                       templateData: p => ({ orderNumber: p.orderNumber, total: p.total }),
                       metadata: p => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }) }],
'order.shipped':    [{ type: 'ORDER_SHIPPED',  channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.buyerId, template: 'order-shipped',
                       templateData: p => ({ orderNumber: p.orderNumber, trackingNumber: p.trackingNumber, estimatedAt: p.estimatedAt }),
                       metadata: p => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }) }],
'order.delivered':  [{ type: 'ORDER_DELIVERED',channels: ['IN_APP','SOCKET'],
                       recipient: p => p.buyerId, template: 'order-delivered',
                       templateData: p => ({ orderNumber: p.orderNumber }),
                       metadata: p => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }) }],
'order.cancelled':  [{ type: 'ORDER_CANCELLED',channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.buyerId, template: 'order-cancelled',
                       templateData: p => ({ orderNumber: p.orderNumber, reason: p.reason }),
                       metadata: p => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }) }],
'payment.failed':   [{ type: 'PAYMENT_FAILED', channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.buyerId, template: 'payment-failed',
                       templateData: p => ({ orderNumber: p.orderNumber, errorMessage: p.errorMessage }),
                       metadata: p => ({ orderId: p.orderId, link: `/orders/${p.orderId}` }) }],
'refund.requested': [{ type: 'REFUND_REQUESTED', channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.sellerIds ?? [], template: 'refund-requested',
                       templateData: p => ({ orderNumber: p.orderNumber, reason: p.reason }),
                       metadata: p => ({ refundId: p.refundId, link: `/seller/refunds/${p.refundId}` }) }],
'refund.approved':  [{ type: 'REFUND_APPROVED', channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.buyerId, template: 'refund-approved',
                       templateData: p => ({ orderNumber: p.orderNumber, amount: p.amount }),
                       metadata: p => ({ refundId: p.refundId, link: `/orders/${p.orderId}` }) }],
'seller.application.approved': [{ type: 'SELLER_APPLICATION_APPROVED', channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.userId, template: 'seller-application-approved',
                       templateData: p => ({ shopName: p.shopName }),
                       metadata: p => ({ applicationId: p.applicationId, link: `/seller/dashboard` }) }],
'seller.application.rejected': [{ type: 'SELLER_APPLICATION_REJECTED', channels: ['IN_APP','SOCKET','EMAIL'],
                       recipient: p => p.userId, template: 'seller-application-rejected',
                       templateData: p => ({ shopName: p.shopName, reason: p.reason }),
                       metadata: p => ({ applicationId: p.applicationId, link: `/seller/apply` }) }],
'flash_sale.reminder': [{ type: 'FLASH_SALE_REMINDER', channels: ['IN_APP','SOCKET'],
                       recipient: p => p.userIds ?? [], template: 'flash-sale-reminder',
                       templateData: p => ({ campaignName: p.campaignName, startsAt: p.startsAt }),
                       metadata: p => ({ campaignId: p.campaignId, link: `/flash-sale/${p.campaignId}` }) }],
'flash_sale.checkout_ready': [{ type: 'FLASH_SALE_CHECKOUT_READY', channels: ['SOCKET'],
                       recipient: p => p.userId, template: 'flash-sale-checkout-ready',
                       templateData: p => ({ campaignName: p.campaignName, expiresAt: p.expiresAt }),
                       metadata: p => ({ campaignId: p.campaignId, link: `/flash-sale/${p.campaignId}/checkout` }) }],
```

- [ ] **Step 13.3: Implement SOCKET-only spec branch trong consumer**

Edit `notification-dispatch.consumer.ts`, thay block `// (Note: implement nếu cần ở Task 13...)` bằng:
```ts
if (
    !spec.channels.includes('IN_APP') &&
    spec.channels.includes('SOCKET') &&
    (await this.prefs.isEnabled(userId, spec.type, 'SOCKET'))
) {
    this.socket.sendNew(userId, {
        id: `ephemeral-${eventId}-${userId}`,
        type: spec.type, title, body, metadata, createdAt: new Date(),
    });
}
```
Inject `SocketDispatcher` vào constructor consumer.

- [ ] **Step 13.4: Verify outbox publishers đã ghi đủ payload field**

Cho mỗi event ở map, grep tìm publisher tương ứng và verify payload có field cần dùng:

| Event | Publisher | Required field |
|---|---|---|
| order.placed | `OrderService.transition()`, `CheckoutService.commit()` | `buyerId`, `sellerIds[]`, `orderId`, `orderNumber`, `total` |
| order.paid | `OrderService.transition()` | `buyerId`, `orderId`, `orderNumber`, `total` |
| order.shipped | `OrderService.transition()` | `buyerId`, `orderId`, `orderNumber`, `trackingNumber`, `estimatedAt` |
| order.delivered | `OrderService.transition()` | `buyerId`, `orderId`, `orderNumber` |
| order.cancelled | `OrderService.transition()` | `buyerId`, `orderId`, `orderNumber`, `reason` |
| payment.failed | `PaymentService` | `buyerId`, `orderId`, `orderNumber`, `errorMessage` |
| refund.requested | `RefundService` | `sellerIds`, `refundId`, `orderId`, `orderNumber`, `reason` |
| refund.approved | `RefundService` | `buyerId`, `refundId`, `orderId`, `orderNumber`, `amount` |
| seller.application.* | `SellerApplicationService` | `userId`, `applicationId`, `shopName`, `reason?` |
| flash_sale.* | `FlashSaleScheduler`, `FlashSaleOrderService` | tùy event |

Run: `grep -rn "writeEvent" backend/src/modules/ | grep -v ".spec." | head` → list publishers. Mở từng file, verify payload chứa các field cần thiết. Nếu thiếu → thêm vào payload (commit riêng nếu cần).

- [ ] **Step 13.5: Run all notification tests**

Run: `cd backend && pnpm test src/modules/notification`
Expected: tất cả pass.

- [ ] **Step 13.6: Smoke test thêm 2 event**

Trigger order.shipped (PATCH /seller/orders/:id/ship) và refund.requested (POST /refund-requests). Verify Mailpit nhận email + DB có notification row.

- [ ] **Step 13.7: Commit**

```bash
git add backend/src/modules/notification/templates \
        backend/src/modules/notification/mappings/event-notification.map.ts \
        backend/src/modules/notification/consumers/notification-dispatch.consumer.ts
git commit -m "feat(phase10): expand event mappings + templates cho mọi notification type"
```

---

## Task 14: SendGrid adapter + ENV switch + load test

**Files:**
- Create: `backend/src/modules/notification/email/transport/sendgrid.transport.ts`
- Modify: `backend/src/modules/notification/email/transport/email-transport.factory.ts`
- Modify: `backend/src/modules/notification/notification.module.ts`
- Modify: `backend/package.json` (add `@sendgrid/mail`)

- [ ] **Step 14.1: Cài SendGrid SDK**

Run: `cd backend && pnpm add @sendgrid/mail`

- [ ] **Step 14.2: Implement SendGridTransport**

```ts
// backend/src/modules/notification/email/transport/sendgrid.transport.ts
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';
import { EmailTransport, SendMailInput } from './email-transport.interface';

@Injectable()
export class SendGridTransport implements EmailTransport, OnModuleInit {
    private readonly logger = new Logger(SendGridTransport.name);

    constructor(private readonly config: ConfigService) {}

    onModuleInit() {
        const apiKey = this.config.get<string>('SENDGRID_API_KEY');
        if (!apiKey) {
            throw new Error('SENDGRID_API_KEY required khi EMAIL_TRANSPORT=sendgrid');
        }
        sgMail.setApiKey(apiKey);
    }

    async send(mail: SendMailInput): Promise<{ providerId: string }> {
        const [response] = await sgMail.send({
            to: mail.to,
            from: mail.from,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            headers: mail.headers,
        });
        const messageId = response.headers['x-message-id'] as string ?? `sg-${Date.now()}`;
        this.logger.debug(`sendgrid sent messageId=${messageId} status=${response.statusCode}`);
        return { providerId: messageId };
    }
}
```

- [ ] **Step 14.3: Update factory**

```ts
// email-transport.factory.ts — replace switch case 'sendgrid'
case 'sendgrid':
    logger.log('Using SendGridTransport');
    return ref.get(SendGridTransport, { strict: false });
```

- [ ] **Step 14.4: Đăng ký SendGridTransport provider**

Add `SendGridTransport` vào `notification.module.ts` providers (đăng ký luôn — chỉ active khi factory chọn).

- [ ] **Step 14.5: Smoke test với sandbox key**

`SENDGRID_API_KEY=<sandbox> EMAIL_TRANSPORT=sendgrid pnpm dev:backend`. Trigger order.placed. Verify SendGrid Activity log thấy message; `email_delivery_logs.providerId` chứa SendGrid message id.

- [ ] **Step 14.6: Load test gate**

Invoke `/load-test` skill targeting `POST /api/orders` với 100 RPS trong 30s (vị trí publisher events).

Verify trong khi load:
- `notification-dispatch.q` không backup quá 1000 message (RabbitMQ Management UI :15672).
- `notifications` insert rate match event rate.
- BullMQ `notifications.email` không stall.

Nếu fail: tune consumer prefetch (hiện 10) lên 30 hoặc tăng concurrency worker.

- [ ] **Step 14.7: Commit**

```bash
git add backend/src/modules/notification/email backend/package.json backend/pnpm-lock.yaml
git commit -m "feat(phase10): sendgrid email transport adapter"
```

---

## Task 15: Final verification + progress log

**Files:**
- Modify: `.agents/task-v2.md`
- Modify: `.agents/progress-log.md`

- [ ] **Step 15.1: Run full test suite**

Run: `cd backend && pnpm test`
Expected: all green.

Run: `cd frontend && pnpm test`
Expected: all green.

- [ ] **Step 15.2: TypeCheck + lint**

Run: `cd backend && pnpm typecheck && pnpm lint`
Run: `cd frontend && pnpm typecheck && pnpm lint`
Expected: no errors.

- [ ] **Step 15.3: Manual end-to-end smoke**

`pnpm dev` (cả backend + frontend + mailpit).

Test flow:
1. Login buyer A trong tab 1.
2. Login seller B trong tab 2 (cùng product owner với buyer A's cart).
3. Buyer A: place order qua checkout flow.
4. Buyer A tab 1: thấy toast `notification:new` + bell badge tăng.
5. Mailpit (:8025): email order placed cho A.
6. Seller B tab 2: thấy toast `seller-new-order`.
7. Buyer A: vào /notifications → thấy 1 row, click → mark read → bell badge giảm.
8. Buyer A: vào /settings/notifications → toggle `ORDER_SHIPPED:EMAIL` off.
9. Seller B: ship order.
10. Buyer A: thấy in-app + socket toast nhưng KHÔNG có email trong Mailpit.

Verify từng bước. Bất kỳ bước nào fail → debug + fix.

- [ ] **Step 15.4: Update task-v2.md**

Edit `.agents/task-v2.md`:
- Đổi `## Phase 10: Notifications & Real-time [NOT STARTED]` thành `## Phase 10: Notifications & Real-time [DONE]`.
- Mark `[x]` cho mọi checkbox dưới Phase 10 (10.1–10.5).
- Update Phase 5 reference: `GET /notifications -> Phase 10` thành `GET /notifications -> Phase 10 [DONE]`.

- [ ] **Step 15.5: Update progress log**

Invoke `/log-progress` skill cho Phase 10 với entry kiểu:
```
- [2026-05-XX] Phase 10 done. Notification system end-to-end: outbox→consumer→dispatchers (in-app/socket/email), Mailpit dev + SendGrid prod, BullMQ retry, NotificationPreference với absence-as-default, frontend bell + dropdown + page + toast realtime + preferences page. Idempotent qua (eventId,userId) unique + ProcessedEvent dedup + BullMQ jobId.
```

- [ ] **Step 15.6: Commit + tag**

```bash
git add .agents/task-v2.md .agents/progress-log.md
git commit -m "chore: mark Phase 10 done + log progress"
```

- [ ] **Step 15.7: Open finishing skill**

Invoke `superpowers:finishing-a-development-branch` để chọn merge strategy.

---

## Self-Review

After completing the plan above, run a final pass:

- [ ] **Spec coverage check**: every section of the spec has at least one task.
  - Section 2 (architecture/data flow): Tasks 1, 12 ✓
  - Section 3 (data model): Task 1 ✓
  - Section 4 (API contract): Tasks 3, 8 ✓
  - Section 5 (backend components): Tasks 3, 4, 7, 8, 9, 10, 11, 12 ✓
  - Section 6 (realtime gateway): Task 4 ✓
  - Section 7 (frontend): Tasks 5, 6, 8 ✓
  - Section 8 (idempotency): baked into Tasks 9, 11, 12 ✓
  - Section 9 (testing): every service/dispatcher/worker has a `.spec.ts`
  - Section 10 (migration & rollout): Tasks 1, 2, 10 (Mailpit), 14 (SendGrid)
  - Section 11 (out of scope): not in plan (intentional)

- [ ] **Verification before completion**: every step that claims something works (smoke tests, integration) requires command + expected output.

- [ ] **No placeholders**: search for "TBD", "TODO", "implement later" — none present.

- [ ] **Type consistency**: `EmailDispatchContext`, `DispatchContext`, `SocketPayload`, `EmailJobData`, `NotificationSpec` — types match across tasks.

---

**Plan summary**: 15 tasks, ~110 steps, frequent commits. TDD applied to every service/dispatcher/worker/consumer (8 spec files). Plan can be executed task-by-task; each task ends in a commit. Total estimated effort: 4–6 days of focused work.
