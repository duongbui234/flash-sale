# Phase 5: Product CRUD & File Upload

> **Stack liên quan:** NestJS + Prisma + PostgreSQL + MinIO (S3-compatible) + Redis
> **Patterns:** CQRS (Command/Query Separation), Cursor Pagination, Presigned URL, Soft Delete
> **Thời gian estimate:** 3–4 ngày

---

## Tại sao Phase này quan trọng?

Phase 5 là nơi **business logic thực sự bắt đầu**: Seller tạo sản phẩm, upload ảnh, và Buyer tìm kiếm. Đây là nơi ba vấn đề kinh điển của backend xuất hiện cùng lúc:

### 1. Read/Write workload hoàn toàn khác nhau

Trong một sàn thương mại điện tử thực tế:

- **Write** (tạo/sửa sản phẩm): Seller thực hiện — low frequency, ~100 req/phút
- **Read** (xem sản phẩm, listing): Buyer thực hiện — high frequency, ~50,000 req/phút

Nếu dùng chung một service, khi đọc load cao → lock database → ghi bị chậm → Seller tạo sản phẩm thất bại. CQRS tách biệt hai luồng này để scale độc lập.

### 2. Offset pagination không dùng được ở scale lớn

`SELECT ... LIMIT 20 OFFSET 10000` buộc PostgreSQL scan qua 10,000 rows rồi bỏ đi. Với catalog 1 triệu sản phẩm:

- Offset 0: 2ms
- Offset 100,000: 850ms
- Offset 500,000: 4,200ms

Cursor pagination dùng `WHERE id > $cursor` + index → luôn O(log N).

### 3. File upload trực tiếp qua backend = bottleneck

Upload ảnh 5MB × 100 concurrent users = 500MB bandwidth/giây qua NestJS. Server bị nghẹn I/O, không xử lý được API request khác. Presigned URL cho phép client upload thẳng vào MinIO, backend chỉ phát token — giảm load 95%.

---

## 1. CQRS — Command/Query Responsibility Segregation

### WHY — Giải thích từ gốc rễ

CQRS không phải là "tách controller thành hai file". Nó là **nguyên lý kiến trúc**: mọi operation đều là Command (thay đổi state) hoặc Query (đọc state), và hai loại này có:

|                | Command             | Query                |
| -------------- | ------------------- | -------------------- |
| Return         | void / ID           | Data                 |
| Cache          | Không               | Được                 |
| Scale          | Vertical            | Horizontal           |
| Validation     | Business rules nặng | Chỉ input validation |
| DB transaction | Bắt buộc            | Thường không cần     |

**Scenario thực tế:** Lazada sale 12/12 — 200,000 users đang xem trang sản phẩm (Query), trong khi 500 Seller đang sửa giá (Command). Nếu chung service → query lock row → command timeout. Tách CQRS → Query service có thể dùng read replica, Command service dùng primary.

**Lưu ý:** Trong Phase này chúng ta implement CQRS **within a single service** (không tách microservice). Điều này đủ để demo concept và chuẩn bị cho việc tách sau.

### HOW — Implement từng bước

#### Bước 1: Cấu trúc folder

```
src/modules/product/
├── commands/
│   ├── create-product/
│   │   ├── create-product.command.ts
│   │   ├── create-product.handler.ts
│   │   └── create-product.dto.ts
│   ├── update-product/
│   │   ├── update-product.command.ts
│   │   ├── update-product.handler.ts
│   │   └── update-product.dto.ts
│   └── delete-product/
│       ├── delete-product.command.ts
│       └── delete-product.handler.ts
├── queries/
│   ├── get-product/
│   │   ├── get-product.query.ts
│   │   ├── get-product.handler.ts
│   │   └── product.view-model.ts
│   └── list-products/
│       ├── list-products.query.ts
│       ├── list-products.handler.ts
│       └── product-list.view-model.ts
├── product.controller.ts
├── product.module.ts
└── product.read.service.ts   ← facade for queries
    product.write.service.ts  ← facade for commands
```

#### Bước 2: Command class

```typescript
// src/modules/product/commands/create-product/create-product.command.ts

export class CreateProductCommand {
    constructor(
        // sellerId lấy từ JWT, KHÔNG từ body — tránh IDOR
        public readonly sellerId: string,
        public readonly name: string,
        // Giá luôn là integer (đồng) — theo convention Phase 0
        public readonly priceInCents: number,
        public readonly stock: number,
        public readonly categoryId: string,
        public readonly description: string,
        // MinIO keys đã upload — không phải raw file
        public readonly imageKeys: string[],
        // Correlation ID để trace audit log
        public readonly correlationId: string,
    ) {}
}
```

#### Bước 3: Command Handler — đây là nơi business logic sống

```typescript
// src/modules/product/commands/create-product/create-product.handler.ts

import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { PrismaService } from '@common/prisma/prisma.service';
import { AuditService } from '@modules/audit/audit.service';
import { CreateProductCommand } from './create-product.command';
import { BadRequestException } from '@nestjs/common';
import { Money } from '@common/value-objects/money';

@CommandHandler(CreateProductCommand)
export class CreateProductHandler implements ICommandHandler<CreateProductCommand> {
    constructor(
        private readonly prisma: PrismaService,
        private readonly auditService: AuditService,
    ) {}

    async execute(command: CreateProductCommand): Promise<{ id: string }> {
        const { sellerId, name, priceInCents, stock, categoryId, description, imageKeys, correlationId } = command;

        // Business rule 1: Seller phải ở trạng thái APPROVED
        // (Phase 4 đã handle seller onboarding)
        const seller = await this.prisma.seller.findUnique({
            where: { userId: sellerId },
            select: { id: true, status: true },
        });

        if (!seller || seller.status !== 'APPROVED') {
            throw new BadRequestException('Seller account must be approved before listing products');
        }

        // Business rule 2: Validate money — dùng Money value object
        const price = Money.of(priceInCents, 'VND');
        if (price.isNegative() || price.isZero()) {
            throw new BadRequestException('Product price must be positive');
        }

        // Business rule 3: Max 10 images per product
        if (imageKeys.length > 10) {
            throw new BadRequestException('Maximum 10 images per product');
        }

        // Business rule 4: imageKeys phải thuộc về seller này
        // (Tránh một seller dùng ảnh của seller khác)
        const validKeys = await this.verifyImageOwnership(imageKeys, sellerId);
        if (!validKeys) {
            throw new BadRequestException('Invalid image references');
        }

        // Tạo product trong transaction
        const product = await this.prisma.$transaction(async (tx) => {
            const created = await tx.product.create({
                data: {
                    sellerId: seller.id,
                    name: name.trim(),
                    // Lưu integer, không lưu float
                    priceInCents,
                    priceCurrency: 'VND',
                    stock,
                    categoryId,
                    description: description.trim(),
                    status: 'DRAFT', // Mặc định DRAFT, cần approve để publish
                    images: {
                        create: imageKeys.map((key, index) => ({
                            storageKey: key,
                            sortOrder: index,
                        })),
                    },
                },
                select: { id: true },
            });

            return created;
        });

        // Audit log — fire-and-forget (không await)
        this.auditService.log({
            action: 'PRODUCT_CREATED',
            actorId: sellerId,
            resourceType: 'Product',
            resourceId: product.id,
            correlationId,
            metadata: { name, priceInCents, stock },
        });

        return { id: product.id };
    }

    private async verifyImageOwnership(keys: string[], sellerId: string): Promise<boolean> {
        // Check tất cả keys phải được upload bởi seller này
        // và chưa được gán cho product khác
        const uploads = await this.prisma.pendingUpload.findMany({
            where: {
                storageKey: { in: keys },
                uploadedBy: sellerId,
                assignedToProduct: null, // Chưa được dùng
            },
        });

        return uploads.length === keys.length;
    }
}
```

