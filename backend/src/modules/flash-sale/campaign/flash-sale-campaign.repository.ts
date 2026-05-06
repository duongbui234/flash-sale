import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import {
    FlashSaleCampaignStatus,
    type FlashSaleCampaign,
    type FlashSaleItem,
    type Prisma,
} from 'src/generated/prisma/client';

// ============================================================================
// FlashSaleCampaignRepository — thin Prisma wrapper.
// Service layer KHÔNG đụng prisma trực tiếp cho Campaign (test seam).
// ============================================================================

export type CampaignWithItems = FlashSaleCampaign & { items: FlashSaleItem[] };

@Injectable()
export class FlashSaleCampaignRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Tìm campaign theo UUID, kèm `items` array.
     *
     * @param id - UUID v7 string
     * @returns Campaign + items, hoặc `null` nếu không tồn tại
     */
    findById(id: string): Promise<CampaignWithItems | null> {
        return this.prisma.flashSaleCampaign.findUnique({
            where: { id },
            include: { items: true },
        });
    }

    /**
     * Tìm campaign theo slug kebab-case (URL-friendly), kèm `items`.
     *
     * Dùng cho route public `/flash-sale/[slug]` — slug đẹp hơn UUID trên URL.
     *
     * @param slug - Slug unique (vd "flash-sale-12-12")
     * @returns Campaign + items, hoặc `null`
     */
    findBySlug(slug: string): Promise<CampaignWithItems | null> {
        return this.prisma.flashSaleCampaign.findUnique({
            where: { slug },
            include: { items: true },
        });
    }

    /**
     * `findById` nhưng đọc qua transaction client của caller.
     *
     * Dùng khi service cần read sau read/write trong cùng tx — tránh "phantom read" giữa
     * 2 connection khác nhau.
     *
     * @param tx - Prisma transaction client (từ `prisma.$transaction(async (tx) => ...)`)
     * @param id - UUID campaign
     */
    findByIdInTx(tx: Prisma.TransactionClient, id: string): Promise<CampaignWithItems | null> {
        return tx.flashSaleCampaign.findUnique({
            where: { id },
            include: { items: true },
        });
    }

    /**
     * List campaigns với filter status, sort `startTime` ASC.
     *
     * @param params.statuses - Optional — nếu undefined hoặc rỗng, không filter status
     * @param params.limit - Max records (default 50)
     * @returns Mảng campaigns + items
     */
    list(params: { statuses?: FlashSaleCampaignStatus[]; limit?: number }): Promise<CampaignWithItems[]> {
        const { statuses, limit = 50 } = params;
        return this.prisma.flashSaleCampaign.findMany({
            where: statuses && statuses.length > 0 ? { status: { in: statuses } } : undefined,
            include: { items: true },
            orderBy: { startTime: 'asc' },
            take: limit,
        });
    }
}
