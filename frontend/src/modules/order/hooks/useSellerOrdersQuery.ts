import { useInfiniteQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { OrderListResponse, OrderStatus } from '../types/order.types';

export const sellerOrderKeys = {
    all: ['orders', 'seller'] as const,
    list: (status?: OrderStatus) => ['orders', 'seller', { status: status ?? null }] as const,
};

interface Args {
    status?: OrderStatus;
    limit?: number;
}

/** Infinite query cho seller order list. Filter theo status optional. */
export function useSellerOrdersQuery({ status, limit }: Args = {}) {
    return useInfiniteQuery<OrderListResponse>({
        queryKey: sellerOrderKeys.list(status),
        queryFn: ({ pageParam }) =>
            orderService.listForSeller({ status, limit, cursor: pageParam as string | undefined }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