#### Bước 4: Query Handler

```typescript
// src/modules/product/queries/get-product/get-product.handler.ts

import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { PrismaService } from '@common/prisma/prisma.service';
import { RedisService } from '@common/redis/redis.service';
import { NotFoundException } from '@nestjs/common';
import { GetProductQuery } from './get-product.query';
import { ProductViewModel } from './product.view-model';
import { MinioService } from '@modules/storage/minio.service';

@QueryHandler(GetProductQuery)
export class GetProductHandler implements IQueryHandler<GetProductQuery> {
    // Cache TTL: 5 phút cho product detail
    private readonly CACHE_TTL = 300;

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly minio: MinioService,
    ) {}

    async execute(query: GetProductQuery): Promise<ProductViewModel> {
        const cacheKey = `product:${query.productId}`;

        // Thử cache trước
        const cached = await this.redis.get(cacheKey);
        if (cached) {
            return JSON.parse(cached) as ProductViewModel;
        }

        const product = await this.prisma.product.findUnique({
            where: {
                id: query.productId,
                // Query handler chỉ trả về published products cho public
                // Seller xem DRAFT product qua một query khác (GetMyProductQuery)
                status: 'PUBLISHED',
                deletedAt: null,
            },
            include: {
                images: {
                    orderBy: { sortOrder: 'asc' },
                    select: { storageKey: true, sortOrder: true },
                },
                category: {
                    select: { id: true, name: true, slug: true },
                },
                seller: {
                    select: {
                        id: true,
                        shopName: true,
                        // Không expose sellerUserId — privacy
                    },
                },
            },
        });

        if (!product) {
            throw new NotFoundException(`Product ${query.productId} not found`);
        }

        // Tạo presigned URL cho ảnh — expire sau 1 giờ
        const imageUrls = await Promise.all(
            product.images.map((img) => this.minio.getPresignedUrl(img.storageKey, 3600)),
        );

        const viewModel: ProductViewModel = {
            id: product.id,
            name: product.name,
            price: {
                amount: product.priceInCents,
                currency: product.priceCurrency,
                // Formatted cho display
                display: new Intl.NumberFormat('vi-VN', {
                    style: 'currency',
                    currency: 'VND',
                }).format(product.priceInCents),
            },
            stock: product.stock,
            description: product.description,
            images: imageUrls,
            category: product.category,
            seller: product.seller,
            createdAt: product.createdAt.toISOString(),
            updatedAt: product.updatedAt.toISOString(),
        };

        // Cache kết quả — SET với TTL
        await this.redis.setex(cacheKey, this.CACHE_TTL, JSON.stringify(viewModel));

        return viewModel;
    }
}
```

#### Bước 5: Write Service và Read Service là facades

```typescript
// src/modules/product/product.write.service.ts
import { CommandBus } from '@nestjs/cqrs';
import { Injectable } from '@nestjs/common';
import { CreateProductCommand } from './commands/create-product/create-product.command';
import { CreateProductDto } from './commands/create-product/create-product.dto';
import { RequestContext } from '@common/context/request-context';

@Injectable()
export class ProductWriteService {
    constructor(private readonly commandBus: CommandBus) {}

    async createProduct(sellerId: string, dto: CreateProductDto) {
        const correlationId = RequestContext.getCorrelationId();

        return this.commandBus.execute(
            new CreateProductCommand(
                sellerId,
                dto.name,
                dto.priceInCents,
                dto.stock,
                dto.categoryId,
                dto.description,
                dto.imageKeys,
                correlationId,
            ),
        );
    }

    async updateProduct(sellerId: string, productId: string, dto: UpdateProductDto) {
        const correlationId = RequestContext.getCorrelationId();

        return this.commandBus.execute(new UpdateProductCommand(sellerId, productId, dto, correlationId));
    }

    async deleteProduct(sellerId: string, productId: string) {
        return this.commandBus.execute(new DeleteProductCommand(sellerId, productId));
    }
}

// src/modules/product/product.read.service.ts
import { QueryBus } from '@nestjs/cqrs';
import { Injectable } from '@nestjs/common';

@Injectable()
export class ProductReadService {
    constructor(private readonly queryBus: QueryBus) {}

    async getProduct(productId: string) {
        return this.queryBus.execute(new GetProductQuery(productId));
    }

    async listProducts(filters: ListProductsDto) {
        return this.queryBus.execute(new ListProductsQuery(filters));
    }
}
```

#### Bước 6: Controller gọi đúng service

```typescript
// src/modules/product/product.controller.ts
import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { PermissionsGuard } from '@common/guards/permissions.guard';
import { Permissions } from '@common/decorators/permissions.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { ProductWriteService } from './product.write.service';
import { ProductReadService } from './product.read.service';
import { CreateProductDto } from './commands/create-product/create-product.dto';
import { ListProductsDto } from './queries/list-products/list-products.dto';

@Controller('products')
export class ProductController {
    constructor(
        // Inject hai service riêng biệt
        private readonly writeService: ProductWriteService,
        private readonly readService: ProductReadService,
    ) {}

    // ─── WRITE endpoints ───────────────────────────────────────────────

    @Post()
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @Permissions('product:create')
    async createProduct(@CurrentUser() user: JwtPayload, @Body() dto: CreateProductDto) {
        return this.writeService.createProduct(user.sub, dto);
    }

    @Put(':id')
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @Permissions('product:update')
    async updateProduct(
        @Param('id') productId: string,
        @CurrentUser() user: JwtPayload,
        @Body() dto: UpdateProductDto,
    ) {
        return this.writeService.updateProduct(user.sub, productId, dto);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @Permissions('product:delete')
    async deleteProduct(@Param('id') productId: string, @CurrentUser() user: JwtPayload) {
        return this.writeService.deleteProduct(user.sub, productId);
    }

    // ─── READ endpoints ────────────────────────────────────────────────

    // Public — không cần auth
    @Get(':id')
    async getProduct(@Param('id') productId: string) {
        return this.readService.getProduct(productId);
    }

    @Get()
    async listProducts(@Query() filters: ListProductsDto) {
        return this.readService.listProducts(filters);
    }
}
```

---

## 2. Cursor Pagination

### WHY — Giải thích từ gốc rễ

**Tại sao Offset Pagination thất bại ở scale?**

Giả sử bạn có bảng `products` với 1,000,000 rows, muốn lấy trang 500 (offset 9,980):

