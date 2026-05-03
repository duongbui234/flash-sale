import { useQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { SellerStats } from '../types/order.types';

// Query key dùng chung cho hook này + invalidate từ confirm/ship/cancel mutations.
export const sellerStatsKeys = {
    stats: ['stats', 'seller'] as const,
};

/**
 * Lấy stats counts cho seller dashboard banner.
 * staleTime 60s khớp BE cache TTL — tránh refetch ngay khi data còn fresh.
 * Mutations (confirm/ship/cancel) gọi invalidateQueries để buộc refetch sau action.
 */
export function useSellerStatsQuery() {
    return useQuery<SellerStats>({
        queryKey: sellerStatsKeys.stats,
        queryFn: () => orderService.getSellerStats(),
        staleTime: 60_000,
    });
}
