import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/common/prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

interface FindOneOptions {
    includeDeleted?: boolean;
}


@Injectable()
export class ProductRepository {
    constructor(private prisma: PrismaService) { }

    async create(data: CreateProductDto) {
        return this.prisma.product.create({
            data
        });
    }

    async findAll() {
        return this.prisma.product.findMany({ where: { deleted: 0 } });
    }

    async findOne(id: string, options?: FindOneOptions) {
        const where: any = { id };
        if (!options?.includeDeleted) {
            where.deleted = 0;
        }
        return this.prisma.product.findUnique({ where });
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