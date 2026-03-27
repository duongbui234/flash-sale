

import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/common/prisma/prisma.service';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

interface FindOneOptions {
    includeDeleted?: boolean;
}

@Injectable()
export class ProductRepository {
    constructor(private prisma: PrismaService) {}

    async create(data: CreateProductDto, shopId: string) {
        return this.prisma.product.create({
            data: {
                shopId: shopId,
                name: data.name,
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
        const skip = (page - 1) * limit;
        const [data, total] = await Promise.all([
            this.prisma.product.findMany({
                where: { deleted: 0 },
                include: {
                    skus: {
                        where: { status: 1 },
                    },
                },
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
            }),
            this.prisma.product.count({ where: { deleted: 0 } }),
        ]);
        return { data, total };
    }

    async findOne(id: string, options?: FindOneOptions) {
        const where: any = { id };
        if (!options?.includeDeleted) {
            where.deleted = 0;
        }
        return this.prisma.product.findUnique({
            where,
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

    async restore(id: string) {
        return this.prisma.product.update({ where: { id }, data: { deleted: 0 } });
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
