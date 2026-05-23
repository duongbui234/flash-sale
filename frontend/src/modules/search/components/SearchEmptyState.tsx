'use client';
import { useRouter } from 'next/navigation';
import { SearchX } from 'lucide-react';
import { usePopularSearches } from '../hooks/usePopularSearches';

interface Props {
    query: string;
    didYouMean?: string | null;
}

export function SearchEmptyState({ query, didYouMean }: Props) {
    const router = useRouter();
    const { data: popular = [] } = usePopularSearches();

    return (
        <div className="border border-haze bg-card py-20 px-6 text-center">
            <SearchX className="mx-auto h-8 w-8 text-ash mb-6" strokeWidth={1.5} />
            <p className="font-display text-2xl text-ink">
                Không tìm thấy «<span className="italic">{query}</span>»
            </p>
            {didYouMean && (
                <p className="mt-3 text-sm text-ash">
                    Có phải bạn tìm:{' '}
                    <button
                        type="button"
                        onClick={() =>
                            router.push(`/search?q=${encodeURIComponent(didYouMean)}`)
                        }
                        className="text-ink underline underline-offset-4 hover:text-ember"
                    >
                        {didYouMean}
                    </button>{' '}
                    ?
                </p>
            )}
            <p className="mt-3 text-sm text-ash max-w-md mx-auto">
                Hãy thử từ khoá khác hoặc bắt đầu từ những tìm kiếm phổ biến bên dưới.
            </p>
            {popular.length > 0 && (
                <div className="mt-8 flex flex-wrap justify-center gap-2">
                    {popular.slice(0, 10).map((p) => (
                        <button
                            key={p.query}
                            type="button"
                            onClick={() =>
                                router.push(`/search?q=${encodeURIComponent(p.query)}`)
                            }
                            className="border border-haze bg-bone px-3.5 py-1.5 text-sm text-ink hover:border-ink transition-colors"
                        >
                            {p.query}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
