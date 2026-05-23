'use client';

import { useState } from 'react';
import { useSellerReviewsQuery, ReviewCard, SellerReplyForm } from '@/modules/review';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';

export default function SellerReviewsPage() {
    const [replyingId, setReplyingId] = useState<string | null>(null);
    const q = useSellerReviewsQuery();
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <>
            <DashboardPageHeader
                eyebrow="Bán hàng · Phản hồi"
                title="Đánh giá của shop"
                desc="Theo dõi và phản hồi đánh giá khách hàng để giữ uy tín cửa hàng."
            />
            <DashboardSection>
                {items.length === 0 && !q.isLoading && (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">
                            Chưa có đánh giá
                        </p>
                        <p className="text-sm text-ash">
                            Khi khách hàng để lại đánh giá, chúng sẽ hiển thị tại đây.
                        </p>
                    </div>
                )}
                <div className="space-y-3">
                    {items.map((r) => (
                        <div key={r.id} className="border border-haze bg-card p-5">
                            <ReviewCard review={r} productId={r.productId} />
                            {!r.sellerReply &&
                                (replyingId === r.id ? (
                                    <SellerReplyForm
                                        reviewId={r.id}
                                        onDone={() => setReplyingId(null)}
                                    />
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setReplyingId(r.id)}
                                        className="mt-3 text-sm text-ink underline underline-offset-4 hover:text-ember"
                                    >
                                        Trả lời
                                    </button>
                                ))}
                        </div>
                    ))}
                </div>
                {q.hasNextPage && (
                    <div className="mt-6 flex justify-center">
                        <button
                            onClick={() => q.fetchNextPage()}
                            disabled={q.isFetchingNextPage}
                            className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                        >
                            {q.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                        </button>
                    </div>
                )}
            </DashboardSection>
        </>
    );
}
