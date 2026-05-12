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
        <section className="mt-6">
            <ReviewFilterBar value={filter} onChange={setFilter} />
            {items.length === 0 && !q.isLoading && (
                <p className="py-8 text-center text-gray-500">Chưa có đánh giá nào</p>
            )}
            {items.map((r) => (
                <ReviewCard key={r.id} review={r} productId={productId} />
            ))}
            {q.hasNextPage && (
                <div className="text-center py-4">
                    <button
                        onClick={() => q.fetchNextPage()}
                        disabled={q.isFetchingNextPage}
                        className="px-4 py-2 border rounded"
                    >
                        Tải thêm
                    </button>
                </div>
            )}
        </section>
    );
}
