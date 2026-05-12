import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { reviewService } from '../services/review.service';

export function useReportReviewMutation() {
    return useMutation({
        mutationFn: ({
            reviewId,
            reason,
            detail,
        }: {
            reviewId: string;
            reason: string;
            detail?: string;
        }) => reviewService.report(reviewId, reason, detail),
        onSuccess: () => toast.success('Đã gửi báo cáo, cảm ơn bạn'),
        onError: (e: Error) => toast.error(e.message || 'Không gửi được báo cáo'),
    });
}
