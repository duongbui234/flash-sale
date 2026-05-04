import { useQuery } from '@tanstack/react-query';
import { categoryService } from '../services/category.service';

// Tree ít đổi (admin CMS), cache lâu để tránh refetch mỗi lần điều hướng.
const TEN_MIN = 10 * 60 * 1000;

export const categoryTreeKey = ['categories', 'tree'] as const;

export function useCategoryTreeQuery() {
    return useQuery({
        queryKey: categoryTreeKey,
        queryFn: () => categoryService.getTree(),
        staleTime: TEN_MIN,
    });
}
