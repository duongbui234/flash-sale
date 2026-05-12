import { useInfiniteQuery } from '@tanstack/react-query';
import { reviewService } from '../services/review.service';
import type { ReviewFilter, ReviewListPage } from '../types/review.types';

export const myReviewKeys = {
    list: (filter: ReviewFilter) => ['reviews', 'me', filter] as const,
};

export function useMyReviewsQuery(filter: ReviewFilter = {}, limit = 20) {
    return useInfiniteQuery<ReviewListPage>({
        queryKey: myReviewKeys.list(filter),
        queryFn: ({ pageParam }) =>
            reviewService.listMine({
                ...filter,
                cursor: pageParam as string | undefined,
                limit,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
