import { useMemo } from 'react';
import { useCategoryTreeQuery } from './useCategoryTreeQuery';
import type { CategoryNode } from '../types/category.types';

// DFS tìm node theo slug. Tree size nhỏ (vài chục → vài trăm node) nên client-side rẻ.
function findBySlug(nodes: CategoryNode[], slug: string): CategoryNode | null {
    for (const n of nodes) {
        if (n.slug === slug) return n;
        if (n.children?.length) {
            const hit = findBySlug(n.children, slug);
            if (hit) return hit;
        }
    }
    return null;
}

export function useCategoryBySlugQuery(slug: string | undefined) {
    const treeQ = useCategoryTreeQuery();
    const node = useMemo(() => (slug && treeQ.data ? findBySlug(treeQ.data, slug) : null), [slug, treeQ.data]);
    return { node, isLoading: treeQ.isLoading, isError: treeQ.isError };
}
