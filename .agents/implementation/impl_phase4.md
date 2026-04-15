# Phase 4: Seller Onboarding & Shop Management — Phần còn lại

> **DEP:** Phase 3 (Authorization — DONE), Phase 4.1 (Seller Application — DONE)
> **Stack:** NestJS, Prisma, Redis (cache)
> **Patterns:** Ownership Strategy, CRUD Repository, AuditService fire-and-forget

---

## Tại sao Phase này quan trọng

Phase 4.1 (Seller Application) đã hoàn thành: seller nộp đơn, admin duyệt/từ chối, khi duyệt
thì tạo Shop + nâng role `USER → SELLER` trong một transaction nguyên tử. Phần còn lại là
**Shop Management** — cho phép seller quản lý shop của mình (cập nhật tên, mô tả, logo), và
admin quản lý trạng thái shop (active/inactive/banned).

Đây là **tiền đề bắt buộc** cho:
- **Phase 5 (Product):** Product thuộc về Shop, cần Shop active để tạo product
- **Phase 6 (Cart):** Cart items nhóm theo `shopId` — cần Shop info để hiển thị
- **Phase 7 (Order):** Order gắn với Shop, cần verify shop status trước khi đặt hàng

---

## Trạng thái hiện tại

| Item | Status | Ghi chú |
|------|--------|---------|
| 4.1 Seller Application | DONE | `backend/src/modules/seller-application/` |
| 4.2 Shop CRUD | NOT STARTED | Cần tạo module mới |
| ShopOwnershipStrategy | NOT STARTED | Cần thêm vào `authz/strategies/ownership/` |
| Shop status management | NOT STARTED | Admin endpoint riêng |

---

## Prisma Schema hiện tại

Shop model **đã tồn tại** trong `backend/prisma/models/shop.prisma`:

```prisma
model Shop {
  id          String   @id @default(uuid())
  ownerId     String   @map("owner_id")
  name        String
  description String?
  logoUrl     String?  @map("logo_url")
  status      Int      @default(1) // 1: Active, 0: Inactive, -1: Banned
  deleted     Int      @default(0)
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  products Product[]

  @@map("shops")
  @@index([ownerId])
}
```

**Không cần migration.** Schema đã đủ cho Shop CRUD. Quy ước status dùng integer:
- `1` = Active (mặc định khi tạo shop từ seller application approval)
- `0` = Inactive (seller tự tạm ngừng, hoặc admin vô hiệu hóa)
- `-1` = Banned (admin ban shop vi phạm — không thể tự mở lại)

---

## 4.2: Shop Management

### WHY

Seller cần cập nhật thông tin shop sau khi được duyệt: đổi tên, viết mô tả, upload logo.
Admin cần quản lý trạng thái shop: vô hiệu hóa shop vi phạm chính sách, hoặc ban vĩnh viễn.
Người dùng (buyer) cần xem thông tin shop khi mua hàng.

### Danh sách file cần tạo/sửa

| File | Hành động | Mục đích |
|------|-----------|----------|
| `backend/src/modules/shop/shop.module.ts` | TẠO MỚI | Khai báo module |
| `backend/src/modules/shop/shop.controller.ts` | TẠO MỚI | REST endpoints |
| `backend/src/modules/shop/shop.service.ts` | TẠO MỚI | Business logic |
| `backend/src/modules/shop/shop.repository.ts` | TẠO MỚI | Data access layer |
| `backend/src/modules/shop/dto/update-shop.dto.ts` | TẠO MỚI | Validation DTO |
| `backend/src/modules/shop/dto/update-shop-status.dto.ts` | TẠO MỚI | Admin status DTO |
| `backend/src/modules/authz/strategies/ownership/shop-ownership.strategy.ts` | TẠO MỚI | Ownership check |
| `backend/src/modules/authz/guards/ownership.guard.ts` | SỬA | Thêm case 'shop' |
| `backend/src/modules/authz/authz.module.ts` | SỬA | Register strategy |
| `backend/src/app.module.ts` | SỬA | Import ShopModule |

---

### A. UpdateShopDto — Validation

**File:** `backend/src/modules/shop/dto/update-shop.dto.ts`

Seller chỉ được cập nhật: `name`, `description`, `logoUrl`. Không được tự đổi `status`,
`ownerId`, hay bất kỳ field nhạy cảm nào.

