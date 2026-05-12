'use client';

// Phase 5.5 Slice 8.5c — "Đánh giá của tôi" cho buyer.
// Liệt kê review của user hiện tại (infinite scroll) qua useMyReviewsQuery.
// ReviewCard tái dùng từ review module; productId lấy từ chính review để link/invalidate.

import { useMyReviewsQuery, ReviewCard } from '@/modules/review';

export default function MyReviewsPage() {
    const q = useMyReviewsQuery();
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <main className="max-w-3xl mx-auto p-6">
            <h1 className="text-xl font-semibold mb-4">Đánh giá của tôi</h1>
            {items.length === 0 && !q.isLoading && (
                <p className="py-8 text-center text-gray-500">Bạn chưa có đánh giá nào</p>
            )}
            {items.map((r) => (
                <ReviewCard key={r.id} review={r} productId={r.productId} />
            ))}
            {q.hasNextPage && (
                <button
                    onClick={() => q.fetchNextPage()}
                    disabled={q.isFetchingNextPage}
                    className="mx-auto block mt-4 px-4 py-2 border rounded"
                >
                    Tải thêm
                </button>
            )}
        </main>
    );
}
