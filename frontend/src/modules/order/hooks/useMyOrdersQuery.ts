import { useInfiniteQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { OrderListResponse, OrderStatus } from '../types/order.types';

// Query keys cho buyer order list — namespace riêng để không invalidate nhầm seller list.
export const buyerOrderKeys = {
    all: ['orders', 'buyer'] as const,
    list: (status?: OrderStatus, statuses?: OrderStatus[]) =>
        ['orders', 'buyer', { status: status ?? null, statuses: statuses ?? null }] as const,
};

interface Args {
    status?: OrderStatus;
    statuses?: OrderStatus[];
    limit?: number;
}

/** Infinite query cho buyer order list. Filter theo status (1) hoặc statuses (nhiều) optional. */
export function useMyOrdersQuery({ status, statuses, limit = 20 }: Args = {}) {
    return useInfiniteQuery<OrderListResponse>({
        queryKey: buyerOrderKeys.list(status, statuses),
        queryFn: ({ pageParam }) =>
            orderService.listForBuyer({ status, statuses, limit, cursor: pageParam as string | undefined }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