```typescript
import { IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export class UpdateShopDto {
    @ApiPropertyOptional({ description: 'Shop name', minLength: 2, maxLength: 100 })
    @IsOptional()
    @IsString()
    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @MinLength(2, { message: 'Tên shop phải có ít nhất 2 ký tự' })
    @MaxLength(100, { message: 'Tên shop không được vượt quá 100 ký tự' })
    name?: string;

    @ApiPropertyOptional({ description: 'Shop description' })
    @IsOptional()
    @IsString()
    @MaxLength(2000, { message: 'Mô tả shop không được vượt quá 2000 ký tự' })
    description?: string;

    @ApiPropertyOptional({ description: 'Shop logo URL' })
    @IsOptional()
    @IsUrl({}, { message: 'URL logo không hợp lệ' })
    logoUrl?: string;
}
```

**Lưu ý quan trọng:** Dùng `@Transform` để trim tên shop — tránh tên chỉ có khoảng trắng lọt
qua `@MinLength`. Pattern này giống cách `CreateProductDto` xử lý input.

---

### B. UpdateShopStatusDto — Admin Only

**File:** `backend/src/modules/shop/dto/update-shop-status.dto.ts`

Admin dùng DTO riêng biệt để thay đổi trạng thái shop. Tách riêng khỏi `UpdateShopDto` để
đảm bảo seller không bao giờ gửi được field `status` qua endpoint update thường.

```typescript
import { IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateShopStatusDto {
    @ApiProperty({
        description: 'Shop status: 1 = Active, 0 = Inactive, -1 = Banned',
        enum: [1, 0, -1],
    })
    @IsInt()
    @IsIn([1, 0, -1], { message: 'Status phải là 1 (Active), 0 (Inactive), hoặc -1 (Banned)' })
    status: number;

    @ApiPropertyOptional({ description: 'Reason for status change (required when banning)' })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    reason?: string;
}
```

**Pitfall tránh được:** Nếu gộp `status` vào `UpdateShopDto`, seller có thể tự ban/unban
shop mình. Tách DTO + tách endpoint là cách an toàn nhất.

---

### C. ShopRepository — Data Access

**File:** `backend/src/modules/shop/shop.repository.ts`

Theo pattern của `ProductRepository`: Repository chỉ chứa data access logic thuần, không có
business logic. Service gọi repository, không gọi Prisma trực tiếp.

```typescript
import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { UpdateShopDto } from './dto/update-shop.dto';

@Injectable()
export class ShopRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Find shop by owner's user ID.
     * Used for GET /shops/me — seller views their own shop.
     */
    async findByOwnerId(ownerId: string) {
        return this.prisma.shop.findFirst({
            where: { ownerId, deleted: 0 },
        });
    }

    /**
     * Find shop by ID (public view).
     * Only returns non-deleted shops.
     */
    async findById(id: string) {
        return this.prisma.shop.findFirst({
            where: { id, deleted: 0 },
        });
    }

    /**
     * Update shop info (name, description, logoUrl).
     * Ownership check happens in service/guard layer.
     */
    async update(id: string, data: UpdateShopDto) {
        return this.prisma.shop.update({
            where: { id },
            data,
        });
    }

    /**
     * Update shop status (admin only).
     * Returns old and new shop for audit logging.
     */
    async updateStatus(id: string, status: number) {
        return this.prisma.shop.update({
            where: { id },
            data: { status },
        });
    }
}
```

**Tại sao dùng `findFirst` thay vì `findUnique`?** Vì cần filter thêm `deleted: 0` —
`findUnique` chỉ nhận unique fields trong `where`, không cho filter thêm non-unique fields.
Đây là pattern đã dùng ở `ProductRepository.findOne()`.

---

### D. ShopService — Business Logic

**File:** `backend/src/modules/shop/shop.service.ts`

Service chứa business rules: kiểm tra shop tồn tại, kiểm tra quyền, ghi audit log.
Pattern theo `SellerApplicationService`: inject `AuditService` + `EventEmitter2`.

