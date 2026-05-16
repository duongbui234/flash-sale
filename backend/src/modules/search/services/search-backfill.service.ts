import { Injectable, Logger } from '@nestjs/common';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { SearchSyncService } from './search-sync.service';

// ============================================================================
// SearchBackfillService — bulk index toàn bộ ProductView active vào ES.
//
// Use case:
//   1. Khi mới deploy / reset cluster ES — populate alias `products` lần đầu.
//   2. Sau DLQ replay storm — verify consistency bằng full re-index.
//   3. Sau zero-downtime reindex (Slice 2) — caller pass fullBackfill=true để
//      đảm bảo index mới có dữ liệu, không chỉ alias swap rỗng.
//
// Cursor pagination dùng ProductViewRepository.findAllCursor (sort tự nhiên
// createdAt desc + id desc). Loop tới khi nextCursor=null.
//
// `includeHidden: true` để include status=0 (inactive) — search filter sẽ
// loại bằng `status=ACTIVE` query, nhưng index vẫn giữ doc để future toggle.
// ============================================================================

export interface BackfillResult {
    total: number;
    indexed: number;
    errors: number;
}

@Injectable()
export class SearchBackfillService {
    private readonly logger = new Logger(SearchBackfillService.name);

    constructor(
        private readonly viewRepo: ProductViewRepository,
        private readonly sync: SearchSyncService,
    ) {}

    async backfillAll(batchSize = 500): Promise<BackfillResult> {
        let cursor: string | undefined = undefined;
        let total = 0;
        let indexed = 0;
        let errors = 0;

        this.logger.log(`Backfill start (batchSize=${batchSize})`);

        while (true) {
            const batch = await this.viewRepo.findAllCursor({
                limit: batchSize,
                cursor,
                includeHidden: true,
            });
            if (batch.items.length === 0) break;

            // Prisma row có thêm field (shopName, totalStock,...) không cần
            // cho indexing nhưng vẫn type-compat với ProductViewForIndex.
            const result = await this.sync.bulkUpsert(batch.items);
            indexed += result.indexed;
            errors += result.errors;
            total += batch.items.length;

            this.logger.log(`Backfill tick: total=${total} indexed=${indexed} errors=${errors}`);

            if (!batch.nextCursor) break;
            cursor = batch.nextCursor;
        }

        this.logger.log(`Backfill complete: total=${total} indexed=${indexed} errors=${errors}`);
        return { total, indexed, errors };
    }
}
