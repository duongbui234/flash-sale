import { useInfiniteQuery } from '@tanstack/react-query';
import { reviewService } from '../services/review.service';
import type { ReviewListPage } from '../types/review.types';

export function useSellerReviewsQuery(limit = 20) {
    return useInfiniteQuery<ReviewListPage>({
        queryKey: ['reviews', 'shop'] as const,
        queryFn: ({ pageParam }) =>
            reviewService.listShop({ cursor: pageParam as string | undefined, limit }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