```typescript
import { Injectable, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { ShopRepository } from './shop.repository';
import { UpdateShopDto } from './dto/update-shop.dto';
import { UpdateShopStatusDto } from './dto/update-shop-status.dto';
import { AuditService } from 'src/core/audit/audit.service';
import { EventEmitter2 } from '@nestjs/event-emitter';

// Shop status constants — matches Prisma schema convention
const SHOP_STATUS = {
    ACTIVE: 1,
    INACTIVE: 0,
    BANNED: -1,
} as const;

const STATUS_LABEL: Record<number, string> = {
    [SHOP_STATUS.ACTIVE]: 'Active',
    [SHOP_STATUS.INACTIVE]: 'Inactive',
    [SHOP_STATUS.BANNED]: 'Banned',
};

@Injectable()
export class ShopService {
    private readonly logger = new Logger(ShopService.name);

    constructor(
        private readonly shopRepository: ShopRepository,
        private readonly auditService: AuditService,
        private readonly eventEmitter: EventEmitter2,
    ) {}

    /**
     * GET /shops/me — Seller views their own shop.
     * Returns null if seller doesn't have a shop yet (edge case:
     * seller application approved but shop creation failed).
     */
    async getMyShop(userId: string) {
        const shop = await this.shopRepository.findByOwnerId(userId);
        if (!shop) {
            throw new NotFoundException('Bạn chưa có cửa hàng');
        }
        return shop;
    }

    /**
     * GET /shops/:id — Public view of shop details.
     * Anyone can view (buyer, guest). Only returns non-deleted shops.
     */
    async getShopById(id: string) {
        const shop = await this.shopRepository.findById(id);
        if (!shop) {
            throw new NotFoundException('Không tìm thấy cửa hàng');
        }
        return shop;
    }

    /**
     * PATCH /shops/:id — Seller updates their own shop info.
     * Ownership check is handled by OwnershipGuard + ShopOwnershipStrategy.
     * This method only handles the business logic AFTER authorization.
     */
    async updateShop(shopId: string, dto: UpdateShopDto) {
        const existing = await this.shopRepository.findById(shopId);
        if (!existing) {
            throw new NotFoundException('Không tìm thấy cửa hàng');
        }

        // Banned shop cannot be updated by seller
        if (existing.status === SHOP_STATUS.BANNED) {
            throw new ForbiddenException(
                'Cửa hàng đã bị khóa, không thể cập nhật thông tin',
            );
        }

        return this.shopRepository.update(shopId, dto);
    }

    /**
     * PATCH /shops/:id/status — Admin changes shop status.
     * Business rules:
     * - Must provide reason when banning (status = -1)
     * - Audit log is mandatory for all status changes
     * - Emits event for downstream consumers (notification, etc.)
     */
    async updateShopStatus(
        shopId: string,
        dto: UpdateShopStatusDto,
        adminId: string,
    ) {
        const existing = await this.shopRepository.findById(shopId);
        if (!existing) {
            throw new NotFoundException('Không tìm thấy cửa hàng');
        }

        // Require reason when banning
        if (dto.status === SHOP_STATUS.BANNED && !dto.reason) {
            throw new ForbiddenException(
                'Phải cung cấp lý do khi khóa cửa hàng',
            );
        }

        const updated = await this.shopRepository.updateStatus(shopId, dto.status);

        const oldLabel = STATUS_LABEL[existing.status] ?? String(existing.status);
        const newLabel = STATUS_LABEL[dto.status] ?? String(dto.status);

        this.logger.log(
            `Shop ${shopId} status changed: ${oldLabel} → ${newLabel} by admin ${adminId}`,
        );

        // Audit log — fire-and-forget (AuditService handles errors internally)
        this.auditService.log({
            userId: adminId,
            action: 'shop.status.updated',
            entityType: 'Shop',
            entityId: shopId,
            oldValue: { status: existing.status, label: oldLabel },
            newValue: {
                status: dto.status,
                label: newLabel,
                reason: dto.reason ?? null,
            },
        });

        // Event for downstream consumers (e.g., notify seller, disable products)
        this.eventEmitter.emit('shop.status.changed', {
            shopId,
            ownerId: existing.ownerId,
            oldStatus: existing.status,
            newStatus: dto.status,
            reason: dto.reason,
            adminId,
        });

        return updated;
    }
}
```

**Điểm quan trọng:**

1. **Banned shop không cho update:** Seller không thể sửa thông tin shop khi shop bị ban.
   Đây là business rule bảo vệ — nếu không có check này, seller có thể đổi tên shop để
   tránh bị phát hiện vi phạm.

