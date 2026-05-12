import { useMutation, useQueryClient } from '@tanstack/react-query';
import { reviewService } from '../services/review.service';
import type { ReviewListPage } from '../types/review.types';

// Optimistic helpful-count update. Snapshot toàn bộ infinite-query pages
// trước khi mutate; rollback nếu BE reject. onSettled refetch để đồng bộ
// helpfulCount thật (BE return chính xác sau khi vote/unvote).
export function useVoteReviewMutation(productId: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (reviewId: string) => reviewService.toggleVote(reviewId),
        onMutate: async (reviewId) => {
            await qc.cancelQueries({ queryKey: ['reviews', 'product', productId] });
            const prev = qc.getQueriesData<{ pages: ReviewListPage[]; pageParams: unknown[] }>({
                queryKey: ['reviews', 'product', productId],
            });
            qc.setQueriesData(
                { queryKey: ['reviews', 'product', productId] },
                (data: unknown) => {
                    if (!data) return data;
                    const d = data as { pages: ReviewListPage[]; pageParams: unknown[] };
                    return {
                        ...d,
                        pages: d.pages.map((p) => ({
                            ...p,
                            items: p.items.map((r) =>
                                r.id === reviewId ? { ...r, helpfulCount: r.helpfulCount + 1 } : r,
                            ),
                        })),
                    };
                },
            );
            return { prev };
        },
        onError: (_e, _id, ctx) => {
            ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
        },
        onSettled: () => {
            qc.invalidateQueries({ queryKey: ['reviews', 'product', productId] });
        },
    });
}