```sql
-- Offset pagination
SELECT * FROM products ORDER BY created_at DESC LIMIT 20 OFFSET 9980;
```

PostgreSQL phải:

1. Full index scan theo `created_at` → 10,000 rows
2. Skip 9,980 rows
3. Return 20 rows

Đây là **O(N) với N = offset**. Không có cách nào tránh được vì database phải đếm đến row thứ 9,980 mới biết bỏ đi.

**Vấn đề thứ hai: Page drift**

User đang ở page 3. Trong lúc đó có 5 sản phẩm mới được thêm vào đầu. User bấm "Next" → page 4 bây giờ chứa 5 sản phẩm đã thấy ở cuối page 3. Đây gọi là **phantom reads**.

**Cursor Pagination giải quyết cả hai:**

```sql
-- Cursor pagination (cursor = last seen id)
SELECT * FROM products
WHERE id < $last_id  -- Dùng index trực tiếp
ORDER BY id DESC
LIMIT 20;
```

- Index seek → O(log N) bất kể offset
- Cursor là stable pointer → không bị drift

**Trade-off phải nói trong phỏng vấn:**

- Không nhảy đến page tùy ý ("Trang 500")
- Chỉ có Next/Prev, không có page numbers
- Cursor phải opaque (encode để tránh client tamper)

### HOW — Implement từng bước

#### Bước 1: Prisma schema

```prisma
// prisma/models/product.prisma

model Product {
  id          String   @id @default(cuid())
  sellerId    String
  categoryId  String
  name        String
  description String   @db.Text

  // Tiền: integer + currency (không float)
  priceInCents  Int
  priceCurrency String  @default("VND")

  stock       Int      @default(0)
  status      ProductStatus @default(DRAFT)

  // Soft delete
  deletedAt   DateTime?

  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  // Relations
  seller      Seller   @relation(fields: [sellerId], references: [id])
  category    Category @relation(fields: [categoryId], references: [id])
  images      ProductImage[]
  flashSaleItems FlashSaleItem[]

  // Indexes — quan trọng cho pagination + filtering
  @@index([status, createdAt(sort: Desc)])         // List by status
  @@index([sellerId, status, createdAt(sort: Desc)]) // Seller's products
  @@index([categoryId, status, priceInCents])       // Category + price filter
  @@index([deletedAt])                              // Soft delete filter
}

model ProductImage {
  id         String  @id @default(cuid())
  productId  String
  storageKey String  // MinIO object key
  sortOrder  Int

  product    Product @relation(fields: [productId], references: [id])

  @@index([productId, sortOrder])
}

// Track pending uploads (trước khi gán vào product)
model PendingUpload {
  id              String    @id @default(cuid())
  storageKey      String    @unique
  uploadedBy      String    // userId của seller
  mimeType        String
  sizeBytes       BigInt
  assignedToProduct String? // null = chưa dùng
  expiresAt       DateTime  // Tự động xóa nếu không dùng trong 24h
  createdAt       DateTime  @default(now())

  @@index([uploadedBy, assignedToProduct])
  @@index([expiresAt])
}

enum ProductStatus {
  DRAFT
  PENDING_REVIEW
  PUBLISHED
  REJECTED
  ARCHIVED
}
```

#### Bước 2: Cursor encoding/decoding

Cursor phải **opaque** — client không được biết structure bên trong. Encode bằng base64 để che giấu.

```typescript
// src/common/pagination/cursor.ts

export interface CursorPayload {
    id: string;
    // Thêm sort field nếu sort theo createdAt (compound cursor)
    createdAt?: string;
}

export class Cursor {
    /**
     * Encode cursor payload thành string opaque
     * Client nhận được chuỗi này không decode được (meaningful)
     */
    static encode(payload: CursorPayload): string {
        const json = JSON.stringify(payload);
        return Buffer.from(json).toString('base64url');
    }

    /**
     * Decode cursor string từ client
     * Throw nếu invalid — không cho client inject arbitrary values
     */
    static decode(cursor: string): CursorPayload {
        try {
            const json = Buffer.from(cursor, 'base64url').toString('utf-8');
            const parsed = JSON.parse(json) as CursorPayload;

            // Validate structure — tránh injection
            if (typeof parsed.id !== 'string' || !parsed.id) {
                throw new Error('Invalid cursor structure');
            }

            return parsed;
        } catch {
            throw new BadRequestException('Invalid pagination cursor');
        }
    }
}
```

#### Bước 3: ListProducts Query Handler với cursor pagination

```typescript
// src/modules/product/queries/list-products/list-products.handler.ts

import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { PrismaService } from '@common/prisma/prisma.service';
import { Cursor } from '@common/pagination/cursor';
import { ListProductsQuery } from './list-products.query';
import { ProductListViewModel, PaginatedResult } from './product-list.view-model';

@QueryHandler(ListProductsQuery)
export class ListProductsHandler implements IQueryHandler<ListProductsQuery> {
    // Default page size
    private readonly DEFAULT_LIMIT = 20;
    private readonly MAX_LIMIT = 100;

    constructor(private readonly prisma: PrismaService) {}

    async execute(query: ListProductsQuery): Promise<PaginatedResult<ProductListViewModel>> {
        const { cursor, limit: rawLimit, categoryId, minPrice, maxPrice, sellerId, search } = query;

        // Clamp limit — tránh client yêu cầu 10000 rows
        const limit = Math.min(rawLimit ?? this.DEFAULT_LIMIT, this.MAX_LIMIT);

        // Decode cursor nếu có
        let cursorPayload: { id: string; createdAt: string } | undefined;
        if (cursor) {
            cursorPayload = Cursor.decode(cursor) as {
                id: string;
                createdAt: string;
            };
        }

        // Build where clause
        const where: Prisma.ProductWhereInput = {
            status: 'PUBLISHED',
            deletedAt: null,
            // Cursor condition — "lấy records sau cursor này"
            ...(cursorPayload && {
                OR: [
                    // Cùng createdAt nhưng id nhỏ hơn (tiebreaker)
                    {
                        createdAt: { equals: new Date(cursorPayload.createdAt) },
                        id: { lt: cursorPayload.id },
                    },
                    // createdAt cũ hơn
                    {
                        createdAt: { lt: new Date(cursorPayload.createdAt) },
                    },
                ],
            }),
            // Filters
            ...(categoryId && { categoryId }),
            ...(sellerId && { seller: { id: sellerId } }),
            ...(minPrice !== undefined && { priceInCents: { gte: minPrice } }),
            ...(maxPrice !== undefined && { priceInCents: { lte: maxPrice } }),
            // Search — basic ILIKE (Phase 6 sẽ dùng Elasticsearch)
            ...(search && {
                name: { contains: search, mode: 'insensitive' },
            }),
        };

        // Lấy limit + 1 để biết có page tiếp theo không
        const products = await this.prisma.product.findMany({
            where,
            orderBy: [
                { createdAt: 'desc' },
                { id: 'desc' }, // Tiebreaker đảm bảo deterministic order
            ],
            take: limit + 1,
            select: {
                id: true,
                name: true,
                priceInCents: true,
                priceCurrency: true,
                stock: true,
                createdAt: true,
                images: {
                    take: 1, // Chỉ lấy ảnh đầu tiên cho thumbnail
                    orderBy: { sortOrder: 'asc' },
                    select: { storageKey: true },
                },
                category: {
                    select: { id: true, name: true },
                },
                seller: {
                    select: { id: true, shopName: true },
                },
            },
        });

        // Kiểm tra có page tiếp theo
        const hasNextPage = products.length > limit;
        const items = hasNextPage ? products.slice(0, -1) : products;

        // Tạo next cursor từ item cuối cùng
        let nextCursor: string | null = null;
        if (hasNextPage && items.length > 0) {
            const last = items[items.length - 1];
            nextCursor = Cursor.encode({
                id: last.id,
                createdAt: last.createdAt.toISOString(),
            });
        }

        return {
            items: items.map((p) => ({
                id: p.id,
                name: p.name,
                price: {
                    amount: p.priceInCents,
                    currency: p.priceCurrency,
                    display: new Intl.NumberFormat('vi-VN', {
                        style: 'currency',
                        currency: 'VND',
                    }).format(p.priceInCents),
                },
                stock: p.stock,
                thumbnail: p.images[0]?.storageKey ?? null,
                category: p.category,
                seller: p.seller,
                createdAt: p.createdAt.toISOString(),
            })),
            pagination: {
                limit,
                nextCursor,
                hasNextPage,
            },
        };
    }
}
```