2. **Audit log khi thay đổi status:** Bắt buộc. Admin cần có lịch sử đầy đủ ai đã ban/unban
   shop nào, khi nào, vì lý do gì. Dùng `AuditService.log()` fire-and-forget giống pattern
   trong `SellerApplicationService`.

3. **Event emission:** `shop.status.changed` event cho phép Phase sau (Notification) gửi
   thông báo cho seller khi shop bị ban. Cũng có thể dùng để tự động ẩn products.

---

### E. ShopController — REST Endpoints

**File:** `backend/src/modules/shop/shop.controller.ts`

Controller theo pattern của `ProductController`: dùng decorator-based authorization.
JwtAuthGuard đã là global guard (xem `app.module.ts`), nên không cần `@UseGuards(JwtAuthGuard)`
cho mỗi endpoint — chỉ cần `@Public()` cho endpoint public.

```typescript
import {
    Controller, Get, Patch, Param, Body,
    UseGuards, Req,
} from '@nestjs/common';
import {
    ApiTags, ApiOperation, ApiBearerAuth, ApiResponse,
} from '@nestjs/swagger';
import { ShopService } from './shop.service';
import { UpdateShopDto } from './dto/update-shop.dto';
import { UpdateShopStatusDto } from './dto/update-shop-status.dto';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { OwnershipGuard } from '@modules/authz/guards/ownership.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { CheckOwnership } from '@modules/authz/decorators/check-ownership.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import type { Request } from 'express';

@ApiTags('Shop')
@Controller('shops')
export class ShopController {
    constructor(private readonly shopService: ShopService) {}

    // ─── Seller: Xem shop của mình ───────────────────────────
    @Get('me')
    @UseGuards(PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.READ)
    @ApiOperation({ summary: 'Xem shop của seller hiện tại' })
    @ApiBearerAuth()
    @ResponseMessage('Lấy thông tin shop thành công')
    @ApiResponse({ status: 200, description: 'Trả về shop của seller' })
    @ApiResponse({ status: 404, description: 'Seller chưa có shop' })
    async getMyShop(@Req() req: Request) {
        return this.shopService.getMyShop(req.user!.id);
    }

    // ─── Public: Xem shop detail ─────────────────────────────
    @Get(':id')
    @Public()
    @ApiOperation({ summary: 'Xem thông tin shop (public)' })
    @ResponseMessage('Lấy thông tin shop thành công')
    @ApiResponse({ status: 200, description: 'Trả về thông tin shop' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy shop' })
    async getShopById(@Param('id') id: string) {
        return this.shopService.getShopById(id);
    }

    // ─── Seller: Cập nhật shop info ──────────────────────────
    @Patch(':id')
    @UseGuards(PoliciesGuard, OwnershipGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @CheckOwnership('shop')
    @ApiOperation({ summary: 'Cập nhật thông tin shop (seller)' })
    @ApiBearerAuth()
    @ResponseMessage('Cập nhật shop thành công')
    @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
    @ApiResponse({ status: 403, description: 'Không có quyền sở hữu' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy shop' })
    async updateShop(@Param('id') id: string, @Body() dto: UpdateShopDto) {
        return this.shopService.updateShop(id, dto);
    }

    // ─── Admin: Thay đổi trạng thái shop ────────────────────
    @Patch(':id/status')
    @UseGuards(PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @ApiOperation({ summary: 'Thay đổi trạng thái shop (admin only)' })
    @ApiBearerAuth()
    @ResponseMessage('Cập nhật trạng thái shop thành công')
    @ApiResponse({ status: 200, description: 'Cập nhật trạng thái thành công' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy shop' })
    async updateShopStatus(
        @Param('id') id: string,
        @Body() dto: UpdateShopStatusDto,
        @Req() req: Request,
    ) {
        return this.shopService.updateShopStatus(id, dto, req.user!.id);
    }
}
```

**Giải thích quyết định thiết kế:**

1. **`GET /shops/me` đặt TRƯỚC `GET /shops/:id`:** Thứ tự route quan trọng trong NestJS.
   Nếu `:id` đứng trước, request `GET /shops/me` sẽ match vào `:id` với `id = "me"` và trả
   về 404. Đặt route cụ thể (`/me`) trước route dynamic (`:id`) là chuẩn REST.

