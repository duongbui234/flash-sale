'use client';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { SearchFilters, SearchSortOption } from '../types/search.types';

/**
 * URL ↔ filter sync. URL là single source of truth — back/forward, share link
 * đều hoạt động vì state nằm trong query string.
 */
export function useSearchUrlState(): {
    filters: SearchFilters;
    setFilters: (patch: Partial<SearchFilters>) => void;
    clearAll: () => void;
} {
    const router = useRouter();
    const pathname = usePathname();
    const params = useSearchParams();

    const filters: SearchFilters = useMemo(
        () => ({
            q: params.get('q') ?? '',
            category: params.get('category') ?? undefined,
            minPrice: params.get('minPrice') ? Number(params.get('minPrice')) : undefined,
            maxPrice: params.get('maxPrice') ? Number(params.get('maxPrice')) : undefined,
            rating: params.get('rating') ? Number(params.get('rating')) : undefined,
            shopId: params.get('shopId') ?? undefined,
            isFlashSale: params.get('isFlashSale')
                ? params.get('isFlashSale') === 'true'
                : undefined,
            sort: (params.get('sort') ?? undefined) as SearchSortOption | undefined,
        }),
        [params],
    );

    const setFilters = useCallback(
        (patch: Partial<SearchFilters>) => {
            const next = new URLSearchParams(params.toString());
            for (const [k, v] of Object.entries(patch)) {
                if (v == null || v === '' || v === false) {
                    next.delete(k);
                } else {
                    next.set(k, String(v));
                }
            }
            router.push(`${pathname}?${next.toString()}`);
        },
        [router, pathname, params],
    );

    const clearAll = useCallback(() => {
        // Giữ lại q — clear chỉ remove filters, không reset query term.
        const next = new URLSearchParams();
        if (filters.q) next.set('q', filters.q);
        router.push(`${pathname}?${next.toString()}`);
    }, [router, pathname, filters.q]);

    return { filters, setFilters, clearAll };
}
