import { useQuery } from '@tanstack/react-query';
import { paymentService } from '../services/payment.service';
import type { PaymentDetail, PaymentStatus } from '../types/payment.types';

const TERMINAL_STATUSES: PaymentStatus[] = ['COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'];

export const paymentKeys = {
    all: ['payment'] as const,
    detail: (id: string) => [...paymentKeys.all, id] as const,
};

export function usePaymentStatus(paymentId: string | undefined) {
    return useQuery<PaymentDetail>({
        queryKey: paymentId ? paymentKeys.detail(paymentId) : ['payment', 'undefined'],
        queryFn: () => paymentService.get(paymentId!),
        enabled: !!paymentId,
        refetchInterval: (query) => {
            const data = query.state.data;
            if (!data) return 1500;

            // Dừng poll khi đã ở terminal state
            if (TERMINAL_STATUSES.includes(data.status)) return false;

            // Cap 5 phút
            const elapsedMs = Date.now() - query.state.dataUpdatedAt;
            if (elapsedMs > 5 * 60 * 1000) return false;

            // Backoff sau 30s: 1.5s → 3s
            return elapsedMs > 30_000 ? 3000 : 1500;
        },
        refetchIntervalInBackground: false,
    });
}
