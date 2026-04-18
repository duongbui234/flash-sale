import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { productService } from '../services/product.service';
import type { Product } from '../types/product.types';

export const productKeys = {
    all: ['products'] as const,
    lists: () => [...productKeys.all, 'list'] as const,
    list: (page: number, limit: number) => [...productKeys.lists(), { page, limit }] as const,
    details: () => [...productKeys.all, 'detail'] as const,
    detail: (id: string) => [...productKeys.details(), id] as const,
};

interface ProductsListPayload {
    data: Product[];
    total: number;
}

export function useProductsQuery(page: number, limit: number = 20) {
    return useQuery({
        queryKey: productKeys.list(page, limit),
        queryFn: async (): Promise<ProductsListPayload> => {
            const res = await productService.getAll(page, limit);
            return res.data;
        },
        placeholderData: keepPreviousData,
    });
}

export function useProductDetailQuery(id: string) {
    return useQuery({
        queryKey: productKeys.detail(id),
        queryFn: async () => {
            const res = await productService.getById(id);
            return res.data;
        },
    });
}