#### Bước 4: DTO với validation

```typescript
// src/modules/product/queries/list-products/list-products.dto.ts

import { IsOptional, IsString, IsInt, Min, Max, IsPositive } from 'class-validator';
import { Type, Transform } from 'class-transformer';

export class ListProductsDto {
    @IsOptional()
    @IsString()
    cursor?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number;

    @IsOptional()
    @IsString()
    categoryId?: string;

    @IsOptional()
    @IsString()
    sellerId?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @IsPositive()
    minPrice?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @IsPositive()
    maxPrice?: number;

    @IsOptional()
    @IsString()
    @Transform(({ value }) => value?.trim()) // Trim whitespace
    search?: string;
}
```

---

## 3. File Upload với MinIO (Presigned URL)

### WHY — Giải thích từ gốc rễ

**Flow upload truyền thống (sai):**

```
Client → POST /upload (5MB file) → NestJS Server → MinIO
```

Vấn đề:

- NestJS phải buffer toàn bộ file trong memory
- 100 concurrent uploads × 5MB = 500MB RAM usage
- Server I/O bound → các API khác bị chậm
- Bandwidth cost double (client → server → MinIO)

**Flow Presigned URL (đúng):**

```
Client → GET /upload-url → NestJS → [tạo presigned URL] → Client
Client → PUT [presigned URL] → MinIO trực tiếp
Client → POST /confirm-upload → NestJS → [verify + record in DB]
```

Benefits:

- NestJS chỉ xử lý metadata, không handle bytes
- MinIO enforce file size limit và content type
- Bandwidth client → MinIO trực tiếp (không qua server)
- Có thể upload song song nhiều files

**MinIO Presigned URL hoạt động như thế nào?**

MinIO tạo URL có chữ ký HMAC:

```
https://minio.internal/products/abc123.jpg
  ?X-Amz-Algorithm=AWS4-HMAC-SHA256
  &X-Amz-Credential=...
  &X-Amz-Date=...
  &X-Amz-Expires=3600
  &X-Amz-SignedHeaders=content-type
  &X-Amz-Signature=[HMAC của tất cả params]
```

URL này chỉ valid trong 1 giờ, chỉ cho PUT method, và bị gắn với content-type. Nếu ai sửa một tham số → signature không khớp → MinIO reject.

### HOW — Implement từng bước

#### Bước 1: MinIO Service

