import { Injectable } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { CursorPayload } from 'src/shared/utils/cursor';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

interface FindOneOptions {
    includeDeleted?: boolean;
}

@Injectable()
export class ProductRepository {
    constructor(private prisma: PrismaService) {}

    async create(data: CreateProductDto, shopId: string, slug: string) {
        // Phase 5.9: slug bắt buộc (NOT NULL trong DB). Caller phải gen qua generateProductSlug + uuidv7.
        return this.prisma.product.create({
            data: {
                shopId: shopId,
                categoryId: data.categoryId,
                name: data.name,
                slug,
                description: data.description,
                attributes: {
                    create: data.attributes.map((attr, idx) => ({
                        name: attr.name,
                        position: attr.position ?? idx,
                        values: {
                            create: attr.values.map((value, valIdx) => ({
                                value,
                                position: valIdx,
                            })),
                        },
                    })),
                },
                skus: {
                    create: data.skus.map((sku) => ({
                        sku: sku.sku,
                        price: sku.price,
                        originalPrice: sku.originalPrice,
                        attributes: sku.attributes,
                        inventory: {
                            create: {
                                totalStock: sku.stock,
                            },
                        },
                    })),
                },
            },
            include: {
                attributes: {
                    include: {
                        values: true,
                    },
                },
                skus: {
                    include: {
                        inventory: true,
                    },
                },
            },
        });
    }

    async findAll(page: number = 1, limit: number = 20) {
        // Cascade Phase 4.2: chỉ hiện product của shop Active — shop Inactive/Banned biến mất khỏi public listing.
        const where = { deleted: 0, shop: { status: 1 } };
        const skip = (page - 1) * limit;
        const [data, total] = await Promise.all([
            this.prisma.product.findMany({
                where,
                include: {
                    skus: {
                        where: { status: 1 },
                    },
                },
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
            }),
            this.prisma.product.count({ where }),
        ]);
        return { data, total };
    }

