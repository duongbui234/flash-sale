# Phase 6: Cart & Checkout

> **Trạng thái**: Chưa triển khai.
> Tài liệu này hướng dẫn triển khai **toàn bộ Phase 6** — Cart, Cart Validation, Guest Cart Merge, và Checkout Flow — chi tiết từng dòng code.

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [6.1 Cart Service](#61-cart-service)
2. [6.2 Cart Validation (trước khi checkout)](#62-cart-validation-trước-khi-checkout)
3. [6.3 Guest Cart Merge](#63-guest-cart-merge)
4. [6.4 Checkout Flow](#64-checkout-flow)
5. [Danh sách file cần tạo/sửa](#danh-sách-file-cần-tạosửa)
6. [Thứ tự triển khai](#thứ-tự-triển-khai)
7. [Các bẫy cần tránh (Pitfalls)](#các-bẫy-cần-tránh-pitfalls)
8. [Câu hỏi phỏng vấn](#câu-hỏi-phỏng-vấn)

---

## Tổng quan kiến trúc Phase 6

### Tại sao Cart & Checkout là phần phức tạp nhất?

Trong một hệ thống e-commerce marketplace (kiểu Shopee/Tiki), giỏ hàng và thanh toán là nơi giao thoa
của **mọi domain khác**: Product, Inventory, Shop, Coupon, Order, Payment. Một lỗi nhỏ ở đây có thể dẫn
đến:

- Khách bị charge sai giá (price snapshot không được re-validate)
- Overselling (checkout không kiểm tra tồn kho)
- Order tạo ra nhưng Cart không update (thiếu transaction)
- Nhiều shop trong 1 order (vi phạm marketplace model)

### Luồng dữ liệu tổng quát

```
[User thêm vào giỏ] → CartService.addItem()
       ↓
  Snapshot giá + thông tin SKU tại thời điểm add
       ↓
[User bấm Checkout] → CartValidationService.validateCart()
       ↓
  Re-validate: SKU còn active? Giá thay đổi? Còn hàng?
       ↓
[Nếu valid] → CheckoutService.checkout()
       ↓
  $transaction: Tạo N Orders (1/shop) + OrderItems + Payment + Update Cart
       ↓
[Trả về orders[] + payment cho frontend]
```

### Nguyên tắc về Decimal arithmetic

DB lưu `Decimal(19,4)` — tức là 19 chữ số tổng, 4 chữ số sau dấu phẩy. Prisma trả về kiểu `Prisma.Decimal`
(wrapper của `decimal.js`). **Tuyệt đối không ép về `number` (float64) rồi tính toán** — sẽ mất precision.

```typescript
// WRONG — mất precision
const total = Number(item.price) * item.quantity; // 25000.1234 * 3 = ???

// RIGHT — dùng Decimal methods
import { Decimal } from '@prisma/client/runtime/library';
const total = new Decimal(item.price).mul(item.quantity); // Chính xác
```

---

## 6.1 Cart Service

### 6.1.1 Tại sao cần Cart ở server-side?

Nhiều hệ thống nhỏ lưu giỏ hàng ở localStorage/cookie trên frontend. Tuy nhiên, đối với marketplace
quy mô lớn, giỏ hàng **phải** nằm trên server vì:

1. **Cross-device sync**: Khách thêm giỏ trên điện thoại, mở laptop vẫn thấy
2. **Price validation**: Server kiểm tra giá thực tế, không tin frontend
3. **Guest cart merge**: Khách vãng lai đăng nhập → gộp giỏ hàng
4. **Analytics**: Biết được abandoned cart rate, popular items
5. **Flash Sale integrity**: Không cho phép client giả mạo giá Flash Sale

### 6.1.2 DTOs

**File**: `backend/src/modules/cart/dto/add-cart-item.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, Max, Min } from 'class-validator';

export class AddCartItemDto {
  @ApiProperty({ example: 'sku-uuid-here', description: 'ID của ProductSku' })
  @IsString()
  @IsNotEmpty()
  skuId!: string;

  @ApiProperty({ example: 2, description: 'Số lượng muốn thêm' })
  @IsInt()
  @Min(1, { message: 'Số lượng phải >= 1' })
  @Max(99, { message: 'Số lượng tối đa mỗi item là 99' })
  quantity!: number;
}
```

**File**: `backend/src/modules/cart/dto/update-cart-item.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

export class UpdateCartItemDto {
  @ApiProperty({ example: 3, description: 'Số lượng mới' })
  @IsInt()
  @Min(1, { message: 'Số lượng phải >= 1' })
  @Max(99, { message: 'Số lượng tối đa mỗi item là 99' })
  quantity!: number;
}
```

**File**: `backend/src/modules/cart/dto/toggle-select.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class ToggleSelectDto {
  @ApiProperty({ example: true, description: 'Trạng thái chọn (checkbox) của item' })
  @IsBoolean()
  isSelected!: boolean;
}
```

### 6.1.3 Cart Service — Triển khai đầy đủ

**File**: `backend/src/modules/cart/cart.service.ts`

#### Phân tích từng method

**`getOrCreateCart(userId)`**: Tìm giỏ hàng ACTIVE của user. Nếu chưa có thì tạo mới. Mỗi user chỉ
có **đúng 1** giỏ hàng ACTIVE tại mọi thời điểm. Index `[userId, status]` trên bảng `carts` đảm bảo
query này luôn nhanh.

**`addItem(userId, dto)`**: Method phức tạp nhất trong Cart. Phải:
1. Lấy SKU kèm Product và Inventory (1 query JOIN)
2. Validate: SKU active? Product chưa bị xóa? Còn hàng trong kho?
3. Snapshot giá + thông tin vào CartItem (không reference — copy cứng)
4. Nếu SKU đã có trong giỏ → **upsert**: cộng dồn quantity
5. Nếu chưa có → insert mới

**Tại sao snapshot thay vì reference?** Khi khách thêm iPhone giá 25 triệu vào giỏ, sau đó shop tăng
giá lên 27 triệu, khách vẫn thấy 25 triệu trong giỏ. Đến lúc checkout mới re-validate và thông báo
nếu giá thay đổi. Đây là UX pattern chuẩn của mọi sàn thương mại điện tử.

```typescript
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';
import { Decimal } from '@prisma/client/runtime/library';

// Maximum quantity per single SKU in cart
const MAX_ITEM_QUANTITY = 99;

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Find or create an ACTIVE cart for the given user.
   * Each user has exactly ONE active cart at any time.
   */
  async getOrCreateCart(userId: string) {
    let cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        items: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!cart) {
      cart = await this.prisma.cart.create({
        data: { userId },
        include: {
          items: {
            orderBy: { createdAt: 'desc' },
          },
        },
      });
      this.logger.log(`Created new cart ${cart.id} for user ${userId}`);
    }

    return cart;
  }

  /**
   * Add an item to the user's active cart.
   *
   * Flow:
   * 1. Fetch SKU with product + inventory (single JOIN query)
   * 2. Validate SKU is purchasable (active, in stock, product not deleted)
   * 3. Snapshot price + SKU info into CartItem
   * 4. Upsert: if SKU already in cart, increment quantity; else insert new
   */
  async addItem(userId: string, dto: AddCartItemDto) {
    // Step 1: Fetch SKU with all related data
    const sku = await this.prisma.productSku.findUnique({
      where: { id: dto.skuId },
      include: {
        product: {
          include: {
            shop: true,
          },
        },
        inventory: true,
      },
    });

    if (!sku) {
      throw new NotFoundException('SKU không tồn tại');
    }

    // Step 2: Validate purchasability
    if (sku.status !== 1) {
      throw new BadRequestException('Sản phẩm này hiện không khả dụng');
    }

    if (sku.product.deleted === 1) {
      throw new BadRequestException('Sản phẩm đã bị xóa');
    }

    if (sku.product.status !== 1) {
      throw new BadRequestException('Sản phẩm đang tạm ẩn');
    }

    if (sku.product.shop.status !== 1) {
      throw new BadRequestException('Cửa hàng đang tạm ngừng hoạt động');
    }

    // Check stock availability
    const availableStock = this.calculateAvailableStock(sku.inventory);
    if (availableStock <= 0) {
      throw new BadRequestException('Sản phẩm đã hết hàng');
    }

    if (dto.quantity > availableStock) {
      throw new BadRequestException(
        `Chỉ còn ${availableStock} sản phẩm trong kho`,
      );
    }

    // Step 3: Get or create cart
    const cart = await this.getOrCreateCart(userId);

    // Step 4: Check if SKU already exists in cart (upsert logic)
    const existingItem = await this.prisma.cartItem.findFirst({
      where: {
        cartId: cart.id,
        skuId: dto.skuId,
      },
    });

    if (existingItem) {
      // Upsert: accumulate quantity
      const newQuantity = existingItem.quantity + dto.quantity;

      if (newQuantity > MAX_ITEM_QUANTITY) {
        throw new BadRequestException(
          `Số lượng tối đa cho mỗi sản phẩm là ${MAX_ITEM_QUANTITY}`,
        );
      }

      if (newQuantity > availableStock) {
        throw new BadRequestException(
          `Chỉ còn ${availableStock} sản phẩm trong kho (đang có ${existingItem.quantity} trong giỏ)`,
        );
      }

      return this.prisma.cartItem.update({
        where: { id: existingItem.id },
        data: {
          quantity: newQuantity,
          // Re-snapshot price in case it changed since last add
          price: sku.price,
          shopName: sku.product.shop.name,
          skuInfo: sku.attributes as object,
        },
      });
    }

    // Step 5: Insert new cart item with snapshot data
    return this.prisma.cartItem.create({
      data: {
        cartId: cart.id,
        shopId: sku.product.shopId,
        shopName: sku.product.shop.name,
        skuId: sku.id,
        skuInfo: sku.attributes as object,
        productImg: null, // TODO: Add product image field when available
        price: sku.price,
        quantity: dto.quantity,
        isSelected: true,
      },
    });
  }

  /**
   * Update quantity of a specific cart item.
   * Re-validates stock availability against the new quantity.
   */
  async updateItemQuantity(userId: string, itemId: string, dto: UpdateCartItemDto) {
    // Verify ownership: item must belong to user's active cart
    const item = await this.findCartItemWithOwnership(userId, itemId);

    // Re-validate stock for the new quantity
    const inventory = await this.prisma.inventory.findUnique({
      where: { skuId: item.skuId },
    });

    const availableStock = this.calculateAvailableStock(inventory);

    if (dto.quantity > availableStock) {
      throw new BadRequestException(
        `Chỉ còn ${availableStock} sản phẩm trong kho`,
      );
    }

    return this.prisma.cartItem.update({
      where: { id: itemId },
      data: { quantity: dto.quantity },
    });
  }

  /**
   * Remove a specific item from the cart.
   */
  async removeItem(userId: string, itemId: string) {
    // Verify ownership
    await this.findCartItemWithOwnership(userId, itemId);

    return this.prisma.cartItem.delete({
      where: { id: itemId },
    });
  }

  /**
   * Toggle the selection (checkbox) state of a cart item.
   * Only selected items will be included in checkout.
   */
  async toggleItemSelection(userId: string, itemId: string, isSelected: boolean) {
    // Verify ownership
    await this.findCartItemWithOwnership(userId, itemId);

    return this.prisma.cartItem.update({
      where: { id: itemId },
      data: { isSelected },
    });
  }

  /**
   * Get a full summary of the user's cart, grouped by shop.
   *
   * Response structure:
   * {
   *   shops: [
   *     {
   *       shopId, shopName,
   *       items: [...],
   *       shopSubTotal: Decimal
   *     }
   *   ],
   *   totalItems: number,
   *   totalSelectedItems: number,
   *   cartTotal: Decimal
   * }
   */
  async getCartSummary(userId: string) {
    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        items: {
          orderBy: [
            { shopId: 'asc' },
            { createdAt: 'desc' },
          ],
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      return {
        cartId: cart?.id ?? null,
        shops: [],
        totalItems: 0,
        totalSelectedItems: 0,
        cartTotal: new Decimal(0),
      };
    }

    // Group items by shopId
    const shopMap = new Map<string, {
      shopId: string;
      shopName: string;
      items: typeof cart.items;
      shopSubTotal: Decimal;
    }>();

    for (const item of cart.items) {
      const existing = shopMap.get(item.shopId);
      if (existing) {
        existing.items.push(item);
        if (item.isSelected) {
          existing.shopSubTotal = existing.shopSubTotal.add(
            new Decimal(item.price).mul(item.quantity),
          );
        }
      } else {
        shopMap.set(item.shopId, {
          shopId: item.shopId,
          shopName: item.shopName ?? 'Unknown Shop',
          items: [item],
          shopSubTotal: item.isSelected
            ? new Decimal(item.price).mul(item.quantity)
            : new Decimal(0),
        });
      }
    }

    // Calculate totals
    let cartTotal = new Decimal(0);
    let totalSelectedItems = 0;

    for (const shop of shopMap.values()) {
      cartTotal = cartTotal.add(shop.shopSubTotal);
      totalSelectedItems += shop.items.filter((i) => i.isSelected).length;
    }

    return {
      cartId: cart.id,
      shops: Array.from(shopMap.values()),
      totalItems: cart.items.length,
      totalSelectedItems,
      cartTotal,
    };
  }

  /**
   * Clear all items from the cart.
   * Used after successful checkout (status → CONVERTED) or manual clear.
   */
  async clearCart(userId: string) {
    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
    });

    if (!cart) {
      throw new NotFoundException('Không tìm thấy giỏ hàng');
    }

    // Delete all items (hard delete — cart items don't need history)
    await this.prisma.cartItem.deleteMany({
      where: { cartId: cart.id },
    });

    return { message: 'Đã xóa toàn bộ giỏ hàng' };
  }

  // ─── Private Helpers ──────────────────────────────────────────────

  /**
   * Find a cart item and verify it belongs to the user's active cart.
   * Throws NotFoundException if item not found or doesn't belong to user.
   */
  private async findCartItemWithOwnership(userId: string, itemId: string) {
    const item = await this.prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { cart: true },
    });

    if (!item) {
      throw new NotFoundException('Item không tồn tại trong giỏ hàng');
    }

    if (item.cart.userId !== userId || item.cart.status !== 'ACTIVE') {
      throw new NotFoundException('Item không thuộc giỏ hàng của bạn');
    }

    return item;
  }

  /**
   * Calculate available stock considering reserved quantities.
   * availableStock = totalStock - reservedStock
   * If inventory record doesn't exist, return 0 (safety).
   */
  private calculateAvailableStock(
    inventory: { totalStock: number; reservedStock: number } | null,
  ): number {
    if (!inventory) return 0;
    return Math.max(0, inventory.totalStock - inventory.reservedStock);
  }
}
```

### 6.1.4 Giải thích chi tiết các quyết định thiết kế

#### Tại sao upsert khi thêm cùng SKU?

Khi khách thêm "iPhone 15 Đỏ 128GB" lần thứ 2, ta **cộng dồn** quantity thay vì tạo row mới.
Lý do:
- UX tốt hơn: không bị trùng dòng trong giỏ
- Dễ quản lý: mỗi SKU chỉ có 1 row trong cart
- Performance: ít rows hơn → query nhanh hơn

#### Tại sao re-snapshot giá khi upsert?

Khi khách thêm item lần 2, giá có thể đã thay đổi. Ta cập nhật snapshot giá mới nhất, vì
đây là hành động chủ động của khách (thêm giỏ). Khác với trường hợp giá thay đổi khi khách
đã thêm trước đó và không thao tác gì — trường hợp đó sẽ được xử lý ở Cart Validation (6.2).

#### Tại sao validate shop status?

Nếu shop bị ban (status = -1) hoặc tạm ngừng (status = 0), khách không nên thêm được hàng
của shop đó vào giỏ. Tuy nhiên, item đã có trong giỏ không bị xóa — sẽ được thông báo ở
bước validation trước checkout.

### 6.1.5 Cart Controller

**File**: `backend/src/modules/cart/cart.controller.ts`

```typescript
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { CartService } from './cart.service';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';
import { ToggleSelectDto } from './dto/toggle-select.dto';
import type { Request } from 'express';

@ApiTags('Cart')
@Controller('cart')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  @ApiOperation({ summary: 'Lấy giỏ hàng của user (grouped by shop)' })
  @ResponseMessage('Lấy giỏ hàng thành công')
  @ApiResponse({ status: 200, description: 'Giỏ hàng của user' })
  async getCart(@Req() req: Request) {
    const user = req.user as { id: string };
    return this.cartService.getCartSummary(user.id);
  }

  @Post('items')
  @ApiOperation({ summary: 'Thêm sản phẩm vào giỏ hàng' })
  @ResponseMessage('Thêm vào giỏ hàng thành công')
  @ApiResponse({ status: 201, description: 'Item đã được thêm/cập nhật' })
  @ApiResponse({ status: 400, description: 'SKU không khả dụng hoặc hết hàng' })
  async addItem(@Req() req: Request, @Body() dto: AddCartItemDto) {
    const user = req.user as { id: string };
    return this.cartService.addItem(user.id, dto);
  }

  @Patch('items/:id')
  @ApiOperation({ summary: 'Cập nhật số lượng item trong giỏ' })
  @ResponseMessage('Cập nhật số lượng thành công')
  @ApiResponse({ status: 200, description: 'Số lượng đã được cập nhật' })
  @ApiResponse({ status: 404, description: 'Item không tồn tại' })
  async updateItemQuantity(
    @Req() req: Request,
    @Param('id') itemId: string,
    @Body() dto: UpdateCartItemDto,
  ) {
    const user = req.user as { id: string };
    return this.cartService.updateItemQuantity(user.id, itemId, dto);
  }

  @Delete('items/:id')
  @ApiOperation({ summary: 'Xóa item khỏi giỏ hàng' })
  @ResponseMessage('Xóa item thành công')
  @ApiResponse({ status: 200, description: 'Item đã bị xóa' })
  @ApiResponse({ status: 404, description: 'Item không tồn tại' })
  async removeItem(@Req() req: Request, @Param('id') itemId: string) {
    const user = req.user as { id: string };
    return this.cartService.removeItem(user.id, itemId);
  }

  @Patch('items/:id/select')
  @ApiOperation({ summary: 'Bật/tắt chọn item (checkbox) để checkout' })
  @ResponseMessage('Cập nhật trạng thái chọn thành công')
  @ApiResponse({ status: 200, description: 'Trạng thái đã cập nhật' })
  async toggleSelection(
    @Req() req: Request,
    @Param('id') itemId: string,
    @Body() dto: ToggleSelectDto,
  ) {
    const user = req.user as { id: string };
    return this.cartService.toggleItemSelection(user.id, itemId, dto.isSelected);
  }

  @Delete()
  @ApiOperation({ summary: 'Xóa toàn bộ giỏ hàng' })
  @ResponseMessage('Xóa giỏ hàng thành công')
  async clearCart(@Req() req: Request) {
    const user = req.user as { id: string };
    return this.cartService.clearCart(user.id);
  }
}
```

### 6.1.6 Cart Module

**File**: `backend/src/modules/cart/cart.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { CartService } from './cart.service';
import { CartController } from './cart.controller';
import { CartValidationService } from './cart-validation.service';
import { CartMergeService } from './cart-merge.service';
import { PrismaModule } from 'src/core/database/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [CartController],
  providers: [CartService, CartValidationService, CartMergeService],
  exports: [CartService, CartValidationService, CartMergeService],
})
export class CartModule {}
```

---

## 6.2 Cart Validation (trước khi checkout)

### 6.2.1 Tại sao cần validation riêng biệt?

Giỏ hàng có thể **stale** (cũ, lỗi thời) vì nhiều lý do:

| Tình huống | Hậu quả nếu không validate |
|---|---|
| Shop tăng giá SKU sau khi khách thêm giỏ | Khách thấy giá cũ, bị charge giá mới |
| SKU bị deactivate (hết hàng vĩnh viễn) | Checkout fail với lỗi khó hiểu |
| Product bị shop xóa (soft-delete) | CartItem trỏ đến sản phẩm "ma" |
| Shop bị ban/tạm ngừng | Không ai fulfill được đơn |
| Tồn kho giảm xuống dưới quantity trong giỏ | Overselling |

Validation service là **tầng bảo vệ** giữa Cart và Checkout. Nó kiểm tra **mọi thứ** trước
khi cho phép thanh toán, và trả về danh sách thay đổi cụ thể để frontend hiển thị cho khách.

### 6.2.2 Kiểu dữ liệu trả về

**File**: `backend/src/modules/cart/types/cart-validation.types.ts`

```typescript
/**
 * Represents a detected price change between cart snapshot and current price.
 */
export interface PriceChange {
  cartItemId: string;
  skuId: string;
  oldPrice: string;   // Decimal as string for safe serialization
  newPrice: string;    // Decimal as string
  productName: string;
}

/**
 * Represents an item that is no longer available for purchase.
 */
export interface UnavailableItem {
  cartItemId: string;
  skuId: string;
  reason:
    | 'SKU_INACTIVE'
    | 'PRODUCT_DELETED'
    | 'PRODUCT_HIDDEN'
    | 'SHOP_INACTIVE'
    | 'OUT_OF_STOCK'
    | 'INSUFFICIENT_STOCK';
  availableStock?: number; // Only for INSUFFICIENT_STOCK
}

/**
 * Result of validating the cart before checkout.
 */
export interface CartValidationResult {
  valid: boolean;
  changes: PriceChange[];
  unavailable: UnavailableItem[];
}
```

### 6.2.3 CartValidationService — Triển khai đầy đủ

**File**: `backend/src/modules/cart/cart-validation.service.ts`

#### Chiến lược: Batch query thay vì N+1

Validation phải check **mọi** selected item. Nếu giỏ có 10 items từ 5 shop, ta **không** query
từng SKU một (10 queries). Thay vào đó:

1. Lấy tất cả selected items (1 query)
2. Lấy tất cả SKU IDs → batch fetch SKUs kèm Product + Shop + Inventory (1 query)
3. So sánh trong memory

Tổng: **2 queries** thay vì **10+ queries**. Đây là pattern "batch and compare" rất quan trọng
trong e-commerce.

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { Decimal } from '@prisma/client/runtime/library';
import {
  CartValidationResult,
  PriceChange,
  UnavailableItem,
} from './types/cart-validation.types';

@Injectable()
export class CartValidationService {
  private readonly logger = new Logger(CartValidationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Validate all selected items in the user's active cart.
   *
   * Checks performed on each selected item:
   * 1. SKU still exists and is active (status = 1)
   * 2. Product is not deleted and not hidden
   * 3. Shop is active (status = 1)
   * 4. Price has not changed since snapshot
   * 5. Sufficient stock available
   *
   * Returns a structured result telling the caller exactly what changed.
   */
  async validateCart(userId: string): Promise<CartValidationResult> {
    const changes: PriceChange[] = [];
    const unavailable: UnavailableItem[] = [];

    // Step 1: Fetch all selected items from active cart
    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        items: {
          where: { isSelected: true },
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      return { valid: true, changes: [], unavailable: [] };
    }

    // Step 2: Batch fetch all referenced SKUs with their relations
    const skuIds = cart.items.map((item) => item.skuId);

    const skus = await this.prisma.productSku.findMany({
      where: { id: { in: skuIds } },
      include: {
        product: {
          include: { shop: true },
        },
        inventory: true,
      },
    });

    // Index SKUs by ID for O(1) lookup
    const skuMap = new Map(skus.map((sku) => [sku.id, sku]));

    // Step 3: Compare each cart item against current state
    for (const item of cart.items) {
      const sku = skuMap.get(item.skuId);

      // SKU no longer exists (hard-deleted somehow)
      if (!sku) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'SKU_INACTIVE',
        });
        continue;
      }

      // SKU deactivated
      if (sku.status !== 1) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'SKU_INACTIVE',
        });
        continue;
      }

      // Product soft-deleted
      if (sku.product.deleted === 1) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'PRODUCT_DELETED',
        });
        continue;
      }

      // Product hidden (status = 0)
      if (sku.product.status !== 1) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'PRODUCT_HIDDEN',
        });
        continue;
      }

      // Shop inactive or banned
      if (sku.product.shop.status !== 1) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'SHOP_INACTIVE',
        });
        continue;
      }

      // Stock check
      const availableStock = sku.inventory
        ? Math.max(0, sku.inventory.totalStock - sku.inventory.reservedStock)
        : 0;

      if (availableStock === 0) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'OUT_OF_STOCK',
        });
        continue;
      }

      if (item.quantity > availableStock) {
        unavailable.push({
          cartItemId: item.id,
          skuId: item.skuId,
          reason: 'INSUFFICIENT_STOCK',
          availableStock,
        });
        continue;
      }

      // Price change detection
      // Use Decimal comparison to avoid float precision issues
      const snapshotPrice = new Decimal(item.price);
      const currentPrice = new Decimal(sku.price);

      if (!snapshotPrice.equals(currentPrice)) {
        changes.push({
          cartItemId: item.id,
          skuId: item.skuId,
          oldPrice: snapshotPrice.toString(),
          newPrice: currentPrice.toString(),
          productName: sku.product.name,
        });
      }
    }

    const valid = unavailable.length === 0 && changes.length === 0;

    if (!valid) {
      this.logger.warn(
        `Cart validation failed for user ${userId}: ` +
        `${changes.length} price changes, ${unavailable.length} unavailable items`,
      );
    }

    return { valid, changes, unavailable };
  }

  /**
   * Auto-fix cart: update snapshot prices and remove unavailable items.
   * Called when user acknowledges changes and wants to proceed.
   */
  async autoFixCart(userId: string): Promise<void> {
    const { changes, unavailable } = await this.validateCart(userId);

    await this.prisma.$transaction(async (tx) => {
      // Remove unavailable items
      if (unavailable.length > 0) {
        const unavailableIds = unavailable.map((u) => u.cartItemId);
        await tx.cartItem.deleteMany({
          where: { id: { in: unavailableIds } },
        });
      }

      // Update prices for changed items
      for (const change of changes) {
        await tx.cartItem.update({
          where: { id: change.cartItemId },
          data: { price: new Decimal(change.newPrice) },
        });
      }
    });

    this.logger.log(
      `Auto-fixed cart for user ${userId}: ` +
      `removed ${unavailable.length} items, updated ${changes.length} prices`,
    );
  }
}
```

### 6.2.4 Giải thích thuật toán validation

#### Batch query pattern

```
Cart (10 selected items)
    ↓ Extract skuIds
