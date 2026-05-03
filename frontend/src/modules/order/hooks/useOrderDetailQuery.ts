import { useQuery } from '@tanstack/react-query';
import { orderService } from '../services/order.service';
import type { OrderDetail } from '../types/order.types';

// Query key cho detail — đặt theo id để invalidate trúng đơn.
export const orderDetailKeys = {
    detail: (id: string) => ['order', id] as const,
};

/** Lấy chi tiết 1 đơn. `id` undefined sẽ disable query. */
export function useOrderDetailQuery(id: string | undefined) {
    return useQuery<OrderDetail>({
        queryKey: orderDetailKeys.detail(id ?? '__none__'),
        queryFn: () => orderService.getDetail(id!),
        enabled: !!id,
        staleTime: 30_000,
    });
}
