// src/services/product.service.ts
import { apiClient } from '@/shared/lib/axios';

export const productService = {
    getAll: (page = 1, limit = 20) => apiClient.get(`/products?page=${page}&limit=${limit}`),
    getById: (id: string) => apiClient.get(`/products/${id}`),
    create: (data: any) => apiClient.post('/products', data),
};