```typescript
// src/modules/storage/minio.service.ts

import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import { InjectPrisma } from '@common/prisma/inject-prisma.decorator';
import { PrismaService } from '@common/prisma/prisma.service';

@Injectable()
export class MinioService implements OnModuleInit {
    private readonly logger = new Logger(MinioService.name);
    private client: Minio.Client;
    private readonly bucketName: string;

    constructor(
        private readonly config: ConfigService,
        private readonly prisma: PrismaService,
    ) {
        this.bucketName = this.config.get<string>('minio.bucket');
    }

    async onModuleInit(): Promise<void> {
        this.client = new Minio.Client({
            endPoint: this.config.get<string>('minio.endpoint'),
            port: this.config.get<number>('minio.port'),
            useSSL: this.config.get<boolean>('minio.useSSL'),
            accessKey: this.config.get<string>('minio.accessKey'),
            secretKey: this.config.get<string>('minio.secretKey'),
        });

        await this.ensureBucketExists();
        await this.setBucketPolicy();
        this.logger.log(`MinIO connected. Bucket: ${this.bucketName}`);
    }

    /**
     * Tạo presigned URL để client upload trực tiếp vào MinIO.
     * Server không handle bytes — chỉ phát token.
     */
    async createPresignedUploadUrl(params: {
        sellerId: string;
        filename: string;
        contentType: string;
        sizeBytes: number;
    }): Promise<{ uploadUrl: string; storageKey: string; expiresAt: Date }> {
        // Validate content type — chỉ cho phép ảnh
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(params.contentType)) {
            throw new BadRequestException(
                `File type ${params.contentType} not allowed. Use: ${allowedTypes.join(', ')}`,
            );
        }

        // Max 10MB per image
        const MAX_SIZE = 10 * 1024 * 1024;
        if (params.sizeBytes > MAX_SIZE) {
            throw new BadRequestException(`File too large. Max size: ${MAX_SIZE / 1024 / 1024}MB`);
        }

        // Tạo unique key — seller prefix để phân tách
        // Format: sellers/{sellerId}/products/{date}/{uuid}.{ext}
        const ext = params.contentType.split('/')[1];
        const date = new Date().toISOString().split('T')[0]; // 2024-01-15
        const uuid = crypto.randomUUID();
        const storageKey = `sellers/${params.sellerId}/products/${date}/${uuid}.${ext}`;

        // Presigned URL expire sau 1 giờ
        const EXPIRES_SECONDS = 3600;
        const uploadUrl = await this.client.presignedPutObject(this.bucketName, storageKey, EXPIRES_SECONDS);

        const expiresAt = new Date(Date.now() + EXPIRES_SECONDS * 1000);

        // Ghi vào DB để track pending uploads
        // (verify ownership khi seller tạo product)
        await this.prisma.pendingUpload.create({
            data: {
                storageKey,
                uploadedBy: params.sellerId,
                mimeType: params.contentType,
                sizeBytes: BigInt(params.sizeBytes),
                expiresAt,
            },
        });

        return { uploadUrl, storageKey, expiresAt };
    }

    /**
     * Tạo presigned URL để client đọc file (private bucket)
     */
    async getPresignedUrl(storageKey: string, expiresSeconds: number = 3600): Promise<string> {
        return this.client.presignedGetObject(this.bucketName, storageKey, expiresSeconds);
    }

    /**
     * Verify file đã thực sự tồn tại trong MinIO sau khi client upload
     */
    async verifyFileExists(storageKey: string): Promise<{
        exists: boolean;
        sizeBytes?: number;
        contentType?: string;
    }> {
        try {
            const stat = await this.client.statObject(this.bucketName, storageKey);
            return {
                exists: true,
                sizeBytes: stat.size,
                contentType: stat.metaData?.['content-type'],
            };
        } catch (err) {
            if (err.code === 'NotFound') {
                return { exists: false };
            }
            throw err;
        }
    }

    /**
     * Xóa file khỏi MinIO (khi product bị delete)
     */
    async deleteFile(storageKey: string): Promise<void> {
        await this.client.removeObject(this.bucketName, storageKey);
    }

    /**
     * Batch delete — khi xóa product có nhiều ảnh
     */
    async deleteFiles(storageKeys: string[]): Promise<void> {
        await this.client.removeObjects(
            this.bucketName,
            storageKeys.map((key) => ({ name: key })),
        );
    }

    private async ensureBucketExists(): Promise<void> {
        const exists = await this.client.bucketExists(this.bucketName);
        if (!exists) {
            await this.client.makeBucket(this.bucketName, 'ap-southeast-1');
            this.logger.log(`Created bucket: ${this.bucketName}`);
        }
    }

    private async setBucketPolicy(): Promise<void> {
        // Private bucket — chỉ access qua presigned URL
        // Không set public-read policy
        const policy = {
            Version: '2012-10-17',
            Statement: [
                {
                    Effect: 'Deny',
                    Principal: '*',
                    Action: ['s3:GetObject'],
                    Resource: [`arn:aws:s3:::${this.bucketName}/*`],
                    Condition: {
                        // Cho phép anonymous access CHỈ qua presigned URL (có signature)
                        StringEquals: { 's3:authType': 'REST-QUERY-STRING' },
                    },
                },
            ],
        };
        // Note: MinIO không support condition này — đơn giản hóa:
        // Để bucket private, mọi access đều cần credentials hoặc presigned URL
    }
}
```

#### Bước 2: Upload Controller

```typescript
// src/modules/storage/upload.controller.ts

import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { MinioService } from './minio.service';
import { RequestUploadDto } from './dto/request-upload.dto';
import { ConfirmUploadDto } from './dto/confirm-upload.dto';
import { PrismaService } from '@common/prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class UploadController {
    constructor(
        private readonly minio: MinioService,
        private readonly prisma: PrismaService,
    ) {}

    /**
     * Step 1: Client yêu cầu presigned URL
     * Client sẽ dùng URL này để upload trực tiếp vào MinIO
     */
    @Post('presign')
    @HttpCode(HttpStatus.OK)
    async requestUploadUrl(@CurrentUser() user: JwtPayload, @Body() dto: RequestUploadDto) {
        // Rate limit: seller không được request quá 50 presigned URL/phút
        // (Implement qua RateLimitGuard ở Phase 2)

        const result = await this.minio.createPresignedUploadUrl({
            sellerId: user.sub,
            filename: dto.filename,
            contentType: dto.contentType,
            sizeBytes: dto.sizeBytes,
        });

        return {
            uploadUrl: result.uploadUrl,
            storageKey: result.storageKey,
            expiresAt: result.expiresAt.toISOString(),
            // Instructions cho client:
            // PUT {uploadUrl} với Content-Type: {dto.contentType}
            // Body là raw file bytes (không phải multipart)
        };
    }

    /**
     * Step 2: Client confirm sau khi upload xong
     * Server verify file có thực sự tồn tại trong MinIO không
     */
    @Post('confirm')
    @HttpCode(HttpStatus.OK)
    async confirmUpload(@CurrentUser() user: JwtPayload, @Body() dto: ConfirmUploadDto) {
        // Verify ownership — đây là key của user này không?
        const pending = await this.prisma.pendingUpload.findFirst({
            where: {
                storageKey: dto.storageKey,
                uploadedBy: user.sub,
                assignedToProduct: null,
            },
        });

        if (!pending) {
            throw new BadRequestException('Invalid or already used storage key');
        }

        // Kiểm tra đã expire chưa
        if (pending.expiresAt < new Date()) {
            throw new BadRequestException('Upload session expired. Request a new presigned URL.');
        }

        // Verify file thực sự tồn tại trong MinIO
        const stat = await this.minio.verifyFileExists(dto.storageKey);
        if (!stat.exists) {
            throw new BadRequestException('File not found in storage. Please upload the file first.');
        }

        // Update pending upload với actual size
        await this.prisma.pendingUpload.update({
            where: { id: pending.id },
            data: {
                sizeBytes: BigInt(stat.sizeBytes ?? 0),
            },
        });

        return {
            storageKey: dto.storageKey,
            confirmed: true,
            // Client dùng storageKey này khi tạo product
        };
    }
}
```

#### Bước 3: DTOs cho upload

```typescript
// src/modules/storage/dto/request-upload.dto.ts
import { IsString, IsIn, IsInt, Min, Max } from 'class-validator';

export class RequestUploadDto {
    @IsString()
    filename: string;

    @IsString()
    @IsIn(['image/jpeg', 'image/png', 'image/webp'])
    contentType: string;

    @IsInt()
    @Min(1)
    @Max(10 * 1024 * 1024) // 10MB
    sizeBytes: number;
}

// src/modules/storage/dto/confirm-upload.dto.ts
import { IsString } from 'class-validator';

export class ConfirmUploadDto {
    @IsString()
    storageKey: string;
}
```

#### Bước 4: Cleanup job — xóa pending uploads hết hạn

```typescript
// src/modules/storage/upload-cleanup.job.ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@common/prisma/prisma.service';
import { MinioService } from './minio.service';

@Injectable()
export class UploadCleanupJob {
    private readonly logger = new Logger(UploadCleanupJob.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly minio: MinioService,
    ) {}

    /**
     * Chạy mỗi giờ — xóa pending uploads đã hết hạn và chưa được dùng
     */
    @Cron(CronExpression.EVERY_HOUR)
    async cleanupExpiredUploads(): Promise<void> {
        const expired = await this.prisma.pendingUpload.findMany({
            where: {
                expiresAt: { lt: new Date() },
                assignedToProduct: null, // Chưa được dùng
            },
            select: { id: true, storageKey: true },
        });

        if (expired.length === 0) return;

        this.logger.log(`Cleaning up ${expired.length} expired uploads`);

        // Xóa files khỏi MinIO
        await this.minio.deleteFiles(expired.map((u) => u.storageKey));

        // Xóa records khỏi DB
        await this.prisma.pendingUpload.deleteMany({
            where: { id: { in: expired.map((u) => u.id) } },
        });

        this.logger.log(`Cleaned up ${expired.length} expired uploads`);
    }
}
```

---

## 4. Soft Delete & Product Lifecycle

### WHY

Xóa cứng (hard delete) gây ra nhiều vấn đề:

1. **Order history bị broken**: Order chứa `productId` → product bị xóa → JOIN fail
2. **Audit trail mất**: Không trace được "product này có tồn tại không?"
3. **GDPR/legal**: Cần retain data theo luật
4. **Flash sale reference**: Flash sale item tham chiếu product → xóa product = FK violation

Soft delete dùng `deletedAt` timestamp. Product "bị xóa" vẫn còn trong DB nhưng bị filter khỏi mọi query.

### HOW

#### Bước 1: Delete Handler

```typescript
// src/modules/product/commands/delete-product/delete-product.handler.ts

