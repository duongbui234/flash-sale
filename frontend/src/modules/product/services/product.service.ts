import { apiClient } from '@/shared/lib/api';
import type { Product } from '../types/product.types';
import type { CursorPaginatedData, ResponseDto } from '@flash-sale/shared-types';

// apiClient interceptor đã unwrap AxiosResponse → trả thẳng envelope ResponseDto<T>.
// Helper bóc thêm 1 lớp .data để lấy raw payload — pattern copy từ review/order service.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export interface ListProductsParams {
    cursor?: string;
    limit?: number;
    categoryId?: string;
    shopId?: string;
    isFlashSale?: boolean;
    sort?: 'recent' | 'popular' | 'price_asc' | 'price_desc';
    minPrice?: number;
    maxPrice?: number;
}

export const productService = {
    getAll: (params: ListProductsParams = {}): Promise<CursorPaginatedData<Product>> =>
        unwrap(apiClient.get('/products', { params })),

    getById: (id: string): Promise<Product> => unwrap(apiClient.get(`/products/${id}`)),

    create: (data: unknown) => apiClient.post('/products', data),
};
