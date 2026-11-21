import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { SEARCH_ROUTING_KEYS, type CategoryMovedPayload } from '@modules/search/constants/search-events';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { MoveCategoryDto } from './dto/move-category.dto';

interface CategoryRow {
    id: string;
    name: string;
    slug: string;
    iconUrl: string | null;
    level: number;
    position: number;
    parentId: string | null;
    isActive: boolean;
}

export interface CategoryTreeNode extends CategoryRow {
    children: CategoryTreeNode[];
}

@Injectable()
export class CategoryService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly outbox: OutboxWriterService,
    ) {}

    async create(dto: CreateCategoryDto) {
        const existing = await this.prisma.category.findUnique({ where: { slug: dto.slug } });
        if (existing) throw new ConflictException('Slug đã tồn tại');

        let parentLevel = -1;
        if (dto.parentId) {
            const parent = await this.prisma.category.findUnique({ where: { id: dto.parentId } });
            if (!parent) throw new NotFoundException('Parent category không tồn tại');
            parentLevel = parent.level;
        }

        return this.prisma.$transaction(async (tx) => {
            const category = await tx.category.create({
                data: {
                    name: dto.name,
                    slug: dto.slug,
                    iconUrl: dto.iconUrl,
                    position: dto.position ?? 0,
                    isActive: dto.isActive ?? true,
                    parentId: dto.parentId,
                    level: parentLevel + 1,
                },
            });

            // Self-row (depth=0) để breadcrumb/descendants bao gồm cả chính node.
            await tx.categoryClosure.create({
                data: { ancestorId: category.id, descendantId: category.id, depth: 0 },
            });

            if (dto.parentId) {
                // Copy tất cả closure của parent, đẩy depth +1, descendant là node mới.
                await tx.$executeRaw`
                    INSERT INTO "catalog"."category_closures" ("ancestor_id", "descendant_id", "depth")
                    SELECT "ancestor_id", ${category.id}, "depth" + 1
                    FROM "catalog"."category_closures"
                    WHERE "descendant_id" = ${dto.parentId}
                `;
            }

            return category;
        });
    }

    async getTree(): Promise<CategoryTreeNode[]> {
        const rows = (await this.prisma.category.findMany({
            orderBy: [{ level: 'asc' }, { position: 'asc' }, { name: 'asc' }],
        })) as CategoryRow[];

        const byId = new Map<string, CategoryTreeNode>();
        const roots: CategoryTreeNode[] = [];

        for (const row of rows) {
            byId.set(row.id, { ...row, children: [] });
        }
        for (const row of rows) {
            const node = byId.get(row.id)!;
            if (row.parentId) {
                const parent = byId.get(row.parentId);
                if (parent) parent.children.push(node);
                else roots.push(node); // fallback: parent thiếu → treat as root
            } else {
                roots.push(node);
            }
        }
        return roots;
    }

    async getDescendants(id: string, includeSelf = false) {
        const closures = await this.prisma.categoryClosure.findMany({
            where: { ancestorId: id, depth: includeSelf ? { gte: 0 } : { gt: 0 } },
            include: { descendant: true },
            orderBy: [{ depth: 'asc' }],
        });
        return closures.map((c) => ({ ...c.descendant, depth: c.depth }));
    }

    async getBreadcrumb(id: string) {
        const closures = await this.prisma.categoryClosure.findMany({
            where: { descendantId: id },
            include: { ancestor: true },
            orderBy: [{ depth: 'desc' }], // root trước, leaf sau
        });
        if (closures.length === 0) throw new NotFoundException('Category không tồn tại');
        return closures.map((c) => c.ancestor);
    }

    async update(id: string, dto: UpdateCategoryDto) {
        const existing = await this.prisma.category.findUnique({ where: { id } });
        if (!existing) throw new NotFoundException('Category không tồn tại');

        if (dto.slug && dto.slug !== existing.slug) {
            const dup = await this.prisma.category.findUnique({ where: { slug: dto.slug } });
            if (dup) throw new ConflictException('Slug đã tồn tại');
        }

        return this.prisma.category.update({ where: { id }, data: dto });
    }

    async move(id: string, dto: MoveCategoryDto) {
        const node = await this.prisma.category.findUnique({ where: { id } });
        if (!node) throw new NotFoundException('Category không tồn tại');

        if (dto.newParentId === id) {
            throw new BadRequestException('Không thể chuyển category thành parent của chính nó');
        }

        if (dto.newParentId) {
            // Chặn cycle: new parent không được nằm trong subtree của node hiện tại.
            const isDescendant = await this.prisma.categoryClosure.findFirst({
                where: { ancestorId: id, descendantId: dto.newParentId, depth: { gt: 0 } },
            });
            if (isDescendant) {
                throw new BadRequestException('New parent nằm trong subtree của category này');
            }
            const newParent = await this.prisma.category.findUnique({ where: { id: dto.newParentId } });
            if (!newParent) throw new NotFoundException('Parent mới không tồn tại');
        }

        // Classic closure-table move (Bill Karwin):
        //   1) DELETE rows nối ancestors-ngoài-subtree với descendants-trong-subtree
        //   2) INSERT cross product: (ancestors của new parent) × (descendants của node) + khoảng depth
        return this.prisma.$transaction(async (tx) => {
            await tx.$executeRaw`
                DELETE FROM "catalog"."category_closures"
                WHERE "descendant_id" IN (
                    SELECT "descendant_id" FROM "catalog"."category_closures" WHERE "ancestor_id" = ${id}
                )
                AND "ancestor_id" NOT IN (
                    SELECT "descendant_id" FROM "catalog"."category_closures" WHERE "ancestor_id" = ${id}
                )
            `;

            if (dto.newParentId) {
                await tx.$executeRaw`
                    INSERT INTO "catalog"."category_closures" ("ancestor_id", "descendant_id", "depth")
                    SELECT super.ancestor_id, sub.descendant_id, super.depth + sub.depth + 1
                    FROM "catalog"."category_closures" super
                    CROSS JOIN "catalog"."category_closures" sub
                    WHERE super.descendant_id = ${dto.newParentId}
                      AND sub.ancestor_id = ${id}
                `;
            }

            // Recompute level cho cả subtree dựa trên closure mới (level = max depth tới root).
            await tx.$executeRaw`
                UPDATE "catalog"."categories" c
                SET "level" = sub.max_depth, "updated_at" = NOW()
                FROM (
                    SELECT descendant_id, MAX(depth) AS max_depth
                    FROM "catalog"."category_closures"
                    GROUP BY descendant_id
                ) sub
                WHERE c.id = sub.descendant_id
                  AND c.id IN (
                    SELECT descendant_id FROM "catalog"."category_closures" WHERE ancestor_id = ${id}
                  )
            `;

            // Cập nhật parentId cho node đang move.
            await tx.category.update({
                where: { id },
                data: { parentId: dto.newParentId ?? null },
            });

            // product_view.category_path là bản denormalize của closure (ancestors,
            // root → chính nó). Listing và search lọc theo cột này, nên phải sửa cho
            // mọi sản phẩm trong cây con ngay trong tx: cùng commit với closure mới.
            // Một UPDATE theo tập, cùng biểu thức với buildProductViewSelectSQL.
            await tx.$executeRaw`
                UPDATE "catalog"."product_view" pv
                SET "category_path" = COALESCE((
                        SELECT array_agg(cc.ancestor_id ORDER BY cc.depth DESC)
                        FROM "catalog"."category_closures" cc
                        WHERE cc.descendant_id = pv.category_id
                    ), ARRAY[]::uuid[]),
                    "updated_at" = NOW()
                WHERE pv.category_id IN (
                    SELECT descendant_id FROM "catalog"."category_closures" WHERE ancestor_id = ${id}
                )
            `;

            // Document ES lấy categoryPath từ product_view → báo search reindex cây con.
            // Một event cho cả cây thay vì một event mỗi sản phẩm (cây lớn có hàng chục nghìn).
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.SEARCH_SYNC,
                aggregateId: id,
                eventType: SEARCH_ROUTING_KEYS.CATEGORY_MOVED,
                payload: { categoryId: id, cursor: null } satisfies CategoryMovedPayload,
            });

            return tx.category.findUnique({ where: { id } });
        });
    }

    async delete(id: string) {
        const node = await this.prisma.category.findUnique({ where: { id } });
        if (!node) throw new NotFoundException('Category không tồn tại');

        const productCount = await this.prisma.product.count({
            where: { categoryId: id, deleted: 0 },
        });
        if (productCount > 0) {
            throw new ConflictException(`Category còn ${productCount} sản phẩm, không thể xoá`);
        }

        // Kiểm tra có descendant nào không (ngoài self).
        const descendantCount = await this.prisma.categoryClosure.count({
            where: { ancestorId: id, depth: { gt: 0 } },
        });
        if (descendantCount > 0) {
            throw new ConflictException('Category còn category con, xoá chúng trước');
        }

        await this.prisma.category.delete({ where: { id } });
        return { id };
    }
}
