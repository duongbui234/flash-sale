import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { OrderService } from '@modules/order/order.service';
import { OrderStatus } from 'src/generated/prisma/client';
import { DrainTracker } from 'src/lifecycle/drain-tracker.service';
import { RESERVATION_EXPIRY_QUEUE } from '../jobs.constants';

// ============================================================================
// ReservationExpiryProcessor — handler cho delayed job 15min sau khi Order tạo.
//
// Idempotent: check Order.status trước transition, skip nếu đã rời PENDING.
// Race với cron Step 15: cả 2 cuối cùng gọi transition() — version check trong
// OrderService quyết định ai win, loser silent skip.
//
// BullMQ retry policy (attempts=3 + exponential backoff) configured ở queue level
// (jobs.module.ts defaultJobOptions). Job này throw nếu transition fail unexpected
// → BullMQ retry. Sau 3 lần fail → vào failed jobs (queue-level removeOnFail).
// ============================================================================

interface ReservationExpiryJob {
    orderId: string;
}

@Processor(RESERVATION_EXPIRY_QUEUE)
export class ReservationExpiryProcessor extends WorkerHost {
    private readonly logger = new Logger(ReservationExpiryProcessor.name);

    constructor(
        private readonly orderService: OrderService,
        private readonly drainTracker: DrainTracker,
    ) {
        super();
    }

    async process(job: Job<ReservationExpiryJob>): Promise<{ skipped: boolean; reason?: string }> {
        this.drainTracker.enter('bullmq-job');
        try {
            return await this.processInner(job);
        } finally {
            this.drainTracker.exit('bullmq-job');
        }
    }

    private async processInner(job: Job<ReservationExpiryJob>): Promise<{ skipped: boolean; reason?: string }> {
        const { orderId } = job.data;

        // 1. Read current order status — idempotent precheck.
        const order = await this.orderService.getOrder(orderId).catch(() => null);
        if (!order) {
            this.logger.warn(`Job ${job.id}: Order ${orderId} not found — skip`);
            return { skipped: true, reason: 'order_not_found' };
        }

        if (order.status !== OrderStatus.PENDING) {
            this.logger.debug(`Job ${job.id}: Order ${orderId} status=${order.status} (no longer PENDING) — skip`);
            return { skipped: true, reason: `status_${order.status.toLowerCase()}` };
        }

        // 2. Transition PENDING → CANCELLED.
        try {
            await this.orderService.transition({
                orderId,
                toStatus: OrderStatus.CANCELLED,
                changedBy: 'SYSTEM:BULLMQ',
                reason: 'auto-cancel-bullmq-expiry',
                metadata: {
                    jobId: job.id,
                    attemptsMade: job.attemptsMade,
                    queueName: RESERVATION_EXPIRY_QUEUE,
                },
            });
            this.logger.log(`Job ${job.id}: Order ${orderId} auto-cancelled by BullMQ delayed job`);
            return { skipped: false };
        } catch (err) {
            const e = err as Error;
            // Race condition với cron Step 15 hoặc buyer manual cancel — silent skip.
            if (
                e.message.includes('VERSION_MISMATCH') ||
                e.message.includes('INVALID_TRANSITION') ||
                e.message.includes('ORDER_VERSION_MISMATCH') ||
                e.message.includes('INVALID_ORDER_TRANSITION')
            ) {
                this.logger.debug(`Job ${job.id}: Order ${orderId} concurrent transition — skip (${e.message})`);
                return { skipped: true, reason: 'concurrent_transition' };
            }
            // Unrecoverable error — re-throw để BullMQ retry.
            this.logger.error(`Job ${job.id}: Order ${orderId} transition failed unexpected`, e.stack);
            throw err;
        }
    }
}
