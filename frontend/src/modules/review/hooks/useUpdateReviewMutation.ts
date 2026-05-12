import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';
import type { Review, UpdateReviewInput } from '../types/review.types';

export function useUpdateReviewMutation(productId?: string) {
    const qc = useQueryClient();
    return useMutation<Review, Error, { id: string; input: UpdateReviewInput }>({
        mutationFn: ({ id, input }) => reviewService.update(id, input),
        onSuccess: () => {
            toast.success('Đã cập nhật đánh giá');
            if (productId) {
                qc.invalidateQueries({ queryKey: ['reviews', 'product', productId] });
            }
            qc.invalidateQueries({ queryKey: ['reviews', 'me'] });
        },
        onError: (e) => toast.error(e.message || 'Không cập nhật được'),
    });
}
