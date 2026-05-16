import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { ProductExtrasForIndex, ProductViewForIndex, toSearchDocument } from '../domain/search-document';

// ============================================================================
// SearchSyncService — ES write logic (upsert + delete + bulk).
//
// Caller responsibility: consumer hoặc backfill gọi service này. Service KHÔNG
// trực tiếp subscribe AMQP — tách concern giúp test/replay dễ hơn.
//
// `description` không có trong ProductView → fetch lazy từ bảng products bằng
// 1 query con. Backfill `bulkUpsert` batch-fetch description để giảm round-trip.
// ============================================================================

@Injectable()
export class SearchSyncService {
    private readonly logger = new Logger(SearchSyncService.name);

    constructor(
        @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
        private readonly viewRepo: ProductViewRepository,
        private readonly prisma: PrismaService,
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

        const product = await this.prisma.product.findUnique({
            where: { id: productId },
            select: { description: true },
        });
        const doc = toSearchDocument(view, {
            description: product?.description ?? null,
        });

        await this.es.index({
            index: SEARCH_INDEX_ALIAS,
            id: productId,
            document: doc,
            refresh: false,
        });
        this.logger.debug(`Upserted product ${productId} into ES`);
    }

    /**
     * Xóa doc khỏi ES. 404 → bỏ qua (idempotent — đã xóa rồi).
     */
    async deleteProduct(productId: string): Promise<void> {
        try {
            await this.es.delete({ index: SEARCH_INDEX_ALIAS, id: productId });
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
     * Bulk upsert cho backfill. Batch-fetch description từ products để giảm
     * N+1. Trả về số doc indexed thành công + số error.
     */
    async bulkUpsert(views: ProductViewForIndex[]): Promise<{ indexed: number; errors: number }> {
        if (views.length === 0) return { indexed: 0, errors: 0 };

        const productIds = views.map((v) => v.id);
        const products = await this.prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, description: true },
        });
        const descByProductId = new Map<string, string | null>(products.map((p) => [p.id, p.description]));

        const operations: unknown[] = [];
        for (const v of views) {
            const extras: ProductExtrasForIndex = {
                description: descByProductId.get(v.id) ?? null,
            };
            const doc = toSearchDocument(v, extras);
            operations.push({ index: { _index: SEARCH_INDEX_ALIAS, _id: v.id } });
            operations.push(doc);
        }

        const result = await this.es.bulk({ refresh: false, operations });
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
