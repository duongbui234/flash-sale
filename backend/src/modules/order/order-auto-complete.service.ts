import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrderService } from './order.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderStatus } from 'src/generated/prisma/client';

const LOCK_KEY = 'cron:order-auto-complete';
const LOCK_TTL_SECONDS = 300; // 5 phút — auto-expire nếu instance crash
const BATCH_LIMIT = 100;

@Injectable()
export class OrderAutoCompleteService {
    private readonly logger = new Logger(OrderAutoCompleteService.name);

    constructor(
        private readonly orderService: OrderService,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    /**
     * Cron @EVERY_HOUR — auto-complete đơn DELIVERED đã quá 7 ngày.
     * Distributed lock qua Redis SETNX để tránh chạy đồng thời trên multi-instance.
     */
    @Cron(CronExpression.EVERY_HOUR)
    async processBatch(): Promise<void> {
        const acquired = await this.redis.getClient().set(LOCK_KEY, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
        if (!acquired) {
            this.logger.debug('Lock occupied, skip tick');
            return;
        }

        try {
            const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
            const candidates = await this.prisma.order.findMany({
                where: {
                    status: OrderStatus.DELIVERED,
                    deliveredAt: { lt: sevenDaysAgo, not: null },
                },
                select: { id: true, shopId: true },
                take: BATCH_LIMIT,
                orderBy: { deliveredAt: 'asc' },
            });

            if (candidates.length === 0) {
                this.logger.debug('No DELIVERED orders to auto-complete');
                return;
            }

            this.logger.log(`Auto-completing ${candidates.length} orders`);
            for (const order of candidates) {
                try {
                    await this.orderService.transition({
                        orderId: order.id,
                        toStatus: OrderStatus.COMPLETED,
                        changedBy: 'SYSTEM',
                        reason: 'auto-complete-7d',
                    });
                } catch (err) {
                    // Per-order failure không stop batch — log rồi tiếp (next tick retry).
                    this.logger.warn(`Auto-complete failed for order ${order.id}: ${String(err)}`);
                }
            }
        } finally {
            await this.redis.getClient().del(LOCK_KEY);
        }
    }
}
