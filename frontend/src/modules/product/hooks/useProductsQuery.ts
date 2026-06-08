import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { productService } from '../services/product.service';
import type { Product } from '../types/product.types';
import type { CursorPaginatedData } from '@flash-sale/shared-types';
import { useAuthStore } from '@/modules/auth';

export interface UseProductsQueryOptions {
    limit?: number;
    categoryId?: string | null;
    shopId?: string | null;
    isFlashSale?: boolean;
    sort?: 'recent' | 'popular' | 'price_asc' | 'price_desc';
    minPrice?: number;
    maxPrice?: number;
}

export const productKeys = {
    all: ['products'] as const,
    lists: () => [...productKeys.all, 'list'] as const,
    // Key normalize toàn bộ options thành 1 object — cache split theo combo filter.
    list: (opts: UseProductsQueryOptions) => [...productKeys.lists(), opts] as const,
    details: () => [...productKeys.all, 'detail'] as const,
    detail: (id: string) => [...productKeys.details(), id] as const,
};

export function useProductsQuery(arg: number | UseProductsQueryOptions = 20) {
    // Backward-compat: useProductsQuery(20) vẫn hoạt động.
    const opts: UseProductsQueryOptions = typeof arg === 'number' ? { limit: arg } : arg;
    const {
        limit = 20,
        categoryId = null,
        shopId = null,
        isFlashSale,
        sort,
        minPrice,
        maxPrice,
    } = opts;

    const isInitializing = useAuthStore((s) => s.isInitializing);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    return useInfiniteQuery<CursorPaginatedData<Product>>({
        queryKey: productKeys.list({ limit, categoryId, shopId, isFlashSale, sort, minPrice, maxPrice }),
        enabled: !isInitializing && isAuthenticated,
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) =>
            productService.getAll({
                cursor: pageParam as string | undefined,
                limit,
                categoryId: categoryId ?? undefined,
                shopId: shopId ?? undefined,
                isFlashSale,
                sort,
                minPrice,
                maxPrice,
            }),
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    });
}

export function useProductDetailQuery(id: string) {
    const isInitializing = useAuthStore((s) => s.isInitializing);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    return useQuery({
        queryKey: productKeys.detail(id),
        enabled: !isInitializing && isAuthenticated,
        queryFn: () => productService.getById(id),
    });
}
