import { useQuery } from '@tanstack/react-query';
import { paymentService } from '../services/payment.service';
import type { PaymentProviderInfo } from '../types/payment.types';

// Hook lấy danh sách provider thanh toán hiện đang bật ở BE
export function usePaymentProviders() {
    return useQuery<PaymentProviderInfo[]>({
        queryKey: ['payment', 'providers'],
        queryFn: () => paymentService.listProviders(),
        staleTime: 5 * 60_000, // 5 phút — providers list ít thay đổi
        gcTime: 30 * 60_000,
    });
}
