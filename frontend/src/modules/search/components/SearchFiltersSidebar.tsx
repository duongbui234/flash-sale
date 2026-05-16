'use client';
import type { SearchFacets, SearchFilters } from '../types/search.types';

interface Props {
    facets: SearchFacets | null;
    filters: SearchFilters;
    onChange: (patch: Partial<SearchFilters>) => void;
}

const PRICE_BUCKETS = [
    { label: 'Dưới 1tr', from: undefined as number | undefined, to: 1_000_000 as number | undefined },
    { label: '1tr - 5tr', from: 1_000_000 as number | undefined, to: 5_000_000 as number | undefined },
    { label: '5tr - 20tr', from: 5_000_000 as number | undefined, to: 20_000_000 as number | undefined },
    { label: 'Trên 20tr', from: 20_000_000 as number | undefined, to: undefined as number | undefined },
];

export function SearchFiltersSidebar({ facets, filters, onChange }: Props) {
    if (!facets) {
        return (
            <aside className="w-64">
                <p className="text-sm text-gray-500">Bộ lọc tạm thời không khả dụng</p>
            </aside>
        );
    }

    return (
        <aside className="w-64 space-y-6">
            {facets.categories.length > 0 && (
                <section>
                    <h3 className="mb-2 font-semibold text-gray-800">Danh mục</h3>
                    {facets.categories.map((c) => (
                        <label
                            key={c.categoryId}
                            className="flex cursor-pointer items-center gap-2 py-1 text-sm"
                        >
                            <input
                                type="radio"
                                name="category"
                                checked={filters.category === c.categoryId}
                                onChange={() => onChange({ category: c.categoryId })}
                                className="accent-orange-500"
                            />
                            <span className="flex-1 truncate" title={c.categoryId}>
                                {c.categoryId}
                            </span>
                            <span className="text-xs text-gray-400">({c.count})</span>
                        </label>
                    ))}
                    {filters.category && (
                        <button
                            type="button"
                            onClick={() => onChange({ category: undefined })}
                            className="text-xs text-orange-600 hover:underline"
                        >
                            Bỏ chọn
                        </button>
                    )}
                </section>
            )}

            <section>
                <h3 className="mb-2 font-semibold text-gray-800">Giá</h3>
                {PRICE_BUCKETS.map((b, i) => {
                    const checked = filters.minPrice === b.from && filters.maxPrice === b.to;
                    return (
                        <label
                            key={i}
                            className="flex cursor-pointer items-center gap-2 py-1 text-sm"
                        >
                            <input
                                type="radio"
                                name="price"
                                checked={checked}
                                onChange={() =>
                                    onChange({ minPrice: b.from, maxPrice: b.to })
                                }
                                className="accent-orange-500"
                            />
                            <span>{b.label}</span>
                        </label>
                    );
                })}
                {(filters.minPrice != null || filters.maxPrice != null) && (
                    <button
                        type="button"
                        onClick={() =>
                            onChange({ minPrice: undefined, maxPrice: undefined })
                        }
                        className="text-xs text-orange-600 hover:underline"
                    >
                        Bỏ chọn
                    </button>
                )}
            </section>

            <section>
                <h3 className="mb-2 font-semibold text-gray-800">Đánh giá</h3>
                {[4, 3, 1].map((r) => (
                    <label
                        key={r}
                        className="flex cursor-pointer items-center gap-2 py-1 text-sm"
                    >
                        <input
                            type="radio"
                            name="rating"
                            checked={filters.rating === r}
                            onChange={() => onChange({ rating: r })}
                            className="accent-orange-500"
                        />
                        <span>
                            <span className="text-yellow-400">★</span> {r} trở lên
                        </span>
                    </label>
                ))}
                {filters.rating != null && (
                    <button
                        type="button"
                        onClick={() => onChange({ rating: undefined })}
                        className="text-xs text-orange-600 hover:underline"
                    >
                        Bỏ chọn
                    </button>
                )}
            </section>
        </aside>
    );
}
