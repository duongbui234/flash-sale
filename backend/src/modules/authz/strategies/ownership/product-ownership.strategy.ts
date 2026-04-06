import { Injectable } from '@nestjs/common';
import { OwnershipStrategy } from './ownership.strategy';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class ProductOwnershipStrategy implements OwnershipStrategy {
    constructor(private prisma: PrismaService) {}

    async checkOwnership(userId: string, resourceId: string): Promise<boolean> {
        const product = await this.prisma.product.findUnique({
            where: { id: resourceId },
            include: {
                shop: {
                    select: { ownerId: true },
                },
            },
        });

        if (!product || !product.shop) return false;
        return product.shop.ownerId === userId;
    }
}
