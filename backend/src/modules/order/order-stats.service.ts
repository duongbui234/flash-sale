import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderStatus } from 'src/generated/prisma/client';

// Counts hiển thị trên stats banner của seller dashboard.
export interface SellerStats {
    paid: number;
    processing: number;
    shipped7d: number;
}

// ============================================================================
// OrderStatsService — đếm đơn theo trạng thái cho seller dashboard.
//
// Cache stats trong Redis 60s/owner để tránh COUNT lặp khi reload page liên tục.
// Cache invalidation gọi từ OrderService.transition() sau khi commit tx — nếu
// invalidate fail thì cache tự expire sau TTL, không impact correctness.
// ============================================================================

@Injectable()
export class OrderStatsService {
    private readonly CACHE_TTL_SECONDS = 60;

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    private cacheKey(ownerId: string): string {
        return `stats:seller:${ownerId}`;
    }

    /**
     * Trả về 3 counts cho seller dashboard banner. Cache 60s.
     *
     * Trả zeros nếu user không có shop (ví dụ buyer thuần) — empty state hợp lệ,
     * không throw để FE render banner số 0 thay vì error.
     */
    async getSellerStats(ownerId: string): Promise<SellerStats> {
        const client = this.redis.getClient();
        const cached = await client.get(this.cacheKey(ownerId));
        if (cached) return JSON.parse(cached) as SellerStats;

        const shop = await this.prisma.shop.findUnique({
            where: { ownerId },
            select: { id: true },
        });
        if (!shop) return { paid: 0, processing: 0, shipped7d: 0 };

        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

        // Promise.all để 3 COUNT queries chạy song song giảm latency.
        const [paid, processing, shipped7d] = await Promise.all([
            this.prisma.order.count({ where: { shopId: shop.id, status: OrderStatus.PAID } }),
            this.prisma.order.count({ where: { shopId: shop.id, status: OrderStatus.PROCESSING } }),
            this.prisma.order.count({
                where: {
                    shopId: shop.id,
                    status: OrderStatus.SHIPPED,
                    updatedAt: { gt: sevenDaysAgo },
                },
            }),
        ]);

        const stats: SellerStats = { paid, processing, shipped7d };
        await client.setex(this.cacheKey(ownerId), this.CACHE_TTL_SECONDS, JSON.stringify(stats));
        return stats;
    }

    /**
     * Xoá cache stats — gọi từ OrderService.transition() sau commit tx.
     * Best-effort: caller bọc try/catch để cache miss không phá flow chính.
     */
    async invalidateSellerStats(ownerId: string): Promise<void> {
        await this.redis.getClient().del(this.cacheKey(ownerId));
    }
}
