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

    // Tách 2 nguồn expand:
    // 1) `ancestorIds` — derived từ breadcrumb, auto-expand path tới node đang chọn.
    // 2) `userExpanded` — các nhánh user click thủ công, độc lập với selection.
    // Hợp 2 set lại khi render → tránh setState-in-effect (React 19 lint).
    const ancestorIds = useMemo(() => new Set(breadcrumb?.map((b) => b.id) ?? []), [breadcrumb]);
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
    if (!tree?.length) return <div className="text-sm text-muted-foreground p-3">Không có danh mục</div>;

    return (
        <nav className="space-y-0.5">
            <button
                type="button"
                onClick={() => onSelect('', '')}
                className={cn(
                    'w-full text-left px-2 py-1.5 rounded text-sm hover:bg-muted',
                    !selectedId && 'bg-primary/10 font-medium text-primary',
                )}
            >
                Tất cả danh mục
            </button>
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
        </nav>
    );
}
