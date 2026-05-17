'use client';
import { Package, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchSuggest } from '../hooks/useSearchSuggest';

interface Props {
    query: string;
    onSelectProduct: (slug: string) => void;
    onSelectSuggestion: (q: string) => void;
    onClose: () => void;
}

/**
 * Hybrid autocomplete: products (top 5) + query suggestions (top 5).
 * Keyboard: ArrowUp/Down chọn item, Enter activate, Escape đóng.
 *
 * Phase 11.5: thumbnailUrl / slug giờ data thật từ ProductView denormalized.
 * Fallback giữ cho legacy rows chưa rebuild + BE GET /products/:id accept cả slug.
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
            <div className="absolute z-50 mt-1 w-full rounded-md border bg-white p-4 text-sm text-gray-500 shadow-lg">
                Đang tìm…
            </div>
        );
    }
    if (!data || items.length === 0) return null;

    return (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-white shadow-lg">
            {data.products.length > 0 && (
                <div className="p-2">
                    <div className="flex items-center gap-1 px-2 pb-1 text-xs font-semibold text-gray-500">
                        <Package className="h-3 w-3" />
                        SẢN PHẨM
                    </div>
                    {data.products.map((p, i) => (
                        <button
                            key={p.productId}
                            type="button"
                            onMouseEnter={() => setHoverIndex(i)}
                            onClick={() => onSelectProduct(p.slug)}
                            className={`flex w-full items-center gap-3 rounded px-2 py-2 text-left ${
                                hoverIndex === i ? 'bg-orange-50' : ''
                            }`}
                        >
                            {/* Phase 11.5 — thumbnailUrl real từ ProductView; fallback 📦
                                cho rows legacy chưa rebuild. */}
                            {p.thumbnailUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                    src={p.thumbnailUrl}
                                    alt={p.name}
                                    className="h-10 w-10 rounded object-cover"
                                />
                            ) : (
                                <div className="flex h-10 w-10 items-center justify-center rounded bg-gray-100 text-lg">
                                    📦
                                </div>
                            )}
                            <div className="flex min-w-0 flex-col">
                                <span className="line-clamp-1 text-sm">{p.name}</span>
                                <span className="text-xs text-orange-600">
                                    {p.minPrice.toLocaleString('vi-VN')}đ
                                </span>
                            </div>
                        </button>
                    ))}
                </div>
            )}
            {data.suggestions.length > 0 && (
                <div className="border-t p-2">
                    <div className="flex items-center gap-1 px-2 pb-1 text-xs font-semibold text-gray-500">
                        <Search className="h-3 w-3" />
                        TÌM KIẾM
                    </div>
                    {data.suggestions.map((s, i) => {
                        const absIndex = data.products.length + i;
                        return (
                            <button
                                key={s}
                                type="button"
                                onMouseEnter={() => setHoverIndex(absIndex)}
                                onClick={() => onSelectSuggestion(s)}
                                className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm ${
                                    hoverIndex === absIndex ? 'bg-orange-50' : ''
                                }`}
                            >
                                <Search className="h-3 w-3 text-gray-400" />
                                <span>{s}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
