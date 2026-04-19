import { apiClient } from '@/shared/lib/api';
import type { Product } from '../types/product.types';
import type { ResponseDto } from '@flash-sale/shared-types';

export const productService = {
    getAll: (page = 1, limit = 20): Promise<ResponseDto<{ data: Product[], total: number }>> =>
        apiClient.get(`/products?page=${page}&limit=${limit}`),

    getById: (id: string): Promise<ResponseDto<Product>> =>
        apiClient.get(`/products/${id}`),

    create: (data: any) =>
        apiClient.post('/products', data),
};

