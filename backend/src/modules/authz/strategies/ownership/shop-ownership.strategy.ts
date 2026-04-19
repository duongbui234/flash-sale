import { Injectable } from '@nestjs/common';
import { OwnershipStrategy } from './ownership.strategy';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class ShopOwnershipStrategy implements OwnershipStrategy {
    constructor(private prisma: PrismaService) {}

    async checkOwnership(userId: string, resourceId: string): Promise<boolean> {
        const shop = await this.prisma.shop.findUnique({
            where: { id: resourceId },
            select: { ownerId: true },
        });
        if (!shop) return false;
        return shop.ownerId === userId;
    }
}
