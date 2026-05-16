'use client';
import { Fragment, useEffect, useRef } from 'react';
import { useInfiniteSearch } from '../hooks/useInfiniteSearch';
import { useSearchUrlState } from '../hooks/useSearchUrlState';
import { SearchDegradedBanner } from './SearchDegradedBanner';
import { SearchEmptyState } from './SearchEmptyState';
import { SearchFilterChips } from './SearchFilterChips';
import { SearchFiltersSidebar } from './SearchFiltersSidebar';
import { SearchMobileFilterDrawer } from './SearchMobileFilterDrawer';
import { SearchResultCard } from './SearchResultCard';
import { SearchSkeleton } from './SearchSkeleton';
import type { SearchSortOption } from '../types/search.types';

/**
 * Search results page — assemble all components.
 *
 * URL là source of truth (q + filters). IntersectionObserver kéo trang kế khi
 * sentinel vào viewport. Facets + degraded + didYouMean lấy từ page đầu tiên
 * (BE chỉ trả về ở response cursor=null đầu tiên).
 */
export function SearchPage() {
    const { filters, setFilters, clearAll } = useSearchUrlState();
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
        useInfiniteSearch(filters);

    const sentinelRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = sentinelRef.current;
        if (!el || !hasNextPage) return;
        const obs = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting && !isFetchingNextPage) fetchNextPage();
        });
        obs.observe(el);
        return () => obs.disconnect();
    }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

    const pages = data?.pages ?? [];
    const allItems = pages.flatMap((p) => p.items);
    const facets = pages[0]?.facets ?? null;
    const degraded = pages[0]?.degraded ?? false;
    const didYouMean = pages[0]?.didYouMean ?? null;
    const totalEstimate = pages[0]?.totalEstimate ?? 0;

    return (
        <div className="mx-auto max-w-7xl px-4 py-6">
            {degraded && <SearchDegradedBanner />}

            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-semibold text-gray-800">
                    Kết quả cho &laquo;{filters.q}&raquo;{' '}
                    {totalEstimate > 0 && (
                        <span className="text-sm font-normal text-gray-500">
                            ({totalEstimate}+ sản phẩm)
                        </span>
                    )}
                </h1>
                <select
                    value={filters.sort ?? 'relevance'}
                    onChange={(e) =>
                        setFilters({ sort: e.target.value as SearchSortOption })
                    }
                    className="rounded border px-2 py-1 text-sm"
                    aria-label="Sắp xếp kết quả"
                >
                    <option value="relevance">Liên quan</option>
                    <option value="sold">Bán chạy</option>
                    <option value="price_asc">Giá thấp → cao</option>
                    <option value="price_desc">Giá cao → thấp</option>
                    <option value="newest">Mới nhất</option>
                    <option value="rating">Đánh giá</option>
                </select>
            </div>

            <SearchFilterChips filters={filters} onRemove={setFilters} onClearAll={clearAll} />

            <div className="flex gap-6">
                <div className="hidden lg:block">
                    <SearchFiltersSidebar
                        facets={facets}
                        filters={filters}
                        onChange={setFilters}
                    />
                </div>

                <div className="min-w-0 flex-1">
                    {filters.q.length === 0 ? (
                        <div className="py-16 text-center text-gray-500">
                            Nhập từ khoá vào thanh tìm kiếm để bắt đầu
                        </div>
                    ) : isLoading ? (
                        <SearchSkeleton />
                    ) : allItems.length === 0 ? (
                        <SearchEmptyState query={filters.q} didYouMean={didYouMean} />
                    ) : (
                        <Fragment>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                                {allItems.map((item) => (
                                    <SearchResultCard key={item.productId} item={item} />
                                ))}
                            </div>
                            <div
                                ref={sentinelRef}
                                className="py-8 text-center text-sm text-gray-500"
                            >
                                {isFetchingNextPage
                                    ? 'Đang tải...'
                                    : hasNextPage
                                      ? 'Cuộn xuống để xem thêm'
                                      : 'Đã hết kết quả'}
                            </div>
                        </Fragment>
                    )}
                </div>
            </div>

            <SearchMobileFilterDrawer
                facets={facets}
                filters={filters}
                onChange={setFilters}
            />
        </div>
    );
}
