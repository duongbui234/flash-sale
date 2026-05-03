import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { orderService } from '../services/order.service';
import { orderDetailKeys } from './useOrderDetailQuery';
import { orderTimelineKeys } from './useOrderTimelineQuery';
import { sellerOrderKeys } from './useSellerOrdersQuery';
import { sellerStatsKeys } from './useSellerStatsQuery';
import type { OrderTransitionResponse } from '../types/order.types';

/**
 * Mutation seller xác nhận đơn (PAID → PROCESSING).
 * Sinh Idempotency-Key mới mỗi lần gọi để BE chống double-submit.
 */
export function useConfirmOrderMutation(orderId: string) {
    const qc = useQueryClient();
    return useMutation<OrderTransitionResponse, Error>({
        mutationFn: () => orderService.confirm(orderId, crypto.randomUUID()),
        onSuccess: () => {
            toast.success('Đã xác nhận đơn hàng');
            // Invalidate detail + timeline + seller list để refetch trạng thái mới.
            qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            qc.invalidateQueries({ queryKey: orderTimelineKeys.timeline(orderId) });
            qc.invalidateQueries({ queryKey: sellerOrderKeys.all });
            // Stats banner phải refresh: PAID -1, PROCESSING +1.
            qc.invalidateQueries({ queryKey: sellerStatsKeys.stats });
        },
        onError: (err: unknown) => {
            const e = err as { response?: { status?: number; data?: { message?: string } } };
            const msg = e.response?.data?.message ?? 'Có lỗi xảy ra, vui lòng thử lại';
            toast.error(msg);
            // 409 conflict → refetch detail để lấy status mới (đã bị thay đổi bởi request khác).
            // Gate theo HTTP status vì BE filter strip field `code` khỏi response body.
            if (e.response?.status === 409) {
                qc.invalidateQueries({ queryKey: orderDetailKeys.detail(orderId) });
            }
        },
    });
}
