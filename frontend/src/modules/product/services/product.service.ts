import { apiClient } from '@/shared/lib/api';
import type { Product } from '../types/product.types';
import type { CursorPaginatedData, ResponseDto } from '@flash-sale/shared-types';

export const productService = {
    getAll: (
        params: { cursor?: string; limit?: number; categoryId?: string } = {},
    ): Promise<ResponseDto<CursorPaginatedData<Product>>> => {
        const query = new URLSearchParams();
        if (params.cursor) query.set('cursor', params.cursor);
        if (params.limit) query.set('limit', String(params.limit));
        if (params.categoryId) query.set('categoryId', params.categoryId);
        const qs = query.toString();
        return apiClient.get(`/products${qs ? `?${qs}` : ''}`);
    },

    getById: (id: string): Promise<ResponseDto<Product>> => apiClient.get(`/products/${id}`),

    create: (data: any) => apiClient.post('/products', data),
};
