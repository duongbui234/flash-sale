'use client';
import { useQuery } from '@tanstack/react-query';
import { searchService } from '../services/searchService';

const FIFTEEN_MIN = 15 * 60 * 1000;

export function usePopularSearches() {
    return useQuery({
        queryKey: ['search', 'popular'],
        queryFn: () => searchService.popular(),
        // Popular queries đổi chậm — cache lâu để giảm load BE Redis.
        staleTime: FIFTEEN_MIN,
        retry: 1,
    });
}