    async findAllCursor(cursor: CursorPayload | null, limit: number, filters?: { categoryIds?: string[] }) {
        // Keyset pagination: (createdAt DESC, id DESC). Composite key để stable khi trùng createdAt.
        const baseWhere: Prisma.ProductWhereInput = { deleted: 0, shop: { status: 1 } };
        if (filters?.categoryIds?.length) {
            baseWhere.categoryId = { in: filters.categoryIds };
        }

        const where: Prisma.ProductWhereInput = cursor
            ? {
                  AND: [
                      baseWhere,
                      {
                          OR: [
                              { createdAt: { lt: cursor.createdAt } },
                              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                          ],
                      },
                  ],
              }
            : baseWhere;

        return this.prisma.product.findMany({
            where,
            include: { skus: { where: { status: 1 } } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
        });
    }

    async searchSkus(q: string | undefined, limit: number) {
        const where: Prisma.ProductSkuWhereInput = {
            status: 1,
            product: { deleted: 0, shop: { status: 1 } },
            ...(q
                ? {
                      OR: [
                          { sku: { contains: q, mode: 'insensitive' } },
                          { product: { name: { contains: q, mode: 'insensitive' } } },
                      ],
                  }
                : {}),
        };

        return this.prisma.productSku.findMany({
            where,
            select: {
                id: true,
                sku: true,
                price: true,
                originalPrice: true,
                attributes: true,
                product: { select: { id: true, name: true } },
            },
            orderBy: [{ product: { name: 'asc' } }, { sku: 'asc' }],
            take: limit,
        });
    }

    async findOne(id: string, options?: FindOneOptions) {
        // findFirst thay vì findUnique để cho phép filter thêm cột deleted (không phải unique field)
        return this.prisma.product.findFirst({
            where: {
                id,
                ...(options?.includeDeleted ? {} : { deleted: 0 }),
            },
            include: {
                attributes: {
                    orderBy: { position: 'asc' },
                    include: {
                        values: { orderBy: { position: 'asc' } },
                    },
                },
                skus: {
                    include: {
                        inventory: true,
                    },
                },
            },
        });
    }

    // Public view: như findOne nhưng ẩn product khi shop không Active.
    async findOnePublic(id: string) {
        return this.prisma.product.findFirst({
            where: {
                id,
                deleted: 0,
                shop: { status: 1 },
            },
            include: {
                attributes: {
                    orderBy: { position: 'asc' },
                    include: { values: { orderBy: { position: 'asc' } } },
                },
                skus: { include: { inventory: true } },
            },
        });
    }

    // Phase 5.6 Slice 4: chỉ load attributes + skus cho detail endpoint;
    // root fields (name/price/stock/rating) đến từ ProductView snapshot.
    async findAttributesAndSkus(id: string) {
        return this.prisma.product.findFirst({
            where: { id, deleted: 0 },
            select: {
                id: true,
                attributes: {
                    orderBy: { position: 'asc' },
                    include: { values: { orderBy: { position: 'asc' } } },
                },
                skus: { include: { inventory: true } },
            },
        });
    }

    async update(id: string, data: UpdateProductDto) {
        return this.prisma.product.update({ where: { id }, data });
    }

    async softDelete(id: string) {
        return this.prisma.$transaction([
            // 1. Soft-delete tất cả SKUs của product
            this.prisma.productSku.updateMany({
                where: { productId: id },
                data: { status: 0 },
            }),
            // 2. Soft-delete product
            this.prisma.product.update({
                where: { id },
                data: { deleted: 1, deletedAt: new Date() },
            }),
        ]);
    }

    // ── *InTx variants — chạy trong tx của caller để compose với outbox write ──
    // ProductService.create/update/softDelete wrap prisma.$transaction + emit
    // outbox event → cần repository method accept tx thay vì tự open transaction.

    async createInTx(
        tx: Prisma.TransactionClient,
        data: CreateProductDto,
        shopId: string,
        productId: string,
        slug: string,
    ) {
        // Phase 5.9: caller provide id + slug client-side để khớp deterministic.
        // id từ uuidv7() (timestamp-ordered, không lệch monotonic so với dbgenerated).
        // slug derived từ id tail → guarantee unique không cần thêm tiebreaker.
        return tx.product.create({
            data: {
                id: productId,
                shopId: shopId,
                categoryId: data.categoryId,
                name: data.name,
                slug,
                description: data.description,
                attributes: {
                    create: data.attributes.map((attr, idx) => ({
                        name: attr.name,
                        position: attr.position ?? idx,
                        values: {
                            create: attr.values.map((value, valIdx) => ({
                                value,
                                position: valIdx,
                            })),
                        },
                    })),
                },
                skus: {
                    create: data.skus.map((sku) => ({
                        sku: sku.sku,
                        price: sku.price,
                        originalPrice: sku.originalPrice,
                        attributes: sku.attributes,
                        inventory: {
                            create: {
                                totalStock: sku.stock,
                            },
                        },
                    })),
                },
            },
            include: {
                attributes: {
                    include: {
                        values: true,
                    },
                },
                skus: {
                    include: {
                        inventory: true,
                    },
                },
            },
        });
    }

    async updateInTx(tx: Prisma.TransactionClient, id: string, data: UpdateProductDto) {
        return tx.product.update({ where: { id }, data });
    }

    async softDeleteInTx(tx: Prisma.TransactionClient, id: string) {
        // 1. Soft-delete tất cả SKUs của product
        await tx.productSku.updateMany({
            where: { productId: id },
            data: { status: 0 },
        });
        // 2. Soft-delete product
        return tx.product.update({
            where: { id },
            data: { deleted: 1, deletedAt: new Date() },
        });
    }

    async restore(id: string) {
        return this.prisma.$transaction([
            // 1. Restore tất cả SKUs (softDelete đã set status: 0 cho chúng)
            this.prisma.productSku.updateMany({
                where: { productId: id },
                data: { status: 1 },
            }),
            // 2. Restore product
            this.prisma.product.update({
                where: { id },
                data: { deleted: 0, deletedAt: null },
            }),
        ]);
    }

    async findSkuByIdAndProduct(skuId: string, productId: string) {
        return this.prisma.productSku.findFirst({
            where: { id: skuId, productId },
        });
    }

    async updateSku(skuId: string, data: { price?: number; originalPrice?: number; status?: number }) {
        return this.prisma.productSku.update({
            where: { id: skuId },
            data,
            include: { inventory: true },
        });
    }

    async addAttribute(productId: string, data: CreateAttributeDto) {
        return this.prisma.productAttribute.create({
            data: {
                productId,
                name: data.name,
                position: data.position ?? 0,
                values: {
                    create: data.values.map((val, idx) => ({
                        value: val,
                        position: idx,
                    })),
                },
            },
            include: { values: true },
        });
    }

    async addSku(productId: string, data: CreateSkuDto) {
        return this.prisma.productSku.create({
            data: {
                productId,
                sku: data.sku,
                price: data.price,
                originalPrice: data.originalPrice,
                attributes: data.attributes,
                inventory: {
                    create: { totalStock: data.stock },
                },
            },
            include: { inventory: true },
        });
    }
}