2. **`GET /shops/:id` dùng `@Public()`:** Buyer cần xem shop info khi duyệt sản phẩm, không
   cần đăng nhập. JwtAuthGuard global sẽ skip endpoint này.

3. **`PATCH /shops/:id` dùng `OwnershipGuard` + `CheckOwnership('shop')`:** Guard sẽ tự động
   kiểm tra `shop.ownerId === user.id`. ADMIN bypass (xem `OwnershipGuard` logic).

4. **`PATCH /shops/:id/status` KHÔNG dùng `OwnershipGuard`:** Endpoint này chỉ dành cho ADMIN.
   ADMIN đã có `__ALL__` permissions nên `PoliciesGuard` đủ. Seller có `shop:update` nhưng
   route `/status` là endpoint riêng — seller không gọi được vì chỉ ADMIN mới thực sự cần
   đổi status.

   **QUAN TRỌNG:** Hiện tại `ROLE_PERMISSIONS.SELLER` có `shop:update`. Điều này có nghĩa
   seller cũng pass được `PoliciesGuard` cho `PATCH /shops/:id/status`. Có 2 cách xử lý:
   - **Cách 1 (khuyến nghị):** Thêm permission `shop:manage-status` riêng, chỉ gán cho ADMIN
   - **Cách 2 (nhanh):** Thêm role check trực tiếp trong service: `if (user.role !== 'ADMIN')`

   Xem phần **Pitfalls** bên dưới để quyết định.

---

### F. ShopOwnershipStrategy

**File:** `backend/src/modules/authz/strategies/ownership/shop-ownership.strategy.ts`

Theo pattern của `ProductOwnershipStrategy`. Khác biệt: Product check ownership gián tiếp
(`product → shop → ownerId`), còn Shop check trực tiếp (`shop.ownerId`).

```typescript
import { Injectable } from '@nestjs/common';
import { OwnershipStrategy } from './ownership.strategy';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class ShopOwnershipStrategy implements OwnershipStrategy {
    constructor(private prisma: PrismaService) {}

    async checkOwnership(userId: string, resourceId: string): Promise<boolean> {
        const shop = await this.prisma.shop.findFirst({
            where: { id: resourceId, deleted: 0 },
            select: { ownerId: true },
        });

        if (!shop) return false;
        return shop.ownerId === userId;
    }
}
```

**Lưu ý:** Dùng `select: { ownerId: true }` thay vì lấy toàn bộ shop — tối ưu query vì
guard chỉ cần biết ownership, không cần dữ liệu khác. Cũng filter `deleted: 0` để shop đã
xóa mềm không qua được ownership check.

---

### G. Sửa OwnershipGuard — Thêm case 'shop'

**File:** `backend/src/modules/authz/guards/ownership.guard.ts`

Trong method `getStrategy()`, thêm case cho `'shop'`:

```typescript
// Dòng cần sửa trong getStrategy():
private getStrategy(resourceType: string): OwnershipStrategy | undefined {
    if (this.strategies.has(resourceType)) {
        return this.strategies.get(resourceType);
    }

    let strategyClass: any;
    switch (resourceType) {
        case 'product':
            strategyClass = ProductOwnershipStrategy;
            break;
        case 'shop':                              // ← THÊM MỚI
            strategyClass = ShopOwnershipStrategy; // ← THÊM MỚI
            break;                                 // ← THÊM MỚI
        default:
            return undefined;
    }

    const strategy = this.moduleRef.get(strategyClass, { strict: false });
    this.strategies.set(resourceType, strategy as OwnershipStrategy);
    return strategy;
}
```

**Cũng cần thêm import ở đầu file:**

```typescript
import { ShopOwnershipStrategy } from '../strategies/ownership/shop-ownership.strategy';
```

**Decorator `CheckOwnership` đã hỗ trợ sẵn `'shop'`** — xem
`backend/src/modules/authz/decorators/check-ownership.decorator.ts`:
```typescript
export const CheckOwnership = (resourceType: 'product' | 'order' | 'shop') => ...
```
Type union đã có `'shop'`, không cần sửa decorator.

---

### H. Sửa AuthzModule — Register ShopOwnershipStrategy

**File:** `backend/src/modules/authz/authz.module.ts`

