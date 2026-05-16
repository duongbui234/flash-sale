import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SearchCircuitBreaker } from '../infrastructure/search-circuit-breaker';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { SearchQueryDto, SearchSortOption } from '../dto/search-query.dto';
import { SearchResultDto, SearchResultItem } from '../dto/search-result.dto';
import { SearchFacets } from '../dto/facet.dto';
import { SearchDocument } from '../domain/search-document';
import { buildFilters } from '../domain/filter-builder';
import { FUNCTION_SCORE_FUNCTIONS, buildSort, AGGREGATIONS } from '../domain/ranking-strategy';
import { SearchFallbackService } from './search-fallback.service';
import { SearchCacheService } from './search-cache.service';
import { SearchLogService } from './search-log.service';
import { SearchMetrics } from '../metrics/search-metrics';

// Local narrow types cho ES response — SDK generic `any` cho aggs / suggest,
// nên ta hand-roll shape match đúng index mapping của module này.
interface SearchAggregations {
    categories?: { buckets: Array<{ key: string; doc_count: number }> };
    price_ranges?: { buckets: Array<{ from?: number; to?: number; doc_count: number }> };
    ratings?: { buckets: Array<{ from?: number; to?: number; doc_count: number }> };
}

interface SuggestPayload {
    did_you_mean?: Array<{ options: Array<{ text: string }> }>;
}

export interface SearchContext {
    userId?: string;
    sessionId?: string;
}

/**
 * Phase 11 Slice 4 + 5 — main search endpoint backend.
 *
 * Pipeline cho 1 request (Slice 5 — Resilience):
 *   1. Cache GET (60s TTL) — hit → return ngay, skip ES.
 *   2. Cache miss → executeWithFallback():
 *      a. Circuit breaker wrap ES call (timeout 1.5s, threshold 50%/5 req)
 *      b. ES throw / circuit open / timeout → log warn + fallback Postgres FTS
 *   3. degraded=true KHÔNG cache (tránh "đóng đinh" trạng thái lỗi 60s sau khi ES hồi)
 *
 * ES happy-path body (giữ nguyên Slice 4):
 *   - buildFilters() hard filter (status=ACTIVE, !deleted) + optional filter
 *   - multi_match: name^3 + description, fuzziness=AUTO, minimum_should_match=75%
 *   - function_score: soldCount/avgRating boost + flash-sale weight
 *   - aggregations: categories/price_ranges/ratings
 *   - term suggester "did_you_mean" — chỉ apply khi items < 3
 *   - cursor: encode `sort` của last hit → search_after cho page sau
 */
@Injectable()
export class SearchService {
    private readonly logger = new Logger(SearchService.name);
    private readonly fireWithBreaker: (dto: SearchQueryDto) => Promise<SearchResultDto>;

    constructor(
        @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
        private readonly fallback: SearchFallbackService,
        private readonly breaker: SearchCircuitBreaker,
        private readonly cache: SearchCacheService,
        private readonly metrics: SearchMetrics,
        private readonly searchLog: SearchLogService,
    ) {
        // Bind 1 lần ở constructor — opossum stats phải sticky across requests
        // (volumeThreshold / rollingCountTimeout vô nghĩa nếu mỗi request mới wrap lại).
        this.fireWithBreaker = this.breaker.wrap((dto: SearchQueryDto) => this.searchViaElasticsearch(dto));
    }

    async search(dto: SearchQueryDto, context?: SearchContext): Promise<SearchResultDto> {
        const endTimer = this.metrics.latencySeconds.startTimer({ endpoint: 'search' });
        const cacheKey = `search:result:${this.cache.hashKey(dto as unknown as Record<string, unknown>)}`;

        // Track cache hit via closure flag: fetcher runs only on cache miss.
        // Cache wrapper hides hit/miss state, vì vậy set flag trong fetcher.
        let cacheMiss = false;

        try {
            const result = await this.cache.getOrFetch<SearchResultDto>(cacheKey, 60, async () => {
                cacheMiss = true;
                const fetched = await this.executeWithFallback(dto);
                if (fetched.degraded) {
                    // Marker để SearchCacheService skip SET — sẽ bị strip trước khi return cho caller.
                    return { ...fetched, __noCache: true } as SearchResultDto & { __noCache: true };
                }
                return fetched;
            });

            const cacheHit = !cacheMiss;
            const backend = cacheHit ? 'cache' : result.backend;

            if (cacheHit) {
                this.metrics.cacheHit.inc({ cache_type: 'search' });
            }
            this.metrics.requestsTotal.inc({
                endpoint: 'search',
                status: 'ok',
                degraded: result.degraded ? 'true' : 'false',
            });
            if (result.items.length === 0) {
                this.metrics.resultsZero.inc();
                this.logger.log({
                    event: 'search.zero_result',
                    query: dto.q,
                });
            }
            endTimer({ backend });

            this.logger.log({
                event: 'search.executed',
                query: dto.q,
                resultCount: result.items.length,
                backend,
                degraded: result.degraded,
                cacheHit,
            });

            // Slice 7 — fire-and-forget analytics log. KHÔNG await: search response
            // không phụ thuộc DB write. Log cả cache-hit (vẫn là 1 lần "user
            // search" về mặt analytics) để popular query đếm đủ traffic thực.
            this.searchLog.log({
                userId: context?.userId,
                sessionId: context?.sessionId,
                query: dto.q,
                filters: {
                    category: dto.category,
                    minPrice: dto.minPrice,
                    maxPrice: dto.maxPrice,
                    rating: dto.rating,
                    sort: dto.sort,
                },
                resultCount: result.items.length,
                source: 'search-bar',
            });

            return result;
        } catch (err) {
            endTimer({ backend: 'error' });
            this.metrics.requestsTotal.inc({
                endpoint: 'search',
                status: 'error',
                degraded: 'false',
            });
            this.metrics.esErrors.inc({ error_type: (err as Error).name || 'unknown' });
            throw err;
        }
    }

