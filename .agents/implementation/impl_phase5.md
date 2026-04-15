# Phase 5 (Remaining): Category System, Product Reviews, CQRS Read Model, Cursor Pagination

> **Trạng thái**: Phase 5.1-5.3 (Product CRUD, Inventory, File Upload) **ĐÃ HOÀN THÀNH**.
> Tài liệu này hướng dẫn triển khai **5.4 - 5.7** chi tiết từng dòng code.

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [5.4 Category System (Closure Table)](#54-category-system-closure-table)
2. [5.5 Product Reviews](#55-product-reviews)
3. [5.6 CQRS Read Model (ProductDetailView)](#56-cqrs-read-model-productdetailview)
4. [5.7 Cursor Pagination](#57-cursor-pagination)
5. [Danh sách file cần tạo/sửa](#danh-sách-file-cần-tạosửa)
6. [Thứ tự triển khai](#thứ-tự-triển-khai)

---

## 5.4 Category System (Closure Table)

### 5.4.1 Tại sao cần Category?

Trong e-commerce, danh mục sản phẩm là xương sống của trải nghiệm duyệt hàng. Khách hàng không tìm
kiếm bằng keyword 100% thời gian — họ **browse theo danh mục**: Điện tử > Điện thoại > iPhone.
Hệ thống danh mục phải hỗ trợ:

- **Phân cấp đa tầng** (3-5 levels): Root > L1 > L2 > L3
- **Truy vấn con cháu nhanh**: "Lấy tất cả sản phẩm thuộc 'Điện tử' bao gồm con cháu"
- **Breadcrumb**: Hiển thị đường dẫn từ root đến node hiện tại
- **Di chuyển node**: Admin có thể chuyển danh mục sang parent khác
- **Sắp xếp thứ tự**: Mỗi level có position để control thứ tự hiển thị

### 5.4.2 So sánh 4 cách lưu cây (Tree Structure) trong RDBMS

| Tiêu chí | Adjacency List | Nested Set | Materialized Path | **Closure Table** |
|---|---|---|---|---|
| **Cấu trúc** | Mỗi row có `parentId` | Mỗi row có `lft`, `rgt` | Mỗi row có `path` string (e.g., `/1/5/12/`) | Bảng phụ lưu **mọi cặp** ancestor-descendant |
| **Lấy con trực tiếp** | O(1) - WHERE parentId = X | O(n) - lft BETWEEN parent.lft AND parent.rgt AND depth = parent.depth + 1 | O(n) - WHERE path LIKE '/1/5/%' AND depth = target | O(1) - WHERE ancestorId = X AND depth = 1 |
| **Lấy tất cả con cháu** | O(n) recursive CTE | O(1) - WHERE lft BETWEEN parent.lft AND parent.rgt | O(n) - WHERE path LIKE '/1/5/%' | **O(1)** - WHERE ancestorId = X |
| **Lấy ancestors (breadcrumb)** | O(depth) recursive | O(1) - WHERE lft < node.lft AND rgt > node.rgt | O(1) - parse path string | **O(1)** - WHERE descendantId = X |
| **Insert node** | O(1) | **O(n)** - phải renumber lft/rgt | O(1) | O(depth) - insert depth+1 rows |
| **Move node** | O(1) | **O(n)** - renumber massive | O(n) - update all descendants' path | O(n) - delete old closures + insert new |
| **Delete node** | O(1) | **O(n)** - renumber | O(n) - delete descendants' path | O(depth) |
| **Data integrity** | Tốt | Dễ **corrupt** khi concurrent write | Path string không có FK constraint | Mọi row đều có FK, **integrity cao** |

#### Tại sao chọn Closure Table cho Flash Sale E-Commerce?

1. **Read-heavy, write-infrequent**: Danh mục thay đổi vài lần/tháng bởi admin, nhưng query hàng triệu lần/ngày bởi khách hàng. Closure Table tối ưu cho read.
2. **O(1) descendant query**: Khi khách bấm "Điện tử", ta cần lấy tất cả sản phẩm thuộc Điện tử + Điện thoại + iPhone + Samsung + ... Closure Table chỉ cần 1 JOIN đơn giản.
3. **O(1) breadcrumb**: Hiển thị "Trang chủ > Điện tử > Điện thoại > iPhone" mà không cần recursive query.
4. **Data integrity**: Mỗi closure row có FK đến Category, không bao giờ bị orphan.
5. **Depth 3-5 levels**: Insert overhead (depth+1 rows) không đáng kể khi depth nhỏ.
6. **Không concurrent write issue**: Khác Nested Set, Closure Table không cần renumber global → an toàn khi 2 admin cùng thao tác.

#### Trade-off chấp nhận được

- Bảng `CategoryClosure` sẽ có nhiều rows hơn (N categories × avg_depth rows). Với 500 categories × depth trung bình 3 = ~1500 rows → **không đáng lo**.
- Move category phải delete + re-insert closures → chấp nhận được vì move rất hiếm (vài lần/năm).

### 5.4.3 Prisma Schema

**File**: `backend/prisma/models/category.prisma`

```prisma
model Category {
    id        String   @id @default(uuid())
    name      String
    slug      String   @unique
    iconUrl   String?  @map("icon_url")
    level     Int      @default(0)       // 0 = root, 1 = L1, 2 = L2...
    position  Int      @default(0)       // Sort order within same parent
    parentId  String?  @map("parent_id")
    isActive  Boolean  @default(true) @map("is_active")

    createdAt DateTime @default(now()) @map("created_at")
    updatedAt DateTime @updatedAt @map("updated_at")

    // Self-referential relation for direct parent/children
    parent    Category?  @relation("CategoryParent", fields: [parentId], references: [id])
    children  Category[] @relation("CategoryParent")

    // Closure table relations
    ancestorClosures   CategoryClosure[] @relation("ClosureAncestor")
    descendantClosures CategoryClosure[] @relation("ClosureDescendant")

    // Products in this category
    products  Product[]

    @@map("categories")
    @@index([parentId, position])
    @@index([slug])
    @@index([isActive])
}

model CategoryClosure {
    id           String   @id @default(uuid())
    ancestorId   String   @map("ancestor_id")
    descendantId String   @map("descendant_id")
    depth        Int      // 0 = self-reference, 1 = direct child, 2 = grandchild...

    ancestor     Category @relation("ClosureAncestor", fields: [ancestorId], references: [id])
    descendant   Category @relation("ClosureDescendant", fields: [descendantId], references: [id])

    @@unique([ancestorId, descendantId])
    @@index([descendantId])
    @@index([depth])
    @@map("category_closures")
}
```

#### Sửa Product model — thêm categoryId

**File**: `backend/prisma/models/product.prisma` — thêm field và relation:

```prisma
model Product {
    id            String             @id @default(uuid())
    shopId        String             @map("shop_id")
    categoryId    String?            @map("category_id")  // NEW: link to category
    name          String
    description   String?

    status        Int                @default(1)
    deleted       Int                @default(0)

    createdAt     DateTime           @default(now()) @map("created_at")
    updatedAt     DateTime           @updatedAt @map("updated_at")
    deletedAt     DateTime?          @map("deleted_at")

    shop          Shop               @relation(fields: [shopId], references: [id])
    category      Category?          @relation(fields: [categoryId], references: [id])  // NEW
    attributes    ProductAttribute[]
    skus          ProductSku[]
    reviews       ProductReview[]    // NEW: will be added in 5.5

    @@map("products")
    @@index([shopId])
    @@index([categoryId])  // NEW
}
```

### 5.4.4 Giải thích Closure Table bằng ví dụ cụ thể

Giả sử ta có cây danh mục:

```
Điện tử (id: A)
├── Điện thoại (id: B)
│   ├── iPhone (id: C)
│   └── Samsung (id: D)
└── Laptop (id: E)
Thời trang (id: F)
└── Áo (id: G)
    └── Áo thun (id: H)
```

Bảng `CategoryClosure` sẽ chứa:

| ancestorId | descendantId | depth |
|---|---|---|
| A | A | 0 | ← self-reference (mỗi node luôn có)
| A | B | 1 | ← A là cha của B
| A | C | 2 | ← A là ông của C
| A | D | 2 |
| A | E | 1 |
| B | B | 0 |
| B | C | 1 |
| B | D | 1 |
| C | C | 0 |
| D | D | 0 |
| E | E | 0 |
| F | F | 0 |
| F | G | 1 |
| F | H | 2 |
| G | G | 0 |
| G | H | 1 |
| H | H | 0 |

**Query 1**: Lấy tất cả con cháu của "Điện tử" (A):
```sql
SELECT c.* FROM categories c
JOIN category_closures cc ON cc.descendant_id = c.id
WHERE cc.ancestor_id = 'A' AND cc.depth > 0;
-- Kết quả: B (Điện thoại), C (iPhone), D (Samsung), E (Laptop)
```

**Query 2**: Lấy breadcrumb của "iPhone" (C):
```sql
SELECT c.* FROM categories c
JOIN category_closures cc ON cc.ancestor_id = c.id
WHERE cc.descendant_id = 'C'
ORDER BY cc.depth DESC;
-- Kết quả: A (Điện tử) → B (Điện thoại) → C (iPhone)
```

**Query 3**: Lấy tất cả sản phẩm thuộc "Điện tử" và con cháu:
```sql
SELECT p.* FROM products p
WHERE p.category_id IN (
    SELECT cc.descendant_id FROM category_closures cc
    WHERE cc.ancestor_id = 'A'
);
-- Lấy products ở A, B, C, D, E — tất cả 1 query, không recursive!
```

### 5.4.5 DTOs

**File**: `backend/src/modules/category/dto/create-category.dto.ts`

```typescript
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsString,
    IsNotEmpty,
    IsOptional,
    IsUUID,
    IsInt,
    Min,
    MaxLength,
    Matches,
} from 'class-validator';

export class CreateCategoryDto {
    @ApiProperty({ example: 'Điện thoại', description: 'Category name' })
    @IsString()
    @IsNotEmpty({ message: 'Tên danh mục không được để trống' })
    @MaxLength(100, { message: 'Tên danh mục tối đa 100 ký tự' })
    name!: string;

    @ApiProperty({ example: 'dien-thoai', description: 'URL-friendly slug' })
    @IsString()
    @IsNotEmpty({ message: 'Slug không được để trống' })
    @MaxLength(120, { message: 'Slug tối đa 120 ký tự' })
    @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
        message: 'Slug chỉ chứa chữ thường, số và dấu gạch ngang',
    })
    slug!: string;

    @ApiPropertyOptional({ example: 'https://cdn.example.com/icon.png' })
    @IsString()
    @IsOptional()
    iconUrl?: string;

    @ApiPropertyOptional({
        example: 'uuid-of-parent',
        description: 'Parent category ID. Null = root category',
    })
    @IsUUID('4', { message: 'parentId phải là UUID hợp lệ' })
    @IsOptional()
    parentId?: string;

    @ApiPropertyOptional({ example: 0, description: 'Sort position within siblings' })
    @IsInt()
    @Min(0)
    @IsOptional()
    position?: number;
}
```

**File**: `backend/src/modules/category/dto/update-category.dto.ts`

```typescript
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsString,
    IsOptional,
    IsInt,
    Min,
    MaxLength,
    Matches,
    IsBoolean,
} from 'class-validator';

export class UpdateCategoryDto {
    @ApiPropertyOptional({ example: 'Điện thoại di động' })
    @IsString()
    @IsOptional()
    @MaxLength(100)
    name?: string;

    @ApiPropertyOptional({ example: 'dien-thoai-di-dong' })
    @IsString()
    @IsOptional()
    @MaxLength(120)
    @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
        message: 'Slug chỉ chứa chữ thường, số và dấu gạch ngang',
    })
    slug?: string;

    @ApiPropertyOptional()
    @IsString()
    @IsOptional()
    iconUrl?: string;

    @ApiPropertyOptional({ example: 1 })
    @IsInt()
    @Min(0)
    @IsOptional()
    position?: number;

    @ApiPropertyOptional({ example: true })
    @IsBoolean()
    @IsOptional()
    isActive?: boolean;
}
```

**File**: `backend/src/modules/category/dto/move-category.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, IsOptional } from 'class-validator';

export class MoveCategoryDto {
    @ApiProperty({
        example: 'uuid-of-new-parent',
        description: 'New parent ID. Null = move to root',
        required: false,
    })
    @IsUUID('4', { message: 'newParentId phải là UUID hợp lệ' })
    @IsOptional()
    newParentId?: string | null;
}
```

### 5.4.6 Category Service — Logic chi tiết

**File**: `backend/src/modules/category/category.service.ts`

```typescript
import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { MoveCategoryDto } from './dto/move-category.dto';

@Injectable()
export class CategoryService {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Create a new category with closure table entries.
     *
     * Closure table logic:
     * 1. Always insert self-reference: (newId, newId, 0)
     * 2. If has parent, copy all parent's ancestor closures with depth+1:
     *    INSERT INTO closures (ancestorId, descendantId, depth)
     *    SELECT cc.ancestorId, newId, cc.depth + 1
     *    FROM closures cc WHERE cc.descendantId = parentId
     */
    async create(dto: CreateCategoryDto) {
        // Validate slug uniqueness
        const existingSlug = await this.prisma.category.findUnique({
            where: { slug: dto.slug },
        });
        if (existingSlug) {
            throw new ConflictException(`Slug "${dto.slug}" đã tồn tại`);
        }

        let parentLevel = -1;

        // Validate parent exists
        if (dto.parentId) {
            const parent = await this.prisma.category.findUnique({
                where: { id: dto.parentId },
            });
            if (!parent) {
                throw new NotFoundException('Danh mục cha không tồn tại');
            }
            parentLevel = parent.level;

            // Enforce max depth (5 levels: 0-4)
            if (parentLevel >= 4) {
                throw new BadRequestException(
                    'Đã đạt giới hạn 5 cấp danh mục',
                );
            }
        }

        const level = dto.parentId ? parentLevel + 1 : 0;

        return this.prisma.$transaction(async (tx) => {
            // 1. Create the category
            const category = await tx.category.create({
                data: {
                    name: dto.name,
                    slug: dto.slug,
                    iconUrl: dto.iconUrl,
                    level,
                    position: dto.position ?? 0,
                    parentId: dto.parentId ?? null,
                },
            });

            // 2. Insert self-reference closure
            await tx.categoryClosure.create({
                data: {
                    ancestorId: category.id,
                    descendantId: category.id,
                    depth: 0,
                },
            });

            // 3. If has parent, copy all ancestor closures with depth + 1
            if (dto.parentId) {
                const parentClosures = await tx.categoryClosure.findMany({
                    where: { descendantId: dto.parentId },
                });

                await tx.categoryClosure.createMany({
                    data: parentClosures.map((closure) => ({
                        ancestorId: closure.ancestorId,
                        descendantId: category.id,
                        depth: closure.depth + 1,
                    })),
                });
            }

            return category;
        });
    }

    /**
     * Get full category tree, built recursively from flat list.
     * Uses adjacency list (parentId) for tree building since we
     * need the full tree anyway. Closure table is for subtree/ancestor queries.
     */
    async getCategoryTree() {
        const categories = await this.prisma.category.findMany({
            where: { isActive: true },
            orderBy: [{ level: 'asc' }, { position: 'asc' }],
        });

        return this.buildTree(categories, null);
    }

    /**
     * Recursive tree builder from flat category list.
     * O(n) with Map-based lookup.
     */
    private buildTree(
        categories: Array<{
            id: string;
            name: string;
            slug: string;
            iconUrl: string | null;
            level: number;
            position: number;
            parentId: string | null;
            isActive: boolean;
        }>,
        parentId: string | null,
    ): Array<any> {
        // Group categories by parentId for O(1) lookup
        const childrenMap = new Map<string | null, typeof categories>();
        for (const cat of categories) {
            const key = cat.parentId;
            if (!childrenMap.has(key)) {
                childrenMap.set(key, []);
            }
            childrenMap.get(key)!.push(cat);
        }

        const buildLevel = (pid: string | null): Array<any> => {
            const siblings = childrenMap.get(pid) ?? [];
            return siblings.map((cat) => ({
                id: cat.id,
                name: cat.name,
                slug: cat.slug,
                iconUrl: cat.iconUrl,
                level: cat.level,
                position: cat.position,
                children: buildLevel(cat.id),
            }));
        };

        return buildLevel(parentId);
    }

    /**
     * Get all descendants of a category using closure table.
     * This is the CORE advantage of closure table: O(1) query.
     */
    async getDescendants(categoryId: string, includesSelf = false) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        const closures = await this.prisma.categoryClosure.findMany({
            where: {
                ancestorId: categoryId,
                ...(includesSelf ? {} : { depth: { gt: 0 } }),
            },
            include: {
                descendant: true,
            },
            orderBy: { depth: 'asc' },
        });

        return closures.map((c) => ({
            ...c.descendant,
            depth: c.depth,
        }));
    }

    /**
     * Get breadcrumb path from root to this category.
     * Uses closure table: find all ancestors of this node.
     * Returns: [Root, L1, L2, ..., CurrentNode]
     */
    async getBreadcrumb(categoryId: string) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        const closures = await this.prisma.categoryClosure.findMany({
            where: { descendantId: categoryId },
            include: {
                ancestor: true,
            },
            orderBy: { depth: 'desc' }, // Root first (highest depth), current last (depth=0)
        });

        return closures.map((c) => ({
            id: c.ancestor.id,
            name: c.ancestor.name,
            slug: c.ancestor.slug,
            level: c.ancestor.level,
        }));
    }

    /**
     * Move a category to a new parent.
     *
     * Algorithm:
     * 1. Validate no circular reference (new parent is not a descendant of this node)
     * 2. Get all descendants of the node being moved (including self)
     * 3. Delete all closure entries where ancestor is NOT a descendant of this node
     *    AND descendant IS a descendant of this node (including self)
     *    → This removes the "old path" closures
     * 4. For each descendant (including self), insert new closures from new parent's ancestors
     *    → This creates the "new path" closures
     * 5. Update the category's parentId and level
     * 6. Recursively update levels of all descendants
     */
    async moveCategory(categoryId: string, dto: MoveCategoryDto) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        // Prevent moving to same parent
        if (dto.newParentId === category.parentId) {
            throw new BadRequestException('Danh mục đã ở vị trí này');
        }

        let newParentLevel = -1;

        if (dto.newParentId) {
            // Validate new parent exists
            const newParent = await this.prisma.category.findUnique({
                where: { id: dto.newParentId },
            });
            if (!newParent) {
                throw new NotFoundException('Danh mục cha mới không tồn tại');
            }
            newParentLevel = newParent.level;

            // Prevent circular reference: new parent must NOT be a descendant
            const isDescendant = await this.prisma.categoryClosure.findFirst({
                where: {
                    ancestorId: categoryId,
                    descendantId: dto.newParentId,
                },
            });
            if (isDescendant) {
                throw new BadRequestException(
                    'Không thể di chuyển danh mục vào chính con cháu của nó (circular reference)',
                );
            }

            // Check max depth: new depth of deepest descendant must be <= 4
            const deepestDescendant =
                await this.prisma.categoryClosure.findFirst({
                    where: { ancestorId: categoryId },
                    orderBy: { depth: 'desc' },
                });
            const maxSubtreeDepth = deepestDescendant?.depth ?? 0;
            if (newParentLevel + 1 + maxSubtreeDepth > 4) {
                throw new BadRequestException(
                    'Di chuyển sẽ vượt quá giới hạn 5 cấp danh mục',
                );
            }
        }

        return this.prisma.$transaction(async (tx) => {
            // Step 1: Get all descendant IDs (including self)
            const descendantClosures = await tx.categoryClosure.findMany({
                where: { ancestorId: categoryId },
                select: { descendantId: true, depth: true },
            });
            const descendantIds = descendantClosures.map(
                (c) => c.descendantId,
            );

            // Step 2: Delete old "upward" closures
            // Delete all closures where:
            // - descendant is in our subtree (descendantIds)
            // - ancestor is NOT in our subtree (removing external ancestor links)
            await tx.categoryClosure.deleteMany({
                where: {
                    descendantId: { in: descendantIds },
                    ancestorId: { notIn: descendantIds },
                },
            });

            // Step 3: If new parent exists, create new "upward" closures
            if (dto.newParentId) {
                // Get all ancestors of new parent (including self-reference)
                const newParentAncestors = await tx.categoryClosure.findMany({
                    where: { descendantId: dto.newParentId },
                });

                // For each descendant in our subtree, add closures to all new ancestors
                const newClosures: Array<{
                    ancestorId: string;
                    descendantId: string;
                    depth: number;
                }> = [];

                for (const desc of descendantClosures) {
                    for (const anc of newParentAncestors) {
                        newClosures.push({
                            ancestorId: anc.ancestorId,
                            descendantId: desc.descendantId,
                            // depth = ancestor-to-newParent depth + 1 (newParent-to-movedNode) + movedNode-to-descendant depth
                            depth: anc.depth + 1 + desc.depth,
                        });
                    }
                }

                if (newClosures.length > 0) {
                    await tx.categoryClosure.createMany({
                        data: newClosures,
                    });
                }
            }

            // Step 4: Update category's parentId
            const newLevel = dto.newParentId ? newParentLevel + 1 : 0;
            const levelDiff = newLevel - category.level;

            await tx.category.update({
                where: { id: categoryId },
                data: {
                    parentId: dto.newParentId ?? null,
                    level: newLevel,
                },
            });

            // Step 5: Update levels of all descendants (excluding self)
            if (levelDiff !== 0) {
                const descendantOnlyIds = descendantIds.filter(
                    (id) => id !== categoryId,
                );
                if (descendantOnlyIds.length > 0) {
                    // Use raw query for batch level update since Prisma
                    // doesn't support increment in updateMany easily
                    await tx.$executeRawUnsafe(
                        `UPDATE categories SET level = level + $1 WHERE id = ANY($2::uuid[])`,
                        levelDiff,
                        descendantOnlyIds,
                    );
                }
            }

            return { success: true, movedTo: dto.newParentId ?? 'root' };
        });
    }

    /**
     * Delete a category.
     * Rules:
     * 1. Must have no products assigned
     * 2. Must have no children (or move children first)
     * 3. Delete all closure entries involving this category
     */
    async delete(categoryId: string) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        // Check no products
        const productCount = await this.prisma.product.count({
            where: { categoryId, deleted: 0 },
        });
        if (productCount > 0) {
            throw new BadRequestException(
                `Không thể xóa danh mục đang có ${productCount} sản phẩm. Hãy chuyển sản phẩm sang danh mục khác trước.`,
            );
        }

        // Check no children
        const childCount = await this.prisma.category.count({
            where: { parentId: categoryId },
        });
        if (childCount > 0) {
            throw new BadRequestException(
                `Không thể xóa danh mục đang có ${childCount} danh mục con. Hãy xóa hoặc di chuyển danh mục con trước.`,
            );
        }

        return this.prisma.$transaction(async (tx) => {
            // Delete all closures involving this category
            await tx.categoryClosure.deleteMany({
                where: {
                    OR: [
                        { ancestorId: categoryId },
                        { descendantId: categoryId },
                    ],
                },
            });

            // Delete the category
            await tx.category.delete({
                where: { id: categoryId },
            });

            return { success: true };
        });
    }

    /**
     * Update category metadata (name, slug, icon, position, isActive).
     * Does NOT change tree structure — use moveCategory for that.
     */
    async update(categoryId: string, dto: UpdateCategoryDto) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        // Validate slug uniqueness if changing
        if (dto.slug && dto.slug !== category.slug) {
            const existingSlug = await this.prisma.category.findUnique({
                where: { slug: dto.slug },
            });
            if (existingSlug) {
                throw new ConflictException(`Slug "${dto.slug}" đã tồn tại`);
            }
        }

        return this.prisma.category.update({
            where: { id: categoryId },
            data: {
                ...(dto.name !== undefined && { name: dto.name }),
                ...(dto.slug !== undefined && { slug: dto.slug }),
                ...(dto.iconUrl !== undefined && { iconUrl: dto.iconUrl }),
                ...(dto.position !== undefined && { position: dto.position }),
                ...(dto.isActive !== undefined && { isActive: dto.isActive }),
            },
        });
    }

    /**
     * Get category detail by ID with breadcrumb.
     */
    async findOne(categoryId: string) {
        const category = await this.prisma.category.findUnique({
            where: { id: categoryId },
        });
        if (!category) {
            throw new NotFoundException('Danh mục không tồn tại');
        }

        const breadcrumb = await this.getBreadcrumb(categoryId);

        return {
            ...category,
            breadcrumb,
        };
    }

    /**
     * Get all descendant category IDs (including self).
     * Useful for product queries: "all products in Electronics and sub-categories"
     */
    async getDescendantIds(categoryId: string): Promise<string[]> {
        const closures = await this.prisma.categoryClosure.findMany({
            where: { ancestorId: categoryId },
            select: { descendantId: true },
        });
        return closures.map((c) => c.descendantId);
    }
}
```

### 5.4.7 Category Controller

**File**: `backend/src/modules/category/category.controller.ts`

```typescript
import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CategoryService } from './category.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { MoveCategoryDto } from './dto/move-category.dto';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';

@ApiTags('Category')
@Controller('categories')
export class CategoryController {
    constructor(private readonly categoryService: CategoryService) {}

    // ─── Public endpoints ─────────────────────────────────

    @Get('tree')
    @Public()
    @ApiOperation({ summary: 'Lấy cây danh mục đầy đủ' })
    @ResponseMessage('Lấy cây danh mục thành công')
    async getTree() {
        return this.categoryService.getCategoryTree();
    }

    @Get(':id')
    @Public()
    @ApiOperation({ summary: 'Chi tiết danh mục + breadcrumb' })
    @ResponseMessage('Lấy chi tiết danh mục thành công')
    async findOne(@Param('id', ParseUUIDPipe) id: string) {
        return this.categoryService.findOne(id);
    }

    @Get(':id/descendants')
    @Public()
    @ApiOperation({ summary: 'Lấy tất cả danh mục con cháu' })
    @ResponseMessage('Lấy danh mục con cháu thành công')
    async getDescendants(@Param('id', ParseUUIDPipe) id: string) {
        return this.categoryService.getDescendants(id);
    }

    @Get(':id/breadcrumb')
    @Public()
    @ApiOperation({ summary: 'Lấy breadcrumb (đường dẫn từ root)' })
    @ResponseMessage('Lấy breadcrumb thành công')
    async getBreadcrumb(@Param('id', ParseUUIDPipe) id: string) {
        return this.categoryService.getBreadcrumb(id);
    }

    // ─── Admin endpoints ──────────────────────────────────

    @Post()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('category:create')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Tạo danh mục mới (ADMIN)' })
    @ResponseMessage('Tạo danh mục thành công')
    async create(@Body() dto: CreateCategoryDto) {
        return this.categoryService.create(dto);
    }

    @Patch(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('category:update')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Cập nhật danh mục (ADMIN)' })
    @ResponseMessage('Cập nhật danh mục thành công')
    async update(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateCategoryDto,
    ) {
        return this.categoryService.update(id, dto);
    }

    @Patch(':id/move')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('category:update')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Di chuyển danh mục sang parent mới (ADMIN)' })
    @ResponseMessage('Di chuyển danh mục thành công')
    async move(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: MoveCategoryDto,
    ) {
        return this.categoryService.moveCategory(id, dto);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('category:delete')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Xóa danh mục (ADMIN)' })
    @ResponseMessage('Xóa danh mục thành công')
    async delete(@Param('id', ParseUUIDPipe) id: string) {
        return this.categoryService.delete(id);
    }
}
```

### 5.4.8 Category Module

**File**: `backend/src/modules/category/category.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { CategoryService } from './category.service';
import { CategoryController } from './category.controller';
import { PrismaModule } from 'src/core/database/prisma.module';

@Module({
    imports: [PrismaModule],
    controllers: [CategoryController],
    providers: [CategoryService],
    exports: [CategoryService], // Export for ProductDetailViewService
})
export class CategoryModule {}
```

### 5.4.9 Seed Data

Tạo seed script hoặc thêm vào file seed hiện tại. Dữ liệu mẫu cho danh mục Việt Nam:

**Thêm vào**: `backend/prisma/seed.ts` (hoặc tạo `backend/prisma/seeds/category.seed.ts`)

```typescript
async function seedCategories(prisma: PrismaService) {
    // ─── Root categories ──────────────────────────────────
    const electronics = await prisma.category.create({
        data: {
            name: 'Điện tử',
            slug: 'dien-tu',
            level: 0,
            position: 0,
        },
    });

    const fashion = await prisma.category.create({
        data: {
            name: 'Thời trang',
            slug: 'thoi-trang',
            level: 0,
            position: 1,
        },
    });

    // ─── Level 1 ──────────────────────────────────────────
    const phones = await prisma.category.create({
        data: {
            name: 'Điện thoại',
            slug: 'dien-thoai',
            level: 1,
            position: 0,
            parentId: electronics.id,
        },
    });

    const laptops = await prisma.category.create({
        data: {
            name: 'Laptop',
            slug: 'laptop',
            level: 1,
            position: 1,
            parentId: electronics.id,
        },
    });

    const shirts = await prisma.category.create({
        data: {
            name: 'Áo',
            slug: 'ao',
            level: 1,
            position: 0,
            parentId: fashion.id,
        },
    });

    // ─── Level 2 ──────────────────────────────────────────
    const iphone = await prisma.category.create({
        data: {
            name: 'iPhone',
            slug: 'iphone',
            level: 2,
            position: 0,
            parentId: phones.id,
        },
    });

    const samsung = await prisma.category.create({
        data: {
            name: 'Samsung',
            slug: 'samsung',
            level: 2,
            position: 1,
            parentId: phones.id,
        },
    });

    const tshirts = await prisma.category.create({
        data: {
            name: 'Áo thun',
            slug: 'ao-thun',
            level: 2,
            position: 0,
            parentId: shirts.id,
        },
    });

    // ─── Build closure table entries ──────────────────────
    const allCategories = [
        electronics, fashion, phones, laptops, shirts, iphone, samsung, tshirts,
    ];

    // Self-references
    for (const cat of allCategories) {
        await prisma.categoryClosure.create({
            data: {
                ancestorId: cat.id,
                descendantId: cat.id,
                depth: 0,
            },
        });
    }

    // Parent-child closures (depth 1)
    const parentChildPairs = [
        [electronics.id, phones.id],
        [electronics.id, laptops.id],
        [fashion.id, shirts.id],
        [phones.id, iphone.id],
        [phones.id, samsung.id],
        [shirts.id, tshirts.id],
    ];

    for (const [parentId, childId] of parentChildPairs) {
        await prisma.categoryClosure.create({
            data: { ancestorId: parentId, descendantId: childId, depth: 1 },
        });
    }

    // Grandparent-grandchild closures (depth 2)
    const grandPairs = [
        [electronics.id, iphone.id],
        [electronics.id, samsung.id],
        [fashion.id, tshirts.id],
    ];

    for (const [grandId, grandchildId] of grandPairs) {
        await prisma.categoryClosure.create({
            data: {
                ancestorId: grandId,
                descendantId: grandchildId,
                depth: 2,
            },
        });
    }

    console.log('✅ Seeded categories with closure table');
}
```

### 5.4.10 Đăng ký module

**File**: `backend/src/app.module.ts` — thêm import:

```typescript
import { CategoryModule } from './modules/category/category.module';

@Module({
    imports: [
        // ... existing imports
        CategoryModule,  // ADD THIS
    ],
})
```

---

## 5.5 Product Reviews

### 5.5.1 Tại sao cần Product Reviews?

Đánh giá sản phẩm là yếu tố **quyết định mua hàng** quan trọng nhất trong e-commerce:

- **93% người mua** đọc reviews trước khi mua (theo Podium survey)
- **Verified purchase** (chỉ người đã mua + nhận hàng mới được review) tạo niềm tin cao hơn
- **Rating trung bình** hiển thị trên listing giúp khách so sánh nhanh
- **Seller reply** cho phép người bán phản hồi, tăng tương tác

#### Business Rules

1. **Chỉ review khi đã nhận hàng**: Order status phải là `DELIVERED`
2. **Mỗi OrderItem chỉ review 1 lần**: `orderItemId` là `@unique`
3. **Người review phải là chủ order**: Validate `userId` khớp với order.userId
4. **Rating 1-5**: Số nguyên, có CHECK constraint ở DB level
5. **Seller reply**: Chỉ chủ shop sở hữu sản phẩm mới được reply
6. **Status**: PUBLISHED (mặc định), HIDDEN (user xóa), FLAGGED (admin flag vi phạm)

### 5.5.2 Prisma Schema

**File**: `backend/prisma/models/product_review.prisma`

```prisma
model ProductReview {
    id          String    @id @default(uuid())
    productId   String    @map("product_id")
    orderId     String    @map("order_id")
    orderItemId String    @unique @map("order_item_id") // 1 order item = 1 review max
    userId      String    @map("user_id")
    rating      Int       // 1-5, validated in application + DB CHECK constraint
    comment     String?
    images      Json?     // ["https://cdn.example.com/review1.jpg", ...]
    sellerReply   String?   @map("seller_reply")
    sellerReplyAt DateTime? @map("seller_reply_at")
    status      String    @default("PUBLISHED") // PUBLISHED, HIDDEN, FLAGGED
    isVerified  Boolean   @default(true) @map("is_verified") // true = verified purchase

    createdAt   DateTime  @default(now()) @map("created_at")
    updatedAt   DateTime  @updatedAt @map("updated_at")

    product     Product   @relation(fields: [productId], references: [id])

    @@index([productId, createdAt])
    @@index([userId])
    @@index([status])
    @@map("product_reviews")
}
```

#### Thêm CHECK constraint bằng migration SQL

Sau khi chạy `prisma migrate`, tạo migration SQL thủ công:

```sql
-- Add CHECK constraint for rating range
ALTER TABLE product_reviews
ADD CONSTRAINT chk_review_rating CHECK (rating >= 1 AND rating <= 5);
```

#### Sửa Product model — thêm reviews relation

Đã bao gồm trong phần 5.4.3 ở trên:
```prisma
reviews  ProductReview[]  // trong model Product
```

### 5.5.3 DTOs

**File**: `backend/src/modules/review/dto/create-review.dto.ts`

```typescript
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsString,
    IsNotEmpty,
    IsInt,
    Min,
    Max,
    IsOptional,
    IsArray,
    IsUrl,
    IsUUID,
    MaxLength,
} from 'class-validator';

export class CreateReviewDto {
    @ApiProperty({ example: 'order-uuid' })
    @IsUUID('4', { message: 'orderId phải là UUID hợp lệ' })
    @IsNotEmpty()
    orderId!: string;

    @ApiProperty({ example: 'order-item-uuid' })
    @IsUUID('4', { message: 'orderItemId phải là UUID hợp lệ' })
    @IsNotEmpty()
    orderItemId!: string;

    @ApiProperty({ example: 5, minimum: 1, maximum: 5 })
    @IsInt({ message: 'Rating phải là số nguyên' })
    @Min(1, { message: 'Rating tối thiểu là 1' })
    @Max(5, { message: 'Rating tối đa là 5' })
    rating!: number;

    @ApiPropertyOptional({ example: 'Sản phẩm rất tốt, giao hàng nhanh!' })
    @IsString()
    @IsOptional()
    @MaxLength(2000, { message: 'Bình luận tối đa 2000 ký tự' })
    comment?: string;

    @ApiPropertyOptional({
        example: ['https://cdn.example.com/review1.jpg'],
        description: 'URLs of review images (max 5)',
    })
    @IsArray()
    @IsUrl({}, { each: true, message: 'Mỗi URL hình ảnh phải hợp lệ' })
    @IsOptional()
    images?: string[];
}
```

**File**: `backend/src/modules/review/dto/seller-reply.dto.ts`

```typescript
import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, MaxLength } from 'class-validator';

export class SellerReplyDto {
    @ApiProperty({ example: 'Cảm ơn bạn đã mua hàng! Rất vui vì bạn hài lòng.' })
    @IsString()
    @IsNotEmpty({ message: 'Nội dung phản hồi không được để trống' })
    @MaxLength(1000, { message: 'Phản hồi tối đa 1000 ký tự' })
    reply!: string;
}
```

**File**: `backend/src/modules/review/dto/query-review.dto.ts`

```typescript
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class QueryReviewDto {
    @ApiPropertyOptional({ description: 'Filter by rating (1-5)' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(5)
    @Type(() => Number)
    rating?: number;

    @ApiPropertyOptional({ description: 'Only show reviews with images' })
    @IsOptional()
    @Type(() => Boolean)
    hasImages?: boolean;
}
```

### 5.5.4 Review Service

**File**: `backend/src/modules/review/review.service.ts`

```typescript
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from 'src/core/database/prisma.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { SellerReplyDto } from './dto/seller-reply.dto';
import { QueryReviewDto } from './dto/query-review.dto';
import { CursorPaginationDto } from 'src/shared/dto/cursor-pagination.dto';
import { CursorPaginationHelper } from 'src/shared/helpers/cursor-pagination.helper';

@Injectable()
export class ReviewService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly eventEmitter: EventEmitter2,
    ) {}

    /**
     * Create a product review.
     * Validations:
     * 1. Order must exist and be DELIVERED
     * 2. User must own the order
     * 3. OrderItem must belong to the order
     * 4. OrderItem must not already have a review (unique constraint)
     * 5. Product must exist
     * 6. Max 5 images
     */
    async createReview(
        productId: string,
        userId: string,
        dto: CreateReviewDto,
    ) {
        // 1. Validate product exists
        const product = await this.prisma.product.findFirst({
            where: { id: productId, deleted: 0 },
        });
        if (!product) {
            throw new NotFoundException('Sản phẩm không tồn tại');
        }

        // 2. Validate order exists and is DELIVERED
        const order = await this.prisma.order.findUnique({
            where: { id: dto.orderId },
            include: { items: true },
        });
        if (!order) {
            throw new NotFoundException('Đơn hàng không tồn tại');
        }
        if (order.status !== 'DELIVERED') {
            throw new BadRequestException(
                'Chỉ được đánh giá sau khi đã nhận hàng (trạng thái DELIVERED)',
            );
        }

        // 3. Validate user owns the order
        if (order.userId !== userId) {
            throw new ForbiddenException(
                'Bạn không có quyền đánh giá đơn hàng này',
            );
        }

        // 4. Validate orderItem belongs to this order
        const orderItem = order.items.find(
            (item) => item.id === dto.orderItemId,
        );
        if (!orderItem) {
            throw new BadRequestException(
                'OrderItem không thuộc đơn hàng này',
            );
        }

        // 5. Check duplicate review (unique constraint on orderItemId will also catch this)
        const existingReview = await this.prisma.productReview.findUnique({
            where: { orderItemId: dto.orderItemId },
        });
        if (existingReview) {
            throw new ConflictException(
                'Bạn đã đánh giá sản phẩm này trong đơn hàng này rồi',
            );
        }

        // 6. Validate images count
        if (dto.images && dto.images.length > 5) {
            throw new BadRequestException('Tối đa 5 hình ảnh cho mỗi đánh giá');
        }

        // Create review
        const review = await this.prisma.productReview.create({
            data: {
                productId,
                orderId: dto.orderId,
                orderItemId: dto.orderItemId,
                userId,
                rating: dto.rating,
                comment: dto.comment,
                images: dto.images ?? null,
                isVerified: true, // Always true since we validate purchase
            },
        });

        // Emit event for CQRS read model update (async, non-blocking)
        this.eventEmitter.emit('review.created', {
            productId,
            reviewId: review.id,
            rating: review.rating,
        });

        return review;
    }

    /**
     * Get reviews for a product with cursor pagination.
     * Public endpoint — only shows PUBLISHED reviews.
     */
    async getProductReviews(
        productId: string,
        pagination: CursorPaginationDto,
        filter?: QueryReviewDto,
    ) {
        const product = await this.prisma.product.findFirst({
            where: { id: productId, deleted: 0 },
        });
        if (!product) {
            throw new NotFoundException('Sản phẩm không tồn tại');
        }

        // Build where clause
        const where: any = {
            productId,
            status: 'PUBLISHED',
        };

        if (filter?.rating) {
            where.rating = filter.rating;
        }

        if (filter?.hasImages === true) {
            // Filter reviews that have non-null, non-empty images array
            where.images = { not: null };
        }

        // Use cursor pagination
        const cursorWhere = CursorPaginationHelper.buildPrismaWhereClause(
            pagination,
            'createdAt', // sort by createdAt
        );

        const reviews = await this.prisma.productReview.findMany({
            where: { ...where, ...cursorWhere },
            take: pagination.limit + 1, // Fetch 1 extra to determine hasNext
            orderBy: { createdAt: pagination.sortOrder ?? 'desc' },
        });

        return CursorPaginationHelper.buildResponse(
            reviews,
            pagination.limit,
            'createdAt',
        );
    }

    /**
     * Get rating aggregation for a product.
     * Returns: avgRating, reviewCount, distribution (1-star: N, 2-star: N, ...)
     */
    async getProductRatingAggregation(productId: string) {
        const [aggregation, distribution] = await Promise.all([
            this.prisma.productReview.aggregate({
                where: { productId, status: 'PUBLISHED' },
                _avg: { rating: true },
                _count: { id: true },
            }),
            this.prisma.productReview.groupBy({
                by: ['rating'],
                where: { productId, status: 'PUBLISHED' },
                _count: { id: true },
                orderBy: { rating: 'asc' },
            }),
        ]);

        // Build distribution map (ensure all 1-5 keys exist)
        const ratingDistribution: Record<number, number> = {
            1: 0,
            2: 0,
            3: 0,
            4: 0,
            5: 0,
        };
        for (const d of distribution) {
            ratingDistribution[d.rating] = d._count.id;
        }

        return {
            avgRating: Math.round((aggregation._avg.rating ?? 0) * 10) / 10,
            reviewCount: aggregation._count.id,
            ratingDistribution,
        };
    }

    /**
     * Seller replies to a review.
     * Validates: seller owns the product that the review belongs to.
     */
    async sellerReply(
        reviewId: string,
        sellerId: string,
        dto: SellerReplyDto,
    ) {
        const review = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            include: {
                product: {
                    include: {
                        shop: { select: { ownerId: true } },
                    },
                },
            },
        });

        if (!review) {
            throw new NotFoundException('Đánh giá không tồn tại');
        }

        // Validate seller owns the product's shop
        if (review.product.shop.ownerId !== sellerId) {
            throw new ForbiddenException(
                'Bạn không có quyền phản hồi đánh giá này. Chỉ chủ cửa hàng mới được phản hồi.',
            );
        }

        // Prevent overwriting existing reply
        if (review.sellerReply) {
            throw new ConflictException(
                'Đánh giá này đã được phản hồi. Không thể phản hồi lại.',
            );
        }

        return this.prisma.productReview.update({
            where: { id: reviewId },
            data: {
                sellerReply: dto.reply,
                sellerReplyAt: new Date(),
            },
        });
    }

    /**
     * Update rating aggregation on ProductDetailView.
     * Called internally after review created/updated/deleted.
     * This is the "write side" of the CQRS pattern.
     */
    async updateProductRatingAggregation(productId: string) {
        const aggregation = await this.prisma.productReview.aggregate({
            where: { productId, status: 'PUBLISHED' },
            _avg: { rating: true },
            _count: { id: true },
        });

        // This will be consumed by ProductDetailViewService in 5.6
        return {
            avgRating: Math.round((aggregation._avg.rating ?? 0) * 10) / 10,
            reviewCount: aggregation._count.id,
        };
    }
}
```

### 5.5.5 Review Controller

**File**: `backend/src/modules/review/review.controller.ts`

```typescript
import {
    Body,
    Controller,
    Get,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReviewService } from './review.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { SellerReplyDto } from './dto/seller-reply.dto';
import { QueryReviewDto } from './dto/query-review.dto';
import { CursorPaginationDto } from 'src/shared/dto/cursor-pagination.dto';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import type { Request } from 'express';

@ApiTags('Review')
@Controller()
export class ReviewController {
    constructor(private readonly reviewService: ReviewService) {}

    // ─── Product-scoped review endpoints ──────────────────

    @Post('products/:productId/reviews')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('review:create')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Đánh giá sản phẩm (chỉ sau khi đã nhận hàng)' })
    @ResponseMessage('Đánh giá sản phẩm thành công')
    async createReview(
        @Param('productId', ParseUUIDPipe) productId: string,
        @Body() dto: CreateReviewDto,
        @Req() req: Request,
    ) {
        const user = req.user as { id: string };
        return this.reviewService.createReview(productId, user.id, dto);
    }

    @Get('products/:productId/reviews')
    @Public()
    @ApiOperation({ summary: 'Xem đánh giá sản phẩm (public)' })
    @ResponseMessage('Lấy đánh giá sản phẩm thành công')
    async getProductReviews(
        @Param('productId', ParseUUIDPipe) productId: string,
        @Query() pagination: CursorPaginationDto,
        @Query() filter: QueryReviewDto,
    ) {
        return this.reviewService.getProductReviews(
            productId,
            pagination,
            filter,
        );
    }

    @Get('products/:productId/reviews/rating')
    @Public()
    @ApiOperation({ summary: 'Xem tổng hợp rating sản phẩm' })
    @ResponseMessage('Lấy tổng hợp rating thành công')
    async getRatingAggregation(
        @Param('productId', ParseUUIDPipe) productId: string,
    ) {
        return this.reviewService.getProductRatingAggregation(productId);
    }

    // ─── Review-scoped endpoints ──────────────────────────

    @Patch('reviews/:reviewId/reply')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('review:reply')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Phản hồi đánh giá (SELLER — chủ shop)' })
    @ResponseMessage('Phản hồi đánh giá thành công')
    async sellerReply(
        @Param('reviewId', ParseUUIDPipe) reviewId: string,
        @Body() dto: SellerReplyDto,
        @Req() req: Request,
    ) {
        const user = req.user as { id: string };
        return this.reviewService.sellerReply(reviewId, user.id, dto);
    }
}
```

### 5.5.6 Review Module

**File**: `backend/src/modules/review/review.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ReviewService } from './review.service';
import { ReviewController } from './review.controller';
import { PrismaModule } from 'src/core/database/prisma.module';

@Module({
    imports: [PrismaModule],
    controllers: [ReviewController],
    providers: [ReviewService],
    exports: [ReviewService], // Export for ProductDetailViewService
})
export class ReviewModule {}
```

### 5.5.7 Đăng ký module

**File**: `backend/src/app.module.ts`:

```typescript
import { ReviewModule } from './modules/review/review.module';

@Module({
    imports: [
        // ... existing imports
        ReviewModule,  // ADD THIS
    ],
})
```

---

## 5.6 CQRS Read Model (ProductDetailView)

### 5.6.1 Vấn đề: Query N+1 và JOIN nhiều bảng

Hiện tại, khi hiển thị danh sách sản phẩm trên trang chủ hoặc trang danh mục, ta cần thông tin từ **nhiều bảng**:

| Thông tin cần hiển thị | Bảng nguồn | JOIN |
|---|---|---|
| Tên sản phẩm, mô tả | `products` | - |
| Tên cửa hàng | `shops` | JOIN shops |
| Danh mục + breadcrumb | `categories` + `category_closures` | JOIN categories + closures |
| Giá thấp nhất / cao nhất | `product_skus` | JOIN skus + aggregate MIN/MAX |
| Tổng tồn kho | `inventories` | JOIN skus → JOIN inventories + SUM |
| Số lượng đã bán | `order_items` | JOIN order_items + SUM |
| Rating trung bình | `product_reviews` | JOIN reviews + AVG |
| Số lượng review | `product_reviews` | JOIN reviews + COUNT |
| Hình ảnh thumbnail | `files` hoặc product metadata | JOIN |
| Thông tin Flash Sale | `inventories` | JOIN |

**Kết quả**: 1 query listing = **5-7 JOINs + 3-4 aggregate functions** → **50-200ms** mỗi request.

Nhân với 10,000 concurrent users trên trang chủ → database quá tải.

### 5.6.2 Giải pháp: Denormalized Read Model (CQRS)

**CQRS (Command Query Responsibility Segregation)** tách riêng:

- **Write side**: Normalized tables (Product, Shop, SKU, Inventory, Review...) — dùng cho tạo/sửa/xóa
- **Read side**: Denormalized table `ProductDetailView` — dùng cho listing/search

```
┌─────────────┐     Event Bus      ┌──────────────────┐
│ Write Side  │ ──── product.* ───→│  Event Listener  │
│ (normalized)│ ──── inventory.* ──→│  (rebuild view)  │
│             │ ──── review.* ────→│                  │
└─────────────┘                    └───────┬──────────┘
                                           │ upsert
                                   ┌───────▼──────────┐
                                   │ ProductDetailView │ ← Read Side
                                   │ (denormalized)    │   1 table, 1-5ms
                                   └──────────────────┘
```

**Hiệu quả**:
- Listing query: **1 table, 0 JOINs, 1-5ms** (thay vì 50-200ms)
- **100x faster** cho read operations
- Database load giảm đáng kể

**Trade-off**:
- **Eventual consistency**: Read model có thể stale vài giây sau khi write side thay đổi. Chấp nhận được cho listing — khách hàng không cần thấy tồn kho real-time trên trang danh mục.
- **Rebuild cost**: Mỗi lần product/inventory/review thay đổi, cần rebuild 1 row. Chi phí thấp.
- **Storage**: 1 bảng thêm ~1KB/product. 100K products = 100MB — không đáng lo.

#### QUAN TRỌNG: Khi nào KHÔNG dùng read model?

- **Order placement** (đặt hàng): LUÔN query normalized tables (Inventory) để đảm bảo tồn kho chính xác real-time
- **Checkout**: LUÔN query normalized tables cho giá chính xác
- **Admin dashboard**: Có thể dùng normalized tables cho data accuracy

### 5.6.3 Prisma Schema

**File**: `backend/prisma/models/product_detail_view.prisma`

```prisma
model ProductDetailView {
    id              String    @id // Same as product.id — NOT auto-generated
    shopId          String    @map("shop_id")
    shopName        String    @map("shop_name")
    categoryId      String?   @map("category_id")
    categoryPath    String?   @map("category_path") // "Điện tử > Điện thoại > iPhone"
    name            String
    description     String?
    minPrice        Decimal   @map("min_price") @db.Decimal(19, 4)
    maxPrice        Decimal   @map("max_price") @db.Decimal(19, 4)
    totalStock      Int       @default(0) @map("total_stock")
    soldCount       Int       @default(0) @map("sold_count")
    avgRating       Float     @default(0) @map("avg_rating")
    reviewCount     Int       @default(0) @map("review_count")
    thumbnailUrl    String?   @map("thumbnail_url")
    skuCount        Int       @default(0) @map("sku_count")
    isFlashSale     Boolean   @default(false) @map("is_flash_sale")
    flashSalePrice  Decimal?  @map("flash_sale_price") @db.Decimal(19, 4)
    flashSaleStock  Int?      @map("flash_sale_stock")
    status          Int       @default(1) // Mirror product.status
    deleted         Int       @default(0) // Mirror product.deleted

    createdAt       DateTime  @default(now()) @map("created_at")
    updatedAt       DateTime  @updatedAt @map("updated_at")

    @@index([categoryId])
    @@index([shopId])
    @@index([status, deleted, soldCount])
    @@index([status, deleted, createdAt])
    @@index([status, deleted, avgRating])
    @@index([status, deleted, minPrice])
    @@map("product_detail_views")
}
```

#### Giải thích các index

| Index | Mục đích |
|---|---|
| `[categoryId]` | Filter theo danh mục: "Tất cả sản phẩm trong Điện thoại" |
| `[shopId]` | Trang cửa hàng: "Tất cả sản phẩm của Shop X" |
| `[status, deleted, soldCount]` | Sắp xếp "Bán chạy nhất" — default sort trên listing |
| `[status, deleted, createdAt]` | Sắp xếp "Mới nhất" |
| `[status, deleted, avgRating]` | Sắp xếp "Đánh giá cao nhất" |
| `[status, deleted, minPrice]` | Sắp xếp "Giá thấp đến cao" hoặc "Giá cao đến thấp" |

Mọi listing query đều filter `status = 1 AND deleted = 0`, nên composite index bắt đầu bằng 2 cột này.

### 5.6.4 ProductDetailView Service

**File**: `backend/src/modules/product/product-detail-view.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from 'src/core/database/prisma.service';
import { CategoryService } from '@modules/category/category.service';
import { Decimal } from '@prisma/client/runtime/library';

@Injectable()
export class ProductDetailViewService {
    private readonly logger = new Logger(ProductDetailViewService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly categoryService: CategoryService,
    ) {}

    /**
     * Rebuild the denormalized view for a single product.
     * This is the CORE method — must be IDEMPOTENT (upsert).
     *
     * Aggregates data from:
     * - Product (name, description, status, deleted)
     * - Shop (shopName)
     * - Category + CategoryClosure (categoryPath)
     * - ProductSku (minPrice, maxPrice, skuCount)
     * - Inventory (totalStock, flash sale info)
     * - ProductReview (avgRating, reviewCount)
     * - OrderItem (soldCount)
     */
    async rebuild(productId: string): Promise<void> {
        try {
            // 1. Fetch product with all needed relations
            const product = await this.prisma.product.findUnique({
                where: { id: productId },
                include: {
                    shop: { select: { id: true, name: true } },
                    skus: {
                        where: { status: 1 },
                        include: { inventory: true },
                    },
                },
            });

            if (!product) {
                // Product was hard-deleted — remove from view
                await this.prisma.productDetailView
                    .delete({ where: { id: productId } })
                    .catch(() => {
                        // Ignore if not exists
                    });
                return;
            }

            // 2. Calculate price range from active SKUs
            const activePrices = product.skus
                .map((sku) => Number(sku.price))
                .filter((p) => p > 0);

            const minPrice =
                activePrices.length > 0 ? Math.min(...activePrices) : 0;
            const maxPrice =
                activePrices.length > 0 ? Math.max(...activePrices) : 0;

            // 3. Calculate total stock from inventories
            let totalStock = 0;
            let isFlashSale = false;
            let flashSalePrice: number | null = null;
            let flashSaleStock: number | null = null;

            for (const sku of product.skus) {
                if (sku.inventory) {
                    totalStock +=
                        sku.inventory.totalStock - sku.inventory.reservedStock;

                    if (sku.inventory.isFlashSale) {
                        isFlashSale = true;
                        // Use the lowest flash sale price
                        const skuPrice = Number(sku.price);
                        if (
                            flashSalePrice === null ||
                            skuPrice < flashSalePrice
                        ) {
                            flashSalePrice = skuPrice;
                        }
                        flashSaleStock =
                            (flashSaleStock ?? 0) +
                            sku.inventory.flashSaleStock -
                            sku.inventory.flashSaleReserved;
                    }
                }
            }

            // 4. Calculate category path (breadcrumb as string)
            let categoryPath: string | null = null;
            if (product.categoryId) {
                try {
                    const breadcrumb =
                        await this.categoryService.getBreadcrumb(
                            product.categoryId,
                        );
                    categoryPath = breadcrumb
                        .map((b) => b.name)
                        .join(' > ');
                } catch {
                    // Category might have been deleted
                    categoryPath = null;
                }
            }

            // 5. Calculate review aggregation
            const reviewAgg = await this.prisma.productReview.aggregate({
                where: { productId, status: 'PUBLISHED' },
                _avg: { rating: true },
                _count: { id: true },
            });

            // 6. Calculate sold count from completed orders
            // Using raw query for efficient SUM across joins
            const soldResult = await this.prisma.$queryRaw<
                [{ total: bigint }]
            >`
                SELECT COALESCE(SUM(oi.quantity), 0) as total
                FROM order_items oi
                JOIN orders o ON o.id = oi.order_id
                JOIN product_skus ps ON ps.id = oi.sku_id
                WHERE ps.product_id = ${productId}
                AND o.status IN ('DELIVERED', 'SHIPPED', 'PROCESSING', 'PAID')
            `;
            const soldCount = Number(soldResult[0]?.total ?? 0);

            // 7. Upsert the denormalized view (IDEMPOTENT)
            await this.prisma.productDetailView.upsert({
                where: { id: productId },
                create: {
                    id: productId,
                    shopId: product.shopId,
                    shopName: product.shop.name,
                    categoryId: product.categoryId,
                    categoryPath,
                    name: product.name,
                    description: product.description,
                    minPrice: new Decimal(minPrice),
                    maxPrice: new Decimal(maxPrice),
                    totalStock,
                    soldCount,
                    avgRating:
                        Math.round(
                            (reviewAgg._avg.rating ?? 0) * 10,
                        ) / 10,
                    reviewCount: reviewAgg._count.id,
                    thumbnailUrl: null, // Set via separate image management
                    skuCount: product.skus.length,
                    isFlashSale,
                    flashSalePrice: flashSalePrice
                        ? new Decimal(flashSalePrice)
                        : null,
                    flashSaleStock,
                    status: product.status,
                    deleted: product.deleted,
                },
                update: {
                    shopName: product.shop.name,
                    categoryId: product.categoryId,
                    categoryPath,
                    name: product.name,
                    description: product.description,
                    minPrice: new Decimal(minPrice),
                    maxPrice: new Decimal(maxPrice),
                    totalStock,
                    soldCount,
                    avgRating:
                        Math.round(
                            (reviewAgg._avg.rating ?? 0) * 10,
                        ) / 10,
                    reviewCount: reviewAgg._count.id,
                    skuCount: product.skus.length,
                    isFlashSale,
                    flashSalePrice: flashSalePrice
                        ? new Decimal(flashSalePrice)
                        : null,
                    flashSaleStock,
                    status: product.status,
                    deleted: product.deleted,
                },
            });

            this.logger.debug(
                `Rebuilt ProductDetailView for product ${productId}`,
            );
        } catch (error) {
            this.logger.error(
                `Failed to rebuild ProductDetailView for product ${productId}`,
                error,
            );
            // Don't throw — rebuild failures should not break the write side
        }
    }

    /**
     * Rebuild ALL products' detail views.
     * Use for initial migration or data recovery.
     * Processes in batches to avoid memory issues.
     */
    async rebuildAll(batchSize = 100): Promise<{ total: number }> {
        const totalProducts = await this.prisma.product.count();
        let processed = 0;

        this.logger.log(
            `Starting rebuildAll: ${totalProducts} products, batch size ${batchSize}`,
        );

        let skip = 0;
        while (true) {
            const products = await this.prisma.product.findMany({
                select: { id: true },
                skip,
                take: batchSize,
                orderBy: { createdAt: 'asc' },
            });

            if (products.length === 0) break;

            // Process batch sequentially to avoid DB connection exhaustion
            for (const product of products) {
                await this.rebuild(product.id);
                processed++;
            }

            this.logger.log(
                `Rebuilt ${processed}/${totalProducts} ProductDetailViews`,
            );

            skip += batchSize;
        }

        this.logger.log(`rebuildAll completed: ${processed} products`);
        return { total: processed };
    }

    // ─── Event Listeners ──────────────────────────────────
    // These listen to domain events and trigger async rebuilds.
    // IMPORTANT: Rebuilds happen OUTSIDE the request cycle (async event).
    // This means the read model may be stale for a few seconds — acceptable.

    @OnEvent('product.created')
    async onProductCreated(payload: { productId: string }) {
        this.logger.debug(
            `Event product.created → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('product.updated')
    async onProductUpdated(payload: { productId: string }) {
        this.logger.debug(
            `Event product.updated → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('product.deleted')
    async onProductDeleted(payload: { productId: string }) {
        this.logger.debug(
            `Event product.deleted → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('inventory.changed')
    async onInventoryChanged(payload: { productId: string }) {
        this.logger.debug(
            `Event inventory.changed → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('review.created')
    async onReviewCreated(payload: { productId: string }) {
        this.logger.debug(
            `Event review.created → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('review.updated')
    async onReviewUpdated(payload: { productId: string }) {
        this.logger.debug(
            `Event review.updated → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('flash-sale.started')
    async onFlashSaleStarted(payload: { productId: string }) {
        this.logger.debug(
            `Event flash-sale.started → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }

    @OnEvent('flash-sale.ended')
    async onFlashSaleEnded(payload: { productId: string }) {
        this.logger.debug(
            `Event flash-sale.ended → rebuild ${payload.productId}`,
        );
        await this.rebuild(payload.productId);
    }
}
```

### 5.6.5 Tích hợp event emit vào ProductService

Sửa `backend/src/modules/product/product.service.ts` để emit events sau mỗi write operation:

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class ProductService {
    constructor(
        private readonly productRepository: ProductRepository,
        private readonly prisma: PrismaService,
        private readonly eventEmitter: EventEmitter2,  // ADD THIS
    ) {}

    async create(data: CreateProductDto, user: { id: string; role: string }) {
        // ... existing logic ...
        const product = await this.productRepository.create(data, shopId);

        // Emit event for read model rebuild
        this.eventEmitter.emit('product.created', {
            productId: product.id,
        });

        return product;
    }

    async update(id: string, data: UpdateProductDto) {
        // ... existing logic ...
        const result = await this.productRepository.update(id, data);

        this.eventEmitter.emit('product.updated', { productId: id });

        return result;
    }

    async softDelete(id: string) {
        // ... existing logic ...
        const result = await this.productRepository.softDelete(id);

        this.eventEmitter.emit('product.deleted', { productId: id });

        return result;
    }

    async restore(id: string) {
        // ... existing logic ...
        const result = await this.productRepository.restore(id);

        this.eventEmitter.emit('product.updated', { productId: id });

        return result;
    }
}
```

### 5.6.6 Đăng ký ProductDetailViewService

Sửa `backend/src/modules/product/product.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { ProductService } from './product.service';
import { ProductRepository } from './product.repository';
import { ProductController } from './product.controller';
import { ProductDetailViewService } from './product-detail-view.service';
import { PrismaModule } from 'src/core/database/prisma.module';
import { CategoryModule } from '@modules/category/category.module';

@Module({
    imports: [PrismaModule, CategoryModule],
    controllers: [ProductController],
    providers: [ProductService, ProductRepository, ProductDetailViewService],
    exports: [ProductDetailViewService],
})
export class ProductModule {}
```

### 5.6.7 Sử dụng ProductDetailView cho listing

Sửa `backend/src/modules/product/product.service.ts` — thêm method dùng read model:

```typescript
/**
 * List products using denormalized read model.
 * Much faster than findAll() which joins normalized tables.
 * Used for: homepage, category page, search results, shop page.
 */
async findAllFromView(
    pagination: CursorPaginationDto,
    filter?: {
        categoryId?: string;
        shopId?: string;
        minPrice?: number;
        maxPrice?: number;
        sortBy?: 'createdAt' | 'soldCount' | 'avgRating' | 'minPrice';
    },
) {
    const where: any = {
        status: 1,
        deleted: 0,
    };

    // Category filter — includes descendants via closure table
    if (filter?.categoryId) {
        const categoryIds =
            await this.categoryService.getDescendantIds(filter.categoryId);
        where.categoryId = { in: categoryIds };
    }

    if (filter?.shopId) {
        where.shopId = filter.shopId;
    }

    if (filter?.minPrice !== undefined) {
        where.minPrice = { gte: filter.minPrice };
    }

    if (filter?.maxPrice !== undefined) {
        where.maxPrice = { lte: filter.maxPrice };
    }

    const sortBy = filter?.sortBy ?? 'createdAt';
    const sortOrder = pagination.sortOrder ?? 'desc';

    // Build cursor pagination
    const cursorWhere = CursorPaginationHelper.buildPrismaWhereClause(
        pagination,
        sortBy,
    );

    const items = await this.prisma.productDetailView.findMany({
        where: { ...where, ...cursorWhere },
        take: pagination.limit + 1,
        orderBy: [
            { [sortBy]: sortOrder },
            { id: sortOrder }, // Tie-breaker for compound cursor
        ],
    });

    return CursorPaginationHelper.buildResponse(items, pagination.limit, sortBy);
}
```

### 5.6.8 Pitfall: Rebuild phải idempotent

Điểm quan trọng nhất của CQRS read model: **method `rebuild()` phải idempotent**.

Nghĩa là gọi `rebuild(productId)` 1 lần hay 100 lần đều cho kết quả giống nhau. Đây là lý do dùng `upsert` thay vì `create`:

```typescript
// ĐÚNG: Idempotent upsert
await this.prisma.productDetailView.upsert({
    where: { id: productId },
    create: { ... },
    update: { ... },
});

// SAI: Sẽ lỗi nếu đã tồn tại
await this.prisma.productDetailView.create({ data: { ... } });
```

### 5.6.9 Pitfall: Không rebuild TRONG request cycle

```typescript
// SAI: Rebuild blocking trong request handler
async create(dto: CreateProductDto) {
    const product = await this.repo.create(dto);
    await this.viewService.rebuild(product.id); // ← BLOCKING, 50-100ms thêm
    return product;
}

// ĐÚNG: Emit event, rebuild async
async create(dto: CreateProductDto) {
    const product = await this.repo.create(dto);
    this.eventEmitter.emit('product.created', { productId: product.id }); // ← non-blocking
    return product; // ← Response ngay lập tức
}
```

NestJS `EventEmitter2` mặc định là **synchronous** trong cùng process, nhưng handler chạy trong microtask queue, không block response. Nếu cần đảm bảo async hơn nữa, dùng `{ async: true }` trong `@OnEvent`:

```typescript
@OnEvent('product.created', { async: true })
async onProductCreated(payload: { productId: string }) {
    await this.rebuild(payload.productId);
}
```

### 5.6.10 Eventual Consistency — chấp nhận được ở đâu?

| Scenario | Dùng Read Model? | Lý do |
|---|---|---|
| Trang listing (homepage, category) | **CÓ** | Stale 1-2s chấp nhận được |
| Trang tìm kiếm | **CÓ** | Stale chấp nhận được |
| Trang chi tiết sản phẩm | **CÓ** cho overview, **KHÔNG** cho giá/tồn kho | Giá và tồn kho phải real-time |
| Đặt hàng (order placement) | **KHÔNG** | Phải query inventory real-time |
| Checkout / thanh toán | **KHÔNG** | Phải query giá real-time từ SKU |
| Admin dashboard | **KHÔNG** | Admin cần data chính xác |

---

## 5.7 Cursor Pagination

### 5.7.1 Vấn đề với Offset Pagination

Hệ thống hiện tại dùng **offset pagination** (`PaginationDto` với `page` và `limit`):

```sql
SELECT * FROM products WHERE deleted = 0
ORDER BY created_at DESC
LIMIT 20 OFFSET 10000;
-- PostgreSQL phải SCAN 10020 rows, skip 10000, trả về 20
```

**Vấn đề**:

1. **Performance degrade tuyến tính**: Page 1 = 20 rows scanned. Page 500 = 10020 rows scanned. Page 5000 = 100020 rows scanned. **O(n)** với n = offset.

2. **Inconsistent results**: Nếu row mới được insert giữa 2 page requests, kết quả bị trùng lặp hoặc bị bỏ sót:
   - User đang xem page 5
   - Sản phẩm mới được thêm → đẩy tất cả offset đi 1
   - User bấm page 6 → **bỏ sót 1 sản phẩm** hoặc **thấy trùng 1 sản phẩm**

3. **Không scale**: Với 1 triệu sản phẩm, page 50000 cần scan 1 triệu rows.

### 5.7.2 Cursor Pagination: O(1) consistent performance

**Ý tưởng**: Thay vì nói "skip 10000, take 20", ta nói "lấy 20 records SAU record có cursor X":

```sql
-- Offset: scan 10020, skip 10000 → O(n)
SELECT * FROM products WHERE deleted = 0
ORDER BY created_at DESC LIMIT 20 OFFSET 10000;

-- Cursor: chỉ scan 20, seek trực tiếp → O(1)
SELECT * FROM products WHERE deleted = 0
AND created_at < '2024-01-15T10:30:00Z'
ORDER BY created_at DESC LIMIT 20;
```

PostgreSQL dùng **index scan** để seek trực tiếp đến cursor position, không cần scan rows trước đó. Đây là `WHERE` filter, không phải `OFFSET` — luôn **O(1)**.

### 5.7.3 Compound Cursor — xử lý tie-breaking

**Vấn đề**: Nếu sort by `price` và nhiều sản phẩm có cùng giá, cursor sẽ bỏ sót records:

```
Product A: price = 100, id = aaa
Product B: price = 100, id = bbb  ← cursor ở đây
Product C: price = 100, id = ccc  ← BỊ SKIP vì price = 100 = cursor
Product D: price = 200, id = ddd
```

**Giải pháp**: **Compound cursor** = sortBy + id (tie-breaker):

```sql
-- Cursor = (price: 100, id: 'bbb')
SELECT * FROM products
WHERE (price > 100)
   OR (price = 100 AND id > 'bbb')   -- Tie-break bằng id
ORDER BY price ASC, id ASC
LIMIT 20;
```

Vì `id` là unique, compound cursor đảm bảo **không bao giờ bỏ sót** dù bao nhiêu records có cùng sort value.

### 5.7.4 Implementation

**File**: `backend/src/shared/dto/cursor-pagination.dto.ts`

```typescript
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsInt, Min, Max, IsIn } from 'class-validator';
import { Type } from 'class-transformer';

export class CursorPaginationDto {
    @ApiPropertyOptional({
        description:
            'Cursor string (base64-encoded). Omit for first page.',
        example: 'eyJjcmVhdGVkQXQiOiIyMDI0LTAxLTE1VDEwOjMwOjAwWiIsImlkIjoiYWJjMTIzIn0=',
    })
    @IsOptional()
    @IsString()
    cursor?: string;

    @ApiPropertyOptional({
        default: 20,
        minimum: 1,
        maximum: 100,
        description: 'Number of items per page',
    })
    @IsOptional()
    @IsInt({ message: 'limit phải là số nguyên' })
    @Min(1, { message: 'limit tối thiểu là 1' })
    @Max(100, { message: 'limit tối đa là 100' })
    @Type(() => Number)
    limit: number = 20;

    @ApiPropertyOptional({
        default: 'desc',
        enum: ['asc', 'desc'],
        description: 'Sort order',
    })
    @IsOptional()
    @IsIn(['asc', 'desc'])
    sortOrder?: 'asc' | 'desc' = 'desc';
}
```

**File**: `backend/src/shared/helpers/cursor-pagination.helper.ts`

```typescript
/**
 * Cursor Pagination Helper
 *
 * Implements compound cursor (sortField + id) for consistent,
 * O(1) pagination. Cursor is base64-encoded JSON.
 *
 * Cursor format: base64({ [sortField]: value, id: value })
 * Example: base64({ createdAt: "2024-01-15T10:30:00Z", id: "abc123" })
 */
export class CursorPaginationHelper {
    /**
     * Encode cursor values into a base64 string.
     */
    static encodeCursor(values: Record<string, any>): string {
        return Buffer.from(JSON.stringify(values)).toString('base64');
    }

    /**
     * Decode a base64 cursor string into values.
     * Returns null if cursor is invalid.
     */
    static decodeCursor(
        cursor: string,
    ): Record<string, any> | null {
        try {
            const decoded = Buffer.from(cursor, 'base64').toString('utf-8');
            return JSON.parse(decoded);
        } catch {
            return null;
        }
    }

    /**
     * Build Prisma WHERE clause for cursor-based pagination.
     *
     * For sort order DESC (newest first):
     *   WHERE (sortField < cursorValue) OR (sortField = cursorValue AND id < cursorId)
     *
     * For sort order ASC (oldest first):
     *   WHERE (sortField > cursorValue) OR (sortField = cursorValue AND id > cursorId)
     *
     * @param pagination - CursorPaginationDto with cursor and sortOrder
     * @param sortField - The field to sort by (e.g., 'createdAt', 'soldCount', 'minPrice')
     * @returns Prisma where clause object, or empty object if no cursor
     */
    static buildPrismaWhereClause(
        pagination: { cursor?: string; sortOrder?: 'asc' | 'desc' },
        sortField: string,
    ): Record<string, any> {
        if (!pagination.cursor) {
            return {}; // First page — no cursor filter
        }

        const cursorValues = this.decodeCursor(pagination.cursor);
        if (!cursorValues || !cursorValues[sortField] || !cursorValues.id) {
            return {}; // Invalid cursor — treat as first page
        }

        const sortValue = cursorValues[sortField];
        const cursorId = cursorValues.id;
        const isDesc = (pagination.sortOrder ?? 'desc') === 'desc';

        // Comparison operator: < for DESC, > for ASC
        const op = isDesc ? 'lt' : 'gt';

        // Compound cursor: (sortField < value) OR (sortField = value AND id < cursorId)
        return {
            OR: [
                { [sortField]: { [op]: sortValue } },
                {
                    [sortField]: sortValue,
                    id: { [op]: cursorId },
                },
            ],
        };
    }

    /**
     * Build paginated response with cursor metadata.
     *
     * We fetch limit+1 items. If we get limit+1, there's a next page.
     * The cursor for the next page is built from the last returned item.
     *
     * @param items - Raw query results (fetched with limit+1)
     * @param limit - Requested page size
     * @param sortField - The field used for sorting (for cursor encoding)
     * @returns Paginated response with data, nextCursor, hasNext
     */
    static buildResponse<T extends Record<string, any>>(
        items: T[],
        limit: number,
        sortField: string,
    ): CursorPaginatedResult<T> {
        const hasNext = items.length > limit;
        const data = hasNext ? items.slice(0, limit) : items;

        let nextCursor: string | null = null;
        if (hasNext && data.length > 0) {
            const lastItem = data[data.length - 1];
            nextCursor = this.encodeCursor({
                [sortField]: lastItem[sortField],
                id: lastItem.id,
            });
        }

        return {
            data,
            pagination: {
                hasNext,
                nextCursor,
                limit,
            },
        };
    }
}

/**
 * Type for cursor-paginated API responses.
 */
export interface CursorPaginatedResult<T> {
    data: T[];
    pagination: {
        hasNext: boolean;
        nextCursor: string | null;
        limit: number;
    };
}
```

### 5.7.5 Ví dụ sử dụng Cursor Pagination đầy đủ

Dưới đây là flow hoàn chỉnh khi client gọi API listing:

**Request 1** — Trang đầu tiên (không có cursor):
```
GET /products?limit=3&sortOrder=desc
```

Server query:
```typescript
// No cursor → no WHERE filter for cursor
const items = await prisma.productDetailView.findMany({
    where: { status: 1, deleted: 0 },
    take: 4, // limit + 1 = 3 + 1
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
});
// Returns 4 items → hasNext = true, return first 3
```

**Response 1**:
```json
{
    "data": [
        { "id": "prod-3", "name": "Product C", "createdAt": "2024-01-15T12:00:00Z" },
        { "id": "prod-2", "name": "Product B", "createdAt": "2024-01-15T10:00:00Z" },
        { "id": "prod-1", "name": "Product A", "createdAt": "2024-01-14T08:00:00Z" }
    ],
    "pagination": {
        "hasNext": true,
        "nextCursor": "eyJjcmVhdGVkQXQiOiIyMDI0LTAxLTE0VDA4OjAwOjAwWiIsImlkIjoicHJvZC0xIn0=",
        "limit": 3
    }
}
```

**Request 2** — Trang tiếp theo (có cursor):
```
GET /products?limit=3&sortOrder=desc&cursor=eyJjcmVhdGVkQXQiOiIyMDI0LTAxLTE0VDA4OjAwOjAwWiIsImlkIjoicHJvZC0xIn0=
```

Server decode cursor: `{ "createdAt": "2024-01-14T08:00:00Z", "id": "prod-1" }`

Server query:
```typescript
const items = await prisma.productDetailView.findMany({
    where: {
        status: 1,
        deleted: 0,
        // Compound cursor condition (DESC order → use lt)
        OR: [
            { createdAt: { lt: "2024-01-14T08:00:00Z" } },
            { createdAt: "2024-01-14T08:00:00Z", id: { lt: "prod-1" } },
        ],
    },
    take: 4,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
});
```

### 5.7.6 Pitfall: Sort by non-unique column

Khi sort by `price` hoặc `soldCount`, nhiều records có thể có cùng giá trị. **Compound cursor giải quyết** bằng cách dùng `id` làm tie-breaker:

```typescript
// Sort by minPrice ASC
// Cursor: { minPrice: 100000, id: "prod-5" }
// WHERE: (minPrice > 100000) OR (minPrice = 100000 AND id > "prod-5")
```

Đây chính là lý do `buildPrismaWhereClause` luôn yêu cầu cả `sortField` VÀ `id` trong cursor.

### 5.7.7 Pitfall: DateTime precision

PostgreSQL `timestamp` có độ chính xác microsecond, nhưng JSON serialize mất precision. Đảm bảo cursor encode DateTime dưới dạng ISO string đầy đủ:

```typescript
// ĐÚNG: Full ISO string giữ đầy đủ precision
{ "createdAt": "2024-01-15T10:30:00.123Z", "id": "abc" }

// SAI: Unix timestamp có thể mất precision
{ "createdAt": 1705312200, "id": "abc" }
```

Prisma tự động serialize DateTime thành ISO string, nên chỉ cần pass value trực tiếp:

```typescript
const lastItem = data[data.length - 1];
CursorPaginationHelper.encodeCursor({
    createdAt: lastItem.createdAt, // Prisma returns Date object → JSON.stringify → ISO string
    id: lastItem.id,
});
```

### 5.7.8 Áp dụng Cursor Pagination vào các endpoint

#### Products listing (đã có trong 5.6.7)

```
GET /products?limit=20&sortOrder=desc&cursor=xxx
```

#### Reviews listing (đã có trong 5.5.4)

```
GET /products/:productId/reviews?limit=10&sortOrder=desc&cursor=xxx
```

#### Mở rộng tương lai

Cursor pagination nên được áp dụng cho **mọi list endpoint** trong hệ thống:

| Endpoint | Sort field | Compound cursor |
|---|---|---|
| `GET /products` | `createdAt`, `soldCount`, `minPrice`, `avgRating` | sortField + id |
| `GET /products/:id/reviews` | `createdAt` | createdAt + id |
| `GET /orders` (future) | `createdAt` | createdAt + id |
| `GET /notifications` (future) | `createdAt` | createdAt + id |
| `GET /shops/:id/products` | `createdAt`, `soldCount` | sortField + id |

### 5.7.9 Khi nào vẫn dùng Offset Pagination?

Cursor pagination **không phù hợp** cho:

1. **Jump to page**: "Nhảy đến trang 50" — cursor chỉ hỗ trợ next/prev, không random access
2. **Admin tables**: Admin thường cần random page access + total count
3. **Kết quả ít** (<1000 records): Offset overhead không đáng kể

**Quy tắc**: Dùng cursor cho **public-facing** endpoints (listing, search, feed). Giữ offset cho **admin** endpoints.

Giữ nguyên `PaginationDto` hiện tại cho admin endpoints, thêm `CursorPaginationDto` cho public endpoints.

---

## Danh sách file cần tạo/sửa

### File MỚI (tạo mới hoàn toàn)

| File | Mô tả |
|---|---|
| `backend/prisma/models/category.prisma` | Category + CategoryClosure models |
| `backend/prisma/models/product_review.prisma` | ProductReview model |
| `backend/prisma/models/product_detail_view.prisma` | ProductDetailView read model |
| `backend/src/modules/category/category.module.ts` | Category NestJS module |
| `backend/src/modules/category/category.service.ts` | Category business logic + closure table operations |
| `backend/src/modules/category/category.controller.ts` | Category REST endpoints |
| `backend/src/modules/category/dto/create-category.dto.ts` | Create category DTO |
| `backend/src/modules/category/dto/update-category.dto.ts` | Update category DTO |
| `backend/src/modules/category/dto/move-category.dto.ts` | Move category DTO |
| `backend/src/modules/review/review.module.ts` | Review NestJS module |
| `backend/src/modules/review/review.service.ts` | Review business logic |
| `backend/src/modules/review/review.controller.ts` | Review REST endpoints |
| `backend/src/modules/review/dto/create-review.dto.ts` | Create review DTO |
| `backend/src/modules/review/dto/seller-reply.dto.ts` | Seller reply DTO |
| `backend/src/modules/review/dto/query-review.dto.ts` | Query review filter DTO |
| `backend/src/modules/product/product-detail-view.service.ts` | CQRS read model rebuild service |
| `backend/src/shared/dto/cursor-pagination.dto.ts` | Cursor pagination DTO |
| `backend/src/shared/helpers/cursor-pagination.helper.ts` | Cursor encode/decode + Prisma where builder |

### File SỬA (chỉnh sửa file hiện có)

| File | Thay đổi |
|---|---|
| `backend/prisma/models/product.prisma` | Thêm `categoryId`, `category` relation, `reviews` relation |
| `backend/src/modules/product/product.service.ts` | Inject `EventEmitter2`, emit events, thêm `findAllFromView()` |
| `backend/src/modules/product/product.module.ts` | Import `CategoryModule`, add `ProductDetailViewService` |
| `backend/src/modules/product/product.controller.ts` | Thêm endpoint dùng cursor pagination |
| `backend/src/modules/product/dto/create-product.dto.ts` | Thêm optional `categoryId` field |
| `backend/src/app.module.ts` | Import `CategoryModule`, `ReviewModule` |

---

## Thứ tự triển khai

Phải triển khai theo thứ tự vì có dependency:

### Bước 1: Cursor Pagination (5.7) — Không phụ thuộc gì

Tạo trước vì các module sau đều dùng:
1. Tạo `backend/src/shared/dto/cursor-pagination.dto.ts`
2. Tạo `backend/src/shared/helpers/cursor-pagination.helper.ts`
3. Viết unit tests cho `CursorPaginationHelper`

### Bước 2: Category System (5.4) — Không phụ thuộc gì

1. Tạo `backend/prisma/models/category.prisma`
2. Sửa `backend/prisma/models/product.prisma` (thêm categoryId)
3. Chạy `npx prisma migrate dev --name add-categories`
4. Tạo `backend/src/modules/category/` (module, controller, service, DTOs)
5. Đăng ký `CategoryModule` trong `app.module.ts`
6. Tạo seed data
7. Test: tạo cây, query descendants, breadcrumb, move

### Bước 3: Product Reviews (5.5) — Phụ thuộc Cursor Pagination

1. Tạo `backend/prisma/models/product_review.prisma`
2. Sửa `backend/prisma/models/product.prisma` (thêm reviews relation) — đã làm ở bước 2
3. Chạy `npx prisma migrate dev --name add-product-reviews`
4. Thêm CHECK constraint bằng SQL migration: `ALTER TABLE product_reviews ADD CONSTRAINT chk_review_rating CHECK (rating >= 1 AND rating <= 5);`
5. Tạo `backend/src/modules/review/` (module, controller, service, DTOs)
6. Đăng ký `ReviewModule` trong `app.module.ts`
7. Test: tạo review (validated purchase), pagination, seller reply

### Bước 4: CQRS Read Model (5.6) — Phụ thuộc Category + Reviews

1. Tạo `backend/prisma/models/product_detail_view.prisma`
2. Chạy `npx prisma migrate dev --name add-product-detail-view`
3. Tạo `backend/src/modules/product/product-detail-view.service.ts`
4. Sửa `ProductModule` — import `CategoryModule`, add `ProductDetailViewService`
5. Sửa `ProductService` — inject `EventEmitter2`, emit events
6. Thêm `findAllFromView()` method trong `ProductService`
7. Test: rebuild single product, rebuild all, event listeners
8. Chạy `rebuildAll()` một lần để populate existing products

### Tổng thời gian ước tính

| Bước | Thời gian |
|---|---|
| 5.7 Cursor Pagination | 1-2 giờ |
| 5.4 Category System | 3-4 giờ |
| 5.5 Product Reviews | 2-3 giờ |
| 5.6 CQRS Read Model | 3-4 giờ |
| Testing tổng thể | 2-3 giờ |
| **Tổng** | **11-16 giờ** |

---

## Checklist hoàn thành

Mỗi phần cần đạt các tiêu chí sau trước khi coi là "done":

### 5.4 Category System
- [ ] Prisma models Category + CategoryClosure migrated thành công
- [ ] Product model có categoryId field
- [ ] CRUD category hoạt động (create, update, delete)
- [ ] Closure table entries tự động tạo khi create category
- [ ] `getCategoryTree()` trả về cây đúng cấu trúc
- [ ] `getDescendants()` trả về tất cả con cháu
- [ ] `getBreadcrumb()` trả về đường dẫn từ root
- [ ] `moveCategory()` cập nhật closures đúng
- [ ] `moveCategory()` chặn circular reference
- [ ] `delete()` chặn xóa khi còn products hoặc children
- [ ] Seed data 3 levels chạy thành công
- [ ] Tất cả endpoints có Swagger docs

### 5.5 Product Reviews
- [ ] Prisma model ProductReview migrated thành công
- [ ] CHECK constraint rating 1-5 ở DB level
- [ ] Create review validate: order DELIVERED, user owns order, no duplicate
- [ ] Max 5 images per review
- [ ] Seller reply validate: seller owns product shop
- [ ] Seller reply prevent overwrite
- [ ] Rating aggregation (avg, count, distribution)
- [ ] Event emit `review.created` hoạt động
- [ ] Cursor pagination cho review list

### 5.6 CQRS Read Model
- [ ] Prisma model ProductDetailView migrated thành công
- [ ] `rebuild()` idempotent (upsert)
- [ ] `rebuild()` tổng hợp đúng: price range, stock, sold, rating, category path
- [ ] `rebuildAll()` xử lý batch không OOM
- [ ] Event listeners: product.created/updated/deleted, inventory.changed, review.created
- [ ] Events emit từ ProductService
- [ ] `findAllFromView()` dùng cursor pagination
- [ ] Category filter dùng closure table descendants
- [ ] Composite indexes cho các sort options

### 5.7 Cursor Pagination
- [ ] `encodeCursor()` / `decodeCursor()` hoạt động đúng
- [ ] `buildPrismaWhereClause()` sinh WHERE clause đúng cho ASC và DESC
- [ ] Compound cursor (sortField + id) xử lý tie-breaking
- [ ] `buildResponse()` trả hasNext, nextCursor đúng
- [ ] Invalid cursor fallback về first page (không throw error)
- [ ] DTO validation: limit 1-100, sortOrder asc/desc
