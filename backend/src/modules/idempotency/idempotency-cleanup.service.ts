import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from 'src/core/database/prisma.service';
import { isWorkerOff } from 'src/common/workers-off';

// ============================================================================
// IdempotencyCleanup — DELETE rows hết hạn (>24h) mỗi giờ.
// Multi-pod safe qua Postgres advisory lock — chỉ 1 pod chạy mỗi tick.
// ============================================================================

const ADVISORY_LOCK_KEY = 'idempotency-cleanup-cron';

@Injectable()
export class IdempotencyCleanupService {
    private readonly logger = new Logger(IdempotencyCleanupService.name);

    constructor(private readonly prisma: PrismaService) {}

    @Cron(CronExpression.EVERY_HOUR, { name: 'idempotency-cleanup' })
    async cleanup(): Promise<void> {
        if (isWorkerOff('idempotency-cleanup')) return;
        try {
            await this.prisma.$transaction(async (tx) => {
                const [lockResult] = await tx.$queryRaw<[{ locked: boolean }]>`
                    SELECT pg_try_advisory_xact_lock(hashtext(${ADVISORY_LOCK_KEY})) AS locked
                `;
                if (!lockResult.locked) {
                    this.logger.debug('Idempotency cleanup skipped: another pod is running');
                    return;
                }

                const result = await tx.$executeRaw`
                    DELETE FROM platform.idempotency_keys
                    WHERE expires_at < NOW()
                `;

                if (result > 0) {
                    this.logger.log(`Idempotency cleanup: deleted ${result} expired rows`);
                }
            });
        } catch (err) {
            this.logger.error('Idempotency cleanup failed', err);
        }
    }
}
