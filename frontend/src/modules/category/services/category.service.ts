import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { BreadcrumbItem, CategoryNode } from '../types/category.types';

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const categoryService = {
    getTree: (): Promise<CategoryNode[]> => unwrap(apiClient.get('/categories/tree')),

    getBreadcrumb: (id: string): Promise<BreadcrumbItem[]> => unwrap(apiClient.get(`/categories/${id}/breadcrumb`)),
};
