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
import { Container } from '@/shared/components/layout';
import type { SearchSortOption } from '../types/search.types';

/**
 * Search results — assemble all components with editorial chassis.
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
        <Container size="xl" className="py-10 md:py-14">
            {degraded && <SearchDegradedBanner />}

            <header className="border-b border-haze pb-8 mb-8 space-y-3">
                <p className="eyebrow">Kết quả tìm kiếm</p>
                <h1 className="font-display text-3xl md:text-5xl tracking-tight text-ink">
                    {filters.q ? (
                        <>
                            «<span className="italic font-light">{filters.q}</span>»
                        </>
                    ) : (
                        'Bắt đầu tìm kiếm'
                    )}
                </h1>
                {totalEstimate > 0 && (
                    <p className="text-sm text-ash tabular">
                        Khoảng {totalEstimate.toLocaleString('vi-VN')} sản phẩm phù hợp
                    </p>
                )}
            </header>

            <SearchFilterChips filters={filters} onRemove={setFilters} onClearAll={clearAll} />

            <div className="mt-6 grid gap-10 lg:grid-cols-[260px_1fr] lg:gap-12">
                <div className="hidden lg:block">
                    <div className="sticky top-28">
                        <SearchFiltersSidebar
                            facets={facets}
                            filters={filters}
                            onChange={setFilters}
                        />
                    </div>
                </div>

                <div className="min-w-0">
                    <div className="hidden lg:flex items-center justify-between border-b border-haze pb-3 mb-6">
                        <span className="text-sm text-ash">
                            {allItems.length} sản phẩm hiển thị
                        </span>
                        <label className="flex items-center gap-3">
                            <span className="text-[11px] uppercase tracking-[0.18em] text-ash">
                                Sắp xếp
                            </span>
                            <select
                                value={filters.sort ?? 'relevance'}
                                onChange={(e) =>
                                    setFilters({ sort: e.target.value as SearchSortOption })
                                }
                                className="border-b border-ink bg-transparent py-1 text-sm text-ink focus:outline-none"
                                aria-label="Sắp xếp kết quả"
                            >
                                <option value="relevance">Liên quan</option>
                                <option value="sold">Bán chạy</option>
                                <option value="price_asc">Giá thấp → cao</option>
                                <option value="price_desc">Giá cao → thấp</option>
                                <option value="newest">Mới nhất</option>
                                <option value="rating">Đánh giá</option>
                            </select>
                        </label>
                    </div>

                    {filters.q.length === 0 ? (
                        <div className="border border-haze bg-card py-24 text-center">
                            <p className="font-display text-2xl text-ink mb-2">
                                Nhập từ khoá để bắt đầu
                            </p>
                            <p className="text-sm text-ash">
                                Tìm sản phẩm theo tên, người bán, hoặc bộ sưu tập.
                            </p>
                        </div>
                    ) : isLoading ? (
                        <SearchSkeleton />
                    ) : allItems.length === 0 ? (
                        <SearchEmptyState query={filters.q} didYouMean={didYouMean} />
                    ) : (
                        <Fragment>
                            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4">
                                {allItems.map((item) => (
                                    <SearchResultCard key={item.productId} item={item} />
                                ))}
                            </div>
                            <div ref={sentinelRef} className="py-10 text-center text-sm text-ash">
                                {isFetchingNextPage
                                    ? 'Đang tải thêm…'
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
        </Container>
    );
}