[sku-1, sku-2, ..., sku-10]
    ↓ Single query: WHERE id IN (sku-1, sku-2, ..., sku-10)
10 SKUs with Product + Shop + Inventory
    ↓ Index into Map for O(1) lookup
Loop: compare each CartItem vs current SKU state
```

Tại sao dùng `Map` thay vì `find()` trong loop? Với N items:
- `Array.find()` mỗi lần: O(N) → tổng O(N^2)
- `Map.get()` mỗi lần: O(1) → tổng O(N)

Khi giỏ hàng có 50 items, sự khác biệt rõ rệt.

#### Thứ tự kiểm tra có chủ đích

Các check được sắp xếp theo **severity** giảm dần:
1. SKU không tồn tại → không thể mua, không có gì để show
2. Product bị xóa → shop đã rút sản phẩm
3. Shop bị ban → mọi sản phẩm đều unavailable
4. Hết hàng → vấn đề tạm thời
5. Giá thay đổi → vẫn mua được, chỉ cần xác nhận

Nếu SKU đã bị xóa, ta `continue` ngay — không cần check thêm price hay stock.

---

## 6.3 Guest Cart Merge

### 6.3.1 Bài toán Guest Cart

Khách hàng chưa đăng nhập (guest) vẫn có thể thêm hàng vào giỏ. Giỏ hàng guest được gắn
với `sessionId` (thường từ cookie `session_id`). Khi khách đăng nhập, ta cần **gộp** giỏ
guest vào giỏ user.

**Quy tắc gộp**:
- Nếu cùng SKU xuất hiện ở cả 2 giỏ → **giữ quantity lớn hơn** (không cộng dồn, vì khách
  có thể đã thêm lúc chưa login rồi thêm lại sau khi login)
- Item chỉ có ở giỏ guest → chuyển sang giỏ user
- Item chỉ có ở giỏ user → giữ nguyên
- Sau khi gộp xong → xóa giỏ guest

Tại sao không cộng dồn quantity? Vì khách thường thêm cùng 1 sản phẩm trước và sau login —
đó không phải là ý muốn mua gấp đôi, mà là cùng 1 intent mua hàng.

### 6.3.2 CartMergeService — Triển khai đầy đủ

**File**: `backend/src/modules/cart/cart-merge.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class CartMergeService {
  private readonly logger = new Logger(CartMergeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Merge a guest cart (identified by sessionId) into the user's cart.
   *
   * Called during login when the request contains a session_id cookie.
   *
   * Merge rules:
   * - Same SKU in both carts: keep the HIGHER quantity (not sum)
   * - SKU only in guest cart: move to user cart
   * - SKU only in user cart: keep as-is
   * - After merge: delete guest cart entirely
   *
   * Why keep higher quantity instead of summing?
   * The guest likely added the same item before and after login —
   * it's the same purchase intent, not two separate purchases.
   */
  async mergeGuestCart(sessionId: string, userId: string): Promise<void> {
    // Step 1: Find the guest cart by sessionId
    const guestCart = await this.prisma.cart.findFirst({
      where: {
        sessionId,
        status: 'ACTIVE',
        userId: sessionId, // Guest carts use sessionId as userId
      },
      include: { items: true },
    });

    if (!guestCart || guestCart.items.length === 0) {
      this.logger.debug(
        `No guest cart found for session ${sessionId}, skipping merge`,
      );
      return;
    }

    // Step 2: Find or create user's cart
    let userCart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: { items: true },
    });

    if (!userCart) {
      userCart = await this.prisma.cart.create({
        data: { userId },
        include: { items: true },
      });
    }

    // Step 3: Build a map of user's existing items by skuId
    const userItemMap = new Map(
      userCart.items.map((item) => [item.skuId, item]),
    );

    // Step 4: Merge within a transaction
    await this.prisma.$transaction(async (tx) => {
      for (const guestItem of guestCart.items) {
        const existingUserItem = userItemMap.get(guestItem.skuId);

        if (existingUserItem) {
          // Same SKU exists in both carts — keep higher quantity
          if (guestItem.quantity > existingUserItem.quantity) {
            await tx.cartItem.update({
              where: { id: existingUserItem.id },
              data: {
                quantity: guestItem.quantity,
                // Also update snapshot in case guest added more recently
                price: guestItem.price,
                shopName: guestItem.shopName,
                skuInfo: guestItem.skuInfo as object,
              },
            });
          }
          // If user quantity >= guest quantity, do nothing (keep user's)
        } else {
          // SKU only in guest cart — transfer to user cart
          await tx.cartItem.create({
            data: {
              cartId: userCart!.id,
              shopId: guestItem.shopId,
              shopName: guestItem.shopName,
              skuId: guestItem.skuId,
              skuInfo: guestItem.skuInfo as object,
              productImg: guestItem.productImg,
              price: guestItem.price,
              quantity: guestItem.quantity,
              isSelected: guestItem.isSelected,
            },
          });
        }
      }

      // Step 5: Delete guest cart items and mark cart as CONVERTED
      await tx.cartItem.deleteMany({
        where: { cartId: guestCart.id },
      });

      await tx.cart.update({
        where: { id: guestCart.id },
        data: { status: 'CONVERTED' },
      });
    });

    this.logger.log(
      `Merged guest cart ${guestCart.id} (${guestCart.items.length} items) ` +
      `into user cart ${userCart.id} for user ${userId}`,
    );
  }
}
```

### 6.3.3 Kích hoạt merge khi đăng nhập

Merge phải được gọi **tự động** khi user login thành công và request có `session_id` cookie.
Cách tích hợp phụ thuộc vào auth module, nhưng pattern chung như sau:

**Tích hợp vào Auth Service** (pseudocode):

```typescript
// In auth.service.ts — login method