@CommandHandler(DeleteProductCommand)
export class DeleteProductHandler implements ICommandHandler<DeleteProductCommand> {
    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly auditService: AuditService,
    ) {}

    async execute(command: DeleteProductCommand): Promise<void> {
        const { sellerId, productId } = command;

        // Ownership check — seller chỉ xóa được product của mình
        const product = await this.prisma.product.findFirst({
            where: {
                id: productId,
                seller: { userId: sellerId },
                deletedAt: null,
            },
            select: {
                id: true,
                status: true,
                // Kiểm tra có flash sale đang active không
                flashSaleItems: {
                    where: {
                        flashSale: {
                            endTime: { gt: new Date() },
                        },
                    },
                    select: { id: true },
                },
            },
        });

        if (!product) {
            throw new NotFoundException('Product not found or access denied');
        }

        // Business rule: Không thể xóa nếu đang có flash sale active
        if (product.flashSaleItems.length > 0) {
            throw new ConflictException('Cannot delete product with active flash sale');
        }

        // Soft delete — set deletedAt thay vì xóa row
        await this.prisma.product.update({
            where: { id: productId },
            data: { deletedAt: new Date(), status: 'ARCHIVED' },
        });

        // Invalidate cache
        await this.redis.del(`product:${productId}`);

        // Audit — fire and forget
        this.auditService.log({
            action: 'PRODUCT_DELETED',
            actorId: sellerId,
            resourceType: 'Product',
            resourceId: productId,
            correlationId: command.correlationId,
        });
    }
}
```

#### Bước 2: Prisma middleware để tự động filter soft-deleted

```typescript
// src/common/prisma/soft-delete.middleware.ts

import { Prisma } from '@prisma/client';

/**
 * Middleware này tự động thêm deletedAt: null vào mọi findMany/findFirst/findUnique
 * Không cần manually thêm vào mọi query
 */
export function softDeleteMiddleware(): Prisma.Middleware {
    return async (params, next) => {
        const modelsWithSoftDelete = ['Product', 'Seller']; // Mở rộng theo nhu cầu

        if (!modelsWithSoftDelete.includes(params.model ?? '')) {
            return next(params);
        }

        // Read operations: tự động filter
        if (params.action === 'findUnique' || params.action === 'findFirst') {
            params.action = 'findFirst'; // Convert để có thể thêm where
            params.args.where = {
                ...params.args.where,
                deletedAt: null,
            };
        }

        if (params.action === 'findMany') {
            if (params.args.where) {
                // Chỉ thêm nếu caller không explicitly set deletedAt
                if (params.args.where.deletedAt === undefined) {
                    params.args.where.deletedAt = null;
                }
            } else {
                params.args.where = { deletedAt: null };
            }
        }

        // Count operations
        if (params.action === 'count') {
            if (params.args.where) {
                if (params.args.where.deletedAt === undefined) {
                    params.args.where.deletedAt = null;
                }
            } else {
                params.args.where = { deletedAt: null };
            }
        }

        // Delete operations: chuyển thành update
        if (params.action === 'delete') {
            params.action = 'update';
            params.args.data = { deletedAt: new Date() };
        }

        if (params.action === 'deleteMany') {
            params.action = 'updateMany';
            if (params.args.data !== undefined) {
                params.args.data.deletedAt = new Date();
            } else {
                params.args.data = { deletedAt: new Date() };
            }
        }

        return next(params);
    };
}
```

---

## 5. Cache Invalidation Strategy

### WHY

Product data thay đổi khi:

- Seller update thông tin
- Stock giảm (order)
- Flash sale bắt đầu/kết thúc

Cache stale gây ra vấn đề: Buyer thấy stock = 5 nhưng thực ra đã hết.

### HOW

```typescript
// src/modules/product/product-cache.service.ts

@Injectable()
export class ProductCacheService {
    private readonly PRODUCT_TTL = 300; // 5 phút
    private readonly LIST_TTL = 60; // 1 phút (list thay đổi thường hơn)
    private readonly STOCK_TTL = 10; // 10 giây (stock critical)

    constructor(private readonly redis: RedisService) {}

    // Keys
    private productKey = (id: string) => `product:detail:${id}`;
    private stockKey = (id: string) => `product:stock:${id}`;
    private listKey = (filters: string) => `product:list:${filters}`;

    async invalidateProduct(productId: string): Promise<void> {
        // Xóa cache detail
        await this.redis.del(this.productKey(productId));
        // Stock key dùng TTL ngắn — tự expire, không cần invalidate

        // Scan và xóa tất cả list cache (vì product này có thể xuất hiện trong nhiều list)
        // Đây là trade-off: consistency vs performance
        // Alternative: Tag-based invalidation (xem PITFALL)
        const keys = await this.redis.keys('product:list:*');
        if (keys.length > 0) {
            await this.redis.del(...keys);
        }
    }
}
```

---

## ⚠️ PITFALLS

### PITFALL 1: Offset Pagination ở scale lớn

**❌ WRONG:**

```typescript
// Query với offset — O(N) performance
const products = await prisma.product.findMany({
    skip: (page - 1) * pageSize, // OFFSET
    take: pageSize,
    orderBy: { createdAt: 'desc' },
});

// Response trả về page number
return {
    data: products,
    total: await prisma.product.count(), // COUNT(*) full table scan!
    page,
    totalPages: Math.ceil(total / pageSize),
};
```

**Tại sao sai:**

- `skip: 10000` → PostgreSQL scan 10,000 rows rồi bỏ
- `COUNT(*)` không có điều kiện → scan toàn bảng
- Với 1M sản phẩm: page 500 mất ~4 giây
- COUNT thêm ~2 giây nữa

**✅ CORRECT:**

```typescript
// Cursor pagination — O(log N) luôn
const products = await prisma.product.findMany({
    where: {
        ...(cursor && { id: { lt: cursor } }), // Index seek
        status: 'PUBLISHED',
        deletedAt: null,
    },
    take: limit + 1, // +1 để detect hasNextPage
    orderBy: { id: 'desc' }, // Consistent ordering
});

const hasNextPage = products.length > limit;
const items = hasNextPage ? products.slice(0, -1) : products;

