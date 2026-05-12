import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';

export function useDeleteReviewMutation(productId?: string) {
    const qc = useQueryClient();
    return useMutation<void, Error, string>({
        mutationFn: (id) => reviewService.softDelete(id),
        onSuccess: () => {
            toast.success('Đã xoá đánh giá');
            if (productId) {
                qc.invalidateQueries({ queryKey: ['reviews', 'product', productId] });
            }
            qc.invalidateQueries({ queryKey: ['reviews', 'me'] });
        },
        onError: (e) => toast.error(e.message || 'Không xoá được'),
    });
}
