'use client';
import { X } from 'lucide-react';
import type { SearchFilters } from '../types/search.types';

interface Props {
    filters: SearchFilters;
    onRemove: (patch: Partial<SearchFilters>) => void;
    onClearAll: () => void;
}

export function SearchFilterChips({ filters, onRemove, onClearAll }: Props) {
    const chips: Array<{ key: string; label: string; clear: Partial<SearchFilters> }> = [];

    if (filters.category) {
        chips.push({ key: 'cat', label: filters.category, clear: { category: undefined } });
    }
    if (filters.minPrice != null || filters.maxPrice != null) {
        const lo = filters.minPrice ? `${(filters.minPrice / 1_000_000).toFixed(0)}tr` : '0';
        const hi = filters.maxPrice ? `${(filters.maxPrice / 1_000_000).toFixed(0)}tr` : '∞';
        chips.push({
            key: 'price',
            label: `${lo} – ${hi}`,
            clear: { minPrice: undefined, maxPrice: undefined },
        });
    }
    if (filters.rating != null) {
        chips.push({ key: 'rating', label: `${filters.rating}★+`, clear: { rating: undefined } });
    }

    if (chips.length === 0) return null;

    return (
        <div className="mt-2 mb-2 flex flex-wrap items-center gap-2">
            {chips.map((c) => (
                <button
                    key={c.key}
                    type="button"
                    onClick={() => onRemove(c.clear)}
                    className="group inline-flex items-center gap-1.5 border border-ink bg-ink/[0.04] px-3 py-1 text-xs text-ink hover:bg-ink hover:text-bone transition-colors"
                >
                    <span>{c.label}</span>
                    <X className="h-3 w-3" />
                </button>
            ))}
            <button
                type="button"
                onClick={onClearAll}
                className="text-xs text-ash hover:text-ink underline underline-offset-4"
            >
                Xoá tất cả bộ lọc
            </button>
        </div>
    );
}
