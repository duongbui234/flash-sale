import { apiClient } from '@/shared/lib/api';
import type { Product } from '../types/product.types';

export const productService = {
    getAll: (page = 1, limit = 20) =>
        apiClient.get(`/products?page=${page}&limit=${limit}`),

    getById: (id: string) =>
        apiClient.get<Product>(`/products/${id}`),

    create: (data: any) =>
        apiClient.post('/products', data),
};
