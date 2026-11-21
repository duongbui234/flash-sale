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

export const CATEGORY_REINDEX_BATCH_SIZE = 200;

export interface CategoryReindexBatchResult {
    count: number;
    indexed: number;
    errors: number;
    nextCursor: string | null;
}

@Injectable()
export class SearchBackfillService {
    private readonly logger = new Logger(SearchBackfillService.name);

    constructor(
        private readonly viewRepo: ProductViewRepository,
        private readonly sync: SearchSyncService,
    ) {}

    /**
     * Reindex MỘT lô sản phẩm thuộc cây con của `categoryId` (lọc theo
     * category_path, gồm cả hàng ẩn như backfillAll). Trả nextCursor để caller
     * tự lên lịch lô kế tiếp: mỗi lô là một message riêng, nên không có tx nào
     * phải giữ trong lúc index cả cây (timeout tx mặc định của Prisma là 5s).
     */
    async reindexCategoryBatch(
        categoryId: string,
        cursor: string | null | undefined,
        batchSize = CATEGORY_REINDEX_BATCH_SIZE,
    ): Promise<CategoryReindexBatchResult> {
        const batch = await this.viewRepo.findAllCursor({
            categoryId,
            cursor: cursor ?? undefined,
            limit: batchSize,
            includeHidden: true,
        });
        const { indexed, errors } = await this.sync.bulkUpsert(batch.items);
        if (errors > 0) {
            this.logger.warn(`Category reindex ${categoryId}: ${errors}/${batch.items.length} doc lỗi trong lô`);
        }
        return { count: batch.items.length, indexed, errors, nextCursor: batch.nextCursor };
    }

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
