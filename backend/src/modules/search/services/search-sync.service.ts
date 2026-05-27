import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { ResilientCallService } from '../../../resilience/resilient-call.service';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { ProductViewForIndex, toSearchDocument } from '../domain/search-document';

const ES_WRITE_OPTS = {
    retry: { maxAttempts: 3, baseDelayMs: 300, maxDelayMs: 3000 },
} as const;

// ============================================================================
// SearchSyncService — ES write logic (upsert + delete + bulk).
//
// Caller responsibility: consumer hoặc backfill gọi service này. Service KHÔNG
// trực tiếp subscribe AMQP — tách concern giúp test/replay dễ hơn.
//
// Phase 11.5: description/slug/thumbnailUrl/soldCount/skuAttributes/categoryPath
// đã denormalize vào ProductView → bỏ extra Product.findUnique fetch (đỡ 1
// round-trip per upsert + đỡ N+1 ở bulkUpsert). Toàn bộ data lấy thẳng từ view.
// ============================================================================

@Injectable()
export class SearchSyncService {
    private readonly logger = new Logger(SearchSyncService.name);

    constructor(
        @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
        private readonly viewRepo: ProductViewRepository,
        private readonly resilient: ResilientCallService,
    ) {}

    /**
     * Upsert 1 product vào ES. Nếu view không tồn tại hoặc đã soft-delete →
     * xóa doc khỏi ES (idempotent với event `product.deleted`).
     */
    async upsertProduct(productId: string): Promise<void> {
        const view = await this.viewRepo.findById(productId);
        if (!view || view.deleted !== 0) {
            this.logger.debug(`Product ${productId} not in view / soft-deleted → delete from ES`);
            await this.deleteProduct(productId);
            return;
        }

        const doc = toSearchDocument(view);

        await this.resilient.execute(
            'es-bulk-index',
            () =>
                this.es.index({
                    index: SEARCH_INDEX_ALIAS,
                    id: productId,
                    document: doc,
                    refresh: false,
                }),
            ES_WRITE_OPTS,
        );
        this.logger.debug(`Upserted product ${productId} into ES`);
    }

    /**
     * Xóa doc khỏi ES. 404 → bỏ qua (idempotent — đã xóa rồi).
     */
    async deleteProduct(productId: string): Promise<void> {
        try {
            await this.resilient.execute(
                'es-bulk-index',
                () => this.es.delete({ index: SEARCH_INDEX_ALIAS, id: productId }),
                ES_WRITE_OPTS,
            );
            this.logger.debug(`Deleted product ${productId} from ES`);
        } catch (err) {
            const statusCode =
                (err as { statusCode?: number; meta?: { statusCode?: number } }).statusCode ??
                (err as { meta?: { statusCode?: number } }).meta?.statusCode;
            if (statusCode === 404) return;
            throw err;
        }
    }

    /**
     * Bulk upsert cho backfill. Phase 11.5: bỏ batch-fetch Product.description
     * — ProductView đã có sẵn description denormalized. 1 ES round-trip duy nhất.
     */
    async bulkUpsert(views: ProductViewForIndex[]): Promise<{ indexed: number; errors: number }> {
        if (views.length === 0) return { indexed: 0, errors: 0 };

        const operations: unknown[] = [];
        for (const v of views) {
            const doc = toSearchDocument(v);
            operations.push({ index: { _index: SEARCH_INDEX_ALIAS, _id: v.id } });
            operations.push(doc);
        }

        const result = await this.resilient.execute(
            'es-bulk-index',
            () => this.es.bulk({ refresh: false, operations }),
            ES_WRITE_OPTS,
        );
        let errors = 0;
        if (result.errors) {
            for (const item of result.items) {
                if (item.index?.error) {
                    errors++;
                    this.logger.warn(`Bulk index error for ${item.index._id}: ${JSON.stringify(item.index.error)}`);
                }
            }
        }
        return { indexed: views.length - errors, errors };
    }
}