async login(dto: LoginDto, sessionId?: string) {
  // ... validate credentials, generate JWT ...

  // After successful login, merge guest cart if sessionId exists
  if (sessionId) {
    // Fire-and-forget: don't block login response
    this.cartMergeService
      .mergeGuestCart(sessionId, user.id)
      .catch((err) => {
        this.logger.error(`Cart merge failed for session ${sessionId}:`, err);
      });
  }

  return { accessToken, refreshToken };
}
```

**Tại sao fire-and-forget?** Merge giỏ hàng **không nên block** response login. Nếu merge
fail (ví dụ: DB timeout), khách vẫn login thành công — giỏ guest sẽ được merge lần sau.
UX > consistency ở đây.

### 6.3.4 Tạo giỏ hàng cho guest

Khi khách vãng lai thêm hàng vào giỏ, backend tạo Cart với `userId = sessionId` và
`sessionId = sessionId`:

```typescript
// In cart.service.ts — add a method for guest carts

async getOrCreateGuestCart(sessionId: string) {
  let cart = await this.prisma.cart.findFirst({
    where: {
      sessionId,
      userId: sessionId, // Convention: guest uses sessionId as userId
      status: 'ACTIVE',
    },
    include: { items: true },
  });

  if (!cart) {
    cart = await this.prisma.cart.create({
      data: {
        userId: sessionId,
        sessionId,
      },
      include: { items: true },
    });
  }

  return cart;
}
```

---

## 6.4 Checkout Flow

### 6.4.1 Tổng quan: Tại sao checkout là phần phức tạp nhất?

Checkout là nơi **mọi thứ phải đúng cùng lúc** trong 1 transaction:
1. Giỏ hàng phải valid (validation)
2. Coupon phải hợp lệ (nếu có)
3. Items phải được group theo shop (marketplace model)
4. Mỗi shop → 1 Order riêng (N orders từ 1 checkout)
5. Tất cả Orders, OrderItems, Payment phải được tạo atomically
6. Cart phải chuyển sang CHECKOUT/CONVERTED
7. Nếu bất kỳ bước nào fail → rollback toàn bộ

### 6.4.2 Tại sao tách 1 checkout thành N orders?

Đây là **nguyên tắc cốt lõi** của marketplace model (Shopee, Lazada, Tiki):

```
Khách mua 5 items từ 3 shop khác nhau:
  Shop A: 2 items
  Shop B: 1 item
  Shop C: 2 items

