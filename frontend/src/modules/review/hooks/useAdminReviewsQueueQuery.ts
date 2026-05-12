import { useInfiniteQuery } from '@tanstack/react-query';
import { reviewService } from '../services/review.service';
import type { ReviewListPage } from '../types/review.types';

export function useAdminReviewsQueueQuery(limit = 20) {
    return useInfiniteQuery<ReviewListPage>({
        queryKey: ['reviews', 'admin-queue'] as const,
        queryFn: ({ pageParam }) =>
            reviewService.adminQueue({ cursor: pageParam as string | undefined, limit }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 15_000,
    });
}
