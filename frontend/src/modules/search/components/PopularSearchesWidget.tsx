'use client';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { usePopularSearches } from '../hooks/usePopularSearches';

export function PopularSearchesWidget() {
    const router = useRouter();
    const { data: items = [] } = usePopularSearches();

    if (items.length === 0) return null;

    return (
        <section className="my-8">
            <p className="eyebrow mb-4">Tìm kiếm phổ biến</p>
            <div className="flex flex-wrap gap-2">
                {items.slice(0, 10).map((p) => (
                    <button
                        key={p.query}
                        type="button"
                        onClick={() => router.push(`/search?q=${encodeURIComponent(p.query)}`)}
                        className="inline-flex items-center gap-1.5 border border-haze bg-card px-4 py-1.5 text-sm text-ink hover:border-ink hover:bg-bone transition-colors"
                    >
                        <Search className="h-3 w-3 text-ash" strokeWidth={1.5} />
                        {p.query}
                    </button>
                ))}
            </div>
        </section>
    );
}
