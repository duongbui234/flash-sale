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
