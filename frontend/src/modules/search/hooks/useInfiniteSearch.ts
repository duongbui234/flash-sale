'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { SearchFilters, SearchPage } from '../types/search.types';
import { searchService } from '../services/searchService';

export function useInfiniteSearch(filters: SearchFilters) {
    return useInfiniteQuery<SearchPage>({
        // Cache split theo combo filter — đổi filter → query key mới → refetch fresh.
        queryKey: ['search', filters],
        enabled: filters.q.length > 0,
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam, signal }) =>
            searchService.search(filters, {
                cursor: pageParam as string | undefined,
                signal,
            }),
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
        retry: 1,
    });
}
