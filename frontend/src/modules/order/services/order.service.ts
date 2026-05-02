import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { Order } from '../types/order.types';

interface OrderListResponse {
    items: Order[];
    nextCursor: string | null;
    hasMore: boolean;
}

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const orderService = {
    listByGroup: async (groupId: string): Promise<Order[]> => {
        const res = await unwrap<OrderListResponse>(apiClient.get('/orders', { params: { groupId, limit: 50 } }));
        return res.items;
    },
};
