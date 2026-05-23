'use client';

import { useState } from 'react';
import { useProductReviewsQuery } from '../hooks/useProductReviewsQuery';
import type { ReviewFilter } from '../types/review.types';
import { ReviewCard } from './ReviewCard';
import { ReviewFilterBar } from './ReviewFilterBar';

export function ReviewList({ productId }: { productId: string }) {
    const [filter, setFilter] = useState<ReviewFilter>({});
    const q = useProductReviewsQuery(productId, filter);
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <section>
            <ReviewFilterBar value={filter} onChange={setFilter} />

            {items.length === 0 && !q.isLoading && (
                <div className="py-12 text-center">
                    <p className="font-display text-2xl text-ink">Chưa có đánh giá</p>
                    <p className="mt-2 text-sm text-ash">
                        Hãy là người đầu tiên chia sẻ cảm nhận về sản phẩm này.
                    </p>
                </div>
            )}

            {q.isLoading && (
                <div className="space-y-4 pt-6">
                    {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="space-y-2">
                            <div className="h-3 w-20 animate-pulse bg-haze-soft" />
                            <div className="h-3 w-32 animate-pulse bg-haze-soft" />
                            <div className="h-16 w-full animate-pulse bg-haze-soft" />
                        </div>
                    ))}
                </div>
            )}

            <div>
                {items.map((r) => (
                    <ReviewCard key={r.id} review={r} productId={productId} />
                ))}
            </div>

            {q.hasNextPage && (
                <div className="text-center py-8">
                    <button
                        type="button"
                        onClick={() => q.fetchNextPage()}
                        disabled={q.isFetchingNextPage}
                        className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                    >
                        {q.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm đánh giá'}
                    </button>
                </div>
            )}
        </section>
    );
}
