import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { RedisService } from '@core/cache/redis.service';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { SearchSuggestDtoResponse, SearchSuggestProduct } from '../dto/search-result.dto';
import { SearchDocument } from '../domain/search-document';
import { SearchCacheService } from './search-cache.service';

/**
 * Hybrid autocomplete:
 *   - products: top 5 ES hits dùng name.autocomplete (edge_ngram analyzer)
 *   - suggestions: query string từ Redis cache of popular queries (đẩy bởi SearchPopularService)
 *
 * Redis cache chính (`search:popular:v1:top20`) được SearchPopularService làm mới mỗi ngày
 * 02:00 ICT. Per-prefix cache (`search:suggest:queries:<q>`) TTL 5min để giảm CPU.
 */
@Injectable()
export class SearchSuggestService {
    private readonly logger = new Logger(SearchSuggestService.name);

    constructor(
        @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
        private readonly redis: RedisService,
        private readonly cache: SearchCacheService,
    ) {}

    async suggest(q: string): Promise<SearchSuggestDtoResponse> {
        // Phase 11 Slice 5.5 — cache toàn bộ suggest payload 300s. Top of funnel,
        // ES query bị fan-out gấp 10x search chính (mỗi keystroke). Cache giảm tải
        // đáng kể; TTL dài vì suggestion ít đổi (autocomplete vocabulary stable).
        const cacheKey = `search:suggest:result:${q.toLowerCase()}`;
        return this.cache.getOrFetch<SearchSuggestDtoResponse>(cacheKey, 300, async () => {
            const [products, suggestions] = await Promise.all([this.suggestProducts(q), this.suggestQueries(q)]);
            return { products, suggestions };
        });
    }

    private async suggestProducts(q: string): Promise<SearchSuggestProduct[]> {
        const result = await this.es.search<SearchDocument>({
            index: SEARCH_INDEX_ALIAS,
            body: {
                query: {
                    bool: {
                        must: { match: { 'name.autocomplete': { query: q, operator: 'and' } } },
                        filter: [{ term: { isDeleted: false } }, { term: { status: 'ACTIVE' } }],
                    },
                },
                size: 5,
                _source: ['productId', 'name', 'slug', 'thumbnailUrl', 'minPrice'],
            },
        });
        const hits = result.hits.hits ?? [];
        return hits.map((hit) => {
            const source = hit._source!;
            return {
                productId: source.productId,
                name: source.name,
                // ProductView không có slug/thumbnailUrl → fallback chuỗi rỗng / id để FE không null-deref.
                slug: source.slug ?? source.productId,
                thumbnailUrl: source.thumbnailUrl ?? '',
                minPrice: source.minPrice,
            };
        });
    }

    private async suggestQueries(q: string): Promise<string[]> {
        const client = this.redis.getClient();
        const cacheKey = `search:suggest:queries:${q.toLowerCase()}`;

        const cached = await client.get(cacheKey);
        if (cached) {
            try {
                return JSON.parse(cached) as string[];
            } catch {
                // ignore corrupt cache; recompute
            }
        }

        const popularRaw = await client.get('search:popular:v1:top20');
        if (!popularRaw) return [];
        try {
            const popular = JSON.parse(popularRaw) as Array<{ query: string }>;
            const matches = popular
                .filter((p) => p.query.toLowerCase().startsWith(q.toLowerCase()))
                .slice(0, 5)
                .map((p) => p.query);
            await client.set(cacheKey, JSON.stringify(matches), 'EX', 300);
            return matches;
        } catch {
            return [];
        }
    }
}
