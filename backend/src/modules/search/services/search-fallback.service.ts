import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { SearchQueryDto } from '../dto/search-query.dto';
import { SearchResultDto, SearchResultItem } from '../dto/search-result.dto';

/**
 * Phase 11 Slice 5 — Postgres FTS fallback khi Elasticsearch unavailable.
 *
 * Hoạt động:
 *   - Query GIN index `idx_pv_search_vector` (generated column trên catalog.product_view)
 *   - ts_rank để ranking; tie-break bằng id ASC để cursor ổn định.
 *   - Hard filter `deleted = 0` + `status = 1` y hệt SearchSyncService convention.
 *
 * Trade-off so với ES primary:
 *   - KHÔNG aggregations (facets = null) — Postgres FTS không có equivalent rẻ.
 *   - KHÔNG fuzzy / did_you_mean — chỉ prefix match qua `:*` operator.
 *   - LIMIT cap 24 → tránh full-table scan khi tsquery quá loose.
 *   - degraded=true để FE hiển thị banner "Đang chế độ phục hồi".
 *
 * Column mapping (catalog.product_view dùng snake_case @@map):
 *   id, name, shop_id, min_price, max_price, avg_rating, review_count,
 *   is_flash_sale, status, deleted. `slug`/`thumbnailUrl`/`soldCount` không có
 *   → default '' / id / 0 cùng convention với SearchSyncService.
 */
@Injectable()
export class SearchFallbackService {
    private readonly logger = new Logger(SearchFallbackService.name);

    constructor(private readonly prisma: PrismaService) {}

    async search(dto: SearchQueryDto): Promise<SearchResultDto> {
        const tsquery = this.toTsQuery(dto.q);
        if (!tsquery) {
            return this.emptyResult();
        }

        const filters: Prisma.Sql[] = [
            Prisma.sql`"deleted" = 0`,
            Prisma.sql`"status" = 1`,
            Prisma.sql`"search_vector" @@ to_tsquery('simple', ${tsquery})`,
        ];

        if (dto.category) {
            filters.push(Prisma.sql`"category_id" = ${dto.category}::uuid`);
        }
        if (dto.shopId) {
            filters.push(Prisma.sql`"shop_id" = ${dto.shopId}::uuid`);
        }
        if (typeof dto.isFlashSale === 'boolean') {
            filters.push(Prisma.sql`"is_flash_sale" = ${dto.isFlashSale}`);
        }
        if (typeof dto.minPrice === 'number') {
            filters.push(Prisma.sql`"min_price" >= ${dto.minPrice}`);
        }
        if (typeof dto.maxPrice === 'number') {
            filters.push(Prisma.sql`"min_price" <= ${dto.maxPrice}`);
        }
        if (typeof dto.rating === 'number') {
            filters.push(Prisma.sql`"avg_rating" >= ${dto.rating}`);
        }

        const whereClause = Prisma.join(filters, ' AND ');
        const limit = Math.min(dto.limit ?? 24, 24);

        type Row = {
            id: string;
            shop_id: string;
            name: string;
            min_price: Prisma.Decimal | null;
            max_price: Prisma.Decimal | null;
            avg_rating: Prisma.Decimal | null;
            review_count: number;
            is_flash_sale: boolean;
        };

        const rows = await this.prisma.$queryRaw<Row[]>`
            SELECT
                "id",
                "shop_id",
                "name",
                "min_price",
                "max_price",
                "avg_rating",
                "review_count",
                "is_flash_sale"
            FROM "catalog"."product_view"
            WHERE ${whereClause}
            ORDER BY ts_rank("search_vector", to_tsquery('simple', ${tsquery})) DESC, "id" ASC
            LIMIT ${limit}
        `;

        const items: SearchResultItem[] = rows.map((r) => ({
            productId: r.id,
            shopId: r.shop_id,
            name: r.name,
            // ProductView không có slug/thumbnailUrl → cùng default với SearchSyncService.
            slug: r.id,
            thumbnailUrl: '',
            minPrice: this.toNumber(r.min_price),
            maxPrice: this.toNumber(r.max_price),
            avgRating: this.toNumber(r.avg_rating),
            reviewCount: r.review_count,
            soldCount: 0,
            isFlashSale: r.is_flash_sale,
        }));

        return {
            items,
            totalEstimate: items.length,
            nextCursor: null,
            facets: null,
            didYouMean: null,
            degraded: true,
            degradedReason: 'search_engine_unavailable',
            backend: 'postgres-fts',
        };
    }

    /**
     * Chuyển user query → Postgres tsquery prefix syntax:
     *   "iphone 15"  →  iphone:* & 15:*
     * Strip ký tự không-chữ/số (đã bị Joi validate ở DTO) để tránh injection vào tsquery.
     */
    private toTsQuery(q: string): string | null {
        const tokens = q.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return null;
        const safe = tokens
            .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
            .filter((w) => w.length > 0)
            .map((w) => `${w}:*`);
        if (safe.length === 0) return null;
        return safe.join(' & ');
    }

    private toNumber(value: Prisma.Decimal | null | undefined): number {
        if (value === null || value === undefined) return 0;
        const n = Number(value.toString());
        return Number.isFinite(n) ? n : 0;
    }

    private emptyResult(): SearchResultDto {
        return {
            items: [],
            totalEstimate: 0,
            nextCursor: null,
            facets: null,
            didYouMean: null,
            degraded: true,
            degradedReason: 'search_engine_unavailable',
            backend: 'postgres-fts',
        };
    }
}
