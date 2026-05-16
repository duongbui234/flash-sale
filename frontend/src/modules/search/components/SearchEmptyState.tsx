'use client';
import { useRouter } from 'next/navigation';
import { usePopularSearches } from '../hooks/usePopularSearches';

interface Props {
    query: string;
    didYouMean?: string | null;
}

export function SearchEmptyState({ query, didYouMean }: Props) {
    const router = useRouter();
    const { data: popular = [] } = usePopularSearches();

    return (
        <div className="flex flex-col items-center gap-6 py-16 text-center">
            <div className="text-6xl">🔍</div>
            <h2 className="text-lg font-semibold">
                Không tìm thấy kết quả cho &laquo;{query}&raquo;
            </h2>
            {didYouMean && (
                <p>
                    Có phải bạn tìm:{' '}
                    <button
                        type="button"
                        onClick={() =>
                            router.push(`/search?q=${encodeURIComponent(didYouMean)}`)
                        }
                        className="text-orange-600 hover:underline"
                    >
                        {didYouMean}
                    </button>
                    ?
                </p>
            )}
            <p className="text-sm text-gray-500">
                Hãy thử từ khoá khác hoặc xem các tìm kiếm phổ biến
            </p>
            {popular.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                    {popular.slice(0, 10).map((p) => (
                        <button
                            key={p.query}
                            type="button"
                            onClick={() =>
                                router.push(`/search?q=${encodeURIComponent(p.query)}`)
                            }
                            className="rounded-full bg-gray-100 px-3 py-1 text-sm hover:bg-gray-200"
                        >
                            {p.query}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