    private async executeWithFallback(dto: SearchQueryDto): Promise<SearchResultDto> {
        try {
            return await this.fireWithBreaker(dto);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.warn({
                event: 'search.fallback_triggered',
                query: dto.q,
                error: msg,
            });
            this.metrics.esErrors.inc({ error_type: (err as Error).name || 'unknown' });
            return this.fallback.search(dto);
        }
    }

    private async searchViaElasticsearch(dto: SearchQueryDto): Promise<SearchResultDto> {
        const filters = buildFilters(dto);
        const sort = buildSort(dto.sort ?? SearchSortOption.RELEVANCE);
        const limit = dto.limit ?? 24;

        const body: Record<string, unknown> = {
            query: {
                function_score: {
                    query: {
                        bool: {
                            must: [
                                {
                                    multi_match: {
                                        query: dto.q,
                                        fields: ['name^3', 'description'],
                                        fuzziness: 'AUTO',
                                        operator: 'and',
                                        minimum_should_match: '75%',
                                    },
                                },
                            ],
                            filter: filters,
                        },
                    },
                    functions: FUNCTION_SCORE_FUNCTIONS,
                    score_mode: 'sum',
                    boost_mode: 'multiply',
                },
            },
            size: limit,
            track_total_hits: 1000,
            sort,
            aggs: AGGREGATIONS,
            highlight: {
                fields: { name: {} },
                pre_tags: ['<mark>'],
                post_tags: ['</mark>'],
            },
            suggest: {
                did_you_mean: {
                    text: dto.q,
                    term: { field: 'name', suggest_mode: 'popular', max_edits: 2 },
                },
            },
        };

        if (dto.cursor) {
            const decoded = this.decodeCursor(dto.cursor);
            if (decoded) body.search_after = decoded;
        }

        const result = await this.es.search<SearchDocument>({ index: SEARCH_INDEX_ALIAS, body });
        const hits = result.hits.hits ?? [];

        const items: SearchResultItem[] = hits.map((hit) => {
            const source = hit._source!;
            const highlight = hit.highlight as { name?: string[] } | undefined;
            return {
                productId: source.productId,
                shopId: source.shopId,
                name: source.name,
                nameHighlight: highlight?.name?.[0],
                slug: source.slug ?? source.productId,
                thumbnailUrl: source.thumbnailUrl ?? '',
                minPrice: source.minPrice,
                maxPrice: source.maxPrice,
                avgRating: source.avgRating,
                reviewCount: source.reviewCount,
                soldCount: source.soldCount ?? 0,
                isFlashSale: source.isFlashSale,
            };
        });

        const lastHit = hits[hits.length - 1];
        const nextCursor = hits.length === limit && lastHit?.sort ? this.encodeCursor(lastHit.sort) : null;

        const facets = this.extractFacets(result.aggregations);

        const totalEstimate =
            typeof result.hits.total === 'object' ? result.hits.total.value : (result.hits.total ?? 0);

        // Did-you-mean: chỉ surface khi kết quả lèo tèo (< 3 hit) → tránh nhiễu UX khi đã match tốt.
        let didYouMean: string | null = null;
        const suggestPayload = (result as unknown as { suggest?: SuggestPayload }).suggest;
        if (items.length < 3 && suggestPayload?.did_you_mean) {
            for (const sugg of suggestPayload.did_you_mean) {
                if (sugg.options.length > 0) {
                    const best = sugg.options[0];
                    if (best.text !== dto.q.toLowerCase()) {
                        didYouMean = best.text;
                        break;
                    }
                }
            }
        }

        return {
            items,
            totalEstimate,
            nextCursor,
            facets,
            didYouMean,
            degraded: false,
            backend: 'elasticsearch',
        };
    }

    private extractFacets(aggs: SearchAggregations | undefined): SearchFacets {
        return {
            categories: (aggs?.categories?.buckets ?? []).map((b) => ({
                categoryId: b.key,
                count: b.doc_count,
            })),
            priceRanges: (aggs?.price_ranges?.buckets ?? []).map((b) => ({
                from: b.from,
                to: b.to,
                count: b.doc_count,
            })),
            ratings: (aggs?.ratings?.buckets ?? []).map((b) => ({
                from: b.from ?? 0,
                count: b.doc_count,
            })),
        };
    }

    private encodeCursor(sortValues: unknown[]): string {
        return Buffer.from(JSON.stringify(sortValues)).toString('base64url');
    }

    private decodeCursor(cursor: string): unknown[] | null {
        try {
            const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8'));
            return Array.isArray(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }
}
