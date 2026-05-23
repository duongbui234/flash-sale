'use client';
import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { useCategoryTreeQuery } from '../hooks/useCategoryTreeQuery';
import { useCategoryBreadcrumbQuery } from '../hooks/useCategoryBreadcrumbQuery';
import { CategoryTreeNode } from './CategoryTreeNode';
import { CategorySidebarSkeleton } from './CategorySidebarSkeleton';

interface Props {
    selectedId: string | null;
    onSelect: (id: string, slug: string) => void;
}

export function CategorySidebar({ selectedId, onSelect }: Props) {
    const { data: tree, isLoading } = useCategoryTreeQuery();
    const { data: breadcrumb } = useCategoryBreadcrumbQuery(selectedId ?? undefined);

    // Two expand sources: ancestors of the selected node (auto) + nodes the
    // user has manually toggled. Merge at render time to avoid setState-in-effect.
    const ancestorIds = useMemo(
        () => new Set(breadcrumb?.map((b) => b.id) ?? []),
        [breadcrumb],
    );
    const [userExpanded, setUserExpanded] = useState<Set<string>>(new Set());
    const expandedIds = useMemo(() => {
        const merged = new Set(userExpanded);
        for (const id of ancestorIds) merged.add(id);
        return merged;
    }, [userExpanded, ancestorIds]);

    const toggle = (id: string) => {
        setUserExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    if (isLoading) return <CategorySidebarSkeleton />;
    if (!tree?.length)
        return <p className="text-sm text-ash">Chưa có danh mục.</p>;

    return (
        <nav>
            <button
                type="button"
                onClick={() => onSelect('', '')}
                className={cn(
                    'group flex w-full items-center justify-between border-b border-haze-soft py-2 text-left text-sm transition-colors',
                    !selectedId ? 'text-ink' : 'text-ash hover:text-ink',
                )}
            >
                <span
                    className={cn(
                        'inline-block border-b transition-colors',
                        !selectedId
                            ? 'border-ink font-medium'
                            : 'border-transparent group-hover:border-haze',
                    )}
                >
                    Tất cả
                </span>
                <span className="text-[10px] uppercase tracking-[0.15em] text-ash">
                    {tree.length}
                </span>
            </button>

            <div className="mt-1">
                {tree.map((node) => (
                    <CategoryTreeNode
                        key={node.id}
                        node={node}
                        depth={0}
                        expandedIds={expandedIds}
                        selectedId={selectedId}
                        onToggle={toggle}
                        onSelect={onSelect}
                    />
                ))}
            </div>
        </nav>
    );
}
