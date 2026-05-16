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
            <h2 className="mb-3 text-lg font-semibold text-gray-800">Tìm kiếm phổ biến</h2>
            <div className="flex flex-wrap gap-2">
                {items.slice(0, 10).map((p) => (
                    <button
                        key={p.query}
                        type="button"
                        onClick={() => router.push(`/search?q=${encodeURIComponent(p.query)}`)}
                        className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-4 py-1.5 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-600"
                    >
                        <Search className="h-3 w-3" />
                        {p.query}
                    </button>
                ))}
            </div>
        </section>
    );
}
