import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from 'src/core/database/prisma.service';
import { OrderStatus } from 'src/generated/prisma/client';
import { OrderService } from './order.service';
import { isWorkerOff } from 'src/common/workers-off';
import { GRACE_PERIOD_SECONDS, ORDER_PENDING_HOLD_MS, PENDING_TIMEOUT_MINUTES } from './constants/order-hold';

// ============================================================================
// OrderExpiryService — auto-cancel PENDING orders quá 15 phút.
//
// Pattern: Cron mỗi 1 phút → SELECT FOR UPDATE SKIP LOCKED batch 100 → loop
// transition('CANCELLED') trong cùng outer tx.
//
// Grace period 30s tránh race với payment webhook arrives ngay sát hạn:
// cron CHỈ cancel orders đã quá 15:30 giây từ lúc tạo.
//
// Multi-pod safe qua SKIP LOCKED — mỗi pod lock disjoint subset rows.
// Transition chạy inside outer tx → atomic batch.
// ============================================================================

const BATCH_LIMIT = 100;

@Injectable()
export class OrderExpiryService {
    private readonly logger = new Logger(OrderExpiryService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly orderService: OrderService,
    ) {}

    /**
     * Cron mỗi 1 phút (top of minute) — scan PENDING orders timeout + cancel.
     */
    @Cron(CronExpression.EVERY_MINUTE, { name: 'order-expiry' })
    async expirePendingOrders(): Promise<void> {
        if (isWorkerOff('order-expiry')) return;
        try {
            // Compute cutoff timestamp ở app side. Pass Date qua Prisma bind → cast TIMESTAMP đúng.
            // KHÔNG dùng `INTERVAL '$1 minutes'` trong raw SQL — Postgres không parse được parameter
            // bind trong INTERVAL literal (error 42P18: could not determine data type of parameter).
            const cutoffMs = Date.now() - ORDER_PENDING_HOLD_MS;
            const cutoff = new Date(cutoffMs);

            const result = await this.prisma.$transaction(
                async (tx) => {
                    // SKIP LOCKED — multi-pod natively shard rows.
                    // cutoff = NOW() - 15min30s tính ở app side để tránh INTERVAL parameter binding issue.
                    const expired = await tx.$queryRaw<Array<{ id: string }>>`
                        SELECT id FROM trading.orders
                        WHERE status = 'PENDING'
                          AND created_at < ${cutoff}
                        ORDER BY created_at
                        FOR UPDATE SKIP LOCKED
                        LIMIT ${BATCH_LIMIT}
                    `;

                    if (expired.length === 0) {
                        return { found: 0, success: 0 };
                    }

                    let success = 0;
                    for (const { id } of expired) {
                        // Transition trong outer tx — atomic với SELECT FOR UPDATE.
                        // Không try/catch cá nhân: nếu 1 fail → rollback toàn batch,
                        // tick sau retry. Đơn giản hơn savepoints (Prisma không expose).
                        await this.orderService.transition({
                            orderId: id,
                            toStatus: OrderStatus.CANCELLED,
                            changedBy: 'SYSTEM',
                            reason: 'auto-cancel-timeout',
                            metadata: {
                                timeoutMinutes: PENDING_TIMEOUT_MINUTES,
                                gracePeriodSeconds: GRACE_PERIOD_SECONDS,
                            },
                            tx,
                        });
                        success++;
                    }
                    return { found: expired.length, success };
                },
                {
                    // Bump tx timeout từ default 5s → 30s để cover batch 100 transitions.
                    // Mỗi transition ~5ms × 100 = ~500ms thực tế, nhưng dư thừa cho safety.
                    timeout: 30_000,
                    maxWait: 5_000,
                },
            );

            if (result.found > 0) {
                this.logger.log(
                    `Order expiry tick: ${result.success}/${result.found} cancelled (timeout=${PENDING_TIMEOUT_MINUTES}min + ${GRACE_PERIOD_SECONDS}s grace)`,
                );
            }
        } catch (err) {
            // Tx fail → log + tick sau retry. Không crash cron handler.
            this.logger.error('Order expiry batch failed — will retry next tick', (err as Error).stack);
        }
    }
}
