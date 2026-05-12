import { useInfiniteQuery } from '@tanstack/react-query';
import { reviewService } from '../services/review.service';
import type { ReviewFilter, ReviewListPage } from '../types/review.types';

// Query keys cho public product reviews — namespace riêng để filter-bar set lại
// state mà không invalidate nhầm sang seller queue / user-me list.
export const productReviewKeys = {
    list: (productId: string, filter: ReviewFilter) =>
        ['reviews', 'product', productId, filter] as const,
};

export function useProductReviewsQuery(
    productId: string,
    filter: ReviewFilter = {},
    limit = 10,
) {
    return useInfiniteQuery<ReviewListPage>({
        queryKey: productReviewKeys.list(productId, filter),
        queryFn: ({ pageParam }) =>
            reviewService.listByProduct(productId, {
                ...filter,
                cursor: pageParam as string | undefined,
                limit,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