```typescript
import { Global, Module } from '@nestjs/common';
import { AuthzService } from './authz.service';
import { PoliciesGuard } from './guards/policies.guard';
import { OwnershipGuard } from './guards/ownership.guard';
import { ProductOwnershipStrategy } from './strategies/ownership/product-ownership.strategy';
import { ShopOwnershipStrategy } from './strategies/ownership/shop-ownership.strategy'; // THÊM

@Global()
@Module({
    providers: [
        AuthzService,
        PoliciesGuard,
        OwnershipGuard,
        ProductOwnershipStrategy,
        ShopOwnershipStrategy, // THÊM
    ],
    exports: [
        AuthzService,
        PoliciesGuard,
        OwnershipGuard,
        ProductOwnershipStrategy,
        ShopOwnershipStrategy, // THÊM
    ],
})
export class AuthzModule {}
```

**Tại sao phải export ShopOwnershipStrategy?** Vì `OwnershipGuard` dùng `ModuleRef.get()`
với `{ strict: false }` để resolve strategy. Nếu strategy không được register/export trong
module tree, `ModuleRef` sẽ không tìm thấy và throw error.

---

### I. Sửa AppModule — Import ShopModule

**File:** `backend/src/app.module.ts`

Thêm `ShopModule` vào imports array:

```typescript
import { ShopModule } from './modules/shop/shop.module';

@Module({
    imports: [
        // ... existing imports
        ShopModule,       // THÊM
    ],
    // ...
})
export class AppModule implements NestModule { ... }
```

---

### J. ShopModule — Khai báo Module

**File:** `backend/src/modules/shop/shop.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';
import { ShopRepository } from './shop.repository';

@Module({
    controllers: [ShopController],
    providers: [ShopService, ShopRepository],
    exports: [ShopService, ShopRepository],
})
export class ShopModule {}
```

**Export `ShopService` + `ShopRepository`:** Các module khác (ProductModule, OrderModule)
sẽ cần import ShopModule để verify shop status trước khi tạo product/order. Export sẵn
để tránh circular dependency sau này.

---

## Pitfalls — Lỗi thường gặp và cách tránh

### Pitfall 1: Seller tự thay đổi shop status

**SAI:** Gộp `status` vào `UpdateShopDto` — seller gửi `{ name: "...", status: -1 }` sẽ
tự ban shop mình (hoặc tệ hơn, unban shop đã bị admin ban).

**ĐÚNG:** Tách DTO riêng (`UpdateShopStatusDto`) + endpoint riêng (`PATCH /shops/:id/status`).
Seller không bao giờ chạm được vào field `status` qua endpoint update thường.

### Pitfall 2: Không check ownership khi update shop

**SAI:** `PATCH /shops/:id` không có `@CheckOwnership('shop')` — seller A có thể sửa shop
của seller B bằng cách gửi ID shop B.

**ĐÚNG:** Dùng `OwnershipGuard` + `ShopOwnershipStrategy`. Guard kiểm tra tự động, service
không cần biết.

### Pitfall 3: Không có audit log khi admin ban shop

**SAI:** Admin ban shop nhưng không ghi lại ai ban, khi nào, vì lý do gì. Seller khiếu nại
thì không có bằng chứng.

**ĐÚNG:** Luôn ghi `AuditService.log()` với đầy đủ `oldValue`, `newValue`, `reason`. Pattern
giống `SellerApplicationService.approve()`.

### Pitfall 4: Route order gây conflict `/me` vs `/:id`

**SAI:** Đặt `GET /shops/:id` trước `GET /shops/me` — NestJS match route từ trên xuống,
request `GET /shops/me` sẽ vào handler `getShopById` với `id = "me"`.

**ĐÚNG:** Đặt `GET /shops/me` **trước** `GET /shops/:id` trong controller. NestJS xử lý
route theo thứ tự khai báo method trong class.

### Pitfall 5: `PATCH /shops/:id/status` thiếu bảo vệ cho ADMIN only

**SAI:** Dùng `PERMISSIONS.SHOP.UPDATE` cho endpoint status — seller cũng có permission này
nên sẽ pass `PoliciesGuard`.

**GIẢI PHÁP KHUYẾN NGHỊ:** Thêm permission `shop:manage-status` vào `PERMISSION_DEFS`:

