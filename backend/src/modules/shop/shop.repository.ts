import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { Prisma } from 'src/generated/prisma/client';

@Injectable()
export class ShopRepository {
    constructor(private readonly prisma: PrismaService) {}

    // Trả về shop của owner kể cả inactive/banned — seller cần thấy shop của mình mọi trạng thái.
    findByOwnerId(ownerId: string) {
        return this.prisma.shop.findUnique({
            where: { ownerId },
        });
    }

    // Dùng bởi product module: chỉ cho tạo product nếu shop đang Active.
    findActiveByOwnerId(ownerId: string) {
        return this.prisma.shop.findFirst({
            where: { ownerId, status: 1 },
        });
    }

    findById(id: string) {
        return this.prisma.shop.findUnique({
            where: { id },
        });
    }

    // Public view: chỉ trả shop Active (status = 1). Inactive/Banned -> null.
    findPublicById(id: string) {
        return this.prisma.shop.findFirst({
            where: { id, status: 1 },
        });
    }

    updateShopInfo(id: string, data: Prisma.ShopUpdateInput) {
        return this.prisma.shop.update({
            where: { id },
            data,
        });
    }

    updateStatus(id: string, status: number) {
        return this.prisma.shop.update({
            where: { id },
            data: { status },
        });
    }

    async listForAdmin(params: { status?: number; ownerId?: string; page: number; limit: number }) {
        const where: Prisma.ShopWhereInput = {
            ...(params.status !== undefined ? { status: params.status } : {}),
            ...(params.ownerId ? { ownerId: params.ownerId } : {}),
        };
        const skip = (params.page - 1) * params.limit;
        const [data, total] = await Promise.all([
            this.prisma.shop.findMany({
                where,
                skip,
                take: params.limit,
                orderBy: { createdAt: 'desc' },
            }),
            this.prisma.shop.count({ where }),
        ]);
        return { data, total };
    }
}
