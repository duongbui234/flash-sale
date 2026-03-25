

import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/common/prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

interface FindOneOptions {
    includeDeleted?: boolean;
}

@Injectable()
export class ProductRepository {
    constructor(private prisma: PrismaService) {}

    async create(data: CreateProductDto) {
        return this.prisma.product.create({
            data: {
                shopId: data.shopId,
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
        return this.prisma.product.update({ where: { id }, data: { deleted: 1 } });
    }

    async restore(id: string) {
        return this.prisma.product.update({ where: { id }, data: { deleted: 0 } });
    }
}
