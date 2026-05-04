import { useQuery } from '@tanstack/react-query';
import { categoryService } from '../services/category.service';

const TEN_MIN = 10 * 60 * 1000;

export const categoryBreadcrumbKey = (id: string) => ['categories', id, 'breadcrumb'] as const;

export function useCategoryBreadcrumbQuery(categoryId: string | undefined) {
    return useQuery({
        queryKey: categoryId ? categoryBreadcrumbKey(categoryId) : ['categories', 'breadcrumb', 'idle'],
        queryFn: () => categoryService.getBreadcrumb(categoryId!),
        enabled: !!categoryId,
        staleTime: TEN_MIN,
    });
}
