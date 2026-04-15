import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';

@Injectable()
export class ShopRepository {
    constructor(private readonly prisma: PrismaService) {}

    findByOwnerId(ownerId: string) {
        return this.prisma.shop.findFirst({
            where: { ownerId, status: 1 },
        });
    }

    findById(id: string) {
        return this.prisma.shop.findUnique({
            where: { id },
        });
    }
}