return {
    items,
    nextCursor: hasNextPage ? Cursor.encode({ id: items[items.length - 1].id }) : null,
    hasNextPage,
};
// KHÔNG có totalPages — không cần COUNT
```

---

### PITFALL 2: Upload file trực tiếp qua server

**❌ WRONG:**

```typescript
@Post('upload')
@UseInterceptors(FileInterceptor('file'))
async uploadFile(@UploadedFile() file: Express.Multer.File) {
  // File đã được buffer vào memory bởi Multer!
  // RAM usage: file.size * concurrent_uploads
  await this.minio.client.putObject(
    bucket,
    `products/${uuid()}.jpg`,
    file.buffer,  // 5MB in memory
  );
}
```

**Tại sao sai:**

- `file.buffer` = toàn bộ file trong RAM
- 100 concurrent uploads × 5MB = 500MB RAM
- NestJS I/O bound → request lain queue
- Không validate content type thực sự (chỉ check MIME header có thể fake)

**✅ CORRECT:**

```typescript
// Server chỉ tạo presigned URL — không handle bytes
@Post('presign')
async requestUploadUrl(@Body() dto: RequestUploadDto) {
  const storageKey = `sellers/${dto.sellerId}/${uuid()}.jpg`;

  // MinIO tạo URL có chữ ký — expire sau 1 giờ
  const uploadUrl = await this.minio.presignedPutObject(
    bucket, storageKey, 3600
  );

  // Record pending upload
  await this.prisma.pendingUpload.create({ ... });

  return { uploadUrl, storageKey };
  // Client PUT file trực tiếp vào MinIO — server không liên quan
}
```

---

### PITFALL 3: Không verify file ownership khi tạo product

**❌ WRONG:**

```typescript
async createProduct(sellerId: string, dto: CreateProductDto) {
  await this.prisma.product.create({
    data: {
      sellerId,
      images: {
        create: dto.imageKeys.map(key => ({ storageKey: key })),
        // Không check key này có thuộc về sellerId không!
      },
    },
  });
}
```

**Tại sao sai:**

- Seller A upload ảnh → nhận storageKey
- Seller B biết (hoặc đoán) storageKey đó
- Seller B tạo product dùng ảnh của Seller A
- Ảnh của Seller A xuất hiện trên sản phẩm của Seller B

**✅ CORRECT:**

```typescript
async createProduct(sellerId: string, dto: CreateProductDto) {
  // Verify tất cả keys thuộc về seller này
  const ownedUploads = await this.prisma.pendingUpload.findMany({
    where: {
      storageKey: { in: dto.imageKeys },
      uploadedBy: sellerId,      // Must be owned by this seller
      assignedToProduct: null,   // Must not already be used
      expiresAt: { gt: new Date() }, // Must not be expired
    },
  });

  if (ownedUploads.length !== dto.imageKeys.length) {
    throw new BadRequestException('Invalid image references');
  }

  // Now safe to create
  await this.prisma.product.create({ ... });
}
```

---

### PITFALL 4: Cache list products mà không invalidate đúng

**❌ WRONG:**

```typescript
// Cache list với key đơn giản
const cacheKey = 'products:list';
const cached = await redis.get(cacheKey);
if (cached) return JSON.parse(cached);

// Khi có product mới:
await redis.del('products:list'); // Chỉ xóa 1 key
// NHƯNG còn hàng chục keys khác:
// 'products:list:category=phone'
// 'products:list:seller=abc'
// 'products:list:minPrice=100000'
// → Tất cả vẫn stale!
```

**✅ CORRECT — Tag-based invalidation:**

```typescript
// Khi cache list, gắn tag
async cacheProductList(filters: string, data: any, productIds: string[]) {
  const cacheKey = `product:list:${filters}`;
  const pipeline = this.redis.pipeline();

  // Cache data
  pipeline.setex(cacheKey, 60, JSON.stringify(data));

  // Gắn cache key vào tag của từng product
  // Tag: "set of cache keys cần invalidate khi product X thay đổi"
  for (const productId of productIds) {
    pipeline.sadd(`product:tags:${productId}`, cacheKey);
    pipeline.expire(`product:tags:${productId}`, 120); // Tự expire
  }

  await pipeline.exec();
}

