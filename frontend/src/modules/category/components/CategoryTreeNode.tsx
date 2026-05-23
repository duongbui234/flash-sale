'use client';
import { ChevronDown } from 'lucide-react';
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

/**
 * Editorial tree row. Two distinct hit targets:
 *   - chevron column → toggle expand / collapse (does NOT navigate)
 *   - label → select category (navigate); auto-expands when it has children
 *
 * Active state is a thin ink underline on the label (not a chip), keeping
 * the chassis calm even at depth.
 */
export function CategoryTreeNode({
    node,
    depth,
    expandedIds,
    selectedId,
    onToggle,
    onSelect,
}: Props) {
    const hasChildren = !!node.children?.length;
    const isExpanded = expandedIds.has(node.id);
    const isActive = selectedId === node.id;

    return (
        <div>
            <div
                className={cn(
                    'group flex items-stretch text-sm transition-colors',
                    isActive ? 'text-ink' : 'text-ash hover:text-ink',
                )}
            >
                {/* Indent guide lines */}
                {Array.from({ length: depth }).map((_, i) => (
                    <span
                        key={i}
                        aria-hidden="true"
                        className="w-3 shrink-0 border-l border-haze-soft"
                    />
                ))}

                {/* Chevron column — only acts as toggle */}
                <button
                    type="button"
                    aria-label={
                        hasChildren
                            ? isExpanded
                                ? `Thu gọn ${node.name}`
                                : `Mở rộng ${node.name}`
                            : undefined
                    }
                    disabled={!hasChildren}
                    onClick={() => hasChildren && onToggle(node.id)}
                    className={cn(
                        'flex w-6 shrink-0 items-center justify-center',
                        hasChildren && 'cursor-pointer hover:text-ink',
                        !hasChildren && 'cursor-default',
                    )}
                >
                    {hasChildren && (
                        <ChevronDown
                            className={cn(
                                'h-3.5 w-3.5 transition-transform duration-200',
                                isExpanded ? 'rotate-0' : '-rotate-90',
                            )}
                            strokeWidth={1.75}
                        />
                    )}
                </button>

                {/* Label — selects */}
                <button
                    type="button"
                    onClick={() => {
                        onSelect(node.id, node.slug);
                        if (hasChildren && !isExpanded) onToggle(node.id);
                    }}
                    className={cn(
                        'flex-1 truncate text-left py-1.5 transition-colors',
                        isActive && 'text-ink font-medium',
                    )}
                >
                    <span
                        className={cn(
                            'inline-block border-b transition-colors',
                            isActive
                                ? 'border-ink'
                                : 'border-transparent group-hover:border-haze',
                        )}
                    >
                        {node.name}
                    </span>
                </button>
            </div>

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
