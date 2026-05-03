import { useQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { OrderTimelineEvent } from '../types/order.types';

// Query key cho timeline — tách khỏi detail key để invalidate độc lập.
export const orderTimelineKeys = {
    timeline: (id: string) => ['order', id, 'timeline'] as const,
};

/** Lấy timeline của đơn. `id` undefined sẽ disable query. */
export function useOrderTimelineQuery(id: string | undefined) {
    return useQuery<OrderTimelineEvent[]>({
        queryKey: orderTimelineKeys.timeline(id ?? '__none__'),
        queryFn: () => orderService.getTimeline(id!),
        enabled: !!id,
        staleTime: 60_000,
    });
}
