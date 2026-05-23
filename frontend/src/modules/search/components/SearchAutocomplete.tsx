'use client';
import { Package, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { useSearchSuggest } from '../hooks/useSearchSuggest';

interface Props {
    query: string;
    onSelectProduct: (slug: string) => void;
    onSelectSuggestion: (q: string) => void;
    onClose: () => void;
}

/**
 * Hybrid autocomplete: products (top 5) + query suggestions (top 5).
 * Editorial chassis: bone card, ink hover, ash separators.
 */
export function SearchAutocomplete({
    query,
    onSelectProduct,
    onSelectSuggestion,
    onClose,
}: Props) {
    const { data, isLoading } = useSearchSuggest(query);
    const [hoverIndex, setHoverIndex] = useState(-1);

    const items = useMemo(() => {
        if (!data) return [] as Array<{ kind: 'product' | 'suggestion'; value: string }>;
        return [
            ...data.products.map((p) => ({ kind: 'product' as const, value: p.slug })),
            ...data.suggestions.map((s) => ({ kind: 'suggestion' as const, value: s })),
        ];
    }, [data]);

    useEffect(() => {
        function onKey(e: KeyboardEvent) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHoverIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHoverIndex((i) => Math.max(i - 1, -1));
            } else if (e.key === 'Enter' && hoverIndex >= 0) {
                e.preventDefault();
                const item = items[hoverIndex];
                if (item.kind === 'product') onSelectProduct(item.value);
                else onSelectSuggestion(item.value);
            } else if (e.key === 'Escape') {
                onClose();
            }
        }
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [items, hoverIndex, onSelectProduct, onSelectSuggestion, onClose]);

    if (isLoading) {
        return (
            <div className="absolute z-50 mt-1 w-full border border-haze bg-card px-4 py-4 text-sm text-ash shadow-lg">
                Đang tìm…
            </div>
        );
    }
    if (!data || items.length === 0) return null;

    return (
        <div className="absolute z-50 mt-1 w-full border border-haze bg-card shadow-lg overflow-hidden">
            {data.products.length > 0 && (
                <div className="p-2">
                    <p className="eyebrow flex items-center gap-1.5 px-3 pt-2 pb-2">
                        <Package className="h-3 w-3" />
                        Sản phẩm
                    </p>
                    {data.products.map((p, i) => (
                        <button
                            key={p.productId}
                            type="button"
                            onMouseEnter={() => setHoverIndex(i)}
                            onClick={() => onSelectProduct(p.slug)}
                            className={cn(
                                'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors',
                                hoverIndex === i ? 'bg-haze-soft' : 'hover:bg-haze-soft/60',
                            )}
                        >
                            {p.thumbnailUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                    src={p.thumbnailUrl}
                                    alt={p.name}
                                    className="h-10 w-10 object-cover border border-haze"
                                />
                            ) : (
                                <div className="flex h-10 w-10 items-center justify-center border border-haze bg-bone font-display text-lg text-ink/30">
                                    {p.name?.[0]?.toUpperCase() ?? '·'}
                                </div>
                            )}
                            <div className="flex min-w-0 flex-col">
                                <span className="line-clamp-1 text-sm text-ink">{p.name}</span>
                                <span className="text-xs text-ash tabular mt-0.5">
                                    {p.minPrice.toLocaleString('vi-VN')}₫
                                </span>
                            </div>
                        </button>
                    ))}
                </div>
            )}
            {data.suggestions.length > 0 && (
                <div className="border-t border-haze-soft p-2">
                    <p className="eyebrow flex items-center gap-1.5 px-3 pt-2 pb-2">
                        <Search className="h-3 w-3" />
                        Gợi ý tìm kiếm
                    </p>
                    {data.suggestions.map((s, i) => {
                        const absIndex = data.products.length + i;
                        return (
                            <button
                                key={s}
                                type="button"
                                onMouseEnter={() => setHoverIndex(absIndex)}
                                onClick={() => onSelectSuggestion(s)}
                                className={cn(
                                    'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-ink transition-colors',
                                    hoverIndex === absIndex
                                        ? 'bg-haze-soft'
                                        : 'hover:bg-haze-soft/60',
                                )}
                            >
                                <Search className="h-3 w-3 text-ash" strokeWidth={1.5} />
                                <span>{s}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
