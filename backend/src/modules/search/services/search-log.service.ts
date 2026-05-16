import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';

export interface SearchLogInput {
    userId?: string;
    sessionId?: string;
    query: string;
    filters?: Record<string, unknown>;
    resultCount: number;
    source?: 'search-bar' | 'autocomplete' | 'category';
}

/**
 * Phase 11 Slice 7 — fire-and-forget logger ghi mỗi request vào search_log.
 *
 * KHÔNG await ở SearchService → return ngay cho client, log chạy nền. Lỗi
 * insert (partition thiếu, DB down) chỉ warn — không bao giờ ảnh hưởng UX
 * search. Partition tháng hiện tại do migration tạo, tháng kế tiếp do
 * SearchLogPartitionService cron tạo trước khi tháng đó tới.
 *
 * `filtersHash` = sha256(JSON(filters)).slice(0,32) — đủ entropy phân biệt
 * filter combo, không phải secret nên không cần full 64 hex.
 */
@Injectable()
export class SearchLogService {
    private readonly logger = new Logger(SearchLogService.name);

    constructor(private readonly prisma: PrismaService) {}

    /** Fire-and-forget. Caller KHÔNG được await. */
    log(input: SearchLogInput): void {
        const filtersHash = input.filters
            ? createHash('sha256').update(JSON.stringify(input.filters)).digest('hex').slice(0, 32)
            : null;

        this.prisma.searchLog
            .create({
                data: {
                    userId: input.userId ?? null,
                    sessionId: input.sessionId ?? null,
                    query: input.query.slice(0, 200),
                    filtersHash,
                    resultCount: input.resultCount,
                    source: input.source ?? 'search-bar',
                },
            })
            .catch((err: unknown) => {
                this.logger.warn(`Failed to write search_log: ${(err as Error).message}`);
            });
    }
}
