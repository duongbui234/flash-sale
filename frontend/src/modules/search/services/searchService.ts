import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    PopularSearch,
    SearchFilters,
    SearchPage,
    SearchSuggestResponse,
} from '../types/search.types';

// apiClient response interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
// Helper bóc thêm 1 lớp .data để lấy raw payload — pattern copy từ product/category service.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

// NOTE: Backend hiện chưa emit header `X-Search-Degraded`. Field `degraded` đã có
// trong body — đủ để hiển thị banner. Khi nào BE thêm header, có thể switch sang
// rawClient để đọc headers; nay dựa vào payload.degraded.
function buildSearchParams(
    filters: SearchFilters,
    opts: { cursor?: string; limit?: number } = {},
): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.category) params.set('category', filters.category);
    if (filters.minPrice != null) params.set('minPrice', String(filters.minPrice));
    if (filters.maxPrice != null) params.set('maxPrice', String(filters.maxPrice));
    if (filters.rating != null) params.set('rating', String(filters.rating));
    if (filters.shopId) params.set('shopId', filters.shopId);
    if (filters.isFlashSale != null) params.set('isFlashSale', String(filters.isFlashSale));
    if (filters.sort) params.set('sort', filters.sort);
    if (opts.cursor) params.set('cursor', opts.cursor);
    if (opts.limit != null) params.set('limit', String(opts.limit));
    return params;
}

export const searchService = {
    search: (
        filters: SearchFilters,
        opts: { cursor?: string; limit?: number; signal?: AbortSignal } = {},
    ): Promise<SearchPage> => {
        const params = buildSearchParams(filters, opts);
        return unwrap<SearchPage>(
            apiClient.get(`/search?${params.toString()}`, { signal: opts.signal }),
        );
    },

    suggest: (q: string, signal?: AbortSignal): Promise<SearchSuggestResponse> =>
        unwrap<SearchSuggestResponse>(
            apiClient.get(`/search/suggest?q=${encodeURIComponent(q)}`, { signal }),
        ),

    popular: async (): Promise<PopularSearch[]> => {
        const wrapped = await unwrap<{ items: PopularSearch[] }>(apiClient.get('/search/popular'));
        return wrapped.items;
    },
};
