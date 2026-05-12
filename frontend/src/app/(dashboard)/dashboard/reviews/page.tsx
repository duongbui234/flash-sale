'use client';

// Phase 5.5 Slice 8.5d — "Đánh giá của shop" cho SELLER.
// Liệt kê review thuộc shop của seller; chưa có sellerReply → cho phép trả lời inline.
// Route group `(dashboard)` đã guard role ADMIN/SELLER ở layout — không cần guard lại.

import { useState } from 'react';
import { useSellerReviewsQuery, ReviewCard, SellerReplyForm } from '@/modules/review';

export default function SellerReviewsPage() {
    const [replyingId, setReplyingId] = useState<string | null>(null);
    const q = useSellerReviewsQuery();
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <main className="max-w-4xl mx-auto p-6">
            <h1 className="text-xl font-semibold mb-4">Đánh giá của shop bạn</h1>
            {items.length === 0 && !q.isLoading && (
                <p className="py-8 text-center text-gray-500">Chưa có đánh giá nào cho shop của bạn</p>
            )}
            {items.map((r) => (
                <div key={r.id} className="border rounded-lg p-4 mb-4">
                    <ReviewCard review={r} productId={r.productId} />
                    {!r.sellerReply &&
                        (replyingId === r.id ? (
                            <SellerReplyForm
                                reviewId={r.id}
                                onDone={() => setReplyingId(null)}
                            />
                        ) : (
                            <button
                                onClick={() => setReplyingId(r.id)}
                                className="mt-2 text-sm text-orange-500 hover:underline"
                            >
                                Trả lời
                            </button>
                        ))}
                </div>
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
