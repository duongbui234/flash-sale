import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { OrderService } from './order.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from 'src/core/cache/redis.service';
import { OrderStatus } from 'src/generated/prisma/client';
import { isWorkerOff } from 'src/common/workers-off';

const LOCK_KEY = 'cron:order-auto-complete';
const LOCK_TTL_SECONDS = 300; // 5 phút — auto-expire nếu instance crash
const BATCH_LIMIT = 100;

@Injectable()
export class OrderAutoCompleteService {
    private readonly logger = new Logger(OrderAutoCompleteService.name);
    // Giá trị khoá: token riêng của instance → chỉ nhả khoá của chính mình (như cron:payment-expire).
    private readonly instanceId: string;

    constructor(
        private readonly orderService: OrderService,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {
        this.instanceId = randomUUID();
    }

    /**
     * Cron @EVERY_HOUR — auto-complete đơn DELIVERED đã quá 7 ngày.
     * Distributed lock qua Redis SETNX để tránh chạy đồng thời trên multi-instance.
     * Nhả khoá bằng Lua so-giá-trị-rồi-xoá: khoá hết hạn giữa nhịp và instance khác đã lấy
     * thì nhịp này không xoá khoá của bên kia.
     */
    @Cron(CronExpression.EVERY_HOUR)
    async processBatch(): Promise<void> {
        if (isWorkerOff('order-auto-complete')) return;
        const acquired = await this.redis.getClient().set(LOCK_KEY, this.instanceId, 'EX', LOCK_TTL_SECONDS, 'NX');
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
            await this.releaseLock();
        }
    }

    // Lua script — atomic check-and-delete
    private async releaseLock(): Promise<void> {
        const luaScript = `
            if redis.call("GET", KEYS[1]) == ARGV[1] then
                return redis.call("DEL", KEYS[1])
            else
                return 0
            end
        `;
        try {
            await this.redis.getClient().eval(luaScript, 1, LOCK_KEY, this.instanceId);
        } catch (error) {
            this.logger.warn(`Failed to release lock: ${(error as Error).message}`);
        }
    }
}
