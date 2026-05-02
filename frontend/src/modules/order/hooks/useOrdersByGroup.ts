import { useQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { Order } from '../types/order.types';

export const orderKeys = {
    all: ['orders'] as const,
    byGroup: (groupId: string) => [...orderKeys.all, { groupId }] as const,
};

export function useOrdersByGroup(groupId: string | undefined) {
    return useQuery<Order[]>({
        queryKey: groupId ? orderKeys.byGroup(groupId) : ['orders', 'undefined'],
        queryFn: () => orderService.listByGroup(groupId!),
        enabled: !!groupId,
        staleTime: 30_000,
    });
}
