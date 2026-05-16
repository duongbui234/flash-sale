import { SearchSortOption } from '../dto/search-query.dto';

/**
 * Function-score functions applied trên top of multi_match score:
 *   - soldCount log1p × 0.1: boost item bán chạy (smooth, không bias quá mạnh)
 *   - avgRating × 0.5: nhỉnh hơn cho high-rated
 *   - flash sale: +30% multiplier (filter weight)
 *
 * `score_mode=sum`, `boost_mode=multiply` (multiplied lên relevance score).
 */
export const FUNCTION_SCORE_FUNCTIONS = [
    {
        field_value_factor: {
            field: 'soldCount',
            factor: 0.1,
            modifier: 'log1p',
            missing: 0,
        },
    },
    {
        field_value_factor: {
            field: 'avgRating',
            factor: 0.5,
            modifier: 'none',
            missing: 3.5,
        },
    },
    {
        filter: { term: { isFlashSale: true } },
        weight: 1.3,
    },
];

/**
 * Sort cho từng tuỳ chọn. Mọi sort phải có tiebreaker `productId: asc` để
 * `search_after` cursor xác định — không có tiebreaker thì pagination có thể duplicate.
 */
export function buildSort(option: SearchSortOption): Array<Record<string, unknown>> {
    switch (option) {
        case SearchSortOption.SOLD:
            return [{ soldCount: 'desc' }, { _score: 'desc' }, { productId: 'asc' }];
        case SearchSortOption.PRICE_ASC:
            return [{ minPrice: 'asc' }, { productId: 'asc' }];
        case SearchSortOption.PRICE_DESC:
            return [{ minPrice: 'desc' }, { productId: 'asc' }];
        case SearchSortOption.NEWEST:
            return [{ createdAt: 'desc' }, { productId: 'asc' }];
        case SearchSortOption.RATING:
            return [{ avgRating: 'desc' }, { reviewCount: 'desc' }, { productId: 'asc' }];
        case SearchSortOption.RELEVANCE:
        default:
            return [{ _score: 'desc' }, { productId: 'asc' }];
    }
}

export const AGGREGATIONS = {
    categories: {
        terms: { field: 'categoryPath', size: 20 },
    },
    price_ranges: {
        range: {
            field: 'minPrice',
            ranges: [
                { to: 1000000 },
                { from: 1000000, to: 5000000 },
                { from: 5000000, to: 20000000 },
                { from: 20000000 },
            ],
        },
    },
    ratings: {
        range: {
            field: 'avgRating',
            ranges: [{ from: 4 }, { from: 3, to: 4 }, { from: 1, to: 3 }],
        },
    },
};