Checkout tạo ra 3 Orders:
  Order #1 (Shop A): 2 items, fulfilled by Shop A
  Order #2 (Shop B): 1 item, fulfilled by Shop B
  Order #3 (Shop C): 2 items, fulfilled by Shop C

3 Orders được gom bởi groupId (UUID) — cùng lần thanh toán.
```

Tại sao không tạo 1 order duy nhất?
- **Fulfillment độc lập**: Shop A giao hàng nhanh, Shop C giao chậm → trạng thái khác nhau
- **Shipping fee riêng**: Mỗi shop tính phí ship riêng (từ kho của shop)
- **Hoàn tiền từng phần**: Khách trả hàng Shop B nhưng giữ Shop A → chỉ refund Order #2
- **Seller dashboard**: Shop A chỉ thấy orders của mình, không thấy Shop B/C

`groupId` cho phép frontend hiển thị "Đơn hàng #ABC gồm 3 gói" và backend truy vấn
tất cả orders của cùng 1 lần checkout.

### 6.4.3 Checkout DTOs

**File**: `backend/src/modules/checkout/dto/checkout.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CheckoutDto {
  @ApiProperty({
    example: 'addr-uuid-here',
    description: 'ID địa chỉ giao hàng',
  })
  @IsString()
  @IsNotEmpty()
  addressId!: string;

  @ApiProperty({
    example: 'FLASHSALE99',
    description: 'Mã giảm giá (tùy chọn)',
    required: false,
  })
  @IsString()
  @IsOptional()
  couponCode?: string;

  @ApiProperty({
    example: 'idem-key-uuid',
    description: 'Idempotency key để tránh tạo đơn trùng khi retry',
    required: false,
  })
  @IsString()
  @IsOptional()
  idempotencyKey?: string;
}
```

**File**: `backend/src/modules/checkout/types/checkout.types.ts`

```typescript
import { Decimal } from '@prisma/client/runtime/library';

/**
 * Intermediate structure: items grouped by shop for order creation.
 */
