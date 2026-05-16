// 🔑 Search Module — Public API (Phase 11 Slice 8)
export { SearchBar } from './components/SearchBar';
export { SearchPage } from './components/SearchPage';
export { PopularSearchesWidget } from './components/PopularSearchesWidget';
export { searchService } from './services/searchService';
export { useSearchUrlState } from './hooks/useSearchUrlState';
export { useInfiniteSearch } from './hooks/useInfiniteSearch';
export { useSearchSuggest } from './hooks/useSearchSuggest';
export { usePopularSearches } from './hooks/usePopularSearches';
export type {
    SearchFilters,
    SearchSortOption,
    SearchResultItem,
    SearchFacets,
    SearchPage as SearchPageData,
    SearchSuggestResponse,
    SearchSuggestProduct,
    PopularSearch,
    CategoryFacet,
    PriceRangeFacet,
    RatingFacet,
} from './types/search.types';