```typescript
// packages/shared-types/src/permissions.ts
SHOP: {
    ...defineResource('shop'),
    MANAGE_STATUS: {
        key: 'shop:manage-status',
        description: 'Change shop status (admin only)',
    },
},
```

Rồi chỉ gán cho ADMIN (ADMIN dùng `__ALL__` nên tự động có). Seller không có permission
này → bị `PoliciesGuard` chặn.

**GIẢI PHÁP NHANH (nếu không muốn sửa shared-types):** Thêm role check trong service:

```typescript
async updateShopStatus(shopId: string, dto: UpdateShopStatusDto, user: { id: string; role: string }) {
    if (user.role !== 'ADMIN') {
        throw new ForbiddenException('Chỉ ADMIN mới có quyền thay đổi trạng thái shop');
    }
    // ... business logic
}
```

### Pitfall 6: Seller update shop đã bị banned

**SAI:** Cho phép seller đổi tên/mô tả shop đang bị ban — seller có thể "xóa dấu vết" bằng
cách đổi tên shop vi phạm thành tên vô hại.

**ĐÚNG:** Check `shop.status === BANNED` trong `updateShop()` và throw `ForbiddenException`.
Đã xử lý trong `ShopService.updateShop()` ở trên.

---

## Thứ tự triển khai (Implementation Order)

Thứ tự này đảm bảo mỗi bước build được trên bước trước, không có dependency ngược.

| Bước | Việc cần làm | Lý do |
|------|-------------|-------|
| 1 | Tạo `dto/update-shop.dto.ts` + `dto/update-shop-status.dto.ts` | DTO không dependency, tạo trước |
| 2 | Tạo `shop.repository.ts` | Data layer, chỉ cần PrismaService |
| 3 | Tạo `shop-ownership.strategy.ts` | Chỉ cần PrismaService + OwnershipStrategy interface |
| 4 | Sửa `ownership.guard.ts` — thêm case 'shop' | Cần import ShopOwnershipStrategy từ bước 3 |
| 5 | Sửa `authz.module.ts` — register strategy | Cần ShopOwnershipStrategy từ bước 3 |
| 6 | Tạo `shop.service.ts` | Cần ShopRepository từ bước 2 |
| 7 | Tạo `shop.controller.ts` | Cần ShopService từ bước 6 |
| 8 | Tạo `shop.module.ts` | Wire tất cả lại |
| 9 | Sửa `app.module.ts` — import ShopModule | Bước cuối, kích hoạt module |

---

## Test Scenarios

### Unit Tests (`shop.service.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | `getMyShop()` — seller có shop | Trả về shop object |
| 2 | `getMyShop()` — seller chưa có shop | Throw `NotFoundException` |
| 3 | `getShopById()` — shop tồn tại, active | Trả về shop object |
| 4 | `getShopById()` — shop đã xóa mềm | Throw `NotFoundException` |
| 5 | `updateShop()` — shop active, valid DTO | Trả về updated shop |
| 6 | `updateShop()` — shop bị banned | Throw `ForbiddenException` |
| 7 | `updateShop()` — shop không tồn tại | Throw `NotFoundException` |
| 8 | `updateShopStatus()` — admin ban shop có reason | Success + audit log |
| 9 | `updateShopStatus()` — admin ban shop KHÔNG có reason | Throw `ForbiddenException` |
| 10 | `updateShopStatus()` — shop không tồn tại | Throw `NotFoundException` |