export interface ShopGroup {
  shopId: string;
  shopName: string;
  items: ShopGroupItem[];
  subTotal: Decimal;
  shippingFee: Decimal;
  discount: Decimal;
  totalPrice: Decimal;
}

export interface ShopGroupItem {
  cartItemId: string;
  skuId: string;
  skuInfo: object | null;
  productImg: string | null;
  price: Decimal;
  quantity: number;
}

/**
 * Result returned from a successful checkout.
 */
export interface CheckoutResult {
  groupId: string;
  orders: CheckoutOrder[];
  totalAmount: Decimal;
}

export interface CheckoutOrder {
  orderId: string;
  orderNumber: string;
  shopId: string;
  shopName: string;
  totalPrice: Decimal;
  itemCount: number;
}
```

### 6.4.4 Sinh mã đơn hàng (Order Number)

Mã đơn hàng phải: dễ đọc, unique, chứa thông tin thời gian. Pattern thường dùng:

```typescript
/**
 * Generate a human-readable order number.
 * Format: FS-YYMMDD-XXXXX (e.g., FS-240115-A3K7P)
 *
 * - FS: Flash Sale prefix
 * - YYMMDD: Date component
 * - XXXXX: 5-char random alphanumeric (base36 from random bytes)
 *
 * Collision probability: 36^5 = 60,466,176 combinations per day.
 * With @unique constraint in DB, collision = retry, not failure.
 */
function generateOrderNumber(): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  // Generate 5 random alphanumeric characters (uppercase)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let random = '';
  for (let i = 0; i < 5; i++) {
    random += chars[Math.floor(Math.random() * chars.length)];
  }

  return `FS-${yy}${mm}${dd}-${random}`;
}
```

### 6.4.5 CheckoutService — Triển khai đầy đủ

**File**: `backend/src/modules/checkout/checkout.service.ts`

Đây là service phức tạp nhất trong toàn bộ project. Mỗi bước đều có lý do rõ ràng.

```typescript
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { CartValidationService } from '@modules/cart/cart-validation.service';
import { CheckoutDto } from './dto/checkout.dto';
import {
  CheckoutResult,
  CheckoutOrder,
  ShopGroup,
  ShopGroupItem,
} from './types/checkout.types';
import { Decimal } from '@prisma/client/runtime/library';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';

