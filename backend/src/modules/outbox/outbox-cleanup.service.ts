import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from 'src/core/database/prisma.service';
import { isWorkerOff } from 'src/common/workers-off';

// ============================================================================
// OutboxCleanup — DELETE outbox events PUBLISHED > 7 days để bảng không phình.
//
// Multi-pod safe qua Postgres advisory lock: chỉ 1 pod chạy mỗi giờ.
// (Không dùng SKIP LOCKED vì DELETE bulk không cần row sharding.)
//
// 7 days retention cho phép replay sự cố trong tuần. Phase 14 sẽ thêm archive
// (move PUBLISHED rows sang bảng archive trước khi xoá) nếu compliance cần.
// ============================================================================

const RETENTION_DAYS = 7;

// Hash key cho advisory lock — bigint stable, không collision với cron khác.
// pg_try_advisory_xact_lock(bigint) — lock auto-release khi tx end.
const ADVISORY_LOCK_KEY = 'outbox-cleanup-cron';

@Injectable()
export class OutboxCleanupService {
    private readonly logger = new Logger(OutboxCleanupService.name);

    constructor(private readonly prisma: PrismaService) {}

    @Cron(CronExpression.EVERY_HOUR, { name: 'outbox-cleanup' })
    async cleanup(): Promise<void> {
        if (isWorkerOff('outbox-cleanup')) return;
        try {
            await this.prisma.$transaction(async (tx) => {
                // pg_try_advisory_xact_lock(hashtext('key'))
                // - Trả TRUE nếu acquire được lock → pod này chạy cleanup
                // - Trả FALSE nếu pod khác đang giữ → silent skip
                // - Lock tự release khi tx commit/rollback
                const [lockResult] = await tx.$queryRaw<[{ locked: boolean }]>`
                    SELECT pg_try_advisory_xact_lock(hashtext(${ADVISORY_LOCK_KEY})) AS locked
                `;
                if (!lockResult.locked) {
                    this.logger.debug('Outbox cleanup skipped: another pod is running');
                    return;
                }

                const result = await tx.$executeRaw`
                    DELETE FROM platform.outbox_events
                    WHERE status = 'PUBLISHED'
                      AND published_at < NOW() - (${RETENTION_DAYS} || ' days')::interval
                `;

                if (result > 0) {
                    this.logger.log(`Outbox cleanup: deleted ${result} rows older than ${RETENTION_DAYS} days`);
                }
            });
        } catch (err) {
            this.logger.error('Outbox cleanup failed', err);
        }
    }
}
