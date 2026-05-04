import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { productService } from '../services/product.service';
import type { Product } from '../types/product.types';
import type { CursorPaginatedData } from '@flash-sale/shared-types';

export const productKeys = {
    all: ['products'] as const,
    lists: () => [...productKeys.all, 'list'] as const,
    list: (limit: number, categoryId?: string | null) =>
        [...productKeys.lists(), { limit, categoryId: categoryId ?? null }] as const,
    details: () => [...productKeys.all, 'detail'] as const,
    detail: (id: string) => [...productKeys.details(), id] as const,
};

interface UseProductsQueryOptions {
    limit?: number;
    categoryId?: string | null;
}

export function useProductsQuery(arg: number | UseProductsQueryOptions = 20) {
    // Backward-compat: useProductsQuery(20) vẫn hoạt động.
    const opts: UseProductsQueryOptions = typeof arg === 'number' ? { limit: arg } : arg;
    const limit = opts.limit ?? 20;
    const categoryId = opts.categoryId ?? null;

    return useInfiniteQuery<CursorPaginatedData<Product>>({
        queryKey: productKeys.list(limit, categoryId),
        initialPageParam: undefined as string | undefined,
        queryFn: async ({ pageParam }) => {
            const res = await productService.getAll({
                cursor: pageParam as string | undefined,
                limit,
                categoryId: categoryId ?? undefined,
            });
            return res.data;
        },
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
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
