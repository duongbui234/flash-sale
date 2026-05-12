'use client';

// Phase 5.5 Slice 8.5e — Hàng đợi kiểm duyệt review (ADMIN).
// Chỉ render review ở trạng thái FLAGGED (BE filter); admin có 2 hành động:
//  - Khôi phục → PUBLISHED  (review hợp lệ, đã review xong)
//  - Ẩn       → HIDDEN     (vi phạm chính sách)
// Quyền truy cập controlled bằng BE policy + sidebar permission;
// chưa thêm guard ở layout — admin URL trực tiếp vẫn được BE check.

import { useAdminReviewsQueueQuery, useModerateReviewMutation, ReviewCard } from '@/modules/review';

export default function AdminReviewsQueuePage() {
    const q = useAdminReviewsQueueQuery();
    const moderate = useModerateReviewMutation();
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <main className="max-w-4xl mx-auto p-6">
            <h1 className="text-xl font-semibold mb-4">Hàng đợi kiểm duyệt ({items.length})</h1>
            {items.length === 0 && !q.isLoading && (
                <p className="py-8 text-center text-gray-500">Không có đánh giá nào chờ kiểm duyệt</p>
            )}
            {items.map((r) => (
                <div key={r.id} className="border rounded-lg p-4 mb-4">
                    <ReviewCard review={r} productId={r.productId} />
                    <div className="flex gap-2 mt-3">
                        <button
                            disabled={moderate.isPending}
                            onClick={() => moderate.mutate({ id: r.id, status: 'PUBLISHED' })}
                            className="bg-emerald-500 text-white px-3 py-1.5 rounded text-sm disabled:opacity-60"
                        >
                            Khôi phục
                        </button>
                        <button
                            disabled={moderate.isPending}
                            onClick={() => moderate.mutate({ id: r.id, status: 'HIDDEN' })}
                            className="bg-red-500 text-white px-3 py-1.5 rounded text-sm disabled:opacity-60"
                        >
                            Ẩn vĩnh viễn
                        </button>
                    </div>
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
