'use client';
import { useState, useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useCategoryTreeQuery } from '../hooks/useCategoryTreeQuery';
import type { CategoryNode } from '../types/category.types';

interface Props {
    value?: string;
    onChange: (id: string, label: string) => void;
    placeholder?: string;
}

interface FlatItem {
    id: string;
    label: string;
    name: string;
    depth: number;
}

// Flatten tree thành mảng theo DFS để dễ search + render. Label = full path "A > B > C".
function flatten(nodes: CategoryNode[]): FlatItem[] {
    const out: FlatItem[] = [];
    function walk(list: CategoryNode[], depth: number, prefix: string) {
        for (const n of list) {
            const label = prefix ? `${prefix} > ${n.name}` : n.name;
            out.push({ id: n.id, label, name: n.name, depth });
            if (n.children?.length) walk(n.children, depth + 1, label);
        }
    }
    walk(nodes, 0, '');
    return out;
}

export function CategoryPicker({ value, onChange, placeholder = 'Chọn danh mục' }: Props) {
    const { data: tree } = useCategoryTreeQuery();
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');

    const flatList = useMemo(() => (tree ? flatten(tree) : []), [tree]);

    const filtered = useMemo(() => {
        if (!search.trim()) return flatList;
        const s = search.toLowerCase();
        return flatList.filter((it) => it.label.toLowerCase().includes(s));
    }, [flatList, search]);

    const currentLabel = useMemo(() => {
        if (!value) return null;
        return flatList.find((it) => it.id === value)?.label ?? null;
    }, [value, flatList]);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button variant="outline" type="button" className="w-full justify-between">
                        <span className={currentLabel ? '' : 'text-muted-foreground'}>
                            {currentLabel || placeholder}
                        </span>
                        <ChevronDown className="h-4 w-4 opacity-50" />
                    </Button>
                }
            />
            <PopoverContent className="p-0 w-[var(--anchor-width)] min-w-72" align="start">
                <div className="p-2 border-b">
                    <Input
                        autoFocus
                        placeholder="Tìm danh mục..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                <div className="max-h-72 overflow-y-auto py-1">
                    {filtered.length === 0 ? (
                        <div className="text-sm text-muted-foreground p-3 text-center">Không tìm thấy</div>
                    ) : (
                        filtered.map((it) => (
                            <button
                                key={it.id}
                                type="button"
                                className={cn(
                                    'w-full text-left px-3 py-1.5 text-sm hover:bg-muted',
                                    value === it.id && 'bg-primary/10 text-primary',
                                )}
                                style={{ paddingLeft: `${it.depth * 12 + 12}px` }}
                                onClick={() => {
                                    onChange(it.id, it.label);
                                    setOpen(false);
                                    setSearch('');
                                }}
                                title={it.label}
                            >
                                {it.name}
                            </button>
                        ))
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}