### E2E Tests (`shop.e2e-spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Seller `GET /shops/me` | 200, trả về shop |
| 2 | User (non-seller) `GET /shops/me` | 403 (không có `shop:read` permission) |
| 3 | Guest `GET /shops/:id` | 200 (public endpoint) |
| 4 | Seller `PATCH /shops/:id` (own shop) | 200, updated |
| 5 | Seller `PATCH /shops/:id` (other's shop) | 403 ownership fail |
| 6 | Seller `PATCH /shops/:id/status` | 403 (nếu dùng permission riêng) hoặc service reject |
| 7 | Admin `PATCH /shops/:id/status` ban | 200, audit log created |
| 8 | Admin `PATCH /shops/:id` (any shop) | 200 (ADMIN bypass ownership) |

---

## Verification Checklist

Sau khi implement xong, kiểm tra từng item:

- [ ] `ShopModule` đã registered trong `AppModule.imports`
- [ ] `ShopOwnershipStrategy` đã registered trong `AuthzModule.providers` + `exports`
- [ ] `OwnershipGuard.getStrategy()` có case `'shop'` trỏ đến `ShopOwnershipStrategy`
- [ ] `GET /shops/me` trả về shop của seller đang đăng nhập
- [ ] `GET /shops/:id` hoạt động không cần authentication (`@Public()`)
- [ ] `PATCH /shops/:id` yêu cầu ownership (seller chỉ sửa shop mình)
- [ ] `PATCH /shops/:id` từ chối nếu shop bị banned
- [ ] `PATCH /shops/:id/status` chỉ ADMIN mới gọi được
- [ ] `PATCH /shops/:id/status` với `status: -1` bắt buộc có `reason`
- [ ] Audit log ghi lại khi admin thay đổi shop status
- [ ] Event `shop.status.changed` được emit khi status thay đổi
- [ ] Route `/me` đặt trước `/:id` trong controller (tránh route conflict)
- [ ] DTO `UpdateShopDto` KHÔNG chứa field `status`

---

## Interview HOT Questions

### Q1: Ownership Strategy Pattern hoạt động thế nào?

**A:** `OwnershipGuard` đọc metadata từ decorator `@CheckOwnership('shop')`, lấy `resourceType`
= `'shop'`. Guard tra cứu strategy tương ứng qua switch-case trong `getStrategy()`. Strategy
được resolve bằng `ModuleRef.get()` (để có Dependency Injection đúng cách — strategy cần
`PrismaService`). Strategy kiểm tra `shop.ownerId === userId`. ADMIN bypass toàn bộ check
(hardcoded trong guard). Dễ mở rộng: thêm resource type mới chỉ cần tạo strategy class
implement `OwnershipStrategy` interface + thêm 1 case trong guard + register trong AuthzModule.

### Q2: Tại sao tách `UpdateShopDto` và `UpdateShopStatusDto`?

**A:** Nguyên tắc **Least Privilege**. Seller có quyền `shop:update` để cập nhật thông tin
cơ bản (tên, mô tả, logo). Nếu gộp `status` vào cùng DTO, seller có thể gửi field `status`
trong request body và tự thay đổi trạng thái shop. Tách DTO + tách endpoint đảm bảo surface
attack nhỏ nhất. Đây cũng là lý do NestJS khuyến khích dùng `class-validator` với whitelist
option — nhưng tách DTO rõ ràng hơn và dễ review hơn.

### Q3: Shop bị banned thì Product xử lý thế nào?

**A:** Khi admin ban shop, event `shop.status.changed` được emit. Listener có thể:
1. **Soft-disable** tất cả products của shop (set `deleted: 1` hoặc thêm field `status`)
2. **Không cho tạo product mới** — `ProductService.create()` đã check `shop.status === 1`
3. **Ẩn khỏi search/listing** — query products filter `shop.status = 1`

Đây là thiết kế **event-driven**: ShopModule không biết ProductModule tồn tại, chỉ emit event.
ProductModule tự subscribe và xử lý. Loose coupling.

### Q4: Vì sao dùng integer cho status thay vì enum string?

**A:** Quyết định thiết kế từ Prisma schema ban đầu. Integer status (`1`, `0`, `-1`) có ưu
điểm: dễ so sánh (status > 0 = active), tiết kiệm storage, sort tự nhiên. Nhược điểm: kém
readable — cần constant mapping (`SHOP_STATUS.ACTIVE = 1`). Nếu làm lại, có thể dùng Prisma
enum (`enum ShopStatus { ACTIVE INACTIVE BANNED }`), nhưng đổi giữa chừng cần migration và
sửa nhiều code.

### Q5: `findFirst` vs `findUnique` — khi nào dùng cái nào?

**A:** `findUnique` chỉ nhận unique/primary key fields trong `where`. Khi cần filter thêm
non-unique field (ví dụ `deleted: 0`), phải dùng `findFirst`. Trong project này, `findById`
cần filter `deleted: 0` nên dùng `findFirst({ where: { id, deleted: 0 } })`. Nếu dùng
`findUnique({ where: { id } })` rồi check `deleted` sau, sẽ có race condition nhỏ và
code dài hơn không cần thiết.
