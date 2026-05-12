import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';

export function useSellerReplyMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, reply }: { id: string; reply: string }) =>
            reviewService.sellerReply(id, reply),
        onSuccess: () => {
            toast.success('Đã gửi phản hồi');
            qc.invalidateQueries({ queryKey: ['reviews', 'shop'] });
            qc.invalidateQueries({ queryKey: ['reviews', 'product'] });
        },
        onError: (e: Error) => toast.error(e.message || 'Không gửi được phản hồi'),
    });
}
