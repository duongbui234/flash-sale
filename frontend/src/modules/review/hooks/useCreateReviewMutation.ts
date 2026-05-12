import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';
import type { CreateReviewInput, Review } from '../types/review.types';

export function useCreateReviewMutation(productId: string) {
    const qc = useQueryClient();
    return useMutation<Review, Error, CreateReviewInput>({
        mutationFn: (input) => reviewService.create(input, crypto.randomUUID()),
        onSuccess: () => {
            toast.success('Cảm ơn bạn đã đánh giá!');
            qc.invalidateQueries({ queryKey: ['reviews', 'product', productId] });
            qc.invalidateQueries({ queryKey: ['reviews', 'me'] });
        },
        onError: (e) => toast.error(e.message || 'Không gửi được đánh giá'),
    });
}
