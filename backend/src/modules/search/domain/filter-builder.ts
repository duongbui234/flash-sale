import { SearchQueryDto } from '../dto/search-query.dto';

/**
 * Build ES `bool.filter` clauses từ DTO.
 *
 * Always inject 2 hard filters (isDeleted=false, status=ACTIVE) — ngăn doc soft-delete /
 * inactive lọt vào kết quả. Optional filters chỉ push khi caller cung cấp.
 */
export function buildFilters(dto: SearchQueryDto): Array<Record<string, unknown>> {
    const filters: Array<Record<string, unknown>> = [{ term: { isDeleted: false } }, { term: { status: 'ACTIVE' } }];

    if (dto.category) {
        filters.push({ term: { categoryPath: dto.category } });
    }
    if (dto.shopId) {
        filters.push({ term: { shopId: dto.shopId } });
    }
    if (typeof dto.isFlashSale === 'boolean') {
        filters.push({ term: { isFlashSale: dto.isFlashSale } });
    }

    const priceFilter: Record<string, number> = {};
    if (typeof dto.minPrice === 'number') priceFilter.gte = dto.minPrice;
    if (typeof dto.maxPrice === 'number') priceFilter.lte = dto.maxPrice;
    if (Object.keys(priceFilter).length > 0) {
        filters.push({ range: { minPrice: priceFilter } });
    }

    if (typeof dto.rating === 'number') {
        filters.push({ range: { avgRating: { gte: dto.rating } } });
    }

    return filters;
}
