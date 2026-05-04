'use client';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CategoryNode } from '../types/category.types';

interface Props {
    node: CategoryNode;
    depth: number;
    expandedIds: Set<string>;
    selectedId: string | null;
    onToggle: (id: string) => void;
    onSelect: (id: string, slug: string) => void;
}

// 1 dòng node trong tree sidebar — recursive render children khi expanded.
// Click vào node: nếu có children → toggle expand; đồng thời gọi onSelect (parent quyết định filter/navigate).
export function CategoryTreeNode({ node, depth, expandedIds, selectedId, onToggle, onSelect }: Props) {
    const hasChildren = !!node.children?.length;
    const isExpanded = expandedIds.has(node.id);
    const isActive = selectedId === node.id;

    return (
        <div>
            <button
                type="button"
                className={cn(
                    'flex w-full items-center gap-1 rounded px-2 py-1.5 text-sm hover:bg-muted text-left',
                    isActive && 'bg-primary/10 font-medium text-primary',
                )}
                style={{ paddingLeft: `${depth * 16 + 8}px` }}
                onClick={() => {
                    if (hasChildren) onToggle(node.id);
                    onSelect(node.id, node.slug);
                }}
            >
                {hasChildren ? (
                    <ChevronRight className={cn('h-4 w-4 shrink-0 transition-transform', isExpanded && 'rotate-90')} />
                ) : (
                    <span className="w-4 shrink-0" />
                )}
                <span className="flex-1 truncate">{node.name}</span>
            </button>

            {hasChildren && isExpanded && (
                <div>
                    {node.children!.map((child) => (
                        <CategoryTreeNode
                            key={child.id}
                            node={child}
                            depth={depth + 1}
                            expandedIds={expandedIds}
                            selectedId={selectedId}
                            onToggle={onToggle}
                            onSelect={onSelect}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
