# Phase 9: Flash Sale — Tính năng cốt lõi của toàn bộ dự án

> **DEP:** Phase 7 (Order Processing — DONE), Phase 8 (Payment — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Redis (ioredis), BullMQ, Socket.IO
> **Patterns:** Redis Lua Atomic Script, Virtual Queue, Pre-warming, Stock Reconciliation, Outbox Pattern
> **ADR:** #1 (Redis DECRBY + Lua for lock-free stock), #9 (DECRBY vs Redlock → DECRBY cho throughput)

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Tại sao Phase này quan trọng nhất

Đây là **TÍN NĂNG LÕI** — lý do dự án có tên "Flash Sale E-Commerce". Mọi phase trước
(Auth, Product, Cart, Order, Payment) đều là nền tảng dẫn tới đây. Nếu Flash Sale không hoạt
động đúng dưới áp lực 10.000+ người dùng đồng thời, toàn bộ hệ thống mất ý nghĩa.

### Thách thức kỹ thuật cốt lõi

| Vấn đề | Hậu quả nếu không giải quyết | Giải pháp trong Phase 9 |
|--------|-------------------------------|------------------------|
| 10k users cùng mua 100 sản phẩm | Oversell — bán 200 cái trong khi chỉ có 100 | Redis Lua Script atomic decrement |
| DB không chịu nổi 10k concurrent writes | PostgreSQL crash, connection pool exhausted | Pre-warming (Redis) + Virtual Queue |
| Race condition giữa check stock và decrement | User A check thấy còn 1, User B cũng check thấy 1, cả 2 đều mua | Lua script chạy atomic trong Redis single-thread |
| Bot tự động spam request | Bot mua hết hàng, user thật không mua được | Rate limit per-IP + per-user + ZADD NX |
| Redis crash mất data | Mismatch giữa Redis stock và DB stock | Stock Reconciliation job tại endTime |
| 10k users cùng hit DB để load flash sale data | Thundering herd — DB quá tải | Pre-warming 5 phút trước campaign |

### Kiến trúc tổng quan

```
┌─────────────────────────────────────────────────────────────────────┐
│                        FLASH SALE FLOW                              │
│                                                                     │
│  ┌──────────┐     ┌──────────────┐     ┌──────────────┐            │
│  │  ADMIN   │────>│  Campaign    │────>│  Pre-warm    │            │
│  │ creates  │     │  SCHEDULED   │     │  (BullMQ)    │            │
│  └──────────┘     └──────────────┘     └──────┬───────┘            │
│                                                │                    │
│                                    Redis SET flash:stock:{cId}:{sku}│
│                                    Redis SET flash:campaign:{cId}   │
│                                                │                    │
│                                    Campaign → ACTIVE                │
│                                                │                    │
│  ┌──────────┐     ┌──────────────┐     ┌──────┴───────┐            │
│  │  USER    │────>│  Join Queue  │────>│  Virtual     │            │
│  │ arrives  │     │  (ZADD NX)   │     │  Queue       │            │
│  └──────────┘     └──────────────┘     └──────┬───────┘            │
│                                                │                    │
│                              BullMQ repeatable: ZPOPMIN batch       │
│                              Socket.IO push: "Đến lượt bạn!"       │
│                                                │                    │
│  ┌──────────┐     ┌──────────────┐     ┌──────┴───────┐            │
│  │  USER    │────>│  Checkout    │────>│  Lua Script  │            │
│  │ clicks   │     │  Token OK    │     │  (atomic)    │            │
│  │ "Mua"    │     └──────────────┘     └──────┬───────┘            │
│                                                │                    │
│                          ┌─────────────────────┼───────────────┐    │
│                          │ success (1)         │ fail (-1,-2)  │    │
│                          ▼                     ▼               │    │
│                   ┌──────────────┐     ┌──────────────┐        │    │
│                   │  DB $txn:    │     │  Return err  │        │    │
│                   │  Order +     │     │  "Hết hàng"  │        │    │
│                   │  OrderItem + │     │  or "Quá     │        │    │
│                   │  OutboxEvent │     │   giới hạn"  │        │    │
│                   └──────────────┘     └──────────────┘        │    │
│                                                                     │
│  Campaign ends → Reconciliation Job → Sync Redis ↔ DB             │
└─────────────────────────────────────────────────────────────────────┘
```

### Mối quan hệ với các Phase khác

| Phase | Flash Sale sử dụng gì từ Phase đó |
|-------|-----------------------------------|
| Phase 5 (Product + Inventory) | Inventory model (flashSaleStock, flashSaleReserved, flashSaleSold), ProductSku |
| Phase 7 (Order) | Order model, State Machine, Outbox Pattern, Idempotency |
| Phase 8 (Payment) | Payment flow cho flash sale orders (groupId, VNPay/MoMo) |

---

## Mục lục

1. [9.1 Flash Sale Campaign Management](#91-flash-sale-campaign-management)
2. [9.2 Pre-warming — Nạp dữ liệu Redis trước chiến dịch](#92-pre-warming--nạp-dữ-liệu-redis-trước-chiến-dịch)
3. [9.3 Virtual Queue — Hàng chờ ảo](#93-virtual-queue--hàng-chờ-ảo)
4. [9.4 Flash Sale Checkout — Redis Lua Script](#94-flash-sale-checkout--redis-lua-script)
5. [9.5 Flash Sale Order Service](#95-flash-sale-order-service)
6. [9.6 Stock Reconciliation — Đối soát tồn kho](#96-stock-reconciliation--đối-soát-tồn-kho)
7. [9.7 Real-time Updates — Socket.IO Gateway](#97-real-time-updates--socketio-gateway)
8. [9.8 Anti-bot cơ bản](#98-anti-bot-cơ-bản)
9. [9.9 Module Wiring & Integration](#99-module-wiring--integration)
10. [9.10 DTOs & Validation](#910-dtos--validation)
11. [9.11 Testing Strategy](#911-testing-strategy)
12. [Danh sách file cần tạo/sửa](#danh-sách-file-cần-tạosửa)
13. [Thứ tự triển khai](#thứ-tự-triển-khai)
14. [Pitfalls & Gotchas](#pitfalls--gotchas)
15. [Interview HOT Questions](#interview-hot-questions)

---

## 9.1 Flash Sale Campaign Management

### 9.1.1 Tại sao cần Campaign entity riêng biệt?

Trong hệ thống Shopee thật, Flash Sale không chỉ là "giảm giá sản phẩm". Nó là một **chiến dịch
có thời gian bắt đầu/kết thúc cụ thể**, có danh sách sản phẩm tham gia, có số lượng phân bổ
riêng, và có lifecycle rõ ràng (Draft → Scheduled → Active → Ended).

Nếu không có Campaign entity, admin phải tự quản lý thời gian từng sản phẩm — rất dễ sai và
không thể batch operation. Campaign cho phép:

- **Quản lý tập trung**: 1 campaign chứa nhiều SKU, cùng bắt đầu/kết thúc
- **Lifecycle rõ ràng**: Status machine ngăn chặn thao tác sai (không thể thêm item vào campaign đang ACTIVE)
- **Pre-warming tự động**: Khi schedule campaign, hệ thống tự lên lịch pre-warm job
- **Reconciliation tự động**: Khi campaign kết thúc, tự chạy đối soát

### 9.1.2 Prisma Schema — FlashSaleCampaign + FlashSaleItem

**File**: `backend/prisma/models/flash_sale.prisma`

```prisma
// Flash Sale Campaign — Chiến dịch Flash Sale
// Admin tạo campaign, thêm items, schedule → hệ thống tự pre-warm + activate + end
model FlashSaleCampaign {
  id               String              @id @default(uuid())
  name             String              // "Flash Sale 12.12", "Deal Sốc Thứ 6"
  slug             String              @unique // "flash-sale-12-12" — for URL

  startTime        DateTime            @map("start_time")
  endTime          DateTime            @map("end_time")

  status           FlashSaleCampaignStatus @default(DRAFT)

  // Queue configuration — control checkout flow
  maxUserPerSku    Int                 @default(1) @map("max_user_per_sku")
  // Max quantity a single user can buy per SKU in this campaign
  queueBatchSize   Int                 @default(50) @map("queue_batch_size")
  // How many users to release from queue per batch
  queueIntervalMs  Int                 @default(5000) @map("queue_interval_ms")
  // Interval between queue batch processing (milliseconds)

  createdBy        String              @map("created_by") // Admin userId
  createdAt        DateTime            @default(now()) @map("created_at")
  updatedAt        DateTime            @updatedAt @map("updated_at")

  items            FlashSaleItem[]

  @@map("flash_sale_campaigns")
  @@index([status, startTime]) // Find campaigns by status + time range
  @@index([startTime, endTime]) // Find active campaigns at a given time
}

// Flash Sale Item — Sản phẩm tham gia Flash Sale
// Mỗi item = 1 SKU trong 1 campaign, với giá Flash Sale riêng và stock phân bổ riêng
model FlashSaleItem {
  id              String              @id @default(uuid())
  campaignId      String              @map("campaign_id")
  skuId           String              @map("sku_id")

  flashSalePrice  Decimal             @map("flash_sale_price") @db.Decimal(19, 4)
  // Giá Flash Sale — luôn thấp hơn giá gốc

  allocatedStock  Int                 @map("allocated_stock")
  // Số lượng phân bổ cho Flash Sale — lấy từ Inventory.flashSaleStock

  soldCount       Int                 @default(0) @map("sold_count")
  // Số lượng đã bán — cập nhật sau mỗi đơn thành công (reconciliation)

  createdAt       DateTime            @default(now()) @map("created_at")
  updatedAt       DateTime            @updatedAt @map("updated_at")

  campaign        FlashSaleCampaign   @relation(fields: [campaignId], references: [id])
  sku             ProductSku          @relation(fields: [skuId], references: [id])

  @@unique([campaignId, skuId]) // 1 SKU chỉ xuất hiện 1 lần trong 1 campaign
  @@map("flash_sale_items")
  @@index([campaignId])
  @@index([skuId])
}

enum FlashSaleCampaignStatus {
  DRAFT        // Admin vừa tạo, chưa schedule
  SCHEDULED    // Đã lên lịch, chờ pre-warm
  PRE_WARMING  // Đang nạp data vào Redis (5 phút trước start)
  ACTIVE       // Đang diễn ra — users có thể mua
  ENDED        // Kết thúc — đã reconcile
  CANCELLED    // Admin huỷ
}
```

#### Giải thích thiết kế

1. **`@@unique([campaignId, skuId])`** — Ngăn admin thêm trùng SKU vào cùng campaign. Nếu không có constraint này, có thể tạo 2 FlashSaleItem với cùng SKU → stock allocation bị tính sai.

2. **`allocatedStock` tách biệt `soldCount`** — `allocatedStock` set 1 lần khi thêm item. `soldCount` tăng dần theo thời gian. Luôn check `allocatedStock - soldCount ≥ 0`.

3. **`maxUserPerSku` nằm ở Campaign** — Không nằm ở FlashSaleItem vì thường cùng rule cho cả campaign. Nếu cần per-item limit, thêm field override ở FlashSaleItem.

4. **`queueBatchSize` + `queueIntervalMs`** — Admin có thể tùy chỉnh tốc độ xả queue. Campaign 100 sản phẩm có thể xả nhanh (batch=100, interval=2000ms). Campaign 10.000 sản phẩm cần xả chậm hơn.

5. **`slug`** — URL-friendly identifier cho public-facing page. Ví dụ: `/flash-sale/flash-sale-12-12`.

### 9.1.3 Campaign Status Machine

Tương tự Order State Machine ở Phase 7, Campaign có lifecycle rõ ràng:

```
                    ┌────────────────┐
                    │     DRAFT      │ ← Admin tạo campaign
                    └───────┬────────┘
                            │ schedule()
                            ▼
                    ┌────────────────┐
          ┌────────│   SCHEDULED    │
          │        └───────┬────────┘
          │                │ BullMQ delayed job (5min before start)
          │                ▼
          │        ┌────────────────┐
          │        │  PRE_WARMING   │ ← Đang nạp Redis
          │        └───────┬────────┘
          │                │ Nạp xong + đến startTime
          │                ▼
          │        ┌────────────────┐
          │        │    ACTIVE      │ ← Users có thể mua
          │        └───────┬────────┘
          │                │ Đến endTime hoặc hết stock
          │                ▼
          │        ┌────────────────┐
          │        │    ENDED       │ ← Reconciliation done
          │        └────────────────┘
          │
          │ cancel() (bất cứ lúc nào trước ACTIVE)
          ▼
  ┌────────────────┐
  │   CANCELLED    │
  └────────────────┘
```

**File**: `backend/src/modules/flash-sale/helpers/campaign-status-machine.ts`

```typescript
import { FlashSaleCampaignStatus } from '@prisma/client';

// Valid transitions for flash sale campaign status
const VALID_TRANSITIONS: Record<FlashSaleCampaignStatus, FlashSaleCampaignStatus[]> = {
  DRAFT: [FlashSaleCampaignStatus.SCHEDULED, FlashSaleCampaignStatus.CANCELLED],
  SCHEDULED: [
    FlashSaleCampaignStatus.PRE_WARMING,
    FlashSaleCampaignStatus.CANCELLED,
  ],
  PRE_WARMING: [
    FlashSaleCampaignStatus.ACTIVE,
    FlashSaleCampaignStatus.CANCELLED,
  ],
  ACTIVE: [FlashSaleCampaignStatus.ENDED],
  ENDED: [],
  CANCELLED: [],
};

/**
 * Check if a campaign status transition is valid.
 * Pure function — no side effects, easy to unit test.
 */
export function canTransitionCampaign(
  from: FlashSaleCampaignStatus,
  to: FlashSaleCampaignStatus,
): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Get all valid next statuses from current status.
 * Useful for admin UI — show only valid action buttons.
 */
export function getValidNextStatuses(
  current: FlashSaleCampaignStatus,
): FlashSaleCampaignStatus[] {
  return VALID_TRANSITIONS[current] ?? [];
}
```

#### Tại sao thiết kế như vậy?

1. **Pure function** — Không phụ thuộc DI, dễ unit test. Import function và test trực tiếp.
2. **Static map** — Thêm status mới vào enum mà quên cập nhật map → TypeScript báo lỗi tại compile time (`Record<FlashSaleCampaignStatus, ...>` yêu cầu tất cả enum values có mặt).
3. **ACTIVE chỉ chuyển sang ENDED** — Không cho phép cancel campaign đang active (đã có users trong queue, đã có orders). Muốn dừng sớm thì dùng "force end" chứ không phải cancel.

### 9.1.4 FlashSaleCampaignService — Quản lý chiến dịch

**File**: `backend/src/modules/flash-sale/flash-sale-campaign.service.ts`

```typescript
import { Injectable, Logger, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { FlashSaleCampaignStatus } from '@prisma/client';
import { canTransitionCampaign } from './helpers/campaign-status-machine';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { AddFlashSaleItemsDto } from './dto/add-flash-sale-items.dto';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class FlashSaleCampaignService {
  private readonly logger = new Logger(FlashSaleCampaignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    @InjectQueue('flash-sale') private readonly flashSaleQueue: Queue,
  ) {}

  // ─── CREATE CAMPAIGN ───────────────────────────────────────────
  async createCampaign(adminUserId: string, dto: CreateCampaignDto) {
    // Validate: startTime must be in the future
    if (new Date(dto.startTime) <= new Date()) {
      throw new BadRequestException(
        'Thời gian bắt đầu phải trong tương lai',
      );
    }

    // Validate: endTime must be after startTime
    if (new Date(dto.endTime) <= new Date(dto.startTime)) {
      throw new BadRequestException(
        'Thời gian kết thúc phải sau thời gian bắt đầu',
      );
    }

    // Validate: duration at least 30 minutes, max 24 hours
    const durationMs =
      new Date(dto.endTime).getTime() - new Date(dto.startTime).getTime();
    const MIN_DURATION = 30 * 60 * 1000; // 30 minutes
    const MAX_DURATION = 24 * 60 * 60 * 1000; // 24 hours

    if (durationMs < MIN_DURATION || durationMs > MAX_DURATION) {
      throw new BadRequestException(
        'Thời lượng chiến dịch phải từ 30 phút đến 24 giờ',
      );
    }

    const campaign = await this.prisma.flashSaleCampaign.create({
      data: {
        name: dto.name,
        slug: dto.slug,
        startTime: new Date(dto.startTime),
        endTime: new Date(dto.endTime),
        maxUserPerSku: dto.maxUserPerSku ?? 1,
        queueBatchSize: dto.queueBatchSize ?? 50,
        queueIntervalMs: dto.queueIntervalMs ?? 5000,
        createdBy: adminUserId,
      },
    });

    this.logger.log(
      `Campaign created: ${campaign.id} "${campaign.name}" by admin ${adminUserId}`,
    );

    return campaign;
  }

  // ─── ADD ITEMS TO CAMPAIGN ─────────────────────────────────────
  async addItems(campaignId: string, dto: AddFlashSaleItemsDto) {
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
    });

    if (!campaign) {
      throw new NotFoundException('Không tìm thấy chiến dịch');
    }

    // Only DRAFT campaigns can have items added
    if (campaign.status !== FlashSaleCampaignStatus.DRAFT) {
      throw new BadRequestException(
        'Chỉ có thể thêm sản phẩm vào chiến dịch ở trạng thái DRAFT',
      );
    }

    // Validate all SKUs exist and have sufficient stock
    const skuIds = dto.items.map((item) => item.skuId);
    const inventories = await this.prisma.inventory.findMany({
      where: { skuId: { in: skuIds } },
      include: { sku: true },
    });

    const inventoryMap = new Map(inventories.map((inv) => [inv.skuId, inv]));

    // Validate each item
    for (const item of dto.items) {
      const inventory = inventoryMap.get(item.skuId);
      if (!inventory) {
        throw new BadRequestException(
          `SKU ${item.skuId} không tồn tại hoặc chưa có inventory`,
        );
      }

      // Available flash sale stock = totalStock - reservedStock - flashSaleReserved
      const availableForFlash =
        inventory.totalStock -
        inventory.reservedStock -
        inventory.flashSaleReserved;

      if (item.allocatedStock > availableForFlash) {
        throw new BadRequestException(
          `SKU ${item.skuId}: yêu cầu ${item.allocatedStock} nhưng chỉ còn ${availableForFlash} có thể phân bổ`,
        );
      }

      // Flash sale price must be lower than original price
      if (item.flashSalePrice >= Number(inventory.sku.price)) {
        throw new BadRequestException(
          `SKU ${item.skuId}: giá Flash Sale (${item.flashSalePrice}) phải thấp hơn giá gốc (${inventory.sku.price})`,
        );
      }
    }

    // Atomic transaction: create FlashSaleItems + reserve stock in Inventory
    const result = await this.prisma.$transaction(async (tx) => {
      const createdItems = [];

      for (const item of dto.items) {
        // 1. Create FlashSaleItem
        const flashSaleItem = await tx.flashSaleItem.create({
          data: {
            campaignId,
            skuId: item.skuId,
            flashSalePrice: item.flashSalePrice,
            allocatedStock: item.allocatedStock,
          },
        });
        createdItems.push(flashSaleItem);

        // 2. Reserve stock in Inventory — mark as flash sale reserved
        await tx.inventory.update({
          where: { skuId: item.skuId },
          data: {
            isFlashSale: true,
            flashSaleStock: { increment: item.allocatedStock },
            flashSaleReserved: { increment: item.allocatedStock },
          },
        });
      }

      return createdItems;
    });

    this.logger.log(
      `Added ${result.length} items to campaign ${campaignId}`,
    );

    return result;
  }

  // ─── SCHEDULE CAMPAIGN ─────────────────────────────────────────
  async scheduleCampaign(campaignId: string) {
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
      include: { items: true },
    });

    if (!campaign) {
      throw new NotFoundException('Không tìm thấy chiến dịch');
    }

    // Must have at least 1 item
    if (campaign.items.length === 0) {
      throw new BadRequestException(
        'Chiến dịch phải có ít nhất 1 sản phẩm để schedule',
      );
    }

    // Validate transition
    if (!canTransitionCampaign(campaign.status, FlashSaleCampaignStatus.SCHEDULED)) {
      throw new BadRequestException(
        `Không thể chuyển từ ${campaign.status} sang SCHEDULED`,
      );
    }

    // Calculate pre-warm delay: 5 minutes before startTime
    const PRE_WARM_OFFSET_MS = 5 * 60 * 1000; // 5 minutes
    const preWarmAt = new Date(campaign.startTime.getTime() - PRE_WARM_OFFSET_MS);
    const delayMs = preWarmAt.getTime() - Date.now();

    if (delayMs <= 0) {
      throw new BadRequestException(
        'Thời gian bắt đầu quá gần — cần ít nhất 5 phút trước khi chiến dịch bắt đầu',
      );
    }

    // 1. Update status to SCHEDULED
    await this.prisma.flashSaleCampaign.update({
      where: { id: campaignId },
      data: { status: FlashSaleCampaignStatus.SCHEDULED },
    });

    // 2. Schedule BullMQ delayed job: pre-warm
    await this.flashSaleQueue.add(
      'pre-warm',
      { campaignId },
      {
        delay: delayMs,
        jobId: `pre-warm:${campaignId}`, // Prevent duplicate jobs
        removeOnComplete: true,
        removeOnFail: false, // Keep failed jobs for debugging
      },
    );

    // 3. Schedule BullMQ delayed job: campaign activation (at startTime)
    const activateDelayMs = campaign.startTime.getTime() - Date.now();
    await this.flashSaleQueue.add(
      'activate-campaign',
      { campaignId },
      {
        delay: activateDelayMs,
        jobId: `activate:${campaignId}`,
        removeOnComplete: true,
        removeOnFail: false,
      },
    );

    // 4. Schedule BullMQ delayed job: campaign end (at endTime)
    const endDelayMs = campaign.endTime.getTime() - Date.now();
    await this.flashSaleQueue.add(
      'end-campaign',
      { campaignId },
      {
        delay: endDelayMs,
        jobId: `end:${campaignId}`,
        removeOnComplete: true,
        removeOnFail: false,
      },
    );

    this.logger.log(
      `Campaign ${campaignId} scheduled. Pre-warm at ${preWarmAt.toISOString()}, ` +
      `activate at ${campaign.startTime.toISOString()}, ` +
      `end at ${campaign.endTime.toISOString()}`,
    );

    return {
      campaignId,
      status: FlashSaleCampaignStatus.SCHEDULED,
      preWarmAt,
      startTime: campaign.startTime,
      endTime: campaign.endTime,
    };
  }

  // ─── GET ACTIVE CAMPAIGNS (PUBLIC) ─────────────────────────────
  async getActiveCampaigns() {
    const now = new Date();

    return this.prisma.flashSaleCampaign.findMany({
      where: {
        OR: [
          // Currently active
          { status: FlashSaleCampaignStatus.ACTIVE },
          // Upcoming (scheduled, starts within 24 hours)
          {
            status: FlashSaleCampaignStatus.SCHEDULED,
            startTime: { lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) },
          },
        ],
      },
      include: {
        items: {
          include: {
            sku: {
              include: {
                product: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { startTime: 'asc' },
    });
  }

  // ─── GET CAMPAIGN DETAIL (PUBLIC) ──────────────────────────────
  async getCampaignDetail(campaignId: string) {
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
      include: {
        items: {
          include: {
            sku: {
              include: {
                product: { select: { id: true, name: true, description: true } },
                inventory: { select: { totalStock: true, flashSaleStock: true } },
              },
            },
          },
        },
      },
    });

    if (!campaign) {
      throw new NotFoundException('Không tìm thấy chiến dịch');
    }

    // If campaign is ACTIVE, get real-time stock from Redis
    if (campaign.status === FlashSaleCampaignStatus.ACTIVE) {
      const redis = this.redisService.getClient();
      const pipeline = redis.pipeline();

      for (const item of campaign.items) {
        pipeline.get(`flash:stock:${campaignId}:${item.skuId}`);
      }

      const results = await pipeline.exec();

      // Enrich items with real-time remaining stock from Redis
      const enrichedItems = campaign.items.map((item, index) => {
        const redisStock = results?.[index]?.[1];
        return {
          ...item,
          remainingStock:
            redisStock !== null ? Number(redisStock) : item.allocatedStock - item.soldCount,
        };
      });

      return { ...campaign, items: enrichedItems };
    }

    return campaign;
  }

  // ─── CANCEL CAMPAIGN ───────────────────────────────────────────
  async cancelCampaign(campaignId: string) {
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
      include: { items: true },
    });

    if (!campaign) {
      throw new NotFoundException('Không tìm thấy chiến dịch');
    }

    if (!canTransitionCampaign(campaign.status, FlashSaleCampaignStatus.CANCELLED)) {
      throw new BadRequestException(
        `Không thể huỷ chiến dịch ở trạng thái ${campaign.status}`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      // 1. Update campaign status
      await tx.flashSaleCampaign.update({
        where: { id: campaignId },
        data: { status: FlashSaleCampaignStatus.CANCELLED },
      });

      // 2. Release reserved stock back to inventory
      for (const item of campaign.items) {
        await tx.inventory.update({
          where: { skuId: item.skuId },
          data: {
            flashSaleStock: { decrement: item.allocatedStock },
            flashSaleReserved: { decrement: item.allocatedStock },
            // Only reset isFlashSale if no other campaigns use this SKU
          },
        });
      }
    });

    // 3. Remove scheduled BullMQ jobs
    await this.flashSaleQueue.remove(`pre-warm:${campaignId}`);
    await this.flashSaleQueue.remove(`activate:${campaignId}`);
    await this.flashSaleQueue.remove(`end:${campaignId}`);

    // 4. Clean up Redis keys if pre-warming already happened
    const redis = this.redisService.getClient();
    const keysToDelete: string[] = [
      `flash:campaign:${campaignId}`,
      `flash:queue:${campaignId}`,
    ];
    for (const item of campaign.items) {
      keysToDelete.push(`flash:stock:${campaignId}:${item.skuId}`);
    }
    if (keysToDelete.length > 0) {
      await redis.del(...keysToDelete);
    }

    this.logger.log(`Campaign ${campaignId} cancelled. Stock released.`);
  }
}
```

#### Phân tích thiết kế chi tiết

**Tại sao `addItems` dùng `$transaction`?**

Khi thêm item vào campaign, cần 2 thao tác atomic:
1. Tạo FlashSaleItem record
2. Cập nhật Inventory.flashSaleReserved

Nếu không dùng transaction: tạo FlashSaleItem thành công nhưng update Inventory fail → stock không bị
reserve → campaign chạy sẽ bán quá số lượng tồn kho thật.

**Tại sao `scheduleCampaign` tạo 3 BullMQ jobs?**

| Job | Timing | Nhiệm vụ |
|-----|--------|----------|
| `pre-warm` | 5 phút trước startTime | Nạp data vào Redis |
| `activate-campaign` | Đúng startTime | Chuyển status ACTIVE |
| `end-campaign` | Đúng endTime | Chuyển status ENDED, trigger reconciliation |

Lý do dùng `jobId`: BullMQ deduplicate theo jobId. Nếu admin vô tình schedule 2 lần, chỉ có
1 job chạy. Rất quan trọng trong production.

**Tại sao `getCampaignDetail` lấy stock từ Redis khi ACTIVE?**

Khi campaign đang chạy, stock thay đổi liên tục (hàng trăm purchases/giây). Nếu đọc từ DB:
- DB bị query liên tục → performance kém
- Data cũ (DB chỉ update sau reconciliation)

Redis stock là source of truth trong lúc campaign ACTIVE. Chỉ sau reconciliation thì DB mới
chính xác.

### 9.1.5 FlashSaleCampaignController — API Endpoints

**File**: `backend/src/modules/flash-sale/flash-sale-campaign.controller.ts`

```typescript
import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  Request,
  ParseUUIDPipe,
} from '@nestjs/common';
import { FlashSaleCampaignService } from './flash-sale-campaign.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { AddFlashSaleItemsDto } from './dto/add-flash-sale-items.dto';
import { RolesGuard } from '@common/guards/roles.guard';
import { Roles } from '@common/decorators/roles.decorator';
import { Public } from '@common/decorators/public.decorator';

@Controller('flash-sale/campaigns')
export class FlashSaleCampaignController {
  constructor(
    private readonly campaignService: FlashSaleCampaignService,
  ) {}

  // ADMIN: Create campaign
  @Post()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async createCampaign(
    @Request() req: { user: { id: string } },
    @Body() dto: CreateCampaignDto,
  ) {
    return this.campaignService.createCampaign(req.user.id, dto);
  }

  // ADMIN: Add items to campaign
  @Post(':id/items')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async addItems(
    @Param('id', ParseUUIDPipe) campaignId: string,
    @Body() dto: AddFlashSaleItemsDto,
  ) {
    return this.campaignService.addItems(campaignId, dto);
  }

  // ADMIN: Schedule campaign
  @Post(':id/schedule')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async scheduleCampaign(
    @Param('id', ParseUUIDPipe) campaignId: string,
  ) {
    return this.campaignService.scheduleCampaign(campaignId);
  }

  // ADMIN: Cancel campaign
  @Post(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async cancelCampaign(
    @Param('id', ParseUUIDPipe) campaignId: string,
  ) {
    return this.campaignService.cancelCampaign(campaignId);
  }

  // PUBLIC: Get active + upcoming campaigns
  @Get()
  @Public()
  async getActiveCampaigns() {
    return this.campaignService.getActiveCampaigns();
  }

  // PUBLIC: Get campaign detail with real-time stock
  @Get(':id')
  @Public()
  async getCampaignDetail(
    @Param('id', ParseUUIDPipe) campaignId: string,
  ) {
    return this.campaignService.getCampaignDetail(campaignId);
  }
}
```

#### Tại sao dùng `@Public()` cho GET endpoints?

Flash Sale page là trang marketing — bất kỳ ai cũng xem được (kể cả chưa đăng nhập). Điều
này giúp tăng reach và SEO. Chỉ khi "Join Queue" hoặc "Mua ngay" mới cần auth.

Lưu ý: `@Public()` decorator tương thích với `JwtAuthGuard` global đã setup ở `AppModule` —
nó skip JWT verification cho route này.

---

## 9.2 Pre-warming — Nạp dữ liệu Redis trước chiến dịch

### 9.2.1 Tại sao cần Pre-warming?

Đây là câu hỏi phỏng vấn **rất phổ biến**. Hãy tưởng tượng kịch bản không có pre-warming:

```
12:00:00 — Campaign bắt đầu
12:00:00 — 10.000 users đồng loạt truy cập
12:00:00 — Mỗi request cần đọc DB để lấy stock, campaign info
12:00:00 — 10.000 DB queries cùng lúc
12:00:01 — PostgreSQL connection pool exhausted (max 100 connections)
12:00:01 — DB timeout, 9.900 users nhận lỗi 500
12:00:05 — DB crash do memory pressure
```

Với pre-warming:

```
11:55:00 — BullMQ job chạy pre-warm
11:55:01 — Đọc 1 lần từ DB, SET vào Redis
11:55:01 — Redis sẵn sàng
12:00:00 — Campaign bắt đầu
12:00:00 — 10.000 users đồng loạt truy cập
12:00:00 — Tất cả đọc từ Redis (O(1) per read, 100k+ ops/s)
12:00:00 — DB hoàn toàn không bị chạm
```

**Kết luận**: Pre-warming chuyển "cold start" thành "warm start". DB chỉ bị đọc 1 lần (bởi pre-warm job), sau đó Redis phục vụ toàn bộ traffic.

### 9.2.2 Redis Key Schema cho Flash Sale

Trước khi viết code, cần định nghĩa rõ Redis key schema. Đây là **quy ước naming** cho toàn bộ module:

```
# Stock per SKU per campaign — giá trị khởi tạo = allocatedStock
flash:stock:{campaignId}:{skuId}          → INTEGER (remaining stock)

# Campaign metadata — JSON chứa startTime, endTime, maxUserPerSku, status
flash:campaign:{campaignId}               → JSON string

# Virtual queue — Sorted Set, score = timestamp join
flash:queue:{campaignId}                  → ZSET (userId → timestamp)

# Checkout token — tồn tại = user được phép checkout, TTL 5 phút
flash:checkout:{campaignId}:{userId}      → "1" (with TTL 300s)

# User purchase limit per SKU per campaign
flash:user_limit:{campaignId}:{userId}:{skuId} → INTEGER (quantity purchased)
```

#### Tại sao key schema quan trọng?

1. **Prefix `flash:`** — Dễ quản lý, dễ cleanup. Dùng `SCAN flash:*` để liệt kê tất cả flash sale keys.
2. **Bao gồm `campaignId`** — Cho phép nhiều campaign chạy đồng thời (ví dụ: Flash Sale 11h và Flash Sale 14h cùng ngày).
3. **Bao gồm `skuId`** — Mỗi SKU có stock riêng. Campaign có thể có 50 SKU khác nhau.
4. **TTL cho checkout token** — Tự cleanup sau 5 phút. Nếu user không mua trong 5 phút, token hết hạn, vị trí được giải phóng.

### 9.2.3 FlashSalePreWarmService

**File**: `backend/src/modules/flash-sale/flash-sale-prewarm.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { FlashSaleCampaignStatus } from '@prisma/client';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';

@Processor('flash-sale')
@Injectable()
export class FlashSalePreWarmService extends WorkerHost {
  private readonly logger = new Logger(FlashSalePreWarmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {
    super();
  }

  /**
   * BullMQ worker — processes all flash-sale queue jobs.
   * Dispatches to specific handlers based on job name.
   */
  async process(job: Job): Promise<void> {
    switch (job.name) {
      case 'pre-warm':
        return this.handlePreWarm(job);
      case 'activate-campaign':
        return this.handleActivate(job);
      case 'end-campaign':
        return this.handleEnd(job);
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
    }
  }

  // ─── PRE-WARM HANDLER ─────────────────────────────────────────
  private async handlePreWarm(job: Job<{ campaignId: string }>) {
    const { campaignId } = job.data;
    this.logger.log(`Pre-warming campaign ${campaignId}...`);

    // 1. Load campaign + items from DB (single query)
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
      include: { items: true },
    });

    if (!campaign) {
      this.logger.error(`Campaign ${campaignId} not found during pre-warm`);
      return;
    }

    // Safety check: only pre-warm SCHEDULED campaigns
    if (campaign.status !== FlashSaleCampaignStatus.SCHEDULED) {
      this.logger.warn(
        `Campaign ${campaignId} status is ${campaign.status}, expected SCHEDULED. Skipping pre-warm.`,
      );
      return;
    }

    const redis = this.redisService.getClient();
    const pipeline = redis.pipeline();

    // 2. SET stock for each item
    for (const item of campaign.items) {
      const stockKey = `flash:stock:${campaignId}:${item.skuId}`;
      pipeline.set(stockKey, item.allocatedStock);

      // TTL = campaign duration + 1 hour buffer for reconciliation
      const ttlSeconds = Math.ceil(
        (campaign.endTime.getTime() - Date.now()) / 1000 + 3600,
      );
      pipeline.expire(stockKey, ttlSeconds);
    }

    // 3. SET campaign metadata
    const campaignMeta = JSON.stringify({
      id: campaign.id,
      name: campaign.name,
      startTime: campaign.startTime.toISOString(),
      endTime: campaign.endTime.toISOString(),
      maxUserPerSku: campaign.maxUserPerSku,
      queueBatchSize: campaign.queueBatchSize,
      queueIntervalMs: campaign.queueIntervalMs,
      status: FlashSaleCampaignStatus.PRE_WARMING,
      items: campaign.items.map((item) => ({
        skuId: item.skuId,
        flashSalePrice: item.flashSalePrice.toString(),
        allocatedStock: item.allocatedStock,
      })),
    });

    const campaignKey = `flash:campaign:${campaignId}`;
    const metaTtl = Math.ceil(
      (campaign.endTime.getTime() - Date.now()) / 1000 + 3600,
    );
    pipeline.set(campaignKey, campaignMeta);
    pipeline.expire(campaignKey, metaTtl);

    // Execute all Redis commands in a single round-trip
    await pipeline.exec();

    // 4. Update campaign status: SCHEDULED → PRE_WARMING
    await this.prisma.flashSaleCampaign.update({
      where: { id: campaignId },
      data: { status: FlashSaleCampaignStatus.PRE_WARMING },
    });

    this.logger.log(
      `Pre-warm complete for campaign ${campaignId}. ` +
      `${campaign.items.length} items loaded into Redis. ` +
      `Campaign will activate at ${campaign.startTime.toISOString()}`,
    );
  }

  // ─── ACTIVATE CAMPAIGN HANDLER ─────────────────────────────────
  private async handleActivate(job: Job<{ campaignId: string }>) {
    const { campaignId } = job.data;
    this.logger.log(`Activating campaign ${campaignId}...`);

    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
    });

    if (!campaign) {
      this.logger.error(`Campaign ${campaignId} not found during activation`);
      return;
    }

    // Safety check: only activate PRE_WARMING campaigns
    if (campaign.status !== FlashSaleCampaignStatus.PRE_WARMING) {
      this.logger.warn(
        `Campaign ${campaignId} status is ${campaign.status}, expected PRE_WARMING. Skipping activation.`,
      );
      return;
    }

    // 1. Update DB status
    await this.prisma.flashSaleCampaign.update({
      where: { id: campaignId },
      data: { status: FlashSaleCampaignStatus.ACTIVE },
    });

    // 2. Update Redis campaign metadata
    const redis = this.redisService.getClient();
    const campaignKey = `flash:campaign:${campaignId}`;
    const metaStr = await redis.get(campaignKey);
    if (metaStr) {
      const meta = JSON.parse(metaStr);
      meta.status = FlashSaleCampaignStatus.ACTIVE;
      await redis.set(campaignKey, JSON.stringify(meta));
    }

    // 3. Start queue processing repeatable job
    // Import the queue reference from constructor
    // This is handled by FlashSaleQueueService — see section 9.3

    this.logger.log(`Campaign ${campaignId} is now ACTIVE!`);
  }

  // ─── END CAMPAIGN HANDLER ──────────────────────────────────────
  private async handleEnd(job: Job<{ campaignId: string }>) {
    const { campaignId } = job.data;
    this.logger.log(`Ending campaign ${campaignId}...`);

    // Delegate to reconciliation service — see section 9.6
    // The reconciliation service handles:
    // - Redis ↔ DB stock comparison
    // - Status update to ENDED
    // - Redis key cleanup

    // For now, just update status (full reconciliation in 9.6)
    await this.prisma.flashSaleCampaign.update({
      where: { id: campaignId },
      data: { status: FlashSaleCampaignStatus.ENDED },
    });

    this.logger.log(`Campaign ${campaignId} ended. Reconciliation pending.`);
  }
}
```

#### Phân tích kỹ thuật

**Tại sao dùng `pipeline` thay vì từng lệnh riêng lẻ?**

Pipeline gửi tất cả Redis commands trong **1 round-trip network**. Với 50 items:
- Không pipeline: 50 round-trips × 0.5ms = 25ms
- Có pipeline: 1 round-trip = 0.5ms

Performance gấp 50 lần. Trong pre-warming, không cần atomic (Lua) vì chỉ có 1 job chạy —
pipeline đủ nhanh và đơn giản.

**Tại sao set TTL cho Redis keys?**

Redis memory là finite resource. Nếu không set TTL:
- Campaign 12.12 kết thúc nhưng keys vẫn tồn tại
- Sau 100 campaigns: hàng nghìn keys "rác" chiếm memory
- TTL = campaign duration + 1h buffer → tự cleanup

**Tại sao safety check `status === SCHEDULED` trước khi pre-warm?**

BullMQ jobs có thể retry khi fail. Nếu pre-warm chạy lần 2 (retry) mà campaign đã ACTIVE:
- Sẽ ghi đè stock → reset stock về allocatedStock ban đầu → số lượng đã bán bị "hoàn lại"
- Hậu quả: oversell

Safety check ngăn chặn scenario này.

---

## 9.3 Virtual Queue — Hàng chờ ảo

### 9.3.1 Tại sao cần Virtual Queue?

Đây là câu hỏi phỏng vấn **TIÊU BIỂU** khi hỏi về Flash Sale. Không có queue:

```
12:00:00 — 10.000 users nhấn "Mua ngay" đồng thời
12:00:00 — 10.000 HTTP requests → API server
12:00:00 — 10.000 Redis Lua script executions (OK — Redis xử lý được)
12:00:00 — 10.000 PostgreSQL transactions (INSERT Order) ← BOTTLENECK
12:00:01 — PostgreSQL connection pool: 100 connections, 9.900 đang chờ
12:00:05 — Timeout cascade, orders fail, users angry
```

Vấn đề **không phải Redis** — Redis xử lý 100k ops/s dễ dàng. Vấn đề là **PostgreSQL** không
thể xử lý 10.000 concurrent INSERT đồng thời. Connection pool thường chỉ 100-200.

Virtual Queue giải quyết bằng cách **controlled release**:

```
12:00:00 — 10.000 users nhấn "Mua ngay"
12:00:00 — 10.000 ZADD vào Redis queue (O(logN) per operation, ~instant)
12:00:00 — User thấy: "Bạn đang ở vị trí #3847"
12:00:05 — BullMQ job: ZPOPMIN 50 users, cấp checkout token
12:00:05 — 50 users nhận Socket.IO push: "Đến lượt bạn! 5 phút để thanh toán"
12:00:10 — 50 users tiếp theo...
12:00:10 — PostgreSQL xử lý 50 orders/batch — thoải mái
```

**Trade-off**: User phải chờ thêm vài giây. Nhưng đổi lại hệ thống ổn định, không crash,
không mất order.

### 9.3.2 Redis Sorted Set cho Queue

Tại sao dùng Sorted Set (ZSET) thay vì List (LPUSH/RPOP)?

| Feature | LIST | SORTED SET (ZSET) |
|---------|------|-------------------|
| FIFO ordering | Tự nhiên | Dùng timestamp as score |
| Get position | O(N) — phải scan | O(logN) — ZRANK |
| Deduplicate | Không hỗ trợ | ZADD NX — reject duplicate member |
| Remove specific user | O(N) — LREM | O(logN) — ZREM |
| Pop batch | Phải loop RPOP | ZPOPMIN count — 1 command |

ZSET thắng ở **mọi tiêu chí** quan trọng cho virtual queue:
- `ZADD NX` — 1 user chỉ có 1 vị trí (NX = set if Not eXist)
- `ZRANK` — O(logN) check vị trí hiện tại
- `ZPOPMIN count` — pop batch users ra khỏi queue

### 9.3.3 FlashSaleQueueService

**File**: `backend/src/modules/flash-sale/flash-sale-queue.service.ts`

```typescript
import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import { PrismaService } from '@core/database/prisma.service';
import { FlashSaleCampaignStatus } from '@prisma/client';
import { FlashSaleGateway } from './flash-sale.gateway';

// Constants for queue configuration
const CHECKOUT_TOKEN_TTL_SECONDS = 300; // 5 minutes to complete checkout

@Injectable()
export class FlashSaleQueueService {
  private readonly logger = new Logger(FlashSaleQueueService.name);

  constructor(
    private readonly redisService: RedisService,
    private readonly prisma: PrismaService,
    private readonly flashSaleGateway: FlashSaleGateway,
  ) {}

  // ─── JOIN QUEUE ────────────────────────────────────────────────
  /**
   * User joins the virtual queue for a flash sale campaign.
   * Uses ZADD NX to ensure 1 position per user.
   * Returns current position and estimated wait time.
   */
  async joinQueue(
    campaignId: string,
    userId: string,
  ): Promise<{ position: number; estimatedWaitSeconds: number }> {
    // 1. Verify campaign is ACTIVE (read from Redis for speed)
    const redis = this.redisService.getClient();
    const campaignMeta = await redis.get(`flash:campaign:${campaignId}`);

    if (!campaignMeta) {
      throw new BadRequestException('Chiến dịch không tồn tại hoặc chưa bắt đầu');
    }

    const meta = JSON.parse(campaignMeta);
    if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
      throw new BadRequestException(
        `Chiến dịch đang ở trạng thái ${meta.status}, không thể tham gia`,
      );
    }

    // 2. Check if campaign has ended (time-based)
    if (new Date() >= new Date(meta.endTime)) {
      throw new BadRequestException('Chiến dịch đã kết thúc');
    }

    // 3. ZADD NX — add user to queue only if not already present
    const queueKey = `flash:queue:${campaignId}`;
    const timestamp = Date.now();
    const added = await redis.zadd(queueKey, 'NX', timestamp, userId);

    // added = 1 → new member, added = 0 → already in queue
    if (added === 0) {
      // User already in queue — just return current position
      const existingRank = await redis.zrank(queueKey, userId);
      if (existingRank === null) {
        // Edge case: user was just popped between ZADD and ZRANK
        throw new BadRequestException(
          'Bạn đã được gọi vào checkout. Vui lòng kiểm tra thông báo.',
        );
      }
      const position = existingRank + 1; // 0-indexed → 1-indexed
      const estimatedWaitSeconds = this.estimateWaitTime(
        position,
        meta.queueBatchSize,
        meta.queueIntervalMs,
      );
      return { position, estimatedWaitSeconds };
    }

    // 4. Get position (0-indexed, convert to 1-indexed)
    const rank = await redis.zrank(queueKey, userId);
    const position = (rank ?? 0) + 1;

    const estimatedWaitSeconds = this.estimateWaitTime(
      position,
      meta.queueBatchSize,
      meta.queueIntervalMs,
    );

    this.logger.debug(
      `User ${userId} joined queue for campaign ${campaignId} at position ${position}`,
    );

    return { position, estimatedWaitSeconds };
  }

  // ─── GET QUEUE POSITION ────────────────────────────────────────
  /**
   * Check current position in queue.
   * Returns null if user is not in queue (already popped or never joined).
   */
  async getQueuePosition(
    campaignId: string,
    userId: string,
  ): Promise<{ position: number; estimatedWaitSeconds: number } | null> {
    const redis = this.redisService.getClient();
    const queueKey = `flash:queue:${campaignId}`;

    const rank = await redis.zrank(queueKey, userId);
    if (rank === null) {
      // Not in queue — check if user has checkout token
      const hasToken = await redis.exists(
        `flash:checkout:${campaignId}:${userId}`,
      );
      if (hasToken) {
        return null; // User is already in checkout phase
      }
      return null; // User never joined or already processed
    }

    // Read campaign metadata for batch config
    const campaignMeta = await redis.get(`flash:campaign:${campaignId}`);
    const meta = campaignMeta ? JSON.parse(campaignMeta) : null;

    const position = rank + 1;
    const estimatedWaitSeconds = meta
      ? this.estimateWaitTime(
          position,
          meta.queueBatchSize,
          meta.queueIntervalMs,
        )
      : position * 5; // Fallback estimate

    return { position, estimatedWaitSeconds };
  }

  // ─── PROCESS QUEUE BATCH ───────────────────────────────────────
  /**
   * Called by BullMQ repeatable job.
   * Pops a batch of users from the queue and grants checkout tokens.
   * Sends Socket.IO notification to each user.
   */
  async processQueueBatch(campaignId: string): Promise<number> {
    const redis = this.redisService.getClient();

    // 1. Read campaign metadata for batch size
    const campaignMeta = await redis.get(`flash:campaign:${campaignId}`);
    if (!campaignMeta) {
      this.logger.warn(
        `No campaign metadata found for ${campaignId} during queue processing`,
      );
      return 0;
    }

    const meta = JSON.parse(campaignMeta);

    // 2. Check if campaign is still ACTIVE
    if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
      this.logger.debug(
        `Campaign ${campaignId} is ${meta.status}, stopping queue processing`,
      );
      return 0;
    }

    // 3. ZPOPMIN — pop lowest-score (earliest) members
    const batchSize = meta.queueBatchSize || 50;
    const popped = await redis.zpopmin(queueKey(campaignId), batchSize);

    // ZPOPMIN returns [member1, score1, member2, score2, ...]
    if (!popped || popped.length === 0) {
      this.logger.debug(`Queue empty for campaign ${campaignId}`);
      return 0;
    }

    // 4. Grant checkout tokens + notify via Socket.IO
    const pipeline = redis.pipeline();
    const userIds: string[] = [];

    for (let i = 0; i < popped.length; i += 2) {
      const userId = popped[i]; // member
      // popped[i + 1] is score (timestamp), not needed here

      if (!userId) continue;

      userIds.push(userId);

      // SET checkout token with TTL
      const tokenKey = `flash:checkout:${campaignId}:${userId}`;
      pipeline.set(tokenKey, '1', 'EX', CHECKOUT_TOKEN_TTL_SECONDS);
    }

    await pipeline.exec();

    // 5. Notify users via Socket.IO
    for (const userId of userIds) {
      this.flashSaleGateway.notifyCheckoutReady(campaignId, userId, {
        message: 'Đến lượt bạn! Bạn có 5 phút để hoàn tất thanh toán.',
        expiresInSeconds: CHECKOUT_TOKEN_TTL_SECONDS,
        campaignId,
      });
    }

    this.logger.log(
      `Processed ${userIds.length} users from queue for campaign ${campaignId}`,
    );

    // 6. Emit stock update to all connected clients
    await this.emitStockUpdate(campaignId, meta.items);

    return userIds.length;
  }

  // ─── EMIT STOCK UPDATE ─────────────────────────────────────────
  /**
   * Broadcast current stock levels to all clients watching this campaign.
   * Called after each queue batch processing.
   */
  private async emitStockUpdate(
    campaignId: string,
    items: Array<{ skuId: string }>,
  ) {
    const redis = this.redisService.getClient();
    const pipeline = redis.pipeline();

    for (const item of items) {
      pipeline.get(`flash:stock:${campaignId}:${item.skuId}`);
    }

    const results = await pipeline.exec();
    const stockData: Record<string, number> = {};

    items.forEach((item, index) => {
      const stock = results?.[index]?.[1];
      stockData[item.skuId] = stock !== null ? Number(stock) : 0;
    });

    this.flashSaleGateway.broadcastStockUpdate(campaignId, stockData);
  }

  // ─── HELPER: Estimate wait time ───────────────────────────────
  private estimateWaitTime(
    position: number,
    batchSize: number,
    intervalMs: number,
  ): number {
    // How many batches until this user's turn?
    const batchesAhead = Math.ceil(position / batchSize);
    const waitMs = batchesAhead * intervalMs;
    return Math.ceil(waitMs / 1000); // Convert to seconds
  }
}

// Helper function for queue key
function queueKey(campaignId: string): string {
  return `flash:queue:${campaignId}`;
}
```

### 9.3.4 Queue Processing Worker — BullMQ Repeatable Job

Khi campaign được activate, cần khởi động một repeatable job xử lý queue liên tục.

Logic này được tích hợp vào `FlashSalePreWarmService.handleActivate()`:

```typescript
// Inside handleActivate() — add after status update:

// Start queue processing repeatable job
// This job runs every `queueIntervalMs` milliseconds
await this.flashSaleQueue.add(
  'process-queue-batch',
  { campaignId },
  {
    repeat: {
      every: campaign.queueIntervalMs, // e.g., 5000ms
    },
    jobId: `queue-process:${campaignId}`,
    removeOnComplete: true,
    removeOnFail: 10, // Keep last 10 failed jobs for debugging
  },
);
```

Và trong `FlashSalePreWarmService.process()`, thêm case xử lý:

```typescript
case 'process-queue-batch':
  return this.handleProcessQueueBatch(job);

// ...

private async handleProcessQueueBatch(job: Job<{ campaignId: string }>) {
  const { campaignId } = job.data;
  // Delegate to FlashSaleQueueService
  // Inject FlashSaleQueueService in constructor
  await this.queueService.processQueueBatch(campaignId);
}
```

### 9.3.5 Queue Cleanup khi Campaign kết thúc

Khi campaign kết thúc (ENDED hoặc CANCELLED), cần:

1. **Dừng repeatable job**: `await this.flashSaleQueue.removeRepeatableByKey(...)`
2. **Xoá queue**: `DEL flash:queue:{campaignId}`
3. **Xoá checkout tokens**: `SCAN flash:checkout:{campaignId}:*` rồi `DEL`

Điều này được xử lý trong Reconciliation Service (section 9.6).

#### Phân tích: Tại sao ZPOPMIN thay vì ZRANGEBYSCORE + ZREM?

Cách sai:
```
ZRANGEBYSCORE flash:queue:c1 -inf +inf LIMIT 0 50  → lấy 50 users
ZREM flash:queue:c1 user1 user2 ...                 → xoá 50 users
```

Vấn đề: Giữa 2 lệnh, có thể có user mới join → bị xoá nhầm (race condition).

Cách đúng:
```
ZPOPMIN flash:queue:c1 50  → atomic pop 50 lowest-score members
```

`ZPOPMIN` là **atomic** — vừa đọc vừa xoá trong 1 operation. Không có race condition.

---

## 9.4 Flash Sale Checkout — Redis Lua Script

### 9.4.1 Đây là phần QUAN TRỌNG NHẤT

Toàn bộ hệ thống Flash Sale dẫn đến đây: khoảnh khắc user nhấn "Mua ngay" và hệ thống
quyết định trong **dưới 1 millisecond** liệu user có được mua hay không.

### 9.4.2 Vấn đề cốt lõi: Race Condition

Giả sử còn **1 sản phẩm cuối cùng**, 2 users cùng mua:

**Cách sai — 2 lệnh riêng biệt:**
```
Thời điểm  User A                    User B
T1         GET stock → 1 (còn hàng)
T2                                    GET stock → 1 (còn hàng)
T3         DECRBY stock 1 → 0 ✓
T4                                    DECRBY stock 1 → -1 ✗ OVERSELL!
```

User A thấy stock = 1, User B cũng thấy stock = 1. Cả 2 đều quyết định mua → stock = -1 → **oversell**.

**Tại sao không dùng database lock?**

```sql
BEGIN;
SELECT stock FROM inventories WHERE sku_id = 'xxx' FOR UPDATE;
-- Check stock > 0
UPDATE inventories SET stock = stock - 1 WHERE sku_id = 'xxx';
COMMIT;
```

Vấn đề:
1. **SELECT FOR UPDATE** tạo row-level lock → các transaction khác phải chờ
2. Với 10.000 concurrent requests → 9.999 transactions blocked, chờ tuần tự
3. PostgreSQL: ~500 transactions/second với row lock → 10.000 requests mất **20 giây**
4. Connection pool exhausted → timeout cascade → system crash

**Tại sao không dùng Redlock?**

Redlock (distributed lock trên Redis):
```
LOCK "stock:sku123" for 5 seconds
GET stock → check > 0
DECRBY stock 1
UNLOCK
```

Vấn đề:
1. **Overhead**: Mỗi operation cần 3 Redis calls (LOCK + operation + UNLOCK)
2. **Lock contention**: 10.000 users tranh nhau 1 lock → sequential processing
3. **Throughput**: ~10.000 ops/s (lock + unlock overhead)
4. **Lock timeout**: Nếu process crash giữa LOCK và UNLOCK → lock stuck 5 giây

**Giải pháp đúng: Redis Lua Script (DECRBY atomic)**

```
EVAL lua_script → 1 Redis operation, <1ms, 100.000+ ops/s
```

Redis chạy single-threaded. Lua script chạy **hoàn toàn atomic** — không có operation nào
xen giữa. Không cần lock. Không cần distributed coordination.

| Phương pháp | Throughput | Latency | Lock contention |
|-------------|-----------|---------|-----------------|
| PostgreSQL FOR UPDATE | ~500 ops/s | 20-50ms | Row-level lock |
| Redlock | ~10.000 ops/s | 3-5ms | Distributed lock |
| **Redis Lua DECRBY** | **~100.000+ ops/s** | **<1ms** | **Không cần lock** |

### 9.4.3 Lua Script chi tiết

**File**: `backend/src/modules/flash-sale/lua/flash_purchase.lua`

```lua
-- Flash Sale Purchase Script
-- Atomic: check user limit + decrement stock in a single Redis operation
-- No race conditions, no locks needed — Redis single-threaded guarantee
--
-- KEYS[1] = flash:stock:{campaignId}:{skuId}         (remaining stock)
-- KEYS[2] = flash:user_limit:{campaignId}:{userId}:{skuId} (user purchase count)
--
-- ARGV[1] = quantity (number of items to purchase)
-- ARGV[2] = maxUserPerSku (max quantity per user for this campaign)
--
-- Returns:
--   1  = SUCCESS (stock decremented, user limit incremented)
--  -1  = OUT_OF_STOCK (stock insufficient, no changes made)
--  -2  = USER_LIMIT_EXCEEDED (user already bought max allowed)

-- Step 1: Check user purchase limit
-- GET returns nil for non-existent keys, coerce to 0
local currentUserPurchases = tonumber(redis.call('GET', KEYS[2]) or '0')
local requestedQty = tonumber(ARGV[1])
local maxPerUser = tonumber(ARGV[2])

if currentUserPurchases + requestedQty > maxPerUser then
  return -2
end

-- Step 2: Attempt atomic stock decrement
-- DECRBY returns the value AFTER decrement
local remainingAfterDecrement = redis.call('DECRBY', KEYS[1], requestedQty)

if remainingAfterDecrement < 0 then
  -- Rollback: stock went negative, meaning not enough stock
  redis.call('INCRBY', KEYS[1], requestedQty)
  return -1
end

-- Step 3: Increment user purchase count
-- This only runs if stock decrement succeeded
redis.call('INCRBY', KEYS[2], requestedQty)

-- SUCCESS: stock decremented and user limit tracked
return 1
```

### 9.4.4 Phân tích từng dòng Lua script

**Step 1 — Check user limit TRƯỚC khi decrement stock:**

```lua
local currentUserPurchases = tonumber(redis.call('GET', KEYS[2]) or '0')
```

Tại sao check user limit trước? Vì nếu user đã mua đủ quota, không cần chạm vào stock.
Tiết kiệm 1 DECRBY + 1 INCRBY (rollback) cho case này.

`or '0'` — Khi user mua lần đầu, key chưa tồn tại, `GET` trả về `nil`. Trong Lua, `nil or '0'` = `'0'`.
Đây là pattern chuẩn trong Redis Lua để handle missing keys.

**Step 2 — DECRBY trước, check sau:**

```lua
local remainingAfterDecrement = redis.call('DECRBY', KEYS[1], requestedQty)
if remainingAfterDecrement < 0 then
  redis.call('INCRBY', KEYS[1], requestedQty) -- rollback
  return -1
end
```

Tại sao "decrement rồi check" thay vì "check rồi decrement"?

Trong Redis single-threaded + Lua atomic, 2 cách cho kết quả giống nhau. Nhưng DECRBY approach có ưu điểm:
- `DECRBY` trả về giá trị sau khi trừ → check 1 lần
- Nếu dùng GET + check + DECRBY → 2 commands thay vì 1

Rollback bằng `INCRBY` hoàn toàn safe vì Lua script chạy atomic — không ai khác can thiệp giữa DECRBY và INCRBY.

**Step 3 — Increment user limit chỉ khi thành công:**

```lua
redis.call('INCRBY', KEYS[2], requestedQty)
```

Chỉ chạy nếu stock đủ. Nếu step 2 fail (return -1), step 3 không bao giờ chạy.

### 9.4.5 Load và thực thi Lua Script trong NestJS

**File**: `backend/src/modules/flash-sale/helpers/redis-lua-scripts.ts`

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import * as fs from 'fs';
import * as path from 'path';

// Return codes from Lua script
export enum FlashPurchaseResult {
  SUCCESS = 1,
  OUT_OF_STOCK = -1,
  USER_LIMIT_EXCEEDED = -2,
}

@Injectable()
export class RedisLuaScripts implements OnModuleInit {
  private readonly logger = new Logger(RedisLuaScripts.name);
  private flashPurchaseSha: string = '';

  constructor(private readonly redisService: RedisService) {}

  async onModuleInit() {
    await this.loadScripts();
  }

  /**
   * Load Lua scripts into Redis using SCRIPT LOAD.
   * Redis returns a SHA1 hash — subsequent calls use EVALSHA for efficiency.
   * EVALSHA avoids re-transmitting the full script text on every call.
   */
  private async loadScripts() {
    const redis = this.redisService.getClient();

    // Read Lua script from file
    const scriptPath = path.resolve(
      __dirname,
      '../lua/flash_purchase.lua',
    );
    const scriptContent = fs.readFileSync(scriptPath, 'utf-8');

    // SCRIPT LOAD returns SHA1 hash
    this.flashPurchaseSha = await redis.script(
      'LOAD',
      scriptContent,
    ) as string;

    this.logger.log(
      `Lua script loaded: flash_purchase.lua (SHA: ${this.flashPurchaseSha})`,
    );
  }

  /**
   * Execute flash purchase Lua script atomically.
   *
   * @param campaignId - Flash sale campaign ID
   * @param skuId - Product SKU ID
   * @param userId - Buyer user ID
   * @param quantity - Number of items to purchase
   * @param maxUserPerSku - Maximum quantity per user for this campaign
   * @returns FlashPurchaseResult (1 = success, -1 = out of stock, -2 = user limit)
   */
  async executeFlashPurchase(
    campaignId: string,
    skuId: string,
    userId: string,
    quantity: number,
    maxUserPerSku: number,
  ): Promise<FlashPurchaseResult> {
    const redis = this.redisService.getClient();

    const stockKey = `flash:stock:${campaignId}:${skuId}`;
    const userLimitKey = `flash:user_limit:${campaignId}:${userId}:${skuId}`;

    try {
      // EVALSHA — execute pre-loaded script by SHA hash
      // Args: SHA, numKeys, KEYS..., ARGV...
      const result = await redis.evalsha(
        this.flashPurchaseSha,
        2, // Number of KEYS
        stockKey,
        userLimitKey,
        quantity.toString(),
        maxUserPerSku.toString(),
      );

      return result as FlashPurchaseResult;
    } catch (error) {
      // NOSCRIPT error — script evicted from Redis cache
      // Reload and retry
      if ((error as Error).message?.includes('NOSCRIPT')) {
        this.logger.warn('Lua script evicted, reloading...');
        await this.loadScripts();
        return this.executeFlashPurchase(
          campaignId,
          skuId,
          userId,
          quantity,
          maxUserPerSku,
        );
      }
      throw error;
    }
  }
}
```

#### Tại sao dùng `EVALSHA` thay vì `EVAL`?

| Phương pháp | Dữ liệu gửi qua network | Performance |
|-------------|--------------------------|-------------|
| `EVAL scriptContent` | Gửi toàn bộ script text mỗi lần | ~0.5ms overhead |
| `EVALSHA sha1Hash` | Chỉ gửi 40-char SHA hash | Gần 0 overhead |

Với 100.000 calls/second, tiết kiệm network bandwidth đáng kể.

**NOSCRIPT handling**: Redis có thể evict script cache (khi `SCRIPT FLUSH` hoặc restart).
Khi nhận lỗi NOSCRIPT, tự động reload script và retry. Đây là pattern chuẩn trong production.

### 9.4.6 So sánh chi tiết: DECRBY vs Redlock vs FOR UPDATE

Đây là câu hỏi phỏng vấn **KINH ĐIỂN**. Cần trả lời được trade-off rõ ràng:

**Redis DECRBY + Lua (Lựa chọn của dự án)**
- Ưu điểm: Throughput cực cao (~100k ops/s), latency cực thấp (<1ms), không cần lock
- Nhược điểm: Chỉ hoạt động khi logic đủ đơn giản để diễn đạt bằng Lua. Nếu business logic phức tạp (cần join 3 bảng, tính discount, check coupon), Lua script trở nên khó maintain.
- Khi nào dùng: Flash Sale stock decrement — logic đơn giản: check limit + decrement stock

**Redlock (Distributed Lock)**
- Ưu điểm: Hỗ trợ logic phức tạp (lock → làm gì cũng được → unlock)
- Nhược điểm: Throughput thấp hơn (~10k ops/s), lock contention, clock drift issues
- Khi nào dùng: Operations cần consistency cao + logic phức tạp (ví dụ: transfer tiền giữa 2 accounts)

**PostgreSQL FOR UPDATE (Pessimistic Lock)**
- Ưu điểm: Đơn giản, không cần Redis, consistency mạnh nhất (ACID)
- Nhược điểm: Throughput rất thấp (~500 ops/s), connection pool bottleneck
- Khi nào dùng: Operations không cần high concurrency (ví dụ: admin update product)

**Kết luận**: Không có giải pháp "tốt nhất" — chỉ có "phù hợp nhất cho use case". Flash Sale cần throughput cao + logic đơn giản → **DECRBY + Lua là lựa chọn tối ưu**.

---

## 9.5 Flash Sale Order Service

### 9.5.1 Tổng quan flow đặt hàng Flash Sale

Flow đặt hàng Flash Sale khác với flow đặt hàng thường ở Phase 7 vì:

1. **Stock check ở Redis** (không phải DB) — Lua script quyết định
2. **Checkout token bắt buộc** — Chỉ user được gọi từ queue mới được mua
3. **Giá Flash Sale** — Lấy từ FlashSaleItem.flashSalePrice, không phải ProductSku.price
4. **Idempotency key** — Ngăn duplicate purchase khi user refresh page

```
┌─────────────────────────────────────────────────────────────────────┐
│                   FLASH SALE ORDER FLOW                             │
│                                                                     │
│  1. Verify campaign ACTIVE (Redis)                                 │
│  2. Verify checkout token EXISTS (Redis)                           │
│  3. Execute Lua script → atomic stock decrement                    │
│     ├─ Return 1: SUCCESS → continue                                │
│     ├─ Return -1: OUT_OF_STOCK → throw error                      │
│     └─ Return -2: USER_LIMIT → throw error                        │
│  4. PostgreSQL $transaction:                                       │
│     ├─ INSERT Order (status: PENDING)                              │
│     ├─ INSERT OrderItem (flash sale price)                         │
│     ├─ INSERT OutboxEvent (flash-sale.order.placed)                │
│     └─ UPDATE Inventory (flashSaleSold +1)                         │
│  5. DEL checkout token (Redis)                                     │
│  6. Return order confirmation                                      │
│                                                                     │
│  ⚠️ Nếu step 4 fail: INCRBY Redis stock (compensate)              │
└─────────────────────────────────────────────────────────────────────┘
```

### 9.5.2 FlashSaleOrderService

**File**: `backend/src/modules/flash-sale/flash-sale-order.service.ts`

```typescript
import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { RedisLuaScripts, FlashPurchaseResult } from './helpers/redis-lua-scripts';
import { FlashSaleCampaignStatus, OrderStatus } from '@prisma/client';
import { PlaceFlashSaleOrderDto } from './dto/place-flash-sale-order.dto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class FlashSaleOrderService {
  private readonly logger = new Logger(FlashSaleOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly luaScripts: RedisLuaScripts,
  ) {}

  // ─── PLACE FLASH SALE ORDER ────────────────────────────────────
  /**
   * Core flash sale purchase flow:
   * 1. Verify campaign + checkout token
   * 2. Lua script atomic stock decrement
   * 3. DB transaction for order creation
   * 4. Cleanup checkout token
   *
   * @param userId - Authenticated user ID
   * @param dto - { campaignId, skuId, quantity, idempotencyKey }
   * @returns Created order
   */
  async placeFlashSaleOrder(userId: string, dto: PlaceFlashSaleOrderDto) {
    const { campaignId, skuId, quantity, idempotencyKey } = dto;
    const redis = this.redisService.getClient();

    // ─── STEP 0: Idempotency check ──────────────────────────────
    // If this idempotencyKey was already used, return existing order
    if (idempotencyKey) {
      const existingOrder = await this.prisma.order.findUnique({
        where: { idempotencyKey },
        include: { items: true },
      });
      if (existingOrder) {
        this.logger.debug(
          `Duplicate request detected. Returning existing order ${existingOrder.id}`,
        );
        return existingOrder;
      }
    }

    // ─── STEP 1: Verify campaign is ACTIVE (from Redis) ─────────
    const campaignMeta = await redis.get(`flash:campaign:${campaignId}`);
    if (!campaignMeta) {
      throw new BadRequestException('Chiến dịch không tồn tại hoặc chưa bắt đầu');
    }

    const meta = JSON.parse(campaignMeta);
    if (meta.status !== FlashSaleCampaignStatus.ACTIVE) {
      throw new BadRequestException(
        `Chiến dịch đang ở trạng thái ${meta.status}`,
      );
    }

    // Check time bounds
    const now = new Date();
    if (now < new Date(meta.startTime) || now >= new Date(meta.endTime)) {
      throw new BadRequestException('Chiến dịch chưa bắt đầu hoặc đã kết thúc');
    }

    // ─── STEP 2: Verify checkout token ──────────────────────────
    const tokenKey = `flash:checkout:${campaignId}:${userId}`;
    const hasToken = await redis.get(tokenKey);

    if (!hasToken) {
      throw new BadRequestException(
        'Bạn chưa được gọi vào checkout hoặc thời gian đã hết (5 phút). ' +
        'Vui lòng quay lại hàng chờ.',
      );
    }

    // ─── STEP 3: Execute Lua script — atomic stock + limit ──────
    const luaResult = await this.luaScripts.executeFlashPurchase(
      campaignId,
      skuId,
      userId,
      quantity,
      meta.maxUserPerSku,
    );

    if (luaResult === FlashPurchaseResult.OUT_OF_STOCK) {
      throw new ConflictException('Rất tiếc, sản phẩm đã hết hàng!');
    }

    if (luaResult === FlashPurchaseResult.USER_LIMIT_EXCEEDED) {
      throw new ConflictException(
        `Bạn đã đạt giới hạn mua (tối đa ${meta.maxUserPerSku} sản phẩm/người)`,
      );
    }

    // At this point, Redis stock has been decremented.
    // If DB transaction fails, we MUST compensate (INCRBY).
    let order;

    try {
      // ─── STEP 4: DB Transaction ────────────────────────────────
      // Find flash sale item to get price
      const flashSaleItem = await this.prisma.flashSaleItem.findUnique({
        where: {
          campaignId_skuId: { campaignId, skuId },
        },
        include: {
          sku: {
            include: {
              product: { select: { id: true, name: true, shopId: true } },
            },
          },
        },
      });

      if (!flashSaleItem) {
        throw new BadRequestException(
          `SKU ${skuId} không tham gia chiến dịch này`,
        );
      }

      const flashSalePrice = flashSaleItem.flashSalePrice;
      const totalPrice = Number(flashSalePrice) * quantity;
      const orderNumber = this.generateOrderNumber();

      order = await this.prisma.$transaction(async (tx) => {
        // 4a. Create Order
        const newOrder = await tx.order.create({
          data: {
            orderNumber,
            userId,
            shopId: flashSaleItem.sku.product.shopId,
            shopName: '', // Will be enriched by shop query
            subTotal: totalPrice,
            shippingFee: 0,
            discount: 0,
            totalPrice,
            currencyCode: 'VND',
            status: OrderStatus.PENDING,
            idempotencyKey: idempotencyKey || uuidv4(),
            items: {
              create: {
                skuId,
                skuInfo: {
                  flashSaleCampaignId: campaignId,
                  flashSalePrice: flashSalePrice.toString(),
                  originalPrice: flashSaleItem.sku.price.toString(),
                  productName: flashSaleItem.sku.product.name,
                  attributes: flashSaleItem.sku.attributes,
                },
                price: flashSalePrice,
                quantity,
              },
            },
          },
          include: { items: true },
        });

        // 4b. Update flash sale item sold count
        await tx.flashSaleItem.update({
          where: { id: flashSaleItem.id },
          data: { soldCount: { increment: quantity } },
        });

        // 4c. Update inventory
        await tx.inventory.update({
          where: { skuId },
          data: {
            flashSaleSold: { increment: quantity },
            flashSaleReserved: { decrement: quantity },
          },
        });

        // 4d. Insert OutboxEvent for downstream processing
        // (Notification service, analytics, etc.)
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'flash-sale-order',
            aggregateId: newOrder.id,
            eventType: 'flash-sale.order.placed',
            payload: {
              orderId: newOrder.id,
              orderNumber: newOrder.orderNumber,
              userId,
              campaignId,
              skuId,
              quantity,
              flashSalePrice: flashSalePrice.toString(),
              totalPrice: totalPrice.toString(),
            },
          },
        });

        return newOrder;
      });
    } catch (error) {
      // ─── COMPENSATION: Rollback Redis stock ────────────────────
      // DB transaction failed — stock was decremented in Redis but order not created
      // Must restore Redis stock to prevent "phantom sold" items
      this.logger.error(
        `DB transaction failed for flash sale order. Compensating Redis stock. ` +
        `Campaign: ${campaignId}, SKU: ${skuId}, Qty: ${quantity}`,
        (error as Error).stack,
      );

      const stockKey = `flash:stock:${campaignId}:${skuId}`;
      const userLimitKey = `flash:user_limit:${campaignId}:${userId}:${skuId}`;

      await redis.incrby(stockKey, quantity); // Restore stock
      await redis.decrby(userLimitKey, quantity); // Restore user limit

      throw new InternalServerErrorException(
        'Đã xảy ra lỗi khi tạo đơn hàng. Số lượng tồn kho đã được hoàn lại. ' +
        'Vui lòng thử lại.',
      );
    }

    // ─── STEP 5: Cleanup checkout token ──────────────────────────
    // Delete token — single-use, prevents user from placing another order
    await redis.del(tokenKey);

    this.logger.log(
      `Flash sale order created: ${order.id} (campaign: ${campaignId}, ` +
      `user: ${userId}, sku: ${skuId}, qty: ${quantity})`,
    );

    return order;
  }

  // ─── ORDER NUMBER GENERATION ───────────────────────────────────
  /**
   * Generate a human-readable order number.
   * Format: FS-{YYMMDD}-{random6}
   * Example: FS-260413-A3B7K2
   */
  private generateOrderNumber(): string {
    const date = new Date();
    const yy = date.getFullYear().toString().slice(-2);
    const mm = (date.getMonth() + 1).toString().padStart(2, '0');
    const dd = date.getDate().toString().padStart(2, '0');
    const random = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `FS-${yy}${mm}${dd}-${random}`;
  }
}
```

### 9.5.3 Phân tích thiết kế: Compensation Pattern

Đây là pattern **cực kỳ quan trọng** trong distributed systems. Flow có 2 hệ thống:

1. **Redis** — stock decrement (Step 3)
2. **PostgreSQL** — order creation (Step 4)

Nếu Step 3 thành công nhưng Step 4 fail:
- Redis nghĩ stock đã giảm 1
- DB không có order nào
- **Mismatch!** 1 sản phẩm "biến mất" — không ai mua được

Compensation fix bằng cách `INCRBY` stock trở lại trong catch block.

```
Normal flow:    Redis DECRBY → DB INSERT → OK
Error flow:     Redis DECRBY → DB INSERT FAIL → Redis INCRBY (compensate) → Return error
```

#### Tại sao không dùng 2-Phase Commit (2PC)?

2PC (Prepare → Commit) đảm bảo cả 2 systems commit hoặc cả 2 rollback. Nhưng:
- Redis không hỗ trợ 2PC natively
- 2PC rất chậm (blocking protocol)
- Trong Flash Sale, compensation đủ tốt — worst case là user thử lại

**Trade-off**: Compensation có cửa sổ ngắn (~ms) mà stock bị giảm nhưng order chưa tạo.
Trong thực tế, cửa sổ này quá nhỏ để gây ảnh hưởng.

### 9.5.4 Controller cho Flash Sale Order

**File**: `backend/src/modules/flash-sale/flash-sale-order.controller.ts`

```typescript
import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Request,
  ParseUUIDPipe,
} from '@nestjs/common';
import { FlashSaleOrderService } from './flash-sale-order.service';
import { FlashSaleQueueService } from './flash-sale-queue.service';
import { PlaceFlashSaleOrderDto } from './dto/place-flash-sale-order.dto';

@Controller('flash-sale')
export class FlashSaleOrderController {
  constructor(
    private readonly orderService: FlashSaleOrderService,
    private readonly queueService: FlashSaleQueueService,
  ) {}

  // Join virtual queue
  @Post('campaigns/:campaignId/queue/join')
  async joinQueue(
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.queueService.joinQueue(campaignId, req.user.id);
  }

  // Check queue position
  @Get('campaigns/:campaignId/queue/position')
  async getQueuePosition(
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.queueService.getQueuePosition(campaignId, req.user.id);
  }

  // Place flash sale order (requires checkout token)
  @Post('campaigns/:campaignId/purchase')
  async placeOrder(
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Request() req: { user: { id: string } },
    @Body() dto: PlaceFlashSaleOrderDto,
  ) {
    return this.orderService.placeFlashSaleOrder(req.user.id, {
      ...dto,
      campaignId,
    });
  }
}
```

---

## 9.6 Stock Reconciliation — Đối soát tồn kho

### 9.6.1 Tại sao cần Reconciliation?

Redis là **in-memory store** — data có thể mất khi:
- Redis restart/crash
- Memory eviction (khi full)
- Network partition giữa app và Redis
- Bug trong Lua script (edge case)

Trong suốt campaign, **Redis là source of truth** cho stock. Nhưng sau campaign kết thúc,
**PostgreSQL phải là source of truth**. Reconciliation đảm bảo 2 hệ thống khớp nhau.

Kịch bản mismatch:

| Redis stock | DB inventory | Nguyên nhân | Hậu quả | Reconciliation action |
|------------|-------------|------------|---------|----------------------|
| 10 | 15 sold | Redis crash giữa chừng, một số DECRBY bị mất | DB ghi nhận ít hơn thực tế | Correct DB to match Redis |
| 5 | 8 sold | Compensation INCRBY chạy nhưng DB đã commit | DB ghi nhận nhiều hơn thực tế | Correct DB to match Redis |

### 9.6.2 FlashSaleReconcileService

**File**: `backend/src/modules/flash-sale/flash-sale-reconcile.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { FlashSaleCampaignStatus } from '@prisma/client';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

interface ReconciliationReport {
  campaignId: string;
  campaignName: string;
  itemReports: ItemReconciliationReport[];
  totalDiscrepancies: number;
  reconciledAt: Date;
}

interface ItemReconciliationReport {
  skuId: string;
  allocatedStock: number;
  redisRemainingStock: number;
  redisSoldCount: number; // allocatedStock - redisRemainingStock
  dbSoldCount: number; // FlashSaleItem.soldCount
  discrepancy: number; // redisSoldCount - dbSoldCount
  action: 'MATCH' | 'CORRECTED';
}

@Injectable()
export class FlashSaleReconcileService {
  private readonly logger = new Logger(FlashSaleReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    @InjectQueue('flash-sale') private readonly flashSaleQueue: Queue,
  ) {}

  // ─── RECONCILE CAMPAIGN ────────────────────────────────────────
  /**
   * Full reconciliation for a completed flash sale campaign.
   * Compares Redis stock with DB records and corrects discrepancies.
   *
   * Called by:
   * - BullMQ job at campaign endTime
   * - Admin manual trigger (for debugging)
   */
  async reconcileCampaign(campaignId: string): Promise<ReconciliationReport> {
    this.logger.log(`Starting reconciliation for campaign ${campaignId}`);

    // 1. Load campaign with items from DB
    const campaign = await this.prisma.flashSaleCampaign.findUnique({
      where: { id: campaignId },
      include: { items: true },
    });

    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const redis = this.redisService.getClient();
    const itemReports: ItemReconciliationReport[] = [];
    let totalDiscrepancies = 0;

    // 2. For each item, compare Redis stock vs DB
    for (const item of campaign.items) {
      const stockKey = `flash:stock:${campaignId}:${item.skuId}`;
      const redisStock = await redis.get(stockKey);

      const redisRemainingStock =
        redisStock !== null ? Number(redisStock) : 0;
      const redisSoldCount = item.allocatedStock - redisRemainingStock;
      const dbSoldCount = item.soldCount;
      const discrepancy = redisSoldCount - dbSoldCount;

      const report: ItemReconciliationReport = {
        skuId: item.skuId,
        allocatedStock: item.allocatedStock,
        redisRemainingStock,
        redisSoldCount,
        dbSoldCount,
        discrepancy,
        action: discrepancy === 0 ? 'MATCH' : 'CORRECTED',
      };

      if (discrepancy !== 0) {
        totalDiscrepancies++;

        this.logger.warn(
          `Discrepancy found for SKU ${item.skuId}: ` +
          `Redis says ${redisSoldCount} sold, DB says ${dbSoldCount} sold. ` +
          `Correcting DB to match Redis (discrepancy: ${discrepancy})`,
        );

        // 3. Correct DB to match Redis
        // Redis is source of truth during campaign
        await this.prisma.$transaction(async (tx) => {
          // Update FlashSaleItem.soldCount
          await tx.flashSaleItem.update({
            where: { id: item.id },
            data: { soldCount: redisSoldCount },
          });

          // Update Inventory.flashSaleSold
          // discrepancy > 0 means Redis sold more than DB recorded → increment DB
          // discrepancy < 0 means DB over-counted → decrement DB
          await tx.inventory.update({
            where: { skuId: item.skuId },
            data: {
              flashSaleSold: { increment: discrepancy },
            },
          });
        });
      }

      itemReports.push(report);
    }

    // 4. Update campaign status to ENDED (if not already)
    if (campaign.status !== FlashSaleCampaignStatus.ENDED) {
      await this.prisma.flashSaleCampaign.update({
        where: { id: campaignId },
        data: { status: FlashSaleCampaignStatus.ENDED },
      });
    }

    // 5. Release unreserved stock back to inventory
    // Unsold flash sale stock should be available for normal sales again
    for (const item of campaign.items) {
      const stockKey = `flash:stock:${campaignId}:${item.skuId}`;
      const redisStock = await redis.get(stockKey);
      const unsold =
        redisStock !== null ? Number(redisStock) : 0;

      if (unsold > 0) {
        await this.prisma.inventory.update({
          where: { skuId: item.skuId },
          data: {
            flashSaleStock: { decrement: item.allocatedStock },
            flashSaleReserved: { decrement: unsold },
            // Note: flashSaleSold already updated in step 3
          },
        });

        this.logger.log(
          `Released ${unsold} unsold units back to normal stock for SKU ${item.skuId}`,
        );
      }
    }

    // 6. Archive Redis keys (delete)
    await this.archiveRedisKeys(campaignId, campaign.items);

    // 7. Stop queue processing repeatable job
    await this.stopQueueProcessing(campaignId);

    const report: ReconciliationReport = {
      campaignId,
      campaignName: campaign.name,
      itemReports,
      totalDiscrepancies,
      reconciledAt: new Date(),
    };

    this.logger.log(
      `Reconciliation complete for campaign ${campaignId}. ` +
      `${totalDiscrepancies} discrepancies found and corrected. ` +
      `${itemReports.length} items processed.`,
    );

    return report;
  }

  // ─── ARCHIVE REDIS KEYS ───────────────────────────────────────
  /**
   * Delete all Redis keys associated with a campaign.
   * Called after reconciliation is complete.
   */
  private async archiveRedisKeys(
    campaignId: string,
    items: Array<{ skuId: string }>,
  ) {
    const redis = this.redisService.getClient();
    const keysToDelete: string[] = [
      `flash:campaign:${campaignId}`,
      `flash:queue:${campaignId}`,
    ];

    for (const item of items) {
      keysToDelete.push(`flash:stock:${campaignId}:${item.skuId}`);
    }

    // Also clean up user_limit and checkout keys using SCAN
    // SCAN is non-blocking unlike KEYS
    let cursor = '0';
    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        'MATCH',
        `flash:*:${campaignId}:*`,
        'COUNT',
        100,
      );
      cursor = nextCursor;
      if (keys.length > 0) {
        keysToDelete.push(...keys);
      }
    } while (cursor !== '0');

    // Delete in batches to avoid blocking Redis
    const BATCH_SIZE = 100;
    for (let i = 0; i < keysToDelete.length; i += BATCH_SIZE) {
      const batch = keysToDelete.slice(i, i + BATCH_SIZE);
      if (batch.length > 0) {
        await redis.del(...batch);
      }
    }

    this.logger.log(
      `Archived ${keysToDelete.length} Redis keys for campaign ${campaignId}`,
    );
  }

  // ─── STOP QUEUE PROCESSING ────────────────────────────────────
  /**
   * Remove the repeatable queue processing job for this campaign.
   */
  private async stopQueueProcessing(campaignId: string) {
    try {
      const repeatableJobs = await this.flashSaleQueue.getRepeatableJobs();
      for (const job of repeatableJobs) {
        if (job.id === `queue-process:${campaignId}`) {
          await this.flashSaleQueue.removeRepeatableByKey(job.key);
          this.logger.log(
            `Stopped queue processing for campaign ${campaignId}`,
          );
          break;
        }
      }
    } catch (error) {
      this.logger.warn(
        `Failed to stop queue processing for campaign ${campaignId}: ` +
        (error as Error).message,
      );
    }
  }
}
```

### 9.6.3 Phân tích kỹ thuật

**Tại sao Redis là source of truth cho sold count?**

Trong suốt campaign, Lua script là nơi **duy nhất** thay đổi stock. Mỗi DECRBY thành công =
1 purchase thật sự. DB có thể miss vì:
- Compensation INCRBY chạy nhưng DB rollback transaction
- Network timeout giữa app và DB nhưng Redis đã commit

Do đó, `allocatedStock - redisRemainingStock` = số lượng bán chính xác nhất.

**Tại sao dùng SCAN thay vì KEYS?**

`KEYS flash:*` — scan toàn bộ keyspace, **blocking** Redis trong thời gian scan. Nếu Redis
có 1 triệu keys, KEYS block hàng giây → ảnh hưởng tất cả operations.

`SCAN` — non-blocking, trả về từng batch nhỏ (cursor-based). Redis vẫn phục vụ operations
khác giữa các batch. **Luôn dùng SCAN trong production**.

**Tại sao delete keys theo batch?**

`DEL key1 key2 ... key1000` — Redis single-threaded, 1 DEL command xoá 1000 keys sẽ block
Redis. Chia thành batch 100 keys giữ cho mỗi DEL command nhanh.

---

## 9.7 Real-time Updates — Socket.IO Gateway

### 9.7.1 Tại sao cần WebSocket?

Flash Sale là trải nghiệm **real-time**. User cần biết:
- Vị trí trong queue thay đổi liên tục
- Khi nào được gọi vào checkout
- Stock còn bao nhiêu (hiệu ứng FOMO)
- Campaign kết thúc

HTTP polling (client gọi GET /position mỗi 2 giây) có vấn đề:
- 10.000 users × 1 req/2s = 5.000 requests/second → quá tải
- Latency: worst case chờ 2 giây mới biết được gọi

WebSocket (Socket.IO):
- Server push ngay lập tức khi có event
- 1 TCP connection per user, không overhead HTTP headers
- Bi-directional: user có thể gửi heartbeat

### 9.7.2 FlashSaleGateway

**File**: `backend/src/modules/flash-sale/flash-sale.gateway.ts`

```typescript
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

// Custom interface for authenticated socket
interface AuthenticatedSocket extends Socket {
  userId?: string;
}

@WebSocketGateway({
  namespace: '/flash-sale',
  cors: {
    origin: '*', // Configure properly in production
    credentials: true,
  },
  // Redis adapter will be configured at module level for multi-instance scaling
})
export class FlashSaleGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(FlashSaleGateway.name);

  // Track connected users for targeted push
  // Map<userId, Set<socketId>>
  private userSockets = new Map<string, Set<string>>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  // ─── LIFECYCLE HOOKS ───────────────────────────────────────────

  afterInit(server: Server) {
    this.logger.log('Flash Sale WebSocket Gateway initialized');
  }

  async handleConnection(client: AuthenticatedSocket) {
    try {
      // Authenticate via JWT token in handshake
      const token =
        client.handshake.auth?.token ||
        client.handshake.headers?.authorization?.replace('Bearer ', '');

      if (!token) {
        this.logger.debug(`Client ${client.id} rejected: no token`);
        client.disconnect();
        return;
      }

      const payload = this.jwtService.verify(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      client.userId = payload.sub || payload.id;

      // Track user's sockets (user can have multiple tabs)
      if (!this.userSockets.has(client.userId)) {
        this.userSockets.set(client.userId, new Set());
      }
      this.userSockets.get(client.userId)!.add(client.id);

      this.logger.debug(
        `Client connected: ${client.id} (user: ${client.userId})`,
      );
    } catch (error) {
      this.logger.debug(
        `Client ${client.id} rejected: invalid token — ${(error as Error).message}`,
      );
      client.disconnect();
    }
  }

  handleDisconnect(client: AuthenticatedSocket) {
    if (client.userId) {
      const sockets = this.userSockets.get(client.userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) {
          this.userSockets.delete(client.userId);
        }
      }
    }
    this.logger.debug(`Client disconnected: ${client.id}`);
  }

  // ─── CLIENT EVENTS ────────────────────────────────────────────

  /**
   * Client subscribes to a campaign's updates.
   * Joins a Socket.IO room for targeted broadcasts.
   */
  @SubscribeMessage('subscribe_campaign')
  handleSubscribeCampaign(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { campaignId: string },
  ) {
    const room = `campaign:${data.campaignId}`;
    client.join(room);
    this.logger.debug(
      `Client ${client.id} (user: ${client.userId}) subscribed to ${room}`,
    );
    return { event: 'subscribed', data: { campaignId: data.campaignId } };
  }

  /**
   * Client unsubscribes from a campaign.
   */
  @SubscribeMessage('unsubscribe_campaign')
  handleUnsubscribeCampaign(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { campaignId: string },
  ) {
    const room = `campaign:${data.campaignId}`;
    client.leave(room);
    return { event: 'unsubscribed', data: { campaignId: data.campaignId } };
  }

  // ─── SERVER-SIDE PUSH METHODS ─────────────────────────────────
  // Called by other services (QueueService, OrderService, etc.)

  /**
   * Notify a specific user that it's their turn to checkout.
   * Sent to ALL sockets of that user (multiple tabs).
   */
  notifyCheckoutReady(
    campaignId: string,
    userId: string,
    data: {
      message: string;
      expiresInSeconds: number;
      campaignId: string;
    },
  ) {
    const sockets = this.userSockets.get(userId);
    if (sockets) {
      for (const socketId of sockets) {
        this.server.to(socketId).emit('checkout_ready', data);
      }
      this.logger.debug(
        `Sent checkout_ready to user ${userId} (${sockets.size} sockets)`,
      );
    }
  }

  /**
   * Broadcast stock update to all clients watching a campaign.
   * Uses Socket.IO rooms for efficient broadcasting.
   */
  broadcastStockUpdate(
    campaignId: string,
    stockData: Record<string, number>,
  ) {
    const room = `campaign:${campaignId}`;
    this.server.to(room).emit('stock_update', {
      campaignId,
      stocks: stockData,
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Broadcast queue position updates to all clients in a campaign.
   * Sent periodically (every queue batch processing).
   */
  broadcastQueueUpdate(
    campaignId: string,
    data: { totalInQueue: number; lastProcessedPosition: number },
  ) {
    const room = `campaign:${campaignId}`;
    this.server.to(room).emit('queue_position', data);
  }

  /**
   * Broadcast campaign ended event.
   */
  broadcastCampaignEnded(campaignId: string) {
    const room = `campaign:${campaignId}`;
    this.server.to(room).emit('campaign_ended', {
      campaignId,
      message: 'Chiến dịch Flash Sale đã kết thúc. Cảm ơn bạn đã tham gia!',
      endedAt: new Date().toISOString(),
    });
  }

  /**
   * Notify user about order result (success/failure).
   */
  notifyOrderResult(
    userId: string,
    data: {
      campaignId: string;
      status: 'success' | 'failed';
      orderId?: string;
      message: string;
    },
  ) {
    const sockets = this.userSockets.get(userId);
    if (sockets) {
      for (const socketId of sockets) {
        this.server.to(socketId).emit('order_result', data);
      }
    }
  }
}
```

### 9.7.3 Redis Adapter cho Multi-instance Scaling

Khi deploy nhiều instance (ví dụ: 3 NestJS pods trên Kubernetes), mỗi instance có Socket.IO
server riêng. User A kết nối pod 1, User B kết nối pod 2. Nếu service ở pod 1 muốn push
message tới User B → cần cơ chế chia sẻ events giữa pods.

**Redis Adapter** giải quyết bằng cách dùng Redis Pub/Sub:

```
Pod 1 emit("stock_update") → Redis PubSub → Pod 2 receives → Push to User B
                                           → Pod 3 receives → Push to User C
```

Cấu hình ở module level:

```typescript
// In flash-sale.module.ts — configure Redis adapter
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';

export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | undefined;

  async connectToRedis(redisHost: string, redisPort: number): Promise<void> {
    const pubClient = createClient({
      url: `redis://${redisHost}:${redisPort}`,
    });
    const subClient = pubClient.duplicate();

    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient);
  }

  createIOServer(port: number, options?: any) {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
```

Gắn vào `main.ts`:

```typescript
// In main.ts
const app = await NestFactory.create(AppModule);

const redisIoAdapter = new RedisIoAdapter(app);
await redisIoAdapter.connectToRedis(
  configService.get('REDIS_HOST'),
  configService.get('REDIS_PORT'),
);
app.useWebSocketAdapter(redisIoAdapter);
```

### 9.7.4 Socket.IO Events Reference

| Event | Direction | Payload | Khi nào |
|-------|-----------|---------|---------|
| `subscribe_campaign` | Client → Server | `{ campaignId }` | User mở trang Flash Sale |
| `unsubscribe_campaign` | Client → Server | `{ campaignId }` | User rời trang |
| `checkout_ready` | Server → Client (targeted) | `{ message, expiresInSeconds, campaignId }` | User được gọi từ queue |
| `stock_update` | Server → Room (broadcast) | `{ campaignId, stocks: { skuId: remaining } }` | Sau mỗi batch processing |
| `queue_position` | Server → Room (broadcast) | `{ totalInQueue, lastProcessedPosition }` | Sau mỗi batch processing |
| `campaign_ended` | Server → Room (broadcast) | `{ campaignId, message, endedAt }` | Campaign kết thúc |
| `order_result` | Server → Client (targeted) | `{ campaignId, status, orderId?, message }` | Sau khi đặt hàng |

---

## 9.8 Anti-bot cơ bản

### 9.8.1 Tại sao cần Anti-bot?

Flash Sale là mục tiêu hàng đầu của bot scalper:
- Bot đăng ký 1000 tài khoản → chiếm 1000 vị trí queue
- Bot gửi 10.000 requests/giây → overload server
- Bot sử dụng nhiều IP → bypass per-IP rate limit

Phase 9 chỉ triển khai **anti-bot cơ bản** (advanced anti-bot như CAPTCHA, fingerprinting,
machine learning detection là phase sau). Mục tiêu: ngăn chặn **script kiddie** level bots.

### 9.8.2 Multi-layer Rate Limiting

Layer 1 đã có sẵn: `RateLimitGuard` global (100 req/min per user/IP, sliding window).

Layer 2: Flash Sale specific rate limit — áp dụng riêng cho `/flash-sale` endpoints.

**File**: `backend/src/modules/flash-sale/guards/flash-sale-rate-limit.guard.ts`

```typescript
import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import { Request } from 'express';

interface JwtUser {
  id?: string;
}

/**
 * Specialized rate limit for flash sale endpoints.
 * Stricter than global rate limit:
 * - Per-IP: 10 req/s (prevent bot flooding)
 * - Per-userId: 5 req/s (prevent multi-request from single user)
 *
 * Uses Redis sliding window (same pattern as global RateLimitGuard).
 */
@Injectable()
export class FlashSaleRateLimitGuard implements CanActivate {
  // Configuration: different limits per action type
  private static readonly LIMITS = {
    // Join queue: strict limit, 1 attempt should be enough
    'queue-join': { perIp: 5, perUser: 2, windowMs: 10_000 },
    // Check position: more lenient, users poll this
    'queue-position': { perIp: 30, perUser: 20, windowMs: 10_000 },
    // Purchase: very strict, 1 attempt + 1 retry
    purchase: { perIp: 5, perUser: 3, windowMs: 10_000 },
    // Default for other flash-sale endpoints
    default: { perIp: 10, perUser: 5, windowMs: 1_000 },
  };

  constructor(private readonly redisService: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const userId = (request.user as JwtUser | undefined)?.id;
    const ip = request.ip ?? 'unknown';
    const path = request.path;

    // Determine which limit config to use based on path
    const limitConfig = this.getLimitConfig(path);

    // Check per-IP limit
    await this.checkLimit(
      `flash_rate:ip:${ip}:${path}`,
      limitConfig.perIp,
      limitConfig.windowMs,
    );

    // Check per-user limit (if authenticated)
    if (userId) {
      await this.checkLimit(
        `flash_rate:user:${userId}:${path}`,
        limitConfig.perUser,
        limitConfig.windowMs,
      );
    }

    return true;
  }

  private getLimitConfig(path: string): {
    perIp: number;
    perUser: number;
    windowMs: number;
  } {
    if (path.includes('/queue/join')) {
      return FlashSaleRateLimitGuard.LIMITS['queue-join'];
    }
    if (path.includes('/queue/position')) {
      return FlashSaleRateLimitGuard.LIMITS['queue-position'];
    }
    if (path.includes('/purchase')) {
      return FlashSaleRateLimitGuard.LIMITS['purchase'];
    }
    return FlashSaleRateLimitGuard.LIMITS['default'];
  }

  private async checkLimit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<void> {
    const redis = this.redisService.getClient();
    const now = Date.now();
    const windowStart = now - windowMs;
    const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const windowSec = Math.ceil(windowMs / 1000);

    const pipeline = redis.pipeline();
    pipeline.zremrangebyscore(key, 0, windowStart);
    pipeline.zcard(key);
    pipeline.zadd(key, now, member);
    pipeline.expire(key, windowSec + 1);

    const results = await pipeline.exec();
    const currentCount = (results?.[1]?.[1] as number) ?? 0;

    if (currentCount >= limit) {
      throw new HttpException(
        'Bạn đang gửi quá nhiều yêu cầu. Vui lòng chậm lại.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
```

### 9.8.3 Các biện pháp anti-bot tích hợp trong flow

Ngoài rate limit, flow Flash Sale đã có sẵn nhiều biện pháp chống bot:

| Biện pháp | Nơi triển khai | Cách hoạt động |
|-----------|----------------|----------------|
| **ZADD NX** | `joinQueue()` | 1 user = 1 vị trí queue. Bot tạo 1000 tài khoản → cần 1000 tài khoản thật (verified email/phone) |
| **Checkout token single-use** | `placeFlashSaleOrder()` → `DEL tokenKey` | Token bị xoá sau khi mua → không thể dùng lại |
| **Checkout token TTL 5min** | `processQueueBatch()` → `SET ... EX 300` | Token hết hạn → user phải quay lại queue |
| **maxUserPerSku** | Lua script step 1 | Mỗi user chỉ mua được N cái/SKU |
| **Idempotency key** | `placeFlashSaleOrder()` step 0 | Ngăn duplicate order từ bot retry |
| **JWT required** | Controller auth | Phải có JWT token → phải đăng nhập → phải có tài khoản |

### 9.8.4 Tương lai: Advanced Anti-bot (Phase sau)

Các biện pháp nâng cao sẽ triển khai ở phase riêng:
- **CAPTCHA (reCAPTCHA v3)** — Score-based, không cần user giải captcha
- **Device fingerprinting** — FingerprintJS, detect nhiều tài khoản từ cùng 1 device
- **Behavioral analysis** — Detect click pattern bất thường (timing quá đều = bot)
- **IP reputation** — Block datacenter IPs, VPN, proxy

---

## 9.9 Module Wiring & Integration

### 9.9.1 FlashSaleModule

**File**: `backend/src/modules/flash-sale/flash-sale.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';

// Services
import { FlashSaleCampaignService } from './flash-sale-campaign.service';
import { FlashSalePreWarmService } from './flash-sale-prewarm.service';
import { FlashSaleQueueService } from './flash-sale-queue.service';
import { FlashSaleOrderService } from './flash-sale-order.service';
import { FlashSaleReconcileService } from './flash-sale-reconcile.service';
import { RedisLuaScripts } from './helpers/redis-lua-scripts';

// Controllers
import { FlashSaleCampaignController } from './flash-sale-campaign.controller';
import { FlashSaleOrderController } from './flash-sale-order.controller';

// Gateway
import { FlashSaleGateway } from './flash-sale.gateway';

// Guards
import { FlashSaleRateLimitGuard } from './guards/flash-sale-rate-limit.guard';

@Module({
  imports: [
    // Register BullMQ queue with Redis connection
    BullModule.registerQueueAsync({
      name: 'flash-sale',
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.getOrThrow('REDIS_HOST'),
          port: configService.getOrThrow('REDIS_PORT'),
          password: configService.get('REDIS_PASSWORD'),
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
        },
      }),
    }),
  ],
  controllers: [
    FlashSaleCampaignController,
    FlashSaleOrderController,
  ],
  providers: [
    FlashSaleCampaignService,
    FlashSalePreWarmService,
    FlashSaleQueueService,
    FlashSaleOrderService,
    FlashSaleReconcileService,
    RedisLuaScripts,
    FlashSaleGateway,
    FlashSaleRateLimitGuard,
  ],
  exports: [
    FlashSaleCampaignService,
    FlashSaleQueueService,
  ],
})
export class FlashSaleModule {}
```

### 9.9.2 Đăng ký trong AppModule

```typescript
// In app.module.ts — add import
import { FlashSaleModule } from './modules/flash-sale/flash-sale.module';

@Module({
  imports: [
    // ... existing imports ...
    FlashSaleModule,
  ],
  // ... rest of config ...
})
export class AppModule implements NestModule {
  // ...
}
```

### 9.9.3 BullMQ Dependencies

Cần cài thêm packages:

```bash
cd backend
npm install @nestjs/bullmq bullmq
npm install @nestjs/websockets @nestjs/platform-socket.io socket.io
npm install @socket.io/redis-adapter
```

### 9.9.4 Environment Variables

Thêm vào `.env`:

```env
# Flash Sale Configuration
FLASH_SALE_PRE_WARM_OFFSET_MS=300000   # 5 minutes before campaign start
FLASH_SALE_CHECKOUT_TOKEN_TTL=300       # 5 minutes for checkout
FLASH_SALE_DEFAULT_BATCH_SIZE=50        # Queue batch size default
FLASH_SALE_DEFAULT_INTERVAL_MS=5000     # Queue processing interval default
```

Thêm validation vào `env.validation.ts`:

```typescript
// Add to existing Joi schema
FLASH_SALE_PRE_WARM_OFFSET_MS: Joi.number().default(300000),
FLASH_SALE_CHECKOUT_TOKEN_TTL: Joi.number().default(300),
FLASH_SALE_DEFAULT_BATCH_SIZE: Joi.number().default(50),
FLASH_SALE_DEFAULT_INTERVAL_MS: Joi.number().default(5000),
```

---

## 9.10 DTOs & Validation

### 9.10.1 CreateCampaignDto

**File**: `backend/src/modules/flash-sale/dto/create-campaign.dto.ts`

```typescript
import {
  IsString,
  IsDateString,
  IsOptional,
  IsInt,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';

export class CreateCampaignDto {
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(100)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'Slug chỉ chứa chữ thường, số và dấu gạch ngang',
  })
  slug!: string;

  @IsDateString()
  startTime!: string;

  @IsDateString()
  endTime!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxUserPerSku?: number;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(500)
  queueBatchSize?: number;

  @IsOptional()
  @IsInt()
  @Min(1000) // Minimum 1 second
  @Max(30000) // Maximum 30 seconds
  queueIntervalMs?: number;
}
```

### 9.10.2 AddFlashSaleItemsDto

**File**: `backend/src/modules/flash-sale/dto/add-flash-sale-items.dto.ts`

```typescript
import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsNumber,
  IsUUID,
  Min,
  ValidateNested,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';

class FlashSaleItemInput {
  @IsUUID()
  skuId!: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  flashSalePrice!: number;

  @IsInt()
  @Min(1)
  allocatedStock!: number;
}

export class AddFlashSaleItemsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlashSaleItemInput)
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  items!: FlashSaleItemInput[];
}
```

### 9.10.3 PlaceFlashSaleOrderDto

**File**: `backend/src/modules/flash-sale/dto/place-flash-sale-order.dto.ts`

```typescript
import { IsInt, IsOptional, IsString, IsUUID, Min, Max } from 'class-validator';

export class PlaceFlashSaleOrderDto {
  // campaignId comes from URL param, not body
  campaignId?: string; // Set by controller from @Param

  @IsUUID()
  skuId!: string;

  @IsInt()
  @Min(1)
  @Max(10) // Hard cap — no single order should be more than 10 items
  quantity!: number;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}
```

---

## 9.11 Testing Strategy

### 9.11.1 Unit Tests

**Lua Script Test (quan trọng nhất)**

Lua script không thể test bằng Jest thuần vì cần Redis. Dùng **embedded Redis** hoặc **testcontainers**.

**File**: `backend/src/modules/flash-sale/__tests__/lua-script.spec.ts`

```typescript
import Redis from 'ioredis';

describe('Flash Purchase Lua Script', () => {
  let redis: Redis;
  let scriptSha: string;

  const CAMPAIGN_ID = 'campaign-1';
  const SKU_ID = 'sku-1';
  const USER_ID = 'user-1';

  const stockKey = `flash:stock:${CAMPAIGN_ID}:${SKU_ID}`;
  const userLimitKey = `flash:user_limit:${CAMPAIGN_ID}:${USER_ID}:${SKU_ID}`;

  beforeAll(async () => {
    // Connect to test Redis (use testcontainers or local Redis)
    redis = new Redis({
      host: process.env.TEST_REDIS_HOST || 'localhost',
      port: Number(process.env.TEST_REDIS_PORT) || 6379,
      db: 15, // Use separate DB for tests
    });

    // Load Lua script
    const fs = require('fs');
    const path = require('path');
    const scriptContent = fs.readFileSync(
      path.resolve(__dirname, '../lua/flash_purchase.lua'),
      'utf-8',
    );
    scriptSha = (await redis.script('LOAD', scriptContent)) as string;
  });

  afterAll(async () => {
    await redis.quit();
  });

  beforeEach(async () => {
    // Reset keys before each test
    await redis.del(stockKey, userLimitKey);
  });

  it('should return 1 (SUCCESS) when stock available and under limit', async () => {
    await redis.set(stockKey, 10); // 10 items in stock

    const result = await redis.evalsha(
      scriptSha,
      2,
      stockKey,
      userLimitKey,
      '1', // quantity
      '2', // maxUserPerSku
    );

    expect(result).toBe(1);
    expect(await redis.get(stockKey)).toBe('9'); // 10 - 1
    expect(await redis.get(userLimitKey)).toBe('1');
  });

  it('should return -1 (OUT_OF_STOCK) when stock insufficient', async () => {
    await redis.set(stockKey, 0); // No stock

    const result = await redis.evalsha(
      scriptSha,
      2,
      stockKey,
      userLimitKey,
      '1',
      '2',
    );

    expect(result).toBe(-1);
    expect(await redis.get(stockKey)).toBe('0'); // Unchanged (rolled back)
  });

  it('should return -2 (USER_LIMIT_EXCEEDED) when user already at max', async () => {
    await redis.set(stockKey, 10);
    await redis.set(userLimitKey, 2); // User already bought 2

    const result = await redis.evalsha(
      scriptSha,
      2,
      stockKey,
      userLimitKey,
      '1',
      '2', // maxUserPerSku = 2
    );

    expect(result).toBe(-2);
    expect(await redis.get(stockKey)).toBe('10'); // Unchanged
    expect(await redis.get(userLimitKey)).toBe('2'); // Unchanged
  });

  it('should rollback stock when DECRBY goes negative', async () => {
    await redis.set(stockKey, 1); // Only 1 item

    const result = await redis.evalsha(
      scriptSha,
      2,
      stockKey,
      userLimitKey,
      '2', // Want to buy 2 but only 1 available
      '5',
    );

    expect(result).toBe(-1);
    expect(await redis.get(stockKey)).toBe('1'); // Rolled back to 1
  });

  it('should handle concurrent purchases correctly (no oversell)', async () => {
    await redis.set(stockKey, 5); // 5 items

    // Simulate 10 concurrent purchases (each buying 1)
    const promises = Array.from({ length: 10 }, (_, i) => {
      const userKey = `flash:user_limit:${CAMPAIGN_ID}:user-${i}:${SKU_ID}`;
      return redis.evalsha(
        scriptSha,
        2,
        stockKey,
        userKey,
        '1',
        '1',
      );
    });

    const results = await Promise.all(promises);

    // Exactly 5 should succeed, 5 should fail (out of stock)
    const successes = results.filter((r) => r === 1).length;
    const outOfStock = results.filter((r) => r === -1).length;

    expect(successes).toBe(5);
    expect(outOfStock).toBe(5);
    expect(await redis.get(stockKey)).toBe('0'); // Exactly 0, not negative
  });
});
```

### 9.11.2 Campaign Status Machine Unit Tests

```typescript
import {
  canTransitionCampaign,
  getValidNextStatuses,
} from '../helpers/campaign-status-machine';
import { FlashSaleCampaignStatus } from '@prisma/client';

describe('Campaign Status Machine', () => {
  it('should allow DRAFT → SCHEDULED', () => {
    expect(
      canTransitionCampaign(
        FlashSaleCampaignStatus.DRAFT,
        FlashSaleCampaignStatus.SCHEDULED,
      ),
    ).toBe(true);
  });

  it('should allow DRAFT → CANCELLED', () => {
    expect(
      canTransitionCampaign(
        FlashSaleCampaignStatus.DRAFT,
        FlashSaleCampaignStatus.CANCELLED,
      ),
    ).toBe(true);
  });

  it('should NOT allow DRAFT → ACTIVE (skip PRE_WARMING)', () => {
    expect(
      canTransitionCampaign(
        FlashSaleCampaignStatus.DRAFT,
        FlashSaleCampaignStatus.ACTIVE,
      ),
    ).toBe(false);
  });

  it('should NOT allow ACTIVE → CANCELLED (already running)', () => {
    expect(
      canTransitionCampaign(
        FlashSaleCampaignStatus.ACTIVE,
        FlashSaleCampaignStatus.CANCELLED,
      ),
    ).toBe(false);
  });

  it('should NOT allow ENDED → any transition (terminal state)', () => {
    const validNext = getValidNextStatuses(FlashSaleCampaignStatus.ENDED);
    expect(validNext).toEqual([]);
  });
});
```

### 9.11.3 Integration Test: Toàn bộ Flash Sale Flow

```typescript
describe('Flash Sale E2E Flow', () => {
  // This test verifies the complete flow:
  // 1. Admin creates campaign
  // 2. Admin adds items
  // 3. Admin schedules campaign
  // 4. Pre-warm job runs (simulate)
  // 5. Campaign activates
  // 6. User joins queue
  // 7. Queue batch processes (user gets checkout token)
  // 8. User places order (Lua script executes)
  // 9. Campaign ends
  // 10. Reconciliation runs

  it('should handle complete flash sale lifecycle', async () => {
    // Step 1: Create campaign
    const campaign = await request(app.getHttpServer())
      .post('/flash-sale/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Test Flash Sale',
        slug: 'test-flash-sale',
        startTime: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        endTime: new Date(Date.now() + 70 * 60 * 1000).toISOString(),
        maxUserPerSku: 1,
      })
      .expect(201);

    const campaignId = campaign.body.id;

    // Step 2: Add items
    await request(app.getHttpServer())
      .post(`/flash-sale/campaigns/${campaignId}/items`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [
          {
            skuId: testSkuId,
            flashSalePrice: 99000,
            allocatedStock: 5,
          },
        ],
      })
      .expect(201);

    // Step 3-5: Schedule + Pre-warm + Activate (simulate BullMQ jobs)
    await campaignService.scheduleCampaign(campaignId);
    await prewarmService.handlePreWarm({ data: { campaignId } } as any);
    await prewarmService.handleActivate({ data: { campaignId } } as any);

    // Step 6: User joins queue
    const queueResult = await request(app.getHttpServer())
      .post(`/flash-sale/campaigns/${campaignId}/queue/join`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(201);

    expect(queueResult.body.position).toBe(1);

    // Step 7: Process queue batch (simulate)
    await queueService.processQueueBatch(campaignId);

    // Verify checkout token exists
    const tokenExists = await redis.exists(
      `flash:checkout:${campaignId}:${userId}`,
    );
    expect(tokenExists).toBe(1);

    // Step 8: Place order
    const orderResult = await request(app.getHttpServer())
      .post(`/flash-sale/campaigns/${campaignId}/purchase`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        skuId: testSkuId,
        quantity: 1,
        idempotencyKey: 'test-idem-key-1',
      })
      .expect(201);

    expect(orderResult.body.items[0].price).toBe('99000'); // Flash sale price

    // Verify Redis stock decremented
    const remainingStock = await redis.get(
      `flash:stock:${campaignId}:${testSkuId}`,
    );
    expect(remainingStock).toBe('4'); // 5 - 1

    // Verify checkout token consumed
    const tokenAfter = await redis.exists(
      `flash:checkout:${campaignId}:${userId}`,
    );
    expect(tokenAfter).toBe(0); // Deleted

    // Step 9-10: End + Reconcile
    const report = await reconcileService.reconcileCampaign(campaignId);
    expect(report.totalDiscrepancies).toBe(0);
  });
});
```

### 9.11.4 Load Test Script (k6)

```javascript
// k6 load test: flash-sale-load.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '10s', target: 100 },   // Ramp up to 100 users
    { duration: '30s', target: 1000 },   // Ramp up to 1000 users
    { duration: '60s', target: 10000 },  // Peak: 10k concurrent users
    { duration: '10s', target: 0 },      // Ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'], // 95% of requests under 500ms
    http_req_failed: ['rate<0.01'],   // Less than 1% failure rate
  },
};

const BASE_URL = 'http://localhost:3000';
const CAMPAIGN_ID = __ENV.CAMPAIGN_ID || 'test-campaign-id';

export default function () {
  const userId = `user-${__VU}-${__ITER}`; // Unique per virtual user

  // Step 1: Join queue
  const joinRes = http.post(
    `${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}/queue/join`,
    null,
    {
      headers: { Authorization: `Bearer ${getToken(userId)}` },
    },
  );

  check(joinRes, {
    'join queue succeeded': (r) => r.status === 201,
  });

  sleep(1);

  // Step 2: Check position
  const posRes = http.get(
    `${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}/queue/position`,
    {
      headers: { Authorization: `Bearer ${getToken(userId)}` },
    },
  );

  check(posRes, {
    'position check succeeded': (r) => r.status === 200,
  });

  sleep(2);

  // Step 3: Attempt purchase (may fail if not yet called from queue)
  const purchaseRes = http.post(
    `${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}/purchase`,
    JSON.stringify({
      skuId: __ENV.SKU_ID || 'test-sku-id',
      quantity: 1,
      idempotencyKey: `idem-${userId}-${Date.now()}`,
    }),
    {
      headers: {
        Authorization: `Bearer ${getToken(userId)}`,
        'Content-Type': 'application/json',
      },
    },
  );

  check(purchaseRes, {
    'purchase succeeded or expected error': (r) =>
      r.status === 201 || r.status === 400 || r.status === 409,
  });
}
```

---

## Danh sách file cần tạo/sửa

### File MỚI tạo

| File | Vai trò |
|------|---------|
| `backend/prisma/models/flash_sale.prisma` | FlashSaleCampaign + FlashSaleItem models |
| `backend/src/modules/flash-sale/flash-sale.module.ts` | Module registration |
| `backend/src/modules/flash-sale/flash-sale-campaign.service.ts` | Campaign CRUD + lifecycle |
| `backend/src/modules/flash-sale/flash-sale-campaign.controller.ts` | Admin + Public campaign APIs |
| `backend/src/modules/flash-sale/flash-sale-prewarm.service.ts` | BullMQ worker: pre-warm + activate + end |
| `backend/src/modules/flash-sale/flash-sale-queue.service.ts` | Virtual queue: join, position, process batch |
| `backend/src/modules/flash-sale/flash-sale-order.service.ts` | Flash sale checkout: Lua script + DB transaction |
| `backend/src/modules/flash-sale/flash-sale-order.controller.ts` | Queue + Purchase APIs |
| `backend/src/modules/flash-sale/flash-sale-reconcile.service.ts` | Post-campaign stock reconciliation |
| `backend/src/modules/flash-sale/flash-sale.gateway.ts` | Socket.IO gateway for real-time updates |
| `backend/src/modules/flash-sale/lua/flash_purchase.lua` | Lua script: atomic stock decrement + user limit |
| `backend/src/modules/flash-sale/helpers/campaign-status-machine.ts` | Campaign status transition rules |
| `backend/src/modules/flash-sale/helpers/redis-lua-scripts.ts` | Lua script loader + executor |
| `backend/src/modules/flash-sale/guards/flash-sale-rate-limit.guard.ts` | Flash sale specific rate limiting |
| `backend/src/modules/flash-sale/dto/create-campaign.dto.ts` | Campaign creation validation |
| `backend/src/modules/flash-sale/dto/add-flash-sale-items.dto.ts` | Add items validation |
| `backend/src/modules/flash-sale/dto/place-flash-sale-order.dto.ts` | Purchase validation |
| `backend/src/modules/flash-sale/__tests__/lua-script.spec.ts` | Lua script unit tests |
| `backend/src/modules/flash-sale/__tests__/campaign-status-machine.spec.ts` | Status machine unit tests |

### File CẦN SỬA

| File | Thay đổi |
|------|----------|
| `backend/src/app.module.ts` | Import FlashSaleModule |
| `backend/prisma/models/product.prisma` | Thêm relation `FlashSaleItem[]` vào ProductSku |
| `backend/src/main.ts` | Cấu hình RedisIoAdapter cho Socket.IO |
| `backend/package.json` | Thêm dependencies: @nestjs/bullmq, bullmq, socket.io, etc. |
| `backend/.env` | Thêm FLASH_SALE_* env vars |
| `backend/src/config/env.validation.ts` | Validate flash sale env vars |

---

## Thứ tự triển khai

### Sprint 1: Foundation (2-3 ngày)

| Bước | Task | File chính |
|------|------|-----------|
| 1 | Tạo Prisma schema FlashSaleCampaign + FlashSaleItem | `flash_sale.prisma` |
| 2 | Chạy migration `npx prisma migrate dev` | — |
| 3 | Install dependencies (bullmq, socket.io) | `package.json` |
| 4 | Tạo campaign-status-machine helper | `campaign-status-machine.ts` |
| 5 | Tạo DTOs với validation | `dto/*.ts` |
| 6 | Tạo FlashSaleCampaignService | `flash-sale-campaign.service.ts` |
| 7 | Tạo FlashSaleCampaignController | `flash-sale-campaign.controller.ts` |
| 8 | Test: tạo campaign, thêm items, schedule | Manual test via REST client |

### Sprint 2: Core Flash Sale (3-4 ngày)

| Bước | Task | File chính |
|------|------|-----------|
| 9 | Viết Lua script + unit tests | `flash_purchase.lua`, `lua-script.spec.ts` |
| 10 | Tạo RedisLuaScripts helper | `redis-lua-scripts.ts` |
| 11 | Tạo FlashSalePreWarmService | `flash-sale-prewarm.service.ts` |
| 12 | Tạo FlashSaleQueueService | `flash-sale-queue.service.ts` |
| 13 | Tạo FlashSaleOrderService (với compensation) | `flash-sale-order.service.ts` |
| 14 | Tạo FlashSaleOrderController | `flash-sale-order.controller.ts` |
| 15 | Test: toàn bộ flow manually (pre-warm → queue → purchase) | Manual test |

### Sprint 3: Real-time + Polish (2-3 ngày)

| Bước | Task | File chính |
|------|------|-----------|
| 16 | Tạo FlashSaleGateway (Socket.IO) | `flash-sale.gateway.ts` |
| 17 | Cấu hình RedisIoAdapter | `main.ts` |
| 18 | Tạo FlashSaleRateLimitGuard | `flash-sale-rate-limit.guard.ts` |
| 19 | Tạo FlashSaleReconcileService | `flash-sale-reconcile.service.ts` |
| 20 | Tạo FlashSaleModule + register in AppModule | `flash-sale.module.ts` |
| 21 | Integration tests | `__tests__/*.spec.ts` |
| 22 | Load test với k6 | `flash-sale-load.js` |

---

## Pitfalls & Gotchas

### 1. Redis EVALSHA NOSCRIPT Error

**Vấn đề**: Khi Redis restart, script cache bị xoá. `EVALSHA` trả về NOSCRIPT error.

**Giải pháp**: Catch NOSCRIPT error → reload script → retry. Đã triển khai trong `RedisLuaScripts.executeFlashPurchase()`.

### 2. BullMQ Job Deduplication

**Vấn đề**: Admin schedule campaign 2 lần → 2 pre-warm jobs → Redis stock bị reset.

**Giải pháp**: Dùng `jobId` option. BullMQ sẽ reject job nếu trùng jobId. Đã triển khai trong `scheduleCampaign()`.

### 3. Compensation Race Window

**Vấn đề**: Giữa Redis DECRBY (thành công) và DB INSERT (chưa xong), có khoảnh khắc stock đã giảm nhưng order chưa tạo.

**Giải pháp**: Compensation INCRBY trong catch block. Khoảnh khắc race rất ngắn (<10ms). Nếu cần stronger guarantee, dùng saga pattern.

### 4. Socket.IO Memory Leak

**Vấn đề**: `userSockets` Map giữ reference đến disconnected sockets → memory leak.

**Giải pháp**: `handleDisconnect()` xoá socket khỏi Map. Nếu socket disconnect bất thường (network drop), Socket.IO tự gọi `handleDisconnect` sau ping timeout.

### 5. Redis Key TTL không đồng bộ

**Vấn đề**: Stock key TTL = campaign duration + 1h. Nhưng nếu reconciliation chạy muộn hơn 1h → keys đã bị xoá → reconciliation thấy stock = 0 → sai.

**Giải pháp**: Set TTL đủ dài (campaign duration + 3h), hoặc reconciliation chạy ngay khi campaign end (trước khi TTL hết).

### 6. FlashSaleItem unique constraint violation

**Vấn đề**: Admin thêm cùng SKU 2 lần vào campaign → `@@unique([campaignId, skuId])` constraint violation.

**Giải pháp**: Prisma sẽ throw unique constraint error. Catch và trả message rõ ràng: "SKU này đã có trong chiến dịch".

### 7. Queue Processing sau Campaign End

**Vấn đề**: Queue processing repeatable job vẫn chạy sau campaign end → pop users ra nhưng campaign đã ENDED → users nhận checkout token vô dụng.

**Giải pháp**: `processQueueBatch()` check campaign status trước khi pop. Nếu không ACTIVE → return 0 (do nothing). Reconciliation service cũng `removeRepeatableByKey()`.

### 8. Timezone Issues với startTime/endTime

**Vấn đề**: Admin ở timezone UTC+7, nhập "12:00" nhưng server parse là UTC → campaign bắt đầu sai 7 tiếng.

**Giải pháp**: Frontend gửi ISO 8601 string (`2026-04-13T12:00:00+07:00`). Backend parse bằng `new Date(isoString)` — JavaScript tự handle timezone.

### 9. Decimal Precision cho flashSalePrice

**Vấn đề**: JavaScript floating point: `0.1 + 0.2 !== 0.3`. Tính totalPrice sai.

**Giải pháp**: Prisma Decimal(19,4) + VND (đơn vị nguyên, không có xu). Tính toán bằng integer cents hoặc Prisma Decimal, không dùng JavaScript Number cho money.

### 10. Pre-warm cho Campaign quá gần

**Vấn đề**: Admin schedule campaign bắt đầu trong 2 phút → pre-warm offset 5 phút → delay âm → job chạy ngay → campaign chưa sẵn sàng.

**Giải pháp**: `scheduleCampaign()` validate `delayMs > 0`. Nếu campaign quá gần, throw error yêu cầu admin schedule ít nhất 5 phút trước start.

---

## Interview HOT Questions

### Q1: Làm sao xử lý 10.000 concurrent purchases mà không oversell?

**Trả lời mẫu:**

> Chúng tôi sử dụng **Redis Lua Script** để atomic decrement stock. Redis chạy single-threaded,
> Lua script chạy hoàn toàn atomic — không có operation nào xen giữa check stock và decrement.
>
> Cụ thể, Lua script thực hiện 3 bước trong **1 atomic operation**:
> 1. Check user purchase limit (KEYS[2] GET + compare)
> 2. DECRBY stock (KEYS[1])
> 3. Nếu stock < 0, INCRBY rollback → return -1
> 4. Nếu thành công, INCRBY user limit → return 1
>
> Throughput: ~100.000 operations/second, latency <1ms.
>
> Ngoài ra, Virtual Queue đảm bảo PostgreSQL không bị overload — chỉ 50 users/batch được
> phép checkout đồng thời, giữ cho DB connection pool luôn đủ.

### Q2: Tại sao dùng Redis DECRBY thay vì database lock?

**Trả lời mẫu:**

> PostgreSQL `SELECT FOR UPDATE` chỉ xử lý được khoảng 500 transactions/second do row-level
> locking. Với 10.000 concurrent requests, 9.500 transactions phải chờ → timeout cascade →
> connection pool exhausted → system crash.
>
> Redis DECRBY + Lua Script:
> - Không cần lock (Redis single-threaded, Lua atomic)
> - 100.000+ ops/second (gấp 200 lần PostgreSQL lock)
> - Latency <1ms (PostgreSQL lock: 20-50ms)
>
> **Trade-off**: Redis là in-memory, có thể mất data khi crash. Giải quyết bằng Stock
> Reconciliation job sau khi campaign kết thúc — đối soát Redis stock với DB inventory.

### Q3: Virtual Queue giải quyết vấn đề gì?

**Trả lời mẫu:**

> Virtual Queue giải quyết **DB bottleneck**, không phải Redis bottleneck. Redis xử lý
> 100k ops/s dễ dàng, nhưng PostgreSQL không thể INSERT 10.000 orders đồng thời (connection
> pool chỉ 100-200).
>
> Queue hoạt động như **controlled release valve**:
> - 10.000 users join queue (ZADD NX — instant, O(logN))
> - BullMQ job pop 50 users/batch mỗi 5 giây
> - 50 users nhận checkout token qua Socket.IO
> - 50 orders/5s = PostgreSQL xử lý thoải mái
>
> **Trade-off**: User phải chờ thêm. Nhưng đổi lại hệ thống ổn định, tất cả users đều
> có cơ hội mua (FIFO ordering).

### Q4: Lua Script vs Redlock — trade-off?

**Trả lời mẫu:**

> | | Lua Script (DECRBY) | Redlock |
> |--|---------------------|---------|
> | **Use case** | Logic đơn giản (check + decrement) | Logic phức tạp (cần call external APIs trong lock) |
> | **Throughput** | ~100k ops/s | ~10k ops/s |
> | **Lock contention** | Không có | Có — 10k requests tranh nhau 1 lock |
> | **Failure mode** | Script fail → no side effect | Lock stuck → wait timeout |
> | **Complexity** | Phải viết Lua | Dùng thư viện sẵn (ioredis-lock) |
>
> Chúng tôi chọn Lua Script vì Flash Sale chỉ cần **check limit + decrement stock** — logic
> đủ đơn giản để diễn đạt bằng Lua. Không cần lock vì Redis single-threaded + Lua atomic
> đã đảm bảo không có race condition.
>
> Nếu business logic phức tạp hơn (ví dụ: cần gọi external API để verify coupon trước khi
> decrement stock), Lua Script không phù hợp vì **Lua script block Redis** — không thể gọi
> external API từ trong Lua.

### Q5: Pre-warming cần thiết vì sao?

**Trả lời mẫu:**

> Pre-warming giải quyết **thundering herd problem**. Khi campaign bắt đầu, 10.000 users
> đồng loạt truy cập. Nếu data chưa có trong Redis:
>
> - Mỗi request phải đọc DB để lấy stock, campaign info
> - 10.000 DB queries cùng lúc → PostgreSQL crash
>
> Pre-warming nạp data vào Redis **5 phút trước** campaign bắt đầu:
> - `SET flash:stock:{cId}:{skuId} = allocatedStock`
> - `SET flash:campaign:{cId} = JSON metadata`
>
> Khi campaign bắt đầu, 10.000 requests đều đọc từ Redis (O(1), <1ms). DB hoàn toàn
> không bị chạm.
>
> **Tại sao 5 phút?** Đủ thời gian để pre-warm hoàn thành + buffer cho retry nếu fail.
> Không quá sớm (data có thể thay đổi giữa pre-warm và start).

### Q6: Nếu Redis crash giữa campaign, hệ thống xử lý thế nào?

**Trả lời mẫu:**

> Đây là worst-case scenario. Nếu Redis crash:
>
> 1. **Tất cả flash sale operations fail** — Lua script không chạy được
> 2. **Campaign thực tế dừng** — users không thể mua
> 3. **Không mất dữ liệu đã commit vào DB** — orders đã tạo vẫn an toàn
>
> Quy trình phục hồi:
> 1. Redis restart (Redis persistent: RDB snapshot + AOF)
> 2. Chạy **re-prewarm** — nạp lại data từ DB vào Redis
> 3. Điều chỉnh stock: `allocatedStock - dbSoldCount = remaining stock`
> 4. Resume campaign
>
> **Cải thiện**: Dùng Redis Sentinel hoặc Redis Cluster cho high availability. Khi master
> crash, sentinel tự promote slave lên master trong vài giây.

### Q7: Làm sao đảm bảo 1 user chỉ mua được N sản phẩm?

**Trả lời mẫu:**

> Check diễn ra ở **2 layer**:
>
> **Layer 1 — Redis Lua Script (real-time)**:
> ```lua
> local currentLimit = tonumber(redis.call('GET', KEYS[2]) or '0')
> if currentLimit + tonumber(ARGV[1]) > tonumber(ARGV[2]) then
>   return -2 -- USER_LIMIT_EXCEEDED
> end
> ```
> Key `flash:user_limit:{campaignId}:{userId}:{skuId}` track số lượng đã mua.
> Check và increment trong cùng Lua script → atomic, không race condition.
>
> **Layer 2 — Queue (structural)**:
> `ZADD NX` — mỗi user chỉ có 1 vị trí trong queue. Checkout token single-use (DEL sau order).
>
> **Layer 3 — DB constraint (safety net)**:
> `FlashSaleItem.soldCount` <= `allocatedStock` — reconciliation sẽ detect nếu có vượt quá.

### Q8: Idempotency key hoạt động thế nào trong Flash Sale?

**Trả lời mẫu:**

> Khi user nhấn "Mua ngay", frontend generate 1 `idempotencyKey` (UUID) và gửi kèm request.
>
> **Nếu request thành công**: Order được tạo với `idempotencyKey` unique.
>
> **Nếu network timeout**: User refresh page → frontend gửi lại request **cùng idempotencyKey**.
> Backend check: `findUnique({ where: { idempotencyKey } })` → thấy order đã tồn tại → trả
> về order cũ thay vì tạo mới.
>
> Không có idempotency → user refresh 3 lần → 3 orders → mua 3 cái nhưng chỉ muốn mua 1.
>
> Implementation:
> ```typescript
> if (idempotencyKey) {
>   const existingOrder = await this.prisma.order.findUnique({
>     where: { idempotencyKey },
>   });
>   if (existingOrder) return existingOrder; // Return cached result
> }
> ```

### Q9: Tại sao không dùng message queue (RabbitMQ/Kafka) thay cho Redis Queue?

**Trả lời mẫu:**

> Message queue (RabbitMQ, Kafka) phù hợp cho **asynchronous processing** — producer gửi
> message, consumer xử lý bất đồng bộ. Nhưng Flash Sale queue cần:
>
> 1. **FIFO ordering có position** — User cần biết "bạn đang ở vị trí #347". RabbitMQ không
>    hỗ trợ "xem vị trí trong queue" — consumer chỉ có thể `ack` hoặc `nack`.
>
> 2. **O(logN) position lookup** — Redis ZRANK trả về position trong <1ms. Với RabbitMQ,
>    phải duy trì counter riêng.
>
> 3. **Deduplication** — Redis ZADD NX tự reject duplicate. RabbitMQ cần deduplication plugin
>    hoặc custom logic.
>
> 4. **Batch pop** — Redis ZPOPMIN count. RabbitMQ prefetch ≠ batch pop.
>
> **Kết luận**: Redis Sorted Set được thiết kế cho chính xác use case này. RabbitMQ/Kafka
> phù hợp hơn cho event-driven processing (order.placed → notification, order.shipped → email).

### Q10: Stock Reconciliation có thể miss trường hợp nào?

**Trả lời mẫu:**

> Reconciliation so sánh `allocatedStock - redisRemainingStock` (Redis) với `soldCount` (DB).
> Có thể miss nếu:
>
> 1. **Redis key đã bị TTL xoá** trước khi reconciliation chạy → `redisRemainingStock = 0` →
>    tính sai `redisSoldCount`. Giải pháp: set TTL đủ dài hoặc reconciliation chạy ngay.
>
> 2. **In-flight orders** — Lua script đã DECRBY nhưng DB transaction chưa commit → Redis
>    nói "đã bán" nhưng DB chưa ghi nhận. Giải pháp: đợi 1-2 phút sau campaign end trước
>    khi reconcile (cho in-flight orders commit xong).
>
> 3. **Compensation INCRBY** chạy nhưng order tương ứng vẫn tồn tại trong DB (edge case khi
>    DB commit thành công nhưng ứng dụng crash trước khi return). Giải pháp: reconciliation
>    nên đếm actual orders trong DB (`COUNT(*) WHERE campaignId AND status != CANCELLED`) thay
>    vì chỉ dựa vào `soldCount` field.
>
> Reconciliation là **safety net**, không phải 100% perfect. Nhưng discrepancy thường rất nhỏ
> (0-2 items) và dễ correct manually nếu cần.
