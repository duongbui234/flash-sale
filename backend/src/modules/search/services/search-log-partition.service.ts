import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '@core/database/prisma.service';
import { isWorkerOff } from 'src/common/workers-off';

/**
 * Phase 11 Slice 7 — monthly partition rotation for search.search_log.
 *
 * Cron 01:00 ICT mỗi ngày 1 hàng tháng:
 *   1. Tạo partition cho tháng kế tiếp (idempotent CREATE TABLE IF NOT EXISTS).
 *      Chạy trước khi tháng đó tới để insert đầu tháng không fail.
 *   2. Drop partition > 90 ngày tuổi — retention window.
 *
 * Partition naming: `search_log_<YYYY>_<MM>` (zero-padded month).
 *
 * Initial partitions (2026-05 + 2026-06) do migration phase_11_search_log tạo,
 * service này chỉ phụ trách rotation từ tháng 7 trở đi.
 */
@Injectable()
export class SearchLogPartitionService {
    private readonly logger = new Logger(SearchLogPartitionService.name);

    constructor(private readonly prisma: PrismaService) {}

    // 01:00 ICT ngày 1 mỗi tháng — low traffic window.
    @Cron('0 1 1 * *', { timeZone: 'Asia/Ho_Chi_Minh' })
    async rotatePartitions(): Promise<void> {
        if (isWorkerOff('search-log-partition')) return;
        await this.ensureNextMonthPartition();
        await this.dropPartitionsOlderThan(90);
    }

    /** Public hook cho admin endpoint / smoke test. */
    async ensureNextMonthPartition(): Promise<string> {
        const now = new Date();
        const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
        const end = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 1));

        const year = target.getUTCFullYear();
        const month = String(target.getUTCMonth() + 1).padStart(2, '0');
        const partitionName = `search_log_${year}_${month}`;

        const fromStr = target.toISOString().slice(0, 10);
        const toStr = end.toISOString().slice(0, 10);

        // @safe-sql: DDL CREATE TABLE PARTITION — identifiers (partitionName/fromStr/toStr) derived from server-side date math, not user input
        await this.prisma.$executeRawUnsafe(
            `CREATE TABLE IF NOT EXISTS "search"."${partitionName}" ` +
                `PARTITION OF "search"."search_log" ` +
                `FOR VALUES FROM ('${fromStr}') TO ('${toStr}');`,
        );
        this.logger.log(`Ensured partition ${partitionName} [${fromStr}, ${toStr})`);
        return partitionName;
    }

    async dropPartitionsOlderThan(days: number): Promise<string[]> {
        const cutoff = new Date();
        cutoff.setUTCDate(cutoff.getUTCDate() - days);

        const partitions = await this.prisma.$queryRaw<Array<{ partition_name: string }>>`
            SELECT child.relname AS partition_name
            FROM pg_inherits
            JOIN pg_class parent ON pg_inherits.inhparent = parent.oid
            JOIN pg_class child  ON pg_inherits.inhrelid  = child.oid
            JOIN pg_namespace ns ON child.relnamespace    = ns.oid
            WHERE parent.relname = 'search_log'
              AND ns.nspname     = 'search'
        `;

        const dropped: string[] = [];
        for (const p of partitions) {
            const match = p.partition_name.match(/^search_log_(\d{4})_(\d{2})$/);
            if (!match) continue;
            const [, year, month] = match;
            // Partition bao tháng [YYYY-MM-01, YYYY-(MM+1)-01). Drop nếu HẾT
            // partition (end exclusive) đã < cutoff — tức cả partition đã ngoài
            // retention window.
            const endOfPartition = new Date(Date.UTC(Number(year), Number(month), 1));
            if (endOfPartition < cutoff) {
                // @safe-sql: DDL DROP TABLE — partition_name từ pg_partitions query result (server-side metadata, không phải user input)
                await this.prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "search"."${p.partition_name}"`);
                this.logger.log(`Dropped old partition ${p.partition_name}`);
                dropped.push(p.partition_name);
            }
        }
        return dropped;
    }
}
