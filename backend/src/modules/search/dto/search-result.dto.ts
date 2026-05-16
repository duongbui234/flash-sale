import { SearchFacets } from './facet.dto';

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

export interface SearchResultDto {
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

export interface SearchSuggestDtoResponse {
    products: SearchSuggestProduct[];
    suggestions: string[];
}