// Default shipping fee — in production, calculate from address + shop location
const DEFAULT_SHIPPING_FEE = new Decimal(0);

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cartValidationService: CartValidationService,
  ) {}

  /**
   * Execute checkout for the user's active cart.
   *
   * Full flow:
   * 1. Idempotency check (prevent duplicate orders on retry)
   * 2. Validate cart (all selected items must be purchasable)
   * 3. Apply coupon if provided
   * 4. Group selected items by shopId
   * 5. Generate groupId (UUID) to link orders from same checkout
   * 6. Calculate per-shop totals (subTotal, shippingFee, discount, totalPrice)
   * 7. Atomic transaction:
   *    - INSERT Orders (1 per shop, same groupId)
   *    - INSERT OrderItems
   *    - UPDATE Inventory (reserve stock)
   *    - UPDATE Cart status → CONVERTED
   *    - DELETE selected CartItems
   * 8. Return { groupId, orders[], totalAmount }
   */
  async checkout(userId: string, dto: CheckoutDto): Promise<CheckoutResult> {
    // ── Step 1: Idempotency check ────────────────────────────────
    if (dto.idempotencyKey) {
      const existingOrder = await this.prisma.order.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
      });

      if (existingOrder) {
        this.logger.warn(
          `Duplicate checkout attempt with idempotency key: ${dto.idempotencyKey}`,
        );
        // Return the existing order group instead of creating new ones
        return this.getCheckoutResultByGroupId(existingOrder.groupId!);
      }
    }

    // ── Step 2: Validate cart ────────────────────────────────────
    const validation = await this.cartValidationService.validateCart(userId);

    if (!validation.valid) {
      throw new BadRequestException({
        message: 'Giỏ hàng có thay đổi, vui lòng kiểm tra lại',
        changes: validation.changes,
        unavailable: validation.unavailable,
      });
    }

    // ── Step 3: Fetch active cart with selected items ────────────
    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        items: {
          where: { isSelected: true },
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      throw new BadRequestException('Giỏ hàng trống, không thể checkout');
    }

    // ── Step 4: Apply coupon if provided ─────────────────────────
    let couponDiscount = new Decimal(0);
    let appliedCouponCode: string | null = null;

    if (dto.couponCode) {
      const couponResult = await this.validateAndCalculateCoupon(
        dto.couponCode,
        cart.items,
      );
      couponDiscount = couponResult.discount;
      appliedCouponCode = couponResult.code;
    }

    // ── Step 5: Group items by shopId ────────────────────────────
    const shopGroups = this.groupItemsByShop(cart.items, couponDiscount);

    // ── Step 6: Generate groupId ─────────────────────────────────
    const groupId = uuidv4();

    // ── Step 7: Atomic transaction ───────────────────────────────
    const orders = await this.prisma.$transaction(
      async (tx) => {
        const createdOrders: CheckoutOrder[] = [];

        for (const group of shopGroups) {
          // Generate unique order number with retry on collision
          const orderNumber = await this.generateUniqueOrderNumber(tx);

          // Create Order
          const order = await tx.order.create({
            data: {
              orderNumber,
              groupId,
              userId,
              shopId: group.shopId,
              shopName: group.shopName,
              subTotal: group.subTotal,
              shippingFee: group.shippingFee,
              discount: group.discount,
              totalPrice: group.totalPrice,
              status: 'PENDING',
              appliedCoupon: appliedCouponCode,
              idempotencyKey:
                dto.idempotencyKey && shopGroups.length === 1
                  ? dto.idempotencyKey
                  : dto.idempotencyKey
                    ? `${dto.idempotencyKey}_${group.shopId}`
                    : null,
            },
          });

          // Create OrderItems
          await tx.orderItem.createMany({
            data: group.items.map((item) => ({
              orderId: order.id,
              skuId: item.skuId,
              skuInfo: item.skuInfo ?? Prisma.JsonNull,
              productImg: item.productImg,
              price: item.price,
              quantity: item.quantity,
            })),
          });

          // Reserve inventory for each item
          for (const item of group.items) {
            const updated = await tx.inventory.updateMany({
              where: {
                skuId: item.skuId,
                // Optimistic concurrency: only update if enough stock
                totalStock: {
                  gte: (
                    await tx.inventory.findUnique({
                      where: { skuId: item.skuId },
                      select: { reservedStock: true },
                    })
                  )!.reservedStock + item.quantity,
                },
              },
              data: {
                reservedStock: { increment: item.quantity },
              },
            });

            if (updated.count === 0) {
              // Stock insufficient — transaction will rollback
              throw new ConflictException(
                `Không đủ tồn kho cho SKU ${item.skuId}. Vui lòng thử lại.`,
              );
            }
          }

          createdOrders.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            shopId: group.shopId,
            shopName: group.shopName,
            totalPrice: group.totalPrice,
            itemCount: group.items.length,
          });
        }

        // Update coupon usage count if coupon was applied
        if (appliedCouponCode) {
          await tx.coupon.update({
            where: { code: appliedCouponCode },
            data: { usageCount: { increment: 1 } },
          });
        }

        // Remove selected items from cart
        const selectedItemIds = cart.items.map((item) => item.id);
        await tx.cartItem.deleteMany({
          where: { id: { in: selectedItemIds } },
        });

        // Check if cart still has remaining items
        const remainingItems = await tx.cartItem.count({
          where: { cartId: cart.id },
        });

        if (remainingItems === 0) {
          // All items checked out — mark cart as CONVERTED
          await tx.cart.update({
            where: { id: cart.id },
            data: { status: 'CONVERTED' },
          });
        }
        // If there are remaining (unselected) items, keep cart ACTIVE

        return createdOrders;
      },
      {
        // Transaction settings for checkout
        maxWait: 10000,  // Max wait time to acquire lock (ms)
        timeout: 30000,  // Max execution time (ms)
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );

    // ── Step 8: Calculate total and return ───────────────────────
    const totalAmount = orders.reduce(
      (sum, order) => sum.add(new Decimal(order.totalPrice)),
      new Decimal(0),
    );

    this.logger.log(
      `Checkout completed: groupId=${groupId}, ` +
      `${orders.length} orders, total=${totalAmount}`,
    );

    return {
      groupId,
      orders,
      totalAmount,
    };
  }

  // ─── Private Helper Methods ────────────────────────────────────

  /**
   * Group cart items by shopId and calculate per-shop totals.
   *
   * Decimal arithmetic throughout — never convert to float.
   */
  private groupItemsByShop(
    items: Array<{
      id: string;
      shopId: string;
      shopName: string | null;
      skuId: string;
      skuInfo: unknown;
      productImg: string | null;
      price: Prisma.Decimal;
      quantity: number;
    }>,
    totalCouponDiscount: Decimal,
  ): ShopGroup[] {
    const groupMap = new Map<string, ShopGroup>();

    for (const item of items) {
      const existing = groupMap.get(item.shopId);
      const lineTotal = new Decimal(item.price).mul(item.quantity);

      const shopGroupItem: ShopGroupItem = {
        cartItemId: item.id,
        skuId: item.skuId,
        skuInfo: item.skuInfo as object | null,
        productImg: item.productImg,
        price: new Decimal(item.price),
        quantity: item.quantity,
      };

      if (existing) {
        existing.items.push(shopGroupItem);
        existing.subTotal = existing.subTotal.add(lineTotal);
      } else {
        groupMap.set(item.shopId, {
          shopId: item.shopId,
          shopName: item.shopName ?? 'Unknown Shop',
          items: [shopGroupItem],
          subTotal: lineTotal,
          shippingFee: DEFAULT_SHIPPING_FEE,
          discount: new Decimal(0),
          totalPrice: new Decimal(0), // Will be calculated below
        });
      }
    }

    // Distribute coupon discount proportionally across shops
    const groups = Array.from(groupMap.values());
    const grandSubTotal = groups.reduce(
      (sum, g) => sum.add(g.subTotal),
      new Decimal(0),
    );

    // Calculate discount per shop (proportional to subtotal)
    if (totalCouponDiscount.gt(0) && grandSubTotal.gt(0)) {
      let distributedDiscount = new Decimal(0);

      for (let i = 0; i < groups.length; i++) {
        const group = groups[i];

        if (i === groups.length - 1) {
          // Last shop gets the remainder (avoid rounding errors)
          group.discount = totalCouponDiscount.sub(distributedDiscount);
        } else {
          // Proportional: shopDiscount = totalDiscount * (shopSubTotal / grandSubTotal)
          group.discount = totalCouponDiscount
            .mul(group.subTotal)
            .div(grandSubTotal)
            .toDecimalPlaces(4, Decimal.ROUND_DOWN);
          distributedDiscount = distributedDiscount.add(group.discount);
        }
      }
    }

    // Calculate totalPrice for each group
    for (const group of groups) {
      // totalPrice = subTotal + shippingFee - discount
      // Ensure totalPrice never goes below 0
      const rawTotal = group.subTotal
        .add(group.shippingFee)
        .sub(group.discount);
      group.totalPrice = rawTotal.lt(0) ? new Decimal(0) : rawTotal;
    }

    return groups;
  }

  /**
   * Validate a coupon code and calculate the discount amount.
   *
   * Checks:
   * - Coupon exists
   * - Campaign is active and within date range
   * - Usage limit not exceeded
   * - Minimum order value met
   * - Calculate discount (PERCENTAGE vs FIXED_AMOUNT)
   * - Cap at maxDiscount if applicable
   */
  private async validateAndCalculateCoupon(
    couponCode: string,
    cartItems: Array<{ price: Prisma.Decimal; quantity: number }>,
  ): Promise<{ code: string; discount: Decimal }> {
    const coupon = await this.prisma.coupon.findUnique({
      where: { code: couponCode },
      include: { campaign: true },
    });

    if (!coupon) {
      throw new BadRequestException('Mã giảm giá không tồn tại');
    }

    // Check campaign active + date range
    const now = new Date();
    if (!coupon.campaign.isActive || coupon.campaign.deleted === 1) {
      throw new BadRequestException('Chiến dịch khuyến mãi đã kết thúc');
    }

    if (now < coupon.campaign.startDate || now > coupon.campaign.endDate) {
      throw new BadRequestException('Mã giảm giá không trong thời gian hiệu lực');
    }

    // Check usage limit
    if (coupon.usageLimit > 0 && coupon.usageCount >= coupon.usageLimit) {
      throw new BadRequestException('Mã giảm giá đã hết lượt sử dụng');
    }

    // Calculate cart subtotal
    const cartSubTotal = cartItems.reduce(
      (sum, item) => sum.add(new Decimal(item.price).mul(item.quantity)),
      new Decimal(0),
    );

    // Check minimum order value
    if (
      coupon.minOrderValue &&
      cartSubTotal.lt(new Decimal(coupon.minOrderValue))
    ) {
      throw new BadRequestException(
        `Đơn hàng tối thiểu ${coupon.minOrderValue} để sử dụng mã này`,
      );
    }

    // Calculate discount
    let discount: Decimal;

    if (coupon.type === 'PERCENTAGE') {
      // discountValue is percentage (e.g., 10 means 10%)
      discount = cartSubTotal
        .mul(new Decimal(coupon.discountValue))
        .div(100)
        .toDecimalPlaces(4, Decimal.ROUND_DOWN);

      // Cap at maxDiscount
      if (coupon.maxDiscount) {
        const maxDisc = new Decimal(coupon.maxDiscount);
        if (discount.gt(maxDisc)) {
          discount = maxDisc;
        }
      }
    } else {
      // FIXED_AMOUNT: discount is the fixed value
      discount = new Decimal(coupon.discountValue);
    }

    // Discount should not exceed cart subtotal
    if (discount.gt(cartSubTotal)) {
      discount = cartSubTotal;
    }

    return { code: coupon.code, discount };
  }

  /**
   * Generate a unique order number with collision retry.
   *
   * Format: FS-YYMMDD-XXXXX
   * The @unique constraint on orderNumber in DB ensures no duplicates.
   * On collision (extremely rare), retry with new random suffix.
   */
  private async generateUniqueOrderNumber(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const maxRetries = 5;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const orderNumber = this.generateOrderNumber();

      // Check if order number already exists
      const existing = await tx.order.findUnique({
        where: { orderNumber },
        select: { id: true },
      });

      if (!existing) {
        return orderNumber;
      }

      this.logger.warn(
        `Order number collision: ${orderNumber}, retrying (attempt ${attempt + 1})`,
      );
    }

    // Fallback: use UUID-based order number (guaranteed unique)
    return `FS-${uuidv4().slice(0, 12).toUpperCase()}`;
  }

  /**
   * Generate a human-readable order number.
   * Format: FS-YYMMDD-XXXXX
   */
  private generateOrderNumber(): string {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');

    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let random = '';
    for (let i = 0; i < 5; i++) {
      random += chars[Math.floor(Math.random() * chars.length)];
    }

    return `FS-${yy}${mm}${dd}-${random}`;
  }

  /**
   * Retrieve checkout result for an existing order group (used for idempotency).
   */
  private async getCheckoutResultByGroupId(
    groupId: string,
  ): Promise<CheckoutResult> {
    const orders = await this.prisma.order.findMany({
      where: { groupId },
      include: { items: true },
    });

    const checkoutOrders: CheckoutOrder[] = orders.map((order) => ({
      orderId: order.id,
      orderNumber: order.orderNumber,
      shopId: order.shopId,
      shopName: order.shopName,
      totalPrice: order.totalPrice,
      itemCount: order.items.length,
    }));

    const totalAmount = orders.reduce(
      (sum, order) => sum.add(new Decimal(order.totalPrice)),
      new Decimal(0),
    );

    return {
      groupId,
      orders: checkoutOrders,
      totalAmount,
    };
  }
}
```

### 6.4.6 Giải thích chi tiết từng bước trong checkout transaction

#### Bước 7a: Tạo Order

Mỗi `ShopGroup` trở thành 1 `Order`. Tất cả orders chia sẻ cùng `groupId` để frontend
có thể hiển thị "Đơn hàng của bạn gồm 3 gói từ 3 cửa hàng".

`idempotencyKey` xử lý trường hợp multi-shop: nếu có 3 shops, ta tạo 3 idempotency keys
bằng cách thêm suffix `_{shopId}`. Khi 1 shop: dùng key gốc.

#### Bước 7b: Tạo OrderItems

Dùng `createMany` thay vì loop `create` — 1 SQL INSERT thay vì N. Performance tốt hơn đáng kể
khi order có nhiều items.

#### Bước 7c: Reserve Inventory (quan trọng nhất)

```typescript
const updated = await tx.inventory.updateMany({
  where: {
    skuId: item.skuId,
    totalStock: {
      gte: currentReserved + item.quantity,
    },
  },
  data: {
    reservedStock: { increment: item.quantity },
  },
});
```

Đây là **optimistic locking pattern**: ta chỉ increment `reservedStock` nếu `totalStock`
đủ lớn để cover cả reserved hiện tại lẫn quantity mới. Nếu `updateMany` trả `count = 0`,
nghĩa là stock không đủ → throw exception → transaction rollback.

**Tại sao dùng `updateMany` thay vì `update`?** Vì `updateMany` cho phép WHERE clause phức
tạp (bao gồm conditional check), trong khi `update` chỉ WHERE trên unique field.

**Tại sao increment thay vì set?** `{ increment: N }` dịch thành SQL `SET reserved_stock = 
reserved_stock + N`. Nếu 2 checkout chạy đồng thời, cả 2 đều increment đúng — không bị
race condition "last write wins".

#### Bước 7d: Cập nhật Cart

Sau khi tạo orders thành công:
1. Xóa các selected items khỏi Cart (đã được ghi vào OrderItems)
2. Nếu giỏ hàng trống hoàn toàn → status = CONVERTED
3. Nếu còn items chưa selected → giữ ACTIVE

#### Transaction isolation level: ReadCommitted

Dùng `ReadCommitted` thay vì `Serializable` vì:
- `Serializable` sẽ block quá nhiều khi nhiều user checkout đồng thời
- `ReadCommitted` kết hợp với optimistic locking trên inventory là đủ an toàn
- Nếu 2 user cùng mua cùng SKU, tối đa 1 user sẽ bị conflict → retry

### 6.4.7 Phân bổ coupon discount theo tỷ lệ

Khi 1 coupon giảm 100k cho tổng đơn 500k gồm 3 shop:
- Shop A: subTotal = 200k (40%) → discount = 40k
- Shop B: subTotal = 150k (30%) → discount = 30k
- Shop C: subTotal = 150k (30%) → discount = 30k

**Vấn đề rounding**: 100k / 3 = 33.333...k × 3 = 99.999...k (mất 0.001k)

**Giải pháp**: Shop cuối cùng nhận **phần dư** (remainder):
```
Shop A: floor(100k * 200/500) = 40k
Shop B: floor(100k * 150/500) = 30k
Shop C: 100k - 40k - 30k = 30k (lấy phần còn lại)
```

Đây là pattern "penny rounding" chuẩn trong tài chính — đảm bảo tổng discount = chính xác
coupon value, không thừa/thiếu.

### 6.4.8 Checkout Controller

**File**: `backend/src/modules/checkout/checkout.controller.ts`

```typescript
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { CheckoutService } from './checkout.service';
import { CheckoutDto } from './dto/checkout.dto';
import type { Request } from 'express';

