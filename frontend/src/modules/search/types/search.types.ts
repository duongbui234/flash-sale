// Phase 11 Slice 8 — search types (FE-side, mirror backend SearchResultDto).
// Backend dto: backend/src/modules/search/dto/search-result.dto.ts

export type SearchSortOption =
    | 'relevance'
    | 'sold'
    | 'price_asc'
    | 'price_desc'
    | 'newest'
    | 'rating';

export interface SearchFilters {
    q: string;
    category?: string;
    minPrice?: number;
    maxPrice?: number;
    rating?: number;
    shopId?: string;
    isFlashSale?: boolean;
    sort?: SearchSortOption;
}

export interface SearchResultItem {
    productId: string;
    shopId: string;
    name: string;
    nameHighlight?: string;
    slug: string;
    thumbnailUrl: string;
    minPrice: number;
    maxPrice: number;
    avgRating: number;
    reviewCount: number;
    soldCount: number;
    isFlashSale: boolean;
}

export interface CategoryFacet {
    categoryId: string;
    count: number;
}
export interface PriceRangeFacet {
    from?: number;
    to?: number;
    count: number;
}
export interface RatingFacet {
    from: number;
    count: number;
}
export interface SearchFacets {
    categories: CategoryFacet[];
    priceRanges: PriceRangeFacet[];
    ratings: RatingFacet[];
}

export interface SearchPage {
    items: SearchResultItem[];
    totalEstimate: number;
    nextCursor: string | null;
    facets: SearchFacets | null;
    didYouMean: string | null;
    degraded: boolean;
    degradedReason?: string;
    backend: 'elasticsearch' | 'postgres-fts';
}

export interface SearchSuggestProduct {
    productId: string;
    name: string;
    slug: string;
    thumbnailUrl: string;
    minPrice: number;
}

export interface SearchSuggestResponse {
    products: SearchSuggestProduct[];
    suggestions: string[];
}

export interface PopularSearch {
    query: string;
    searchCount: number;
}
