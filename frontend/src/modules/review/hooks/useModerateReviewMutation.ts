import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';

export function useModerateReviewMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, status }: { id: string; status: 'PUBLISHED' | 'HIDDEN' }) =>
            reviewService.moderate(id, status),
        onSuccess: () => {
            toast.success('Đã cập nhật');
            qc.invalidateQueries({ queryKey: ['reviews', 'admin-queue'] });
        },
        onError: (e: Error) => toast.error(e.message || 'Lỗi'),
    });
}
