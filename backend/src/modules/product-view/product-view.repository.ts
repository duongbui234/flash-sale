import { Injectable } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { encodeCursor, decodeCursor } from 'src/shared/utils/cursor';

export interface ProductViewListOpts {
    cursor?: string;
    limit?: number;
    categoryId?: string;
    shopId?: string;
    isFlashSale?: boolean;
    minPrice?: number;
    maxPrice?: number;
    sort?: 'recent' | 'popular' | 'price_asc' | 'price_desc';
    includeHidden?: boolean;
}

@Injectable()
export class ProductViewRepository {
    constructor(private readonly prisma: PrismaService) {}

    async findAllCursor(opts: ProductViewListOpts) {
        const limit = opts.limit ?? 20;
        const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;

        const where: Prisma.ProductViewWhereInput = {
            deleted: 0,
            ...(opts.includeHidden ? {} : { status: 1 }),
            // Chọn 1 danh mục = lấy cả danh mục con. category_path chứa mọi ancestor kể cả
            // chính nó (closure self-row, GIN idx_pv_category_path). Giữ thêm nhánh
            // categoryId cho row chưa rebuild từ trước khi có category_path.
            ...(opts.categoryId
                ? { OR: [{ categoryId: opts.categoryId }, { categoryPath: { has: opts.categoryId } }] }
                : {}),
            ...(opts.shopId ? { shopId: opts.shopId } : {}),
            ...(opts.isFlashSale !== undefined ? { isFlashSale: opts.isFlashSale } : {}),
            ...(opts.minPrice !== undefined || opts.maxPrice !== undefined
                ? {
                      minPrice: {
                          ...(opts.minPrice !== undefined ? { gte: new Prisma.Decimal(opts.minPrice) } : {}),
                          ...(opts.maxPrice !== undefined ? { lte: new Prisma.Decimal(opts.maxPrice) } : {}),
                      },
                  }
                : {}),
        };

        const orderBy: Prisma.ProductViewOrderByWithRelationInput[] = (() => {
            switch (opts.sort) {
                case 'popular':
                    return [{ avgRating: 'desc' }, { reviewCount: 'desc' }, { id: 'desc' }];
                case 'price_asc':
                    return [{ minPrice: 'asc' }, { id: 'desc' }];
                case 'price_desc':
                    return [{ minPrice: 'desc' }, { id: 'desc' }];
                default:
                    return [{ createdAt: 'desc' }, { id: 'desc' }];
            }
        })();

        const rows = await this.prisma.productView.findMany({
            where,
            orderBy,
            take: limit + 1,
            ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
        });
        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const last = items[items.length - 1];
        const nextCursor = hasMore && last ? encodeCursor({ id: last.id, createdAt: last.createdAt }) : null;
        return { items, nextCursor };
    }

    findById(id: string) {
        return this.prisma.productView.findUnique({ where: { id } });
    }

    // Phase 11.5: ProductView.slug giờ là @unique → findUnique safe (Prisma client
    // đã có `slug` trong WhereUniqueInput). Trả null nếu chưa từng rebuild.
    findBySlug(slug: string) {
        return this.prisma.productView.findUnique({ where: { slug } });
    }

    findManyByIds(ids: string[]) {
        if (ids.length === 0) return Promise.resolve([]);
        return this.prisma.productView.findMany({ where: { id: { in: ids } } });
    }
}