// Khi product thay đổi:
async invalidateProduct(productId: string) {
  // Lấy tất cả cache keys liên quan đến product này
  const tagKey = `product:tags:${productId}`;
  const affectedKeys = await this.redis.smembers(tagKey);

  if (affectedKeys.length > 0) {
    await this.redis.del(...affectedKeys, tagKey);
  }

  // Xóa detail cache
  await this.redis.del(`product:detail:${productId}`);
}
```

---

### PITFALL 5: Dùng `findUnique` rồi check ownership thủ công — TOCTOU race

**❌ WRONG:**

```typescript
async updateProduct(sellerId: string, productId: string, dto: UpdateProductDto) {
  // Step 1: Fetch product
  const product = await this.prisma.product.findUnique({
    where: { id: productId },
  });

  // Step 2: Check ownership — thủ công
  if (product.seller.userId !== sellerId) {
    throw new ForbiddenException();
  }

  // RACE CONDITION: Giữa step 1 và step 3,
  // product có thể đã bị transfer sang seller khác (hiếm nhưng có)

  // Step 3: Update
  await this.prisma.product.update({
    where: { id: productId },
    data: dto,
  });
}
```

**✅ CORRECT — Atomic ownership check:**

```typescript
async updateProduct(sellerId: string, productId: string, dto: UpdateProductDto) {
  // Ownership check + update trong cùng 1 query
  // PostgreSQL thực thi atomically — không có race condition
  const updated = await this.prisma.product.updateMany({
    where: {
      id: productId,
      seller: { userId: sellerId }, // Ownership check trong WHERE
      deletedAt: null,
    },
    data: {
      ...dto,
      updatedAt: new Date(),
    },
  });

  // Nếu 0 rows updated → không tìm thấy HOẶC không có quyền
  if (updated.count === 0) {
    // Không phân biệt "not found" vs "forbidden" để tránh enumeration attack
    throw new NotFoundException('Product not found or access denied');
  }
}
```

---

### PITFALL 6: Expose storageKey trực tiếp trong response

**❌ WRONG:**

```typescript
// Response trả về internal storage key
return {
    id: product.id,
    images: product.images.map((img) => ({
        url: `https://minio.internal/${img.storageKey}`,
        // Client có thể đoán storageKey của product khác!
        // 'sellers/abc123/products/2024-01-15/uuid.jpg'
        // → Thay uuid → access ảnh của người khác nếu bucket public
    })),
};
```

**✅ CORRECT:**

```typescript
// Tạo presigned URL mỗi request — expire sau 1 giờ
return {
    id: product.id,
    images: await Promise.all(
        product.images.map(async (img) => ({
            url: await this.minio.getPresignedUrl(img.storageKey, 3600),
            // URL có signature — không đoán được, expire sau 1 giờ
        })),
    ),
};
```

---

## ✅ Tiêu chí hoàn thành — Demo được

### Core CRUD

- [ ] `POST /products` — Seller tạo product (status: DRAFT)
- [ ] `GET /products/:id` — Public xem product (chỉ PUBLISHED)
- [ ] `GET /products` — List với cursor pagination
- [ ] `PUT /products/:id` — Seller sửa product của mình
- [ ] `DELETE /products/:id` — Soft delete (deletedAt)

### File Upload

- [ ] `POST /uploads/presign` — Nhận presigned URL
- [ ] Client upload trực tiếp vào MinIO (demo với curl/Postman)
- [ ] `POST /uploads/confirm` — Verify file tồn tại
- [ ] `POST /products` với imageKeys → ảnh hiển thị đúng

### Pagination

- [ ] List 100 products → có nextCursor
- [ ] Dùng nextCursor để lấy trang tiếp → đúng
- [ ] Cursor encode/decode đúng, invalid cursor → 400
- [ ] Filter theo categoryId, priceRange → đúng

### Security

- [ ] Seller A không update/delete được product của Seller B
- [ ] Seller A không dùng được imageKey của Seller B
- [ ] Invalid storageKey → 400 (không leak MinIO path)
- [ ] Presigned URL expire sau 1 giờ

### Cache

- [ ] GET /products/:id lần 2 fast hơn lần 1 (cache hit)
- [ ] Sau khi update product → cache invalidated → GET trả về data mới

---

## ❓ Câu hỏi phỏng vấn

### 🔥 Q1: CQRS là gì và khi nào nên dùng?

**Answer mẫu:**

CQRS là nguyên lý tách Command (thay đổi state) và Query (đọc state) thành hai luồng xử lý riêng biệt.

Nên dùng khi:

- Read/write ratio chênh lệch nhiều (ví dụ 1000:1 đọc/ghi)
- Read cần denormalized view, write cần normalized model
- Cần scale read và write độc lập
- Domain phức tạp với nhiều business rules

**Không nên dùng khi:**

- CRUD đơn giản không có business rules
- Team nhỏ, domain không phức tạp
- Overkill cho MVP

Trong project này, CQRS giúp tách `ProductReadService` (có thể scale horizontal, dùng read replica) khỏi `ProductWriteService` (cần primary DB, strict transaction).

---

### 🔥 Q2: Tại sao Cursor Pagination tốt hơn Offset? Nhược điểm là gì?

**Answer mẫu:**

**Ưu điểm Cursor:**

- O(log N) thay vì O(N): dùng index seek, không scan để đếm
- Stable: thêm/xóa records không ảnh hưởng kết quả (không drift)
- Không cần COUNT full table

**Nhược điểm Cursor:**

- Không nhảy đến page tùy ý ("trang 50")
- Chỉ forward, không backward dễ dàng (cần reverse cursor)
- Không biết "tổng số trang"
- Cursor phải encode để tránh tampering

**Khi nào dùng Offset:**

- Admin dashboard cần "trang 500"
- Total count quan trọng cho UX
- Dataset nhỏ (< 10,000 rows)

---

### 🔥 Q3: Presigned URL MinIO/S3 hoạt động như thế nào?

**Answer mẫu:**

Presigned URL là URL tạm thời có chữ ký HMAC. MinIO/S3 tạo URL bằng cách:

1. Lấy các parameters: bucket, key, method, expiry, content-type
2. Tạo canonical request string từ các params
3. Ký bằng HMAC-SHA256 với secret key
4. Nhúng signature vào URL params

Khi client PUT vào URL:

1. MinIO extract signature từ URL
2. Reconstruct canonical request từ các params
3. Verify signature
4. Nếu khớp → allow, nếu không → 403

Lợi ích:

- Server không handle bytes
- URL expire tự động
- Gắn chặt với method + content-type (không thể dùng PUT URL để GET)

---

### Q4: Soft Delete vs Hard Delete — khi nào dùng cái nào?

**Answer mẫu:**

**Soft Delete** (dùng `deletedAt`):

- Data có references từ nơi khác (orders → products)
- Cần audit trail / GDPR compliance
- Có thể cần restore
- Append-only tables (financial records)

**Hard Delete:**

- Data không có references (temporary data, logs đã processed)
- GDPR "right to be forgotten" — user request xóa account
- Dung lượng storage quan trọng
- Session, cache entries

**Lưu ý:** Soft delete cần index trên `deletedAt` và tất cả queries phải filter `deletedAt IS NULL`. Prisma middleware giúp tự động hóa điều này.

---

### Q5: N+1 problem trong listing products là gì? Fix thế nào?

**Answer mẫu:**

N+1 xảy ra khi:

```typescript
// 1 query lấy 20 products
const products = await prisma.product.findMany({ take: 20 });

// 20 queries riêng lấy images của mỗi product
for (const p of products) {
    p.images = await prisma.productImage.findMany({
        where: { productId: p.id },
    });
}
// Total: 1 + 20 = 21 queries
```

Fix bằng Prisma `include`:

```typescript
const products = await prisma.product.findMany({
    take: 20,
    include: {
        images: { take: 1, orderBy: { sortOrder: 'asc' } },
        category: true,
        seller: true,
    },
    // Prisma dùng JOIN hoặc IN subquery — tổng 1-3 queries thay vì 21
});
```

Prisma tự optimize: dùng `IN (id1, id2, ...)` cho relations thay vì N queries riêng.

---

### Q6: Làm thế nào invalidate cache hiệu quả khi product thay đổi?

**Answer mẫu:**

Có ba chiến lược:

**1. Key-based invalidation** (đơn giản, dùng khi list ít filter):

```
Khi update product → del product:detail:{id}
                   → del product:list:* (tất cả list cache)
```

Đơn giản nhưng over-invalidate — xóa cả những list không chứa product này.

**2. Tag-based invalidation** (chính xác hơn):

```
Cache list → gắn tag {productId} cho cache key
Update product → tìm tất cả cache keys có tag này → del
```

Chỉ invalidate keys thực sự chứa product. Phức tạp hơn.

**3. TTL-based** (eventual consistency):

```
List cache TTL = 60s, detail cache TTL = 300s
Không invalidate explicit — chấp nhận stale tối đa TTL
```

Đơn giản nhất, phù hợp khi chấp nhận một chút stale data.

Trong project này dùng kết hợp: detail invalidate immediate, list dùng TTL ngắn (60s).

---

### Q7: Tại sao cần verify file ownership khi tạo product?

**Answer mẫu:**

Đây là lỗ hổng bảo mật gọi là **Insecure Direct Object Reference (IDOR)** kết hợp với **asset hijacking**.

Scenario tấn công:

1. Attacker tạo account Seller
2. Upload ảnh sản phẩm → nhận `storageKey: sellers/attacker/abc.jpg`
3. Attacker thử tạo product với `imageKey: sellers/victim/expensive-photo.jpg`
4. Nếu không verify → sản phẩm của attacker dùng ảnh của victim
5. Nếu victim delete sản phẩm và ảnh → attacker bị broken images

Fix: verify storageKey phải:

- Được upload bởi chính seller đang tạo product
- Chưa được assign cho product nào khác
- Chưa expire

---

### Q8: CQRS có cần Event Sourcing không?

**Answer mẫu:**

Không — CQRS và Event Sourcing là hai pattern độc lập, thường được kết hợp nhưng không bắt buộc.

**CQRS không có Event Sourcing** (như trong Phase này):

- Command → thay đổi DB trực tiếp
- Query → đọc DB
- Đơn giản hơn, đủ cho hầu hết use cases

**CQRS + Event Sourcing:**

- Command → tạo Event → lưu vào Event Store
- State được rebuild từ Events
- Query đọc từ Read Model (projection)
- Phức tạp hơn nhiều, phù hợp khi cần full audit history, time-travel debugging

Trong Phase 7-8 (Flash Sale + Order), chúng ta sẽ thêm Event (Outbox Pattern) nhưng không full Event Sourcing — đây là sweet spot cho hầu hết production systems.