@ApiTags('Checkout')
@Controller('checkout')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @Post()
  @ApiOperation({ summary: 'Thanh toán giỏ hàng' })
  @ResponseMessage('Đặt hàng thành công')
  @ApiResponse({ status: 201, description: 'Checkout thành công, trả về orders + payment' })
  @ApiResponse({ status: 400, description: 'Giỏ hàng không hợp lệ hoặc có thay đổi' })
  @ApiResponse({ status: 409, description: 'Không đủ tồn kho (concurrent checkout)' })
  async checkout(@Req() req: Request, @Body() dto: CheckoutDto) {
    const user = req.user as { id: string };
    return this.checkoutService.checkout(user.id, dto);
  }
}
```

### 6.4.9 Checkout Module

**File**: `backend/src/modules/checkout/checkout.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { CheckoutService } from './checkout.service';
import { CheckoutController } from './checkout.controller';
import { CartModule } from '@modules/cart/cart.module';
import { PrismaModule } from 'src/core/database/prisma.module';

@Module({
  imports: [PrismaModule, CartModule],
  controllers: [CheckoutController],
  providers: [CheckoutService],
})
export class CheckoutModule {}
```

---

## Danh sách file cần tạo/sửa

### File mới

| # | File | Vai trò |
|---|---|---|
| 1 | `backend/src/modules/cart/cart.module.ts` | Module đăng ký Cart dependencies |
| 2 | `backend/src/modules/cart/cart.controller.ts` | REST endpoints cho giỏ hàng |
| 3 | `backend/src/modules/cart/cart.service.ts` | Business logic CRUD giỏ hàng |
| 4 | `backend/src/modules/cart/cart-validation.service.ts` | Validate cart trước checkout |
| 5 | `backend/src/modules/cart/cart-merge.service.ts` | Gộp giỏ guest vào giỏ user |
| 6 | `backend/src/modules/cart/dto/add-cart-item.dto.ts` | DTO thêm item |
| 7 | `backend/src/modules/cart/dto/update-cart-item.dto.ts` | DTO cập nhật quantity |
| 8 | `backend/src/modules/cart/dto/toggle-select.dto.ts` | DTO bật/tắt checkbox |
| 9 | `backend/src/modules/cart/types/cart-validation.types.ts` | Types cho validation result |
| 10 | `backend/src/modules/checkout/checkout.module.ts` | Module đăng ký Checkout dependencies |
| 11 | `backend/src/modules/checkout/checkout.controller.ts` | REST endpoint checkout |
| 12 | `backend/src/modules/checkout/checkout.service.ts` | Business logic checkout |
| 13 | `backend/src/modules/checkout/dto/checkout.dto.ts` | DTO cho checkout request |
| 14 | `backend/src/modules/checkout/types/checkout.types.ts` | Types cho checkout result |

### File cần sửa

| # | File | Thay đổi |
|---|---|---|
| 1 | `backend/src/app.module.ts` | Import `CartModule` và `CheckoutModule` |
| 2 | Auth module (login method) | Gọi `CartMergeService.mergeGuestCart()` sau login |

---

## Thứ tự triển khai

### Bước 1: DTOs và Types (không có dependency)

1. Tạo `backend/src/modules/cart/dto/add-cart-item.dto.ts`
2. Tạo `backend/src/modules/cart/dto/update-cart-item.dto.ts`
3. Tạo `backend/src/modules/cart/dto/toggle-select.dto.ts`
4. Tạo `backend/src/modules/cart/types/cart-validation.types.ts`
5. Tạo `backend/src/modules/checkout/dto/checkout.dto.ts`
6. Tạo `backend/src/modules/checkout/types/checkout.types.ts`

### Bước 2: Cart Service (core CRUD)

7. Tạo `backend/src/modules/cart/cart.service.ts`
8. Tạo `backend/src/modules/cart/cart.controller.ts`

### Bước 3: Cart Validation

9. Tạo `backend/src/modules/cart/cart-validation.service.ts`

### Bước 4: Cart Merge

10. Tạo `backend/src/modules/cart/cart-merge.service.ts`

### Bước 5: Cart Module (gom lại)

11. Tạo `backend/src/modules/cart/cart.module.ts`

### Bước 6: Checkout Flow

12. Tạo `backend/src/modules/checkout/checkout.service.ts`
13. Tạo `backend/src/modules/checkout/checkout.controller.ts`
14. Tạo `backend/src/modules/checkout/checkout.module.ts`

### Bước 7: Tích hợp

15. Import `CartModule` + `CheckoutModule` vào `app.module.ts`
16. Tích hợp `CartMergeService` vào auth login flow

---

## Các bẫy cần tránh (Pitfalls)

### Bẫy 1: Không re-validate giá khi checkout

```typescript
// WRONG — Tin giá trong CartItem mù quáng
async checkout(userId: string) {
  const cart = await this.getCart(userId);
  // Tạo order trực tiếp từ cart items → giá có thể đã cũ
  for (const item of cart.items) {
    await this.createOrderItem(item); // Dùng item.price (snapshot cũ)
  }
}

// RIGHT — Re-validate qua CartValidationService trước khi tạo order
async checkout(userId: string) {
  const validation = await this.cartValidationService.validateCart(userId);
  if (!validation.valid) {
    throw new BadRequestException({
      message: 'Giỏ hàng có thay đổi',
      changes: validation.changes,
      unavailable: validation.unavailable,
    });
  }
  // Giờ mới an toàn để tạo order
}
```

**Hậu quả nếu không validate**: Khách thấy giá 25 triệu trong giỏ nhưng shop đã tăng lên
27 triệu. Nếu tạo order với giá 25 triệu → shop mất tiền. Nếu tạo order với giá 27 triệu
(query real-time) → khách bị charge nhiều hơn mong đợi → dispute.

### Bẫy 2: Dùng float cho price calculation

```typescript
// WRONG — Float precision loss
const itemPrice = 25000.1234;
const quantity = 3;
const total = itemPrice * quantity; // 75000.3702 → có thể thành 75000.37019999...

// RIGHT — Dùng Decimal library
import { Decimal } from '@prisma/client/runtime/library';
const total = new Decimal('25000.1234').mul(3); // Chính xác: 75000.3702
```

**Hậu quả**: Sai 0.0001 VND mỗi transaction × triệu transactions/ngày = sai lệch đáng kể.
Đặc biệt khi tính tổng nhiều items rồi trừ coupon rồi cộng phí ship — mỗi bước nhân
sai số lên.

### Bẫy 3: Checkout không trong transaction

```typescript
// WRONG — Mỗi bước là query riêng, không atomic
async checkout(userId: string) {
  const order = await this.prisma.order.create({ ... });
  await this.prisma.orderItem.createMany({ ... });
  // Nếu server crash ở đây → có Order nhưng không có OrderItems
  await this.prisma.inventory.update({ ... });
  // Nếu crash ở đây → có Order, có OrderItems nhưng inventory không trừ
  await this.prisma.cart.update({ status: 'CONVERTED' });
}

// RIGHT — Tất cả trong $transaction
async checkout(userId: string) {
  await this.prisma.$transaction(async (tx) => {
    const order = await tx.order.create({ ... });
    await tx.orderItem.createMany({ ... });
    await tx.inventory.updateMany({ ... });
    await tx.cart.update({ ... });
    // Nếu bất kỳ bước nào fail → tất cả rollback
  });
}
```

**Hậu quả**: Order "zombie" — có trong DB nhưng thiếu data liên quan. Khách thấy đơn hàng
nhưng không có items, hoặc có items nhưng inventory không bị trừ → overselling.

### Bẫy 4: Không group items theo shop

```typescript
// WRONG — Tạo 1 order cho nhiều shop
async checkout(userId: string) {
  const order = await this.prisma.order.create({
    data: {
      userId,
      shopId: cart.items[0].shopId, // Chỉ lấy shop đầu tiên?!
      items: { create: allItems },
    },
  });
}

// RIGHT — Group by shop, mỗi shop 1 order
async checkout(userId: string) {
  const groups = this.groupItemsByShop(cart.items);
  for (const group of groups) {
    await tx.order.create({
      data: {
        groupId, // Gom các orders lại
        shopId: group.shopId,
        items: { create: group.items },
      },
    });
  }
}
```

**Hậu quả**: Không thể giao hàng (ai fulfill?), không thể tính phí ship riêng, không thể
hoàn tiền từng phần. Toàn bộ seller dashboard bị sai.

### Bẫy 5: Race condition khi reserve inventory

```typescript
// WRONG — Check-then-update (race condition)
async reserveStock(skuId: string, quantity: number) {
  const inv = await tx.inventory.findUnique({ where: { skuId } });
  const available = inv.totalStock - inv.reservedStock;

  if (available < quantity) {
    throw new Error('Hết hàng');
  }

  // RACE: Giữa findUnique và update, user khác có thể đã reserve
  await tx.inventory.update({
    where: { skuId },
    data: { reservedStock: inv.reservedStock + quantity }, // Có thể oversell!
  });
}

// RIGHT — Atomic conditional update (optimistic locking)
const updated = await tx.inventory.updateMany({
  where: {
    skuId,
    totalStock: {
      gte: currentReserved + quantity, // Điều kiện kiểm tra ngay trong WHERE
    },
  },
  data: {
    reservedStock: { increment: quantity }, // Dùng increment, không set cứng
  },
});

if (updated.count === 0) {
  throw new ConflictException('Không đủ hàng');
}
```

**Hậu quả**: Overselling — bán 100 cái iPhone nhưng kho chỉ có 50. Đặc biệt nguy hiểm
trong Flash Sale khi hàng trăm user checkout cùng lúc.

### Bẫy 6: Không xử lý idempotency

```typescript
// WRONG — Mỗi lần gọi tạo order mới
@Post('checkout')
async checkout(@Body() dto: CheckoutDto) {
  return this.checkoutService.checkout(userId, dto);
  // Nếu client retry (network timeout) → tạo 2 đơn hàng trùng!
}

// RIGHT — Kiểm tra idempotency key trước
async checkout(userId: string, dto: CheckoutDto) {
  if (dto.idempotencyKey) {
    const existing = await this.prisma.order.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });
    if (existing) {
      return this.getCheckoutResultByGroupId(existing.groupId!);
    }
  }
  // Proceed with new checkout...
}
```

**Hậu quả**: Khách bấm "Thanh toán" 2 lần (do lag) → tạo 2 đơn hàng, bị charge 2 lần.
Idempotency key đảm bảo cùng 1 request chỉ tạo order 1 lần.

---

## Câu hỏi phỏng vấn

### Câu 1: Tại sao tách 1 checkout thành N orders?

**Trả lời mẫu**: Đây là đặc thù của mô hình marketplace. Mỗi order phải thuộc về đúng 1 shop
vì lý do:

1. **Fulfillment độc lập**: Shop A ở Hà Nội, Shop B ở HCM — giao hàng và tracking riêng biệt
2. **Trạng thái khác nhau**: Shop A đã giao xong, Shop B vẫn đang đóng gói
3. **Phí ship riêng**: Tính từ kho của từng shop đến địa chỉ khách
4. **Hoàn tiền từng phần**: Khách trả hàng 1 shop nhưng giữ hàng shop khác
5. **Seller dashboard**: Mỗi seller chỉ thấy orders của mình

`groupId` là cầu nối — cho phép gom N orders lại để hiển thị "Đơn hàng cùng lượt thanh toán"
trên giao diện khách hàng.

**Follow-up**: Nếu cả 3 orders đều từ cùng 1 shop thì sao? → Vẫn nhóm thành 1 order duy
nhất cho shop đó (groupItemsByShop tự gom).

### Câu 2: Guest cart merge hoạt động thế nào?

**Trả lời mẫu**: Khi khách chưa đăng nhập thêm hàng vào giỏ, backend tạo Cart với
`userId = sessionId` (từ cookie). Khi khách đăng nhập:

1. Auth service nhận `sessionId` từ cookie
2. Gọi `CartMergeService.mergeGuestCart(sessionId, userId)`
3. Tìm giỏ guest (WHERE sessionId = X AND status = ACTIVE)
4. Tìm/tạo giỏ user (WHERE userId = Y AND status = ACTIVE)
5. Merge: cùng SKU → giữ quantity lớn hơn; chỉ có ở guest → chuyển sang user
6. Xóa giỏ guest (status → CONVERTED)

**Tại sao giữ quantity lớn hơn thay vì cộng dồn?** Vì khách thường thêm cùng 1 sản phẩm
trước và sau login — đó là cùng 1 intent mua, không phải 2 intent riêng biệt.

**Tại sao fire-and-forget?** Merge không nên block response login. Nếu merge fail, khách vẫn
login thành công — giỏ guest sẽ được merge lần đăng nhập sau.

### Câu 3: Price snapshot vs real-time price?

**Trả lời mẫu**: Có 2 thời điểm quan trọng:

**Thời điểm 1 — Add to cart**: Snapshot giá hiện tại vào `CartItem.price`. Khách thấy giá
này khi xem giỏ hàng. Đây là "promise" với khách: "giá lúc bạn thêm giỏ là X".

**Thời điểm 2 — Checkout**: Re-validate giá qua `CartValidationService`:
- Nếu giá không đổi → proceed bình thường
- Nếu giá thay đổi → trả về `PriceChange[]` cho frontend hiển thị
- Khách phải xác nhận (acknowledge) → gọi `autoFixCart()` → checkout lại

**Tại sao không dùng real-time price suốt?** Vì UX kém — khách thêm giỏ thấy 25 triệu,
5 phút sau mở giỏ thấy 27 triệu mà không ai thông báo. Snapshot + re-validate cho khách
biết rõ ràng giá đã thay đổi.

**Tại sao không lock giá khi add to cart?** Vì giỏ hàng có thể tồn tại nhiều ngày/tuần.
Lock giá sẽ tạo cam kết tài chính phi thực tế cho shop.

### Câu 4: Làm sao tránh overselling trong checkout đồng thời?

**Trả lời mẫu**: Dùng **optimistic locking** trên bảng Inventory:

```sql
UPDATE inventories
SET reserved_stock = reserved_stock + :quantity
WHERE sku_id = :skuId
AND total_stock >= reserved_stock + :quantity
```

Điều kiện `total_stock >= reserved_stock + quantity` nằm **trong WHERE clause**, được
đánh giá atomically bởi PostgreSQL. Nếu 100 user checkout đồng thời cho 10 items còn lại:
- 10 user đầu: UPDATE thành công (count = 1)
- 90 user sau: UPDATE trả count = 0 → throw ConflictException → transaction rollback

Không cần pessimistic locking (SELECT FOR UPDATE) vì:
1. Optimistic locking nhẹ hơn (không giữ lock)
2. Conflict rate thấp trong hầu hết trường hợp (trừ Flash Sale)
3. Dễ scale horizontal hơn

**Trong Flash Sale thì sao?** Flash Sale dùng thêm Redis atomic counter (`DECR`) để pre-check
trước khi vào DB transaction — giảm áp lực lên PostgreSQL.

### Câu 5: Decimal arithmetic quan trọng thế nào?

**Trả lời mẫu**: Cực kỳ quan trọng trong hệ thống tài chính. JavaScript `number` là IEEE 754
double-precision float — có precision khoảng 15-17 significant digits nhưng **không chính xác
cho mọi số thập phân**.

Ví dụ kinh điển:
```javascript
0.1 + 0.2 === 0.3 // false! (= 0.30000000000000004)
```

Trong e-commerce, sai 0.0001 VND × 1 triệu transactions = sai 100 VND/ngày. Nghe ít nhưng:
1. Audit fail (tiền vào ≠ tiền ra)
2. Tích lũy theo năm: 36,500 VND
3. Các currency khác (USD) sai lệch lớn hơn

**Giải pháp**: Dùng `Decimal` library xuyên suốt — từ DB (Decimal(19,4)) → Prisma (Prisma.Decimal)
→ Business logic (Decimal methods) → API response (string). **Không bao giờ** ép về `number`
để tính toán.

---

## Tổng kết Phase 6

### Checklist hoàn thành

- [ ] Cart CRUD: add, update quantity, remove, toggle select, clear
- [ ] Cart summary grouped by shop
- [ ] Cart validation: SKU/Product/Shop status, stock, price changes
- [ ] Auto-fix cart (update prices, remove unavailable items)
- [ ] Guest cart creation and merge on login
- [ ] Checkout: validate → group by shop → transaction → N orders
- [ ] Coupon validation and proportional discount distribution
- [ ] Idempotency key handling
- [ ] Inventory reservation with optimistic locking
- [ ] Order number generation with collision retry
- [ ] All DTOs with class-validator decorators
- [ ] All controllers with Swagger decorators
- [ ] Import modules vào app.module.ts

### Metrics đánh giá

| Metric | Target |
|---|---|
| Checkout latency (p95) | < 500ms |
| Cart validation (10 items) | < 100ms (2 queries) |
| Overselling rate | 0% (optimistic lock) |
| Duplicate order rate | 0% (idempotency key) |
| Price discrepancy | 0 (Decimal throughout) |